use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use image::{DynamicImage, ExtendedColorType, ImageReader};
use serde::{Deserialize, Serialize};
use std::collections::hash_map::DefaultHasher;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::hash::{Hash, Hasher};
use std::io::BufReader;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, RwLock};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::http::{Response, StatusCode};
use tauri::{AppHandle, Manager, State};
use tokio::sync::Semaphore;
use walkdir::WalkDir;

const IMAGE_EXTENSIONS: &[&str] = &[
    "jpg", "jpeg", "png", "webp", "gif", "bmp", "tif", "tiff", "avif",
];

const RAW_EXTENSIONS: &[&str] = &[
    "cr2", "cr3", "nef", "nrw", "arw", "srf", "sr2", "raf", "orf", "rw2", "dng", "pef", "srw",
    "x3f", "3fr", "iiq",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PhotoItem {
    pub id: usize,
    pub rel_path: String,
    pub file_name: String,
    pub full_path: String,
    pub size: u64,
    pub modified: u64,
    pub thumb_url: String,
    pub full_url: String,
    pub has_raw_pair: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionData {
    pub folder_path: String,
    pub include_subfolders: bool,
    pub active_round: u32,
    pub max_round: u32,
    #[serde(default)]
    pub round_names: HashMap<String, String>,
    pub selections: HashMap<String, u32>,
    #[serde(default)]
    pub updated_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub folder_path: String,
    pub photos: Vec<PhotoItem>,
    pub session: SessionData,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentFolder {
    pub folder_path: String,
    pub photo_count: usize,
    pub max_round: u32,
    pub last_opened: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PhotoExifInfo {
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub camera: Option<String>,
    pub lens: Option<String>,
    pub focal_length: Option<String>,
    pub aperture: Option<String>,
    pub shutter_speed: Option<String>,
    pub iso: Option<String>,
    pub date_taken: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub target_dir: String,
    pub copied_count: usize,
    pub raw_copied_count: usize,
    pub skipped_count: usize,
}

fn default_format() -> String {
    "photo-selector-project".to_string()
}
fn default_version() -> u32 {
    1
}
fn default_true() -> bool {
    true
}
fn default_round() -> u32 {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedSelectionFile {
    #[serde(default = "default_format")]
    pub format: String,
    #[serde(default = "default_version")]
    pub version: u32,
    #[serde(default)]
    pub saved_at: u64,
    #[serde(default)]
    pub folder_path: String,
    #[serde(default = "default_true")]
    pub include_subfolders: bool,
    #[serde(default = "default_round")]
    pub active_round: u32,
    #[serde(default = "default_round")]
    pub max_round: u32,
    #[serde(default)]
    pub round_names: HashMap<String, String>,
    #[serde(default)]
    pub selections: HashMap<String, u32>,
    #[serde(default)]
    pub round_counts: HashMap<String, usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadSelectionResult {
    pub data: SavedSelectionFile,
    pub folder_exists: bool,
}

struct StoredPhoto {
    full_path: PathBuf,
    size: u64,
    modified: u64,
}

struct PhotoRegistry {
    generation: u64,
    photos: Vec<StoredPhoto>,
}

pub struct AppState {
    registry: RwLock<PhotoRegistry>,
    gen_counter: AtomicU64,
    thumb_semaphore: Arc<Semaphore>,
    data_dir: RwLock<PathBuf>,
    cache_dir: RwLock<PathBuf>,
}

impl AppState {
    fn new() -> Self {
        let concurrency = std::thread::available_parallelism()
            .map(|n| n.get().clamp(2, 8))
            .unwrap_or(4);
        Self {
            registry: RwLock::new(PhotoRegistry {
                generation: 0,
                photos: Vec::new(),
            }),
            gen_counter: AtomicU64::new(1),
            thumb_semaphore: Arc::new(Semaphore::new(concurrency)),
            data_dir: RwLock::new(PathBuf::new()),
            cache_dir: RwLock::new(PathBuf::new()),
        }
    }
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn hash_str(input: &str) -> String {
    let mut hasher = DefaultHasher::new();
    input.hash(&mut hasher);
    format!("{:016x}", hasher.finish())
}

fn is_image_file(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|ext| IMAGE_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

fn is_raw_file(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|ext| RAW_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

fn mime_for_path(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .as_deref()
    {
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("png") => "image/png",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("bmp") => "image/bmp",
        Some("tif") | Some("tiff") => "image/tiff",
        Some("avif") => "image/avif",
        _ => "application/octet-stream",
    }
}

fn photo_scheme_origin() -> &'static str {
    #[cfg(target_os = "windows")]
    {
        "http://photo.localhost"
    }
    #[cfg(not(target_os = "windows"))]
    {
        "photo://localhost"
    }
}

fn sessions_dir(state: &AppState) -> PathBuf {
    state.data_dir.read().unwrap().join("sessions")
}

fn session_file_path(state: &AppState, folder_path: &str) -> PathBuf {
    let normalized = folder_path.to_ascii_lowercase();
    sessions_dir(state).join(format!("{}.json", hash_str(&normalized)))
}

fn recent_file_path(state: &AppState) -> PathBuf {
    state.data_dir.read().unwrap().join("recent_folders.json")
}

fn thumbs_dir(state: &AppState) -> PathBuf {
    state.cache_dir.read().unwrap().join("thumbs")
}

fn load_session_from_disk(
    state: &AppState,
    folder_path: &str,
    include_subfolders: bool,
) -> SessionData {
    let path = session_file_path(state, folder_path);
    if let Ok(content) = fs::read_to_string(&path) {
        if let Ok(mut session) = serde_json::from_str::<SessionData>(&content) {
            session.folder_path = folder_path.to_string();
            if session.active_round < 1 {
                session.active_round = 1;
            }
            if session.max_round < session.active_round {
                session.max_round = session.active_round;
            }
            return session;
        }
    }

    SessionData {
        folder_path: folder_path.to_string(),
        include_subfolders,
        active_round: 1,
        max_round: 1,
        round_names: HashMap::new(),
        selections: HashMap::new(),
        updated_at: now_millis(),
    }
}

fn update_recent_folders(state: &AppState, folder_path: &str, photo_count: usize, max_round: u32) {
    let path = recent_file_path(state);
    let mut recents: Vec<RecentFolder> = fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();

    let norm = folder_path.to_ascii_lowercase();
    recents.retain(|r| r.folder_path.to_ascii_lowercase() != norm);
    recents.insert(
        0,
        RecentFolder {
            folder_path: folder_path.to_string(),
            photo_count,
            max_round,
            last_opened: now_millis(),
        },
    );
    recents.truncate(12);

    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_string_pretty(&recents) {
        let _ = fs::write(&path, json);
    }
}

fn read_exif_orientation(path: &Path) -> u32 {
    let Ok(file) = fs::File::open(path) else {
        return 1;
    };
    let mut reader = BufReader::new(&file);
    let Ok(exif) = exif::Reader::new().read_from_container(&mut reader) else {
        return 1;
    };
    exif.get_field(exif::Tag::Orientation, exif::In::PRIMARY)
        .and_then(|f| f.value.get_uint(0))
        .unwrap_or(1)
}

fn apply_orientation(img: DynamicImage, orientation: u32) -> DynamicImage {
    match orientation {
        2 => img.fliph(),
        3 => img.rotate180(),
        4 => img.flipv(),
        5 => img.rotate90().fliph(),
        6 => img.rotate90(),
        7 => img.rotate270().fliph(),
        8 => img.rotate270(),
        _ => img,
    }
}

fn generate_or_load_thumbnail(
    cache_dir: &Path,
    photo_path: &Path,
    size: u64,
    modified: u64,
) -> Result<(Vec<u8>, &'static str), String> {
    let key = hash_str(&format!(
        "{}|{}|{}|v2",
        photo_path.to_string_lossy(),
        size,
        modified
    ));
    let cache_file = cache_dir.join(format!("{}.jpg", key));

    if let Ok(bytes) = fs::read(&cache_file) {
        if !bytes.is_empty() {
            return Ok((bytes, "image/jpeg"));
        }
    }

    let orientation = read_exif_orientation(photo_path);
    let decoded = ImageReader::open(photo_path)
        .map_err(|e| e.to_string())?
        .with_guessed_format()
        .map_err(|e| e.to_string())?
        .decode();

    match decoded {
        Ok(img) => {
            let max_dim = 520u32;
            let resized = if img.width() > max_dim || img.height() > max_dim {
                img.resize(max_dim, max_dim, FilterType::Triangle)
            } else {
                img
            };
            let oriented = apply_orientation(resized, orientation);
            let rgb = oriented.to_rgb8();

            let mut out = Vec::with_capacity(32 * 1024);
            let mut encoder = JpegEncoder::new_with_quality(&mut out, 82);
            encoder
                .encode(
                    rgb.as_raw(),
                    rgb.width(),
                    rgb.height(),
                    ExtendedColorType::Rgb8,
                )
                .map_err(|e| e.to_string())?;

            let _ = fs::create_dir_all(cache_dir);
            let tmp_file = cache_dir.join(format!("{}.{}.tmp", key, now_millis()));
            if fs::write(&tmp_file, &out).is_ok() {
                let _ = fs::rename(&tmp_file, &cache_file);
            }
            Ok((out, "image/jpeg"))
        }
        Err(_) => {
            // Fallback to original file bytes (e.g., AVIF or uncommon variant supported by WebView2)
            let bytes = fs::read(photo_path).map_err(|e| e.to_string())?;
            Ok((bytes, mime_for_path(photo_path)))
        }
    }
}

#[tauri::command]
fn scan_directory(
    state: State<'_, AppState>,
    folder_path: String,
    include_subfolders: bool,
) -> Result<ScanResult, String> {
    let root = PathBuf::from(&folder_path);
    if !root.exists() || !root.is_dir() {
        return Err("선택한 경로가 존재하지 않거나 폴더가 아닙니다.".to_string());
    }

    let max_depth = if include_subfolders { usize::MAX } else { 1 };
    let mut raw_stems: HashSet<(PathBuf, String)> = HashSet::new();
    let mut image_paths: Vec<PathBuf> = Vec::new();

    for entry in WalkDir::new(&root)
        .max_depth(max_depth)
        .follow_links(false)
        .into_iter()
        .filter_entry(|e| {
            if e.depth() == 0 {
                return true;
            }
            if e.file_type().is_dir() {
                if let Some(name) = e.file_name().to_str() {
                    let lower = name.to_ascii_lowercase();
                    if lower.starts_with('.') || lower.starts_with("selected_round_") {
                        return false;
                    }
                }
            }
            true
        })
        .filter_map(|e| e.ok())
    {
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        if is_image_file(path) {
            image_paths.push(path.to_path_buf());
        } else if is_raw_file(path) {
            if let (Some(parent), Some(stem)) = (path.parent(), path.file_stem()) {
                raw_stems.insert((
                    parent.to_path_buf(),
                    stem.to_string_lossy().to_ascii_lowercase(),
                ));
            }
        }
    }

    // Natural-ish alphabetical sort by relative path
    image_paths.sort_by(|a, b| {
        a.to_string_lossy()
            .to_ascii_lowercase()
            .cmp(&b.to_string_lossy().to_ascii_lowercase())
    });

    let generation = state.gen_counter.fetch_add(1, Ordering::SeqCst);
    let origin = photo_scheme_origin();
    let mut stored_photos = Vec::with_capacity(image_paths.len());
    let mut items = Vec::with_capacity(image_paths.len());

    for (idx, full_path) in image_paths.into_iter().enumerate() {
        let meta = fs::metadata(&full_path).ok();
        let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
        let modified = meta
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);

        let rel_path = full_path
            .strip_prefix(&root)
            .unwrap_or(&full_path)
            .to_string_lossy()
            .replace('\\', "/");
        let file_name = full_path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| rel_path.clone());

        let has_raw_pair = match (full_path.parent(), full_path.file_stem()) {
            (Some(parent), Some(stem)) => raw_stems.contains(&(
                parent.to_path_buf(),
                stem.to_string_lossy().to_ascii_lowercase(),
            )),
            _ => false,
        };

        let ver = format!("{}_{}", modified, size);
        let thumb_url = format!("{}/thumb/{}/{}?v={}", origin, generation, idx, ver);
        let full_url = format!("{}/full/{}/{}?v={}", origin, generation, idx, ver);

        stored_photos.push(StoredPhoto {
            full_path: full_path.clone(),
            size,
            modified,
        });

        items.push(PhotoItem {
            id: idx,
            rel_path,
            file_name,
            full_path: full_path.to_string_lossy().to_string(),
            size,
            modified,
            thumb_url,
            full_url,
            has_raw_pair,
        });
    }

    {
        let mut reg = state.registry.write().unwrap();
        reg.generation = generation;
        reg.photos = stored_photos;
    }

    let mut session = load_session_from_disk(&state, &folder_path, include_subfolders);
    session.include_subfolders = include_subfolders;

    // Update recent list
    update_recent_folders(&state, &folder_path, items.len(), session.max_round);

    Ok(ScanResult {
        folder_path,
        photos: items,
        session,
    })
}

#[tauri::command]
fn save_session(state: State<'_, AppState>, mut session: SessionData) -> Result<(), String> {
    session.updated_at = now_millis();
    let dir = sessions_dir(&state);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    let path = session_file_path(&state, &session.folder_path);
    let json = serde_json::to_string_pretty(&session).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| e.to_string())?;

    let photo_count = state.registry.read().unwrap().photos.len();
    update_recent_folders(&state, &session.folder_path, photo_count, session.max_round);
    Ok(())
}

#[tauri::command]
fn get_recent_folders(state: State<'_, AppState>) -> Result<Vec<RecentFolder>, String> {
    let path = recent_file_path(&state);
    let recents: Vec<RecentFolder> = fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();

    // Filter out folders that no longer exist
    Ok(recents
        .into_iter()
        .filter(|r| Path::new(&r.folder_path).is_dir())
        .collect())
}

#[tauri::command]
fn get_photo_exif(full_path: String) -> Result<PhotoExifInfo, String> {
    let path = Path::new(&full_path);
    let orientation = read_exif_orientation(path);

    let (width, height) = match image::image_dimensions(path) {
        Ok((w, h)) => {
            if matches!(orientation, 5 | 6 | 7 | 8) {
                (Some(h), Some(w))
            } else {
                (Some(w), Some(h))
            }
        }
        Err(_) => (None, None),
    };

    let mut info = PhotoExifInfo {
        width,
        height,
        camera: None,
        lens: None,
        focal_length: None,
        aperture: None,
        shutter_speed: None,
        iso: None,
        date_taken: None,
    };

    if let Ok(file) = fs::File::open(path) {
        let mut reader = BufReader::new(&file);
        if let Ok(exif) = exif::Reader::new().read_from_container(&mut reader) {
            let get_str = |tag: exif::Tag| -> Option<String> {
                exif.get_field(tag, exif::In::PRIMARY)
                    .map(|f| f.display_value().with_unit(&exif).to_string())
                    .map(|s| s.trim().trim_matches('"').to_string())
                    .filter(|s| !s.is_empty())
            };

            info.camera = get_str(exif::Tag::Model);
            info.lens = get_str(exif::Tag::LensModel);
            info.focal_length = get_str(exif::Tag::FocalLength);
            info.aperture = get_str(exif::Tag::FNumber);
            info.shutter_speed = get_str(exif::Tag::ExposureTime);
            info.iso = get_str(exif::Tag::PhotographicSensitivity).map(|v| format!("ISO {}", v));
            info.date_taken = get_str(exif::Tag::DateTimeOriginal);
        }
    }

    Ok(info)
}

#[tauri::command]
fn export_round_photos(
    folder_path: String,
    target_dir: String,
    rel_paths: Vec<String>,
    include_raw_pairs: bool,
) -> Result<ExportResult, String> {
    let root = PathBuf::from(&folder_path);
    let dest = PathBuf::from(&target_dir);
    fs::create_dir_all(&dest).map_err(|e| format!("내보내기 폴더 생성 실패: {}", e))?;

    let mut copied_count = 0usize;
    let mut raw_copied_count = 0usize;
    let mut skipped_count = 0usize;
    let mut used_names: HashSet<String> = HashSet::new();

    for rel in rel_paths {
        let src = root.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR));
        if !src.exists() || !src.is_file() {
            skipped_count += 1;
            continue;
        }

        let file_name = src
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| "photo".to_string());

        let unique_name = make_unique_filename(&dest, &file_name, &mut used_names);
        let dst_file = dest.join(&unique_name);

        fs::copy(&src, &dst_file)
            .map_err(|e| format!("파일 복사 실패 ({}): {}", file_name, e))?;
        copied_count += 1;

        if include_raw_pairs {
            if let (Some(parent), Some(stem)) = (src.parent(), src.file_stem()) {
                let stem_lower = stem.to_string_lossy().to_ascii_lowercase();
                if let Ok(entries) = fs::read_dir(parent) {
                    for entry in entries.flatten() {
                        let p = entry.path();
                        if p.is_file() && is_raw_file(&p) {
                            if let Some(p_stem) = p.file_stem() {
                                if p_stem.to_string_lossy().to_ascii_lowercase() == stem_lower {
                                    let raw_name = p
                                        .file_name()
                                        .map(|n| n.to_string_lossy().to_string())
                                        .unwrap_or_default();
                                    let raw_unique =
                                        make_unique_filename(&dest, &raw_name, &mut used_names);
                                    if fs::copy(&p, dest.join(raw_unique)).is_ok() {
                                        raw_copied_count += 1;
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    Ok(ExportResult {
        target_dir,
        copied_count,
        raw_copied_count,
        skipped_count,
    })
}

fn make_unique_filename(dest: &Path, file_name: &str, used: &mut HashSet<String>) -> String {
    let lower = file_name.to_ascii_lowercase();
    if !used.contains(&lower) && !dest.join(file_name).exists() {
        used.insert(lower);
        return file_name.to_string();
    }

    let path = Path::new(file_name);
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| file_name.to_string());
    let ext = path
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy()))
        .unwrap_or_default();

    let mut counter = 2usize;
    loop {
        let candidate = format!("{}_{}{}", stem, counter, ext);
        let cand_lower = candidate.to_ascii_lowercase();
        if !used.contains(&cand_lower) && !dest.join(&candidate).exists() {
            used.insert(cand_lower);
            return candidate;
        }
        counter += 1;
    }
}

#[tauri::command]
fn reveal_in_explorer(path: String) -> Result<(), String> {
    let target = Path::new(&path);
    if !target.exists() {
        return Err("파일 또는 폴더가 존재하지 않습니다.".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        if target.is_dir() {
            std::process::Command::new("explorer")
                .arg(&path)
                .spawn()
                .map_err(|e| e.to_string())?;
        } else {
            std::process::Command::new("explorer")
                .arg(format!("/select,{}", path))
                .spawn()
                .map_err(|e| e.to_string())?;
        }
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg("-R")
            .arg(&path)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "linux")]
    {
        let open_path = if target.is_dir() {
            target.to_path_buf()
        } else {
            target.parent().unwrap_or(target).to_path_buf()
        };
        std::process::Command::new("xdg-open")
            .arg(open_path)
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    Ok(())
}

#[tauri::command]
fn clear_thumb_cache(state: State<'_, AppState>) -> Result<u64, String> {
    let dir = thumbs_dir(&state);
    if !dir.exists() {
        return Ok(0);
    }
    let mut removed = 0u64;
    if let Ok(entries) = fs::read_dir(&dir) {
        for entry in entries.flatten() {
            if fs::remove_file(entry.path()).is_ok() {
                removed += 1;
            }
        }
    }
    Ok(removed)
}

#[tauri::command]
fn save_selection_file(file_path: String, mut data: SavedSelectionFile) -> Result<(), String> {
    data.format = default_format();
    data.version = default_version();
    data.saved_at = now_millis();

    let path = PathBuf::from(&file_path);
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|e| format!("폴더 생성 실패: {}", e))?;
        }
    }

    let json = serde_json::to_string_pretty(&data).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| format!("셀렉 파일 저장 실패: {}", e))?;
    Ok(())
}

#[tauri::command]
fn load_selection_file(file_path: String) -> Result<LoadSelectionResult, String> {
    let content =
        fs::read_to_string(&file_path).map_err(|e| format!("셀렉 파일 읽기 실패: {}", e))?;
    let mut data: SavedSelectionFile = serde_json::from_str(&content)
        .map_err(|e| format!("올바른 셀렉 파일 형식이 아닙니다: {}", e))?;

    if data.active_round < 1 {
        data.active_round = 1;
    }
    let highest_in_sel = data.selections.values().copied().max().unwrap_or(1);
    if data.max_round < data.active_round {
        data.max_round = data.active_round;
    }
    if data.max_round < highest_in_sel {
        data.max_round = highest_in_sel;
    }

    let folder_exists = !data.folder_path.is_empty() && Path::new(&data.folder_path).is_dir();
    Ok(LoadSelectionResult {
        data,
        folder_exists,
    })
}

fn error_response(status: StatusCode, msg: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header("Content-Type", "text/plain; charset=utf-8")
        .header("Access-Control-Allow-Origin", "*")
        .body(msg.as_bytes().to_vec())
        .unwrap()
}

fn handle_photo_protocol(
    app: AppHandle,
    uri_path: String,
    responder: tauri::UriSchemeResponder,
) {
    tauri::async_runtime::spawn(async move {
        // Expected paths: /thumb/<gen>/<idx> or /full/<gen>/<idx>
        let segments: Vec<&str> = uri_path.trim_start_matches('/').split('/').collect();
        if segments.len() < 3 {
            responder.respond(error_response(StatusCode::BAD_REQUEST, "Invalid photo URI"));
            return;
        }

        let mode = segments[0];
        let Ok(req_gen) = segments[1].parse::<u64>() else {
            responder.respond(error_response(StatusCode::BAD_REQUEST, "Invalid generation"));
            return;
        };
        let Ok(idx) = segments[2].parse::<usize>() else {
            responder.respond(error_response(StatusCode::BAD_REQUEST, "Invalid photo id"));
            return;
        };

        let state = app.state::<AppState>();
        let photo_info: Option<(PathBuf, u64, u64)> = {
            let reg = state.registry.read().unwrap();
            if reg.generation == req_gen {
                reg.photos
                    .get(idx)
                    .map(|p| (p.full_path.clone(), p.size, p.modified))
            } else {
                None
            }
        };

        let Some((photo_path, size, modified)) = photo_info else {
            responder.respond(error_response(StatusCode::NOT_FOUND, "Photo not found"));
            return;
        };

        if mode == "full" {
            let result = tauri::async_runtime::spawn_blocking(move || {
                let mime = mime_for_path(&photo_path);
                let bytes = fs::read(&photo_path).map_err(|e| e.to_string())?;
                Ok::<(Vec<u8>, &'static str), String>((bytes, mime))
            })
            .await;

            match result {
                Ok(Ok((bytes, mime))) => {
                    let resp = Response::builder()
                        .status(StatusCode::OK)
                        .header("Content-Type", mime)
                        .header("Cache-Control", "public, max-age=31536000, immutable")
                        .header("Access-Control-Allow-Origin", "*")
                        .body(bytes)
                        .unwrap();
                    responder.respond(resp);
                }
                _ => responder.respond(error_response(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Failed to read photo",
                )),
            }
            return;
        }

        if mode == "thumb" {
            let sem = state.thumb_semaphore.clone();
            let cache_dir = thumbs_dir(&state);
            let Ok(_permit) = sem.acquire_owned().await else {
                responder.respond(error_response(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "Thumbnail worker unavailable",
                ));
                return;
            };

            let result = tauri::async_runtime::spawn_blocking(move || {
                generate_or_load_thumbnail(&cache_dir, &photo_path, size, modified)
            })
            .await;

            match result {
                Ok(Ok((bytes, mime))) => {
                    let resp = Response::builder()
                        .status(StatusCode::OK)
                        .header("Content-Type", mime)
                        .header("Cache-Control", "public, max-age=31536000, immutable")
                        .header("Access-Control-Allow-Origin", "*")
                        .body(bytes)
                        .unwrap();
                    responder.respond(resp);
                }
                _ => responder.respond(error_response(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Failed to build thumbnail",
                )),
            }
            return;
        }

        responder.respond(error_response(StatusCode::NOT_FOUND, "Unknown mode"));
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState::new())
        .setup(|app| {
            let state = app.state::<AppState>();
            let data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("photo-selector-data"));
            let cache_dir = app
                .path()
                .app_cache_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("photo-selector-cache"));

            let _ = fs::create_dir_all(&data_dir);
            let _ = fs::create_dir_all(&cache_dir);

            *state.data_dir.write().unwrap() = data_dir;
            *state.cache_dir.write().unwrap() = cache_dir;
            Ok(())
        })
        .register_asynchronous_uri_scheme_protocol("photo", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            let uri_path = request.uri().path().to_string();
            handle_photo_protocol(app, uri_path, responder);
        })
        .invoke_handler(tauri::generate_handler![
            scan_directory,
            save_session,
            get_recent_folders,
            get_photo_exif,
            export_round_photos,
            reveal_in_explorer,
            clear_thumb_cache,
            save_selection_file,
            load_selection_file
        ])
        .run(tauri::generate_context!())
        .expect("error while running Photo Selector");
}
