(() => {
  "use strict";

  const invoke = (cmd, args = {}) => window.__TAURI__.core.invoke(cmd, args);
  const openDialog = (opts) => window.__TAURI__.dialog.open(opts);
  const saveDialog = (opts) => window.__TAURI__.dialog.save(opts);

  const ROUND_COLORS = [
    "#10b981", // 1차 Emerald
    "#38bdf8", // 2차 Sky
    "#a78bfa", // 3차 Violet
    "#f59e0b", // 4차 Amber
    "#f43f5e", // 5차 Rose
    "#ec4899", // 6차 Pink
    "#14b8a6", // 7차 Teal
  ];

  function roundColor(round) {
    return ROUND_COLORS[(Math.max(1, round) - 1) % ROUND_COLORS.length];
  }

  function formatBytes(bytes) {
    if (!bytes) return "0 B";
    const units = ["B", "KB", "MB", "GB"];
    let val = bytes;
    let i = 0;
    while (val >= 1024 && i < units.length - 1) {
      val /= 1024;
      i++;
    }
    return `${val.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
  }

  function joinPath(base, sub) {
    const sep = base.includes("\\") ? "\\" : "/";
    return base.replace(/[\\/]+$/, "") + sep + sub;
  }

  // Application State
  const state = {
    folderPath: "",
    includeSubfolders: true,
    photos: [],          // All scanned PhotoItem[]
    photoMap: new Map(), // relPath -> PhotoItem
    activeRound: 1,
    maxRound: 1,
    selections: {},      // relPath -> highest passed round (u32)
    filter: "all",       // "all" | "picked" | "unpicked"
    searchQuery: "",
    sortBy: "name-asc",
    thumbSize: 220,
    fitCover: false,
    autoAdvance: false,

    // View & Focus
    visiblePhotos: [],   // Currently filtered & sorted PhotoItem[]
    focusedRelPath: null,

    // Lightbox State
    lightboxOpen: false,
    lbIndex: 0,
    compareMode: false,
    comparePinRelPath: null,
    zoom: 1,
    panX: 0,
    panY: 0,
    isDragging: false,
    dragStartX: 0,
    dragStartY: 0,
    dragOriginX: 0,
    dragOriginY: 0,

    // Caches & History
    exifCache: new Map(),
    fullImageCache: new Map(), // url -> { img: HTMLImageElement, ready: boolean, promise: Promise }
    undoStack: [],
    redoStack: [],
    saveTimer: null,
    lastExportedDir: "",
  };

  // DOM References
  const $ = (id) => document.getElementById(id);

  const dom = {
    btnOpenFolder: $("btn-open-folder"),
    btnWelcomeOpen: $("btn-welcome-open"),
    btnWelcomeLoad: $("btn-welcome-load"),
    btnSaveProject: $("btn-save-project"),
    btnLoadProject: $("btn-load-project"),
    folderPill: $("folder-pill"),
    folderPathText: $("folder-path-text"),
    folderCountBadge: $("folder-count-badge"),
    chkSubfolders: $("chk-subfolders"),
    btnUndo: $("btn-undo"),
    btnRedo: $("btn-redo"),
    btnExport: $("btn-export"),
    btnHelp: $("btn-help"),

    pipelineBar: $("pipeline-bar"),
    roundTabs: $("round-tabs"),
    btnNextRound: $("btn-next-round"),
    btnNextRoundLabel: $("btn-next-round-label"),

    toolbar: $("toolbar"),
    filterSegmented: $("filter-segmented"),
    countAll: $("count-all"),
    countPicked: $("count-picked"),
    countUnpicked: $("count-unpicked"),
    inputSearch: $("input-search"),
    selectSort: $("select-sort"),
    btnFitMode: $("btn-fit-mode"),
    fitModeLabel: $("fit-mode-label"),
    sliderThumbSize: $("slider-thumb-size"),
    btnSelectAllVisible: $("btn-select-all-visible"),
    btnClearRound: $("btn-clear-round"),

    welcomeView: $("welcome-view"),
    recentSection: $("recent-section"),
    recentList: $("recent-list"),
    loadingOverlay: $("loading-overlay"),
    loadingText: $("loading-text"),
    emptyState: $("empty-state"),
    emptyStateTitle: $("empty-state-title"),
    emptyStateSub: $("empty-state-sub"),
    btnEmptyReset: $("btn-empty-reset"),
    gridScroll: $("grid-scroll"),
    photoGrid: $("photo-grid"),

    statusBar: $("status-bar"),
    statusRoundSummary: $("status-round-summary"),
    statusSelectionRatio: $("status-selection-ratio"),
    statusSaveIndicator: $("status-save-indicator"),

    // Lightbox
    lightbox: $("lightbox"),
    lbIndex: $("lb-index"),
    lbFilename: $("lb-filename"),
    lbRoundPill: $("lb-round-pill"),
    lbExif: $("lb-exif"),
    lbZoomOut: $("lb-zoom-out"),
    lbZoomFit: $("lb-zoom-fit"),
    lbZoom100: $("lb-zoom-100"),
    lbZoom200: $("lb-zoom-200"),
    lbZoomIn: $("lb-zoom-in"),
    lbZoomPct: $("lb-zoom-pct"),
    lbBtnCompare: $("lb-btn-compare"),
    chkAutoAdvance: $("chk-auto-advance"),
    lbBtnReveal: $("lb-btn-reveal"),
    lbBtnClose: $("lb-btn-close"),
    lbNavPrev: $("lb-nav-prev"),
    lbNavNext: $("lb-nav-next"),
    lbViewportPrimary: $("lb-viewport-primary"),
    lbPanPrimary: $("lb-pan-primary"),
    lbImgPrimary: $("lb-img-primary"),
    lbPrimaryOverlay: $("lb-primary-overlay"),
    lbViewportCompare: $("lb-viewport-compare"),
    lbPanCompare: $("lb-pan-compare"),
    lbImgCompare: $("lb-img-compare"),
    lbCompareFilename: $("lb-compare-filename"),
    lbComparePick: $("lb-compare-pick"),
    lbComparePin: $("lb-compare-pin"),
    lbFileMeta: $("lb-file-meta"),
    lbBtnPick: $("lb-btn-pick"),
    lbBtnPickText: $("lb-btn-pick-text"),
    lbBtnNextRound: $("lb-btn-next-round"),
    lbNextRoundText: $("lb-next-round-text"),
    lbFilmstrip: $("lb-filmstrip"),

    // Export Modal
    exportModal: $("export-modal"),
    exportClose: $("export-close"),
    exportRoundSelect: $("export-round-select"),
    exportTargetPath: $("export-target-path"),
    btnPickExportDir: $("btn-pick-export-dir"),
    exportRawWrap: $("export-raw-wrap"),
    chkExportRaw: $("chk-export-raw"),
    exportRawHint: $("export-raw-hint"),
    exportResultBox: $("export-result-box"),
    btnCopyFilenames: $("btn-copy-filenames"),
    btnExportOpenDir: $("btn-export-open-dir"),
    btnExportRun: $("btn-export-run"),

    // Help Modal
    helpModal: $("help-modal"),
    helpClose: $("help-close"),

    toastContainer: $("toast-container"),
  };

  // --- Toast Helper ---
  function showToast(message, type = "info", duration = 2600) {
    const el = document.createElement("div");
    el.className = `toast ${type === "success" ? "toast-success" : type === "error" ? "toast-error" : ""}`;
    el.textContent = message;
    dom.toastContainer.appendChild(el);
    setTimeout(() => {
      el.style.opacity = "0";
      el.style.transition = "opacity 0.2s ease";
      setTimeout(() => el.remove(), 220);
    }, duration);
  }

  // --- Round Data Helpers ---
  function getPhotoRound(relPath) {
    return state.selections[relPath] || 0;
  }

  function isCandidateForRound(photo, round) {
    return getPhotoRound(photo.relPath) >= round - 1;
  }

  function isPassedRound(photo, round) {
    return getPhotoRound(photo.relPath) >= round;
  }

  function countCandidates(round) {
    let n = 0;
    for (const p of state.photos) {
      if (getPhotoRound(p.relPath) >= round - 1) n++;
    }
    return n;
  }

  function countPassed(round) {
    let n = 0;
    for (const p of state.photos) {
      if (getPhotoRound(p.relPath) >= round) n++;
    }
    return n;
  }

  // --- Undo / Redo & Session Save ---
  function cloneSnapshot() {
    return {
      selections: { ...state.selections },
      activeRound: state.activeRound,
      maxRound: state.maxRound,
    };
  }

  function pushUndo() {
    state.undoStack.push(cloneSnapshot());
    if (state.undoStack.length > 60) state.undoStack.shift();
    state.redoStack.length = 0;
    updateUndoButtons();
  }

  function undo() {
    if (state.undoStack.length === 0) return;
    state.redoStack.push(cloneSnapshot());
    const snap = state.undoStack.pop();
    state.selections = snap.selections;
    state.activeRound = snap.activeRound;
    state.maxRound = snap.maxRound;
    updateUndoButtons();
    scheduleSave();
    renderAll();
    if (state.lightboxOpen) syncLightboxView(false);
    showToast("실행 취소했습니다");
  }

  function redo() {
    if (state.redoStack.length === 0) return;
    state.undoStack.push(cloneSnapshot());
    const snap = state.redoStack.pop();
    state.selections = snap.selections;
    state.activeRound = snap.activeRound;
    state.maxRound = snap.maxRound;
    updateUndoButtons();
    scheduleSave();
    renderAll();
    if (state.lightboxOpen) syncLightboxView(false);
    showToast("다시 실행했습니다");
  }

  function updateUndoButtons() {
    dom.btnUndo.disabled = state.undoStack.length === 0;
    dom.btnRedo.disabled = state.redoStack.length === 0;
  }

  function scheduleSave() {
    if (!state.folderPath) return;
    dom.statusSaveIndicator.textContent = "저장 중...";
    dom.statusSaveIndicator.style.color = "var(--accent-amber)";
    if (state.saveTimer) clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(async () => {
      try {
        await invoke("save_session", {
          session: {
            folderPath: state.folderPath,
            includeSubfolders: state.includeSubfolders,
            activeRound: state.activeRound,
            maxRound: state.maxRound,
            roundNames: {},
            selections: state.selections,
            updatedAt: Date.now(),
          },
        });
        dom.statusSaveIndicator.textContent = "자동 저장됨";
        dom.statusSaveIndicator.style.color = "var(--accent-emerald-bright)";
      } catch (err) {
        dom.statusSaveIndicator.textContent = "저장 오류";
        dom.statusSaveIndicator.style.color = "var(--accent-rose)";
        console.error("save_session failed:", err);
      }
    }, 280);
  }

  // --- Folder Open & Scan ---
  async function loadRecentFolders() {
    try {
      const recents = await invoke("get_recent_folders");
      if (!recents || recents.length === 0) {
        dom.recentSection.classList.add("hidden");
        return;
      }
      dom.recentSection.classList.remove("hidden");
      dom.recentList.innerHTML = "";
      for (const item of recents) {
        const btn = document.createElement("button");
        btn.className = "recent-item";
        btn.innerHTML = `
          <span class="recent-path" title="${escapeHtml(item.folderPath)}">${escapeHtml(item.folderPath)}</span>
          <span class="recent-meta">${item.photoCount}장 · ${item.maxRound}차 진행</span>
        `;
        btn.addEventListener("click", () => openFolderPath(item.folderPath));
        dom.recentList.appendChild(btn);
      }
    } catch (e) {
      console.error("Failed to load recents:", e);
    }
  }

  async function pickAndOpenFolder() {
    try {
      const selected = await openDialog({
        directory: true,
        multiple: false,
        title: "셀렉할 사진 폴더를 선택하세요",
      });
      if (selected && typeof selected === "string") {
        await openFolderPath(selected);
      }
    } catch (err) {
      showToast(`폴더 선택 오류: ${err}`, "error");
    }
  }

  async function openFolderPath(folderPath, overrideSubfolders = null) {
    const includeSub = overrideSubfolders !== null ? overrideSubfolders : state.includeSubfolders;
    dom.loadingOverlay.classList.remove("hidden");
    dom.loadingText.textContent = "사진 목록을 불러오는 중...";

    try {
      const res = await invoke("scan_directory", {
        folderPath,
        includeSubfolders: includeSub,
      });

      state.folderPath = res.folderPath;
      state.includeSubfolders = includeSub;
      dom.chkSubfolders.checked = includeSub;

      state.photos = res.photos || [];
      state.photoMap = new Map(state.photos.map((p) => [p.relPath, p]));

      state.activeRound = Math.max(1, res.session?.activeRound || 1);
      state.maxRound = Math.max(state.activeRound, res.session?.maxRound || 1);
      state.selections = res.session?.selections || {};
      state.filter = "all";
      state.searchQuery = "";
      dom.inputSearch.value = "";
      state.focusedRelPath = null;
      state.undoStack = [];
      state.redoStack = [];
      state.exifCache.clear();
      state.fullImageCache.clear();
      updateUndoButtons();

      if (state.lightboxOpen) closeLightbox();

      dom.welcomeView.classList.add("hidden");
      dom.folderPill.classList.remove("hidden");
      dom.folderPathText.textContent = state.folderPath;
      dom.folderCountBadge.textContent = `${state.photos.length}장`;
      dom.btnSaveProject.classList.remove("hidden");
      dom.btnExport.classList.remove("hidden");
      dom.pipelineBar.classList.remove("hidden");
      dom.toolbar.classList.remove("hidden");
      dom.statusBar.classList.remove("hidden");

      renderAll();

      if (state.photos.length === 0) {
        showToast("이 폴더에 지원하는 이미지 파일이 없습니다.", "error");
      } else {
        const picked1 = countPassed(1);
        if (picked1 > 0) {
          showToast(`${state.photos.length}장 불러옴 (이전 작업 복원: ${state.activeRound}차 진행 중)`, "success");
        } else {
          showToast(`${state.photos.length}장의 사진을 불러왔습니다`, "success");
        }
      }
    } catch (err) {
      showToast(`폴더 불러오기 실패: ${err}`, "error");
    } finally {
      dom.loadingOverlay.classList.add("hidden");
    }
  }

  function normKey(str) {
    return String(str || "").normalize("NFC").toLowerCase();
  }

  // --- Filtering & Sorting ---
  function computeVisiblePhotos() {
    const r = state.activeRound;
    const q = normKey(state.searchQuery.trim());

    const list = state.photos.filter((p) => {
      const pr = getPhotoRound(p.relPath);
      if (pr < r - 1) return false;
      if (state.filter === "picked" && pr < r) return false;
      if (state.filter === "unpicked" && pr >= r) return false;
      if (q && !normKey(p.fileName).includes(q) && !normKey(p.relPath).includes(q)) {
        return false;
      }
      return true;
    });

    list.sort((a, b) => {
      switch (state.sortBy) {
        case "name-desc": {
          const cmp = b.fileName.localeCompare(a.fileName, undefined, { numeric: true, sensitivity: "base" });
          return cmp !== 0 ? cmp : b.relPath.localeCompare(a.relPath, undefined, { numeric: true, sensitivity: "base" });
        }
        case "path-asc":
          return a.relPath.localeCompare(b.relPath, undefined, { numeric: true, sensitivity: "base" });
        case "date-desc":
          return b.modified - a.modified;
        case "date-asc":
          return a.modified - b.modified;
        case "size-desc":
          return b.size - a.size;
        case "round-desc": {
          const diff = getPhotoRound(b.relPath) - getPhotoRound(a.relPath);
          if (diff !== 0) return diff;
          return a.fileName.localeCompare(b.fileName, undefined, { numeric: true, sensitivity: "base" });
        }
        case "name-asc":
        default: {
          const cmp = a.fileName.localeCompare(b.fileName, undefined, { numeric: true, sensitivity: "base" });
          return cmp !== 0 ? cmp : a.relPath.localeCompare(b.relPath, undefined, { numeric: true, sensitivity: "base" });
        }
      }
    });

    state.visiblePhotos = list;
  }

  // --- Core Selection Mutations ---
  function togglePhotoPass(relPath, targetRound = state.activeRound) {
    const photo = state.photoMap.get(relPath);
    if (!photo) return false;

    pushUndo();
    const prev = getPhotoRound(relPath);
    let nowPassed = false;

    if (prev >= targetRound) {
      // Unpick from targetRound -> demote to targetRound - 1
      const nextVal = targetRound - 1;
      if (nextVal <= 0) {
        delete state.selections[relPath];
      } else {
        state.selections[relPath] = nextVal;
      }
      if (prev > targetRound) {
        showToast(`상위 차수(${prev}차)에서도 함께 해제되었습니다 (Ctrl+Z로 복원)`);
      }
      nowPassed = false;
    } else {
      state.selections[relPath] = targetRound;
      nowPassed = true;
    }

    scheduleSave();

    // Update UI smoothly without full grid rebuild if filter is "all" and sort isn't "round-desc"
    if (state.filter === "all" && state.sortBy !== "round-desc") {
      updatePipelineAndCounts();
      updateSingleCardDOM(relPath);
    } else {
      const oldIdx = state.visiblePhotos.findIndex((p) => p.relPath === relPath);
      renderAll();
      if (state.visiblePhotos.length > 0) {
        const clamped = Math.min(Math.max(0, oldIdx), state.visiblePhotos.length - 1);
        state.focusedRelPath = state.visiblePhotos[clamped].relPath;
        updateFocusDOM();
      }
    }

    if (state.lightboxOpen) {
      syncLightboxAfterToggle(relPath, nowPassed);
    }
    return nowPassed;
  }

  function switchRound(round) {
    if (round < 1 || round > state.maxRound) return;
    state.activeRound = round;
    state.filter = "all";
    state.focusedRelPath = null;
    if (state.lightboxOpen) {
      state.compareMode = false;
      state.comparePinRelPath = null;
    }
    scheduleSave();
    renderAll();
    if (state.lightboxOpen) {
      if (state.visiblePhotos.length === 0) {
        closeLightbox();
      } else {
        state.lbIndex = 0;
        syncLightboxView(true);
      }
    }
  }

  function goToNextRound() {
    const passed = countPassed(state.activeRound);
    if (passed === 0) {
      showToast(`${state.activeRound}차 통과 사진이 1장 이상 있어야 다음 차수로 넘어갈 수 있습니다.`, "error");
      return;
    }

    pushUndo();
    const prevRound = state.activeRound;
    state.activeRound = prevRound + 1;
    if (state.activeRound > state.maxRound) {
      state.maxRound = state.activeRound;
    }
    state.filter = "all";
    state.focusedRelPath = null;
    state.compareMode = false;
    state.comparePinRelPath = null;
    scheduleSave();
    renderAll();

    if (state.lightboxOpen) {
      state.lbIndex = 0;
      syncLightboxView(true);
    }

    showToast(`${prevRound}차 통과 ${passed}장으로 ${state.activeRound}차 선택을 시작합니다!`, "success");
  }

  function removeTrailingRound(round) {
    if (round <= 1 || round !== state.maxRound) return;
    if (countPassed(round) > 0) return;
    pushUndo();
    state.maxRound = round - 1;
    if (state.activeRound > state.maxRound) {
      state.activeRound = state.maxRound;
    }
    scheduleSave();
    renderAll();
    showToast(`${round}차 단계를 제거했습니다`);
  }

  function selectAllVisibleInCurrentRound() {
    if (state.visiblePhotos.length === 0) return;
    pushUndo();
    let changed = 0;
    for (const p of state.visiblePhotos) {
      if (getPhotoRound(p.relPath) < state.activeRound) {
        state.selections[p.relPath] = state.activeRound;
        changed++;
      }
    }
    if (changed === 0) {
      state.undoStack.pop();
      updateUndoButtons();
      showToast("표시된 사진이 모두 이미 통과 상태입니다");
      return;
    }
    scheduleSave();
    renderAll();
    showToast(`${changed}장을 ${state.activeRound}차 통과에 넣었습니다`, "success");
  }

  function clearCurrentRoundSelections() {
    const passed = countPassed(state.activeRound);
    if (passed === 0) {
      showToast(`${state.activeRound}차에 선택된 사진이 없습니다`);
      return;
    }
    const ok = window.confirm(
      `${state.activeRound}차 통과 목록(${passed}장)을 모두 해제할까요?\n(실행 취소 Ctrl+Z로 되돌릴 수 있습니다)`
    );
    if (!ok) return;

    pushUndo();
    const target = state.activeRound;
    const demoteTo = target - 1;
    for (const p of state.photos) {
      if (getPhotoRound(p.relPath) >= target) {
        if (demoteTo <= 0) {
          delete state.selections[p.relPath];
        } else {
          state.selections[p.relPath] = demoteTo;
        }
      }
    }
    scheduleSave();
    renderAll();
    showToast(`${target}차 선택을 초기화했습니다`);
  }

  // --- Rendering ---
  function renderAll() {
    computeVisiblePhotos();
    updatePipelineAndCounts();
    renderFilterButtons();
    renderGrid();
  }

  function updatePipelineAndCounts() {
    // Round Tabs
    dom.roundTabs.innerHTML = "";
    for (let r = 1; r <= state.maxRound; r++) {
      if (r > 1) {
        const arrow = document.createElement("span");
        arrow.className = "round-arrow";
        arrow.textContent = "→";
        dom.roundTabs.appendChild(arrow);
      }

      const cand = countCandidates(r);
      const pass = countPassed(r);
      const tab = document.createElement("button");
      tab.className = `round-tab ${r === state.activeRound ? "active" : ""}`;
      tab.style.setProperty("--round-color", roundColor(r));

      let removeHtml = "";
      if (r === state.maxRound && r > 1 && pass === 0) {
        removeHtml = `<span class="round-tab-remove" data-remove-round="${r}" title="빈 차수 삭제">✕</span>`;
      }

      tab.innerHTML = `
        <span class="rt-dot"></span>
        <span>${r}차 선택</span>
        <span class="rt-counts">${pass} / ${cand}</span>
        ${removeHtml}
      `;
      tab.addEventListener("click", (e) => {
        const rm = e.target.closest("[data-remove-round]");
        if (rm) {
          e.stopPropagation();
          removeTrailingRound(Number(rm.dataset.removeRound));
          return;
        }
        switchRound(r);
      });
      dom.roundTabs.appendChild(tab);
    }

    // Next Round CTA
    const activeCand = countCandidates(state.activeRound);
    const activePass = countPassed(state.activeRound);
    const nextR = state.activeRound + 1;
    dom.btnNextRound.disabled = activePass === 0;
    dom.btnNextRoundLabel.textContent =
      nextR <= state.maxRound
        ? `${nextR}차 선택 보기 (${activePass}장)`
        : `${nextR}차 선택으로 넘어가기 (${activePass}장)`;

    // Filter counts
    dom.countAll.textContent = String(activeCand);
    dom.countPicked.textContent = String(activePass);
    dom.countUnpicked.textContent = String(Math.max(0, activeCand - activePass));

    // Status bar
    const pct = activeCand > 0 ? Math.round((activePass / activeCand) * 100) : 0;
    dom.statusRoundSummary.textContent =
      state.activeRound === 1
        ? `1차 선택 진행 중 (전체 원본 대상)`
        : `${state.activeRound}차 선택 진행 중 (${state.activeRound - 1}차 통과 ${activeCand}장 대상)`;
    dom.statusSelectionRatio.textContent = `${activePass} / ${activeCand} 통과 (${pct}%)`;
  }

  function renderFilterButtons() {
    dom.filterSegmented.querySelectorAll(".seg-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.filter === state.filter);
    });
  }

  function renderGrid() {
    dom.photoGrid.style.setProperty("--thumb-size", `${state.thumbSize}px`);
    dom.photoGrid.classList.toggle("mode-cover", state.fitCover);

    if (state.visiblePhotos.length === 0) {
      dom.gridScroll.classList.add("hidden");
      dom.emptyState.classList.remove("hidden");

      const cand = countCandidates(state.activeRound);
      if (state.photos.length === 0) {
        dom.emptyStateTitle.textContent = "폴더에 이미지 파일이 없습니다.";
        dom.emptyStateSub.textContent = "하위 폴더 포함 옵션을 켜거나 다른 폴더를 열어보세요.";
        dom.btnEmptyReset.classList.add("hidden");
      } else if (cand === 0) {
        dom.emptyStateTitle.textContent = `${state.activeRound - 1}차 통과 목록이 비어 있습니다.`;
        dom.emptyStateSub.textContent = `이전 단계(${state.activeRound - 1}차 선택)에서 사진을 먼저 선택해 주세요.`;
        dom.btnEmptyReset.classList.add("hidden");
      } else {
        dom.emptyStateTitle.textContent = "현재 필터 조건에 맞는 사진이 없습니다.";
        dom.emptyStateSub.textContent = "필터를 '후보 전체'로 바꾸거나 검색어를 지워보세요.";
        dom.btnEmptyReset.classList.remove("hidden");
      }
      return;
    }

    dom.emptyState.classList.add("hidden");
    dom.gridScroll.classList.remove("hidden");

    // Ensure valid focus
    if (!state.focusedRelPath || !state.visiblePhotos.some((p) => p.relPath === state.focusedRelPath)) {
      state.focusedRelPath = state.visiblePhotos[0].relPath;
    }

    const frag = document.createDocumentFragment();
    for (let i = 0; i < state.visiblePhotos.length; i++) {
      const photo = state.visiblePhotos[i];
      const pr = getPhotoRound(photo.relPath);
      const picked = pr >= state.activeRound;
      const focused = photo.relPath === state.focusedRelPath;

      const card = document.createElement("div");
      card.className = `photo-card${picked ? " is-picked" : ""}${focused ? " is-focused" : ""}`;
      card.dataset.relPath = photo.relPath;
      card.dataset.index = String(i);

      const badgeHtml =
        pr > 0
          ? `<span class="round-badge" style="--badge-color:${roundColor(pr)}">${pr}차</span>`
          : "";
      const rawHtml = photo.hasRawPair ? `<span class="raw-badge">RAW</span>` : "";
      const slashIdx = photo.relPath.lastIndexOf("/");
      const subDirHtml =
        slashIdx > 0
          ? `<span class="card-subfolder-tag" title="${escapeHtml(photo.relPath.slice(0, slashIdx))}">${escapeHtml(photo.relPath.slice(0, slashIdx))}</span>`
          : "";

      card.innerHTML = `
        <div class="card-thumb-wrap">
          <img class="card-thumb-img" src="${photo.thumbUrl}" alt="${escapeHtml(photo.fileName)}" loading="lazy" decoding="async" />
          <div class="card-badges-left">${badgeHtml}${rawHtml}</div>
          ${subDirHtml}
          <button class="card-pick-btn" type="button" title="${state.activeRound}차 통과 토글 (Space)">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3">
              <polyline points="20 6 9 17 4 12" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </button>
          <button class="card-zoom-btn" type="button" title="크게 확대 보기 (Enter)">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
              <circle cx="11" cy="11" r="7" />
              <line x1="20" y1="20" x2="16.65" y2="16.65" stroke-linecap="round" />
              <line x1="11" y1="8" x2="11" y2="14" stroke-linecap="round" />
              <line x1="8" y1="11" x2="14" y2="11" stroke-linecap="round" />
            </svg>
          </button>
        </div>
        <div class="card-footer">
          <span class="card-name" title="${escapeHtml(photo.relPath)}">${escapeHtml(photo.fileName)}</span>
          <span class="card-size">${formatBytes(photo.size)}</span>
        </div>
      `;

      frag.appendChild(card);
    }

    dom.photoGrid.innerHTML = "";
    dom.photoGrid.appendChild(frag);
  }

  function updateSingleCardDOM(relPath) {
    const card = dom.photoGrid.querySelector(`.photo-card[data-rel-path="${CSS.escape(relPath)}"]`);
    if (!card) return;
    const pr = getPhotoRound(relPath);
    const picked = pr >= state.activeRound;
    card.classList.toggle("is-picked", picked);

    const badgesLeft = card.querySelector(".card-badges-left");
    if (badgesLeft) {
      const photo = state.photoMap.get(relPath);
      const badgeHtml =
        pr > 0
          ? `<span class="round-badge" style="--badge-color:${roundColor(pr)}">${pr}차</span>`
          : "";
      const rawHtml = photo && photo.hasRawPair ? `<span class="raw-badge">RAW</span>` : "";
      badgesLeft.innerHTML = `${badgeHtml}${rawHtml}`;
    }
  }

  function updateFocusDOM(scrollIntoView = false) {
    dom.photoGrid.querySelectorAll(".photo-card.is-focused").forEach((el) => {
      el.classList.remove("is-focused");
    });
    if (!state.focusedRelPath) return;
    const card = dom.photoGrid.querySelector(
      `.photo-card[data-rel-path="${CSS.escape(state.focusedRelPath)}"]`
    );
    if (card) {
      card.classList.add("is-focused");
      if (scrollIntoView) {
        card.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }
    }
  }

  function getGridColumnCount() {
    const cards = dom.photoGrid.children;
    if (cards.length < 2) return 1;
    const top0 = cards[0].offsetTop;
    let cols = 1;
    for (let i = 1; i < cards.length; i++) {
      if (cards[i].offsetTop === top0) cols++;
      else break;
    }
    return Math.max(1, cols);
  }

  function moveGridFocus(delta) {
    if (state.visiblePhotos.length === 0) return;
    let idx = state.visiblePhotos.findIndex((p) => p.relPath === state.focusedRelPath);
    if (idx < 0) idx = 0;
    const nextIdx = Math.max(0, Math.min(state.visiblePhotos.length - 1, idx + delta));
    state.focusedRelPath = state.visiblePhotos[nextIdx].relPath;
    updateFocusDOM(true);
  }

  // --- Enlarged Lightbox Viewer ---
  function openLightbox(index) {
    if (state.visiblePhotos.length === 0) return;
    state.lbIndex = Math.max(0, Math.min(state.visiblePhotos.length - 1, index));
    state.lightboxOpen = true;
    state.compareMode = false;
    state.comparePinRelPath = null;
    dom.lightbox.classList.remove("hidden");
    renderFilmstrip();
    syncLightboxView(true);
  }

  function closeLightbox() {
    state.lightboxOpen = false;
    state.compareMode = false;
    state.comparePinRelPath = null;
    dom.lightbox.classList.add("hidden");
    // Sync focus back to grid
    if (state.visiblePhotos[state.lbIndex]) {
      state.focusedRelPath = state.visiblePhotos[state.lbIndex].relPath;
      updateFocusDOM(true);
    }
  }

  function resetZoom() {
    state.zoom = 1;
    state.panX = 0;
    state.panY = 0;
    applyZoomTransform();
  }

  function getNative100Scale(imgEl) {
    if (!imgEl || !imgEl.naturalWidth || !imgEl.naturalHeight) return 2.2;
    const boxW = imgEl.clientWidth;
    const boxH = imgEl.clientHeight;
    if (!boxW || !boxH) return 2.2;
    const fitScale = Math.min(boxW / imgEl.naturalWidth, boxH / imgEl.naturalHeight);
    const fittedW = imgEl.naturalWidth * fitScale;
    if (!fittedW) return 2.2;
    const ratio = imgEl.naturalWidth / fittedW;
    return Math.max(1.25, Math.min(10, ratio));
  }

  function clampPan() {
    if (state.zoom <= 1) {
      state.panX = 0;
      state.panY = 0;
      return;
    }
    const rect = dom.lbViewportPrimary.getBoundingClientRect();
    const maxX = (rect.width * (state.zoom - 1)) / 2 + 120;
    const maxY = (rect.height * (state.zoom - 1)) / 2 + 120;
    state.panX = Math.max(-maxX, Math.min(maxX, state.panX));
    state.panY = Math.max(-maxY, Math.min(maxY, state.panY));
  }

  function applyZoomTransform() {
    clampPan();
    const tf = `translate3d(${state.panX}px, ${state.panY}px, 0) scale(${state.zoom})`;
    dom.lbPanPrimary.style.transform = tf;
    if (state.compareMode) {
      dom.lbPanCompare.style.transform = tf;
    }

    const zoomed = state.zoom > 1.01;
    dom.lbViewportPrimary.classList.toggle("is-zoomed", zoomed);
    dom.lbViewportCompare.classList.toggle("is-zoomed", zoomed);

    if (!zoomed) {
      dom.lbZoomPct.textContent = "맞춤";
    } else {
      const nativeScale = getNative100Scale(dom.lbImgPrimary);
      const realPct = Math.round((state.zoom / nativeScale) * 100);
      dom.lbZoomPct.textContent = `${Math.max(10, realPct)}%`;
    }
  }

  function zoomAtPoint(newZoom, clientX, clientY, viewportEl) {
    const clamped = Math.max(1, Math.min(10, newZoom));
    if (clamped <= 1.01) {
      resetZoom();
      return;
    }
    const rect = viewportEl.getBoundingClientRect();
    const cx = clientX - (rect.left + rect.width / 2);
    const cy = clientY - (rect.top + rect.height / 2);

    const scaleRatio = clamped / state.zoom;
    state.panX = cx - (cx - state.panX) * scaleRatio;
    state.panY = cy - (cy - state.panY) * scaleRatio;
    state.zoom = clamped;
    applyZoomTransform();
  }

  function setZoomRelative(factor) {
    const rect = dom.lbViewportPrimary.getBoundingClientRect();
    zoomAtPoint(state.zoom * factor, rect.left + rect.width / 2, rect.top + rect.height / 2, dom.lbViewportPrimary);
  }

  function setZoomNative(multiplier) {
    const scale = getNative100Scale(dom.lbImgPrimary) * multiplier;
    const rect = dom.lbViewportPrimary.getBoundingClientRect();
    zoomAtPoint(scale, rect.left + rect.width / 2, rect.top + rect.height / 2, dom.lbViewportPrimary);
  }

  function cacheFullImage(url) {
    const existing = state.fullImageCache.get(url);
    if (existing) {
      // Refresh LRU recency
      state.fullImageCache.delete(url);
      state.fullImageCache.set(url, existing);
      return existing;
    }

    const img = new Image();
    img.decoding = "async";
    const entry = { img, ready: false, promise: null };

    entry.promise = new Promise((resolve) => {
      const done = () => {
        entry.ready = true;
        resolve(entry);
      };
      img.onload = () => {
        if (typeof img.decode === "function") {
          img.decode().then(done).catch(done);
        } else {
          done();
        }
      };
      img.onerror = () => resolve(entry);
      img.src = url;
    });

    state.fullImageCache.set(url, entry);
    // Keep last 36 full-res images decoded in memory for instant back/forth switching
    while (state.fullImageCache.size > 36) {
      const oldestKey = state.fullImageCache.keys().next().value;
      state.fullImageCache.delete(oldestKey);
    }
    return entry;
  }

  function loadImageWithPlaceholder(imgEl, photo) {
    if (!photo) {
      imgEl.removeAttribute("src");
      delete imgEl.dataset.fullUrl;
      return;
    }
    const targetFull = photo.fullUrl;
    if (imgEl.dataset.fullUrl === targetFull && imgEl.src === targetFull && imgEl.complete) {
      return;
    }
    imgEl.dataset.fullUrl = targetFull;

    const entry = cacheFullImage(targetFull);
    if (entry.ready) {
      // Already decoded in LRU cache -> instant swap straight to crisp original!
      imgEl.src = targetFull;
      applyZoomTransform();
      return;
    }

    // Only fall back to same-size preview if full-res decode takes > 120ms (very large files)
    let settled = false;
    const fallbackTimer = setTimeout(() => {
      if (!settled && imgEl.dataset.fullUrl === targetFull) {
        imgEl.src = photo.thumbUrl;
      }
    }, 120);

    entry.promise.then(() => {
      settled = true;
      clearTimeout(fallbackTimer);
      if (imgEl.dataset.fullUrl === targetFull) {
        imgEl.src = targetFull;
        applyZoomTransform();
      }
    });
  }

  function preloadNeighbors(idx) {
    const offsets = [1, -1, 2, -2, 3];
    for (const off of offsets) {
      const p = state.visiblePhotos[idx + off];
      if (p) {
        cacheFullImage(p.fullUrl);
      }
    }
  }

  async function loadExifForLightbox(photo) {
    dom.lbExif.textContent = "";
    if (!photo) return;
    let info = state.exifCache.get(photo.fullPath);
    if (!info) {
      try {
        info = await invoke("get_photo_exif", { fullPath: photo.fullPath });
        state.exifCache.set(photo.fullPath, info);
      } catch {
        return;
      }
    }
    // Check we're still on the same photo
    const activePhoto = getActiveLightboxPhoto();
    if (!activePhoto || activePhoto.fullPath !== photo.fullPath) return;

    const parts = [];
    if (info.width && info.height) parts.push(`${info.width}×${info.height}`);
    if (info.camera) parts.push(info.camera);
    if (info.focalLength) parts.push(info.focalLength);
    if (info.aperture) parts.push(info.aperture);
    if (info.shutterSpeed) parts.push(info.shutterSpeed);
    if (info.iso) parts.push(info.iso);
    dom.lbExif.textContent = parts.join(" · ");
  }

  function getActiveLightboxPhoto() {
    return state.visiblePhotos[state.lbIndex] || null;
  }

  function syncLightboxView(shouldResetZoom = true) {
    if (!state.lightboxOpen) return;
    if (state.visiblePhotos.length === 0) {
      closeLightbox();
      return;
    }
    state.lbIndex = Math.max(0, Math.min(state.visiblePhotos.length - 1, state.lbIndex));
    const current = state.visiblePhotos[state.lbIndex];
    state.focusedRelPath = current.relPath;

    if (shouldResetZoom) resetZoom();

    // Update compare UI vs single UI
    dom.lbBtnCompare.classList.toggle("active", state.compareMode);
    if (state.compareMode && state.comparePinRelPath && state.photoMap.has(state.comparePinRelPath)) {
      const pinned = state.photoMap.get(state.comparePinRelPath);
      dom.lbViewportCompare.classList.remove("hidden");
      dom.lbPrimaryOverlay.classList.remove("hidden");
      dom.lbPrimaryOverlay.textContent = `기준: ${pinned.fileName}`;

      loadImageWithPlaceholder(dom.lbImgPrimary, pinned);
      loadImageWithPlaceholder(dom.lbImgCompare, current);

      dom.lbCompareFilename.textContent = `비교: ${current.fileName}`;
      const compPicked = getPhotoRound(current.relPath) >= state.activeRound;
      dom.lbComparePick.classList.toggle("is-picked", compPicked);
      dom.lbComparePick.textContent = compPicked ? `${state.activeRound}차 통과됨 ✓` : `${state.activeRound}차 통과`;
    } else {
      state.compareMode = false;
      dom.lbBtnCompare.classList.remove("active");
      dom.lbViewportCompare.classList.add("hidden");
      dom.lbPrimaryOverlay.classList.add("hidden");
      loadImageWithPlaceholder(dom.lbImgPrimary, current);
    }

    // Header info
    dom.lbIndex.textContent = `${state.lbIndex + 1} / ${state.visiblePhotos.length}`;
    dom.lbFilename.textContent = current.fileName;
    dom.lbFilename.title = current.fullPath;

    const pr = getPhotoRound(current.relPath);
    if (pr > 0) {
      dom.lbRoundPill.classList.remove("hidden");
      dom.lbRoundPill.textContent = `${pr}차 통과`;
      dom.lbRoundPill.style.borderColor = roundColor(pr);
      dom.lbRoundPill.style.color = roundColor(pr);
    } else {
      dom.lbRoundPill.classList.add("hidden");
    }

    // Meta line
    const slashPos = current.relPath.lastIndexOf("/");
    const folderNote = slashPos > 0 ? `${current.relPath.slice(0, slashPos)} · ` : "";
    const rawNote = current.hasRawPair ? " · RAW 짝꿍 있음" : "";
    dom.lbFileMeta.textContent = `${folderNote}${formatBytes(current.size)}${rawNote}`;

    // Pick Hero Button
    const picked = pr >= state.activeRound;
    dom.lbBtnPick.classList.toggle("is-picked", picked);
    dom.lbBtnPickText.textContent = picked
      ? `${state.activeRound}차 통과됨`
      : `${state.activeRound}차 통과에 넣기`;

    // Next Round Shortcut in Lightbox
    const passedCount = countPassed(state.activeRound);
    if (passedCount > 0) {
      dom.lbBtnNextRound.classList.remove("hidden");
      dom.lbNextRoundText.textContent = `${state.activeRound + 1}차 선택으로 (${passedCount}장) →`;
    } else {
      dom.lbBtnNextRound.classList.add("hidden");
    }

    // Nav arrows
    dom.lbNavPrev.disabled = state.lbIndex <= 0;
    dom.lbNavNext.disabled = state.lbIndex >= state.visiblePhotos.length - 1;

    updateFilmstripActive();
    preloadNeighbors(state.lbIndex);
    loadExifForLightbox(current);
  }

  function syncLightboxAfterToggle(relPath, nowPassed) {
    // Re-sync filmstrip dots and buttons
    if (state.filter !== "all") {
      renderFilmstrip();
      if (state.visiblePhotos.length === 0) {
        closeLightbox();
        return;
      }
      state.lbIndex = Math.min(state.lbIndex, state.visiblePhotos.length - 1);
      syncLightboxView(true);
      return;
    }

    // Update filmstrip dot in place
    const item = dom.lbFilmstrip.querySelector(`.film-item[data-rel-path="${CSS.escape(relPath)}"]`);
    if (item) {
      const picked = getPhotoRound(relPath) >= state.activeRound;
      item.classList.toggle("is-picked", picked);
      let dot = item.querySelector(".film-dot");
      if (picked && !dot) {
        dot = document.createElement("span");
        dot.className = "film-dot";
        item.appendChild(dot);
      } else if (!picked && dot) {
        dot.remove();
      }
    }

    if (nowPassed && state.autoAdvance && state.lbIndex < state.visiblePhotos.length - 1) {
      state.lbIndex++;
      syncLightboxView(true);
    } else {
      syncLightboxView(false);
    }
  }

  function toggleCompareMode() {
    if (!state.lightboxOpen) return;
    if (state.visiblePhotos.length < 2) {
      showToast("비교할 사진이 2장 이상 필요합니다", "error");
      return;
    }
    if (!state.compareMode) {
      const current = state.visiblePhotos[state.lbIndex];
      state.comparePinRelPath = current.relPath;
      state.compareMode = true;
      if (state.lbIndex < state.visiblePhotos.length - 1) {
        state.lbIndex++;
      } else if (state.lbIndex > 0) {
        state.lbIndex--;
      }
      syncLightboxView(true);
      showToast("비교 모드 ON — ← → 키로 오른쪽 사진을 넘기며 비교하세요");
    } else {
      state.compareMode = false;
      state.comparePinRelPath = null;
      syncLightboxView(true);
    }
  }

  function renderFilmstrip() {
    const frag = document.createDocumentFragment();
    for (let i = 0; i < state.visiblePhotos.length; i++) {
      const p = state.visiblePhotos[i];
      const picked = getPhotoRound(p.relPath) >= state.activeRound;
      const item = document.createElement("div");
      item.className = `film-item${i === state.lbIndex ? " is-active" : ""}${picked ? " is-picked" : ""}`;
      item.dataset.index = String(i);
      item.dataset.relPath = p.relPath;
      item.title = p.fileName;
      item.innerHTML = `
        <img src="${p.thumbUrl}" alt="" loading="lazy" decoding="async" />
        ${picked ? '<span class="film-dot"></span>' : ""}
      `;
      frag.appendChild(item);
    }
    dom.lbFilmstrip.innerHTML = "";
    dom.lbFilmstrip.appendChild(frag);
  }

  function updateFilmstripActive() {
    dom.lbFilmstrip.querySelectorAll(".film-item.is-active").forEach((el) => el.classList.remove("is-active"));
    const active = dom.lbFilmstrip.children[state.lbIndex];
    if (active) {
      active.classList.add("is-active");
      active.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
    }
  }

  // --- Save & Load N-Round Selection Project (.json) ---
  async function saveSelectionToFile() {
    if (!state.folderPath) {
      showToast("먼저 사진 폴더를 열어 주세요", "error");
      return;
    }

    try {
      const folderName = state.folderPath
        .replace(/[\\/]+$/, "")
        .split(/[\\/]/)
        .pop() || "photos";
      const defaultFile = joinPath(
        state.folderPath,
        `${folderName}_select_${state.maxRound}차.json`
      );

      const filePath = await saveDialog({
        title: "N차 셀렉 결과 저장",
        defaultPath: defaultFile,
        filters: [{ name: "Photo Selector 셀렉 파일", extensions: ["json"] }],
      });
      if (!filePath) return;

      const roundCounts = {};
      for (let r = 1; r <= state.maxRound; r++) {
        roundCounts[String(r)] = countPassed(r);
      }

      await invoke("save_selection_file", {
        filePath,
        data: {
          format: "photo-selector-project",
          version: 1,
          savedAt: Date.now(),
          folderPath: state.folderPath,
          includeSubfolders: state.includeSubfolders,
          activeRound: state.activeRound,
          maxRound: state.maxRound,
          roundNames: {},
          selections: state.selections,
          roundCounts,
        },
      });

      const passed1 = countPassed(1);
      showToast(
        `셀렉 결과 저장 완료 (${state.maxRound}차까지 · 1차 통과 ${passed1}장)`,
        "success",
        3200
      );
    } catch (err) {
      showToast(`셀렉 저장 실패: ${err}`, "error");
    }
  }

  async function loadSelectionFromFile() {
    try {
      const filePath = await openDialog({
        title: "저장된 셀렉 결과(.json) 불러오기",
        multiple: false,
        filters: [{ name: "Photo Selector 셀렉 파일", extensions: ["json"] }],
      });
      if (!filePath || typeof filePath !== "string") return;

      const res = await invoke("load_selection_file", { filePath });
      const data = res.data;
      const savedFolder = (data.folderPath || "").trim();
      const savedSubfolders = data.includeSubfolders !== undefined ? Boolean(data.includeSubfolders) : true;

      const sameFolder =
        state.folderPath &&
        savedFolder &&
        state.folderPath.toLowerCase() === savedFolder.toLowerCase();

      if (!state.folderPath) {
        if (res.folderExists && savedFolder) {
          await openFolderPath(savedFolder, savedSubfolders);
        } else {
          showToast("저장된 원본 폴더 경로를 찾을 수 없어 사진 폴더를 선택합니다", "info", 3500);
          const pickedDir = await openDialog({
            directory: true,
            multiple: false,
            title: "셀렉 결과를 적용할 사진 폴더를 선택하세요",
          });
          if (!pickedDir || typeof pickedDir !== "string") return;
          await openFolderPath(pickedDir, savedSubfolders);
        }
      } else if (!sameFolder && res.folderExists && savedFolder) {
        const switchFolder = window.confirm(
          `저장된 파일의 원래 폴더로 이동해 불러올까요?\n\n원래 폴더: ${savedFolder}\n\n[확인] 원래 폴더 열기  /  [취소] 현재 폴더에 적용`
        );
        if (switchFolder) {
          await openFolderPath(savedFolder, savedSubfolders);
        }
      }

      if (!state.folderPath || state.photos.length === 0) {
        showToast("적용할 사진이 없습니다", "error");
        return;
      }

      // Build filename fallback index (NFC-normalized for Windows <-> macOS Korean filenames)
      const byFileName = new Map();
      const dupNames = new Set();
      for (const p of state.photos) {
        const key = normKey(p.fileName);
        if (byFileName.has(key)) {
          dupNames.add(key);
        } else {
          byFileName.set(key, p.relPath);
        }
      }

      // Build case-insensitive & NFC-normalized relPath index
      const byRelNorm = new Map();
      for (const p of state.photos) {
        byRelNorm.set(normKey(p.relPath), p.relPath);
      }

      const rawSelections = data.selections || {};
      const nextSelections = {};
      let matchedCount = 0;
      let unmatchedCount = 0;
      let highestRound = 1;

      for (const [rawKey, rawVal] of Object.entries(rawSelections)) {
        const roundVal = Math.max(0, Math.floor(Number(rawVal) || 0));
        if (roundVal <= 0) continue;

        const normRel = rawKey.replace(/\\/g, "/");
        const normRelKey = normKey(normRel);
        let targetRel = null;

        if (state.photoMap.has(normRel)) {
          targetRel = normRel;
        } else if (byRelNorm.has(normRelKey)) {
          targetRel = byRelNorm.get(normRelKey);
        } else {
          const fname = normKey(normRel.split("/").pop());
          if (byFileName.has(fname) && !dupNames.has(fname)) {
            targetRel = byFileName.get(fname);
          }
        }

        if (targetRel) {
          nextSelections[targetRel] = roundVal;
          matchedCount++;
          if (roundVal > highestRound) highestRound = roundVal;
        } else {
          unmatchedCount++;
        }
      }

      pushUndo();
      state.selections = nextSelections;
      state.maxRound = Math.max(1, Number(data.maxRound) || 1, highestRound);
      state.activeRound = Math.max(1, Math.min(state.maxRound, Number(data.activeRound) || 1));
      state.filter = "all";
      state.focusedRelPath = null;
      if (state.lightboxOpen) closeLightbox();

      scheduleSave();
      renderAll();

      const missNote = unmatchedCount > 0 ? ` (미일치 ${unmatchedCount}장 제외)` : "";
      showToast(
        `셀렉 불러오기 완료! ${state.maxRound}차까지 ${matchedCount}장 복원${missNote}`,
        "success",
        3600
      );
    } catch (err) {
      showToast(`셀렉 불러오기 실패: ${err}`, "error");
    }
  }

  // --- Export Modal ---
  function openExportModal() {
    if (!state.folderPath) return;

    dom.exportRoundSelect.innerHTML = "";
    let defaultRound = state.activeRound;
    // Prefer highest round with at least 1 picked photo
    for (let r = state.maxRound; r >= 1; r--) {
      if (countPassed(r) > 0) {
        defaultRound = r;
        break;
      }
    }

    for (let r = 1; r <= state.maxRound; r++) {
      const c = countPassed(r);
      const opt = document.createElement("option");
      opt.value = String(r);
      opt.textContent = `${r}차 통과 목록 (${c}장)`;
      if (r === defaultRound) opt.selected = true;
      dom.exportRoundSelect.appendChild(opt);
    }

    updateExportDetails();
    dom.exportResultBox.classList.add("hidden");
    dom.btnExportOpenDir.classList.add("hidden");
    dom.exportModal.classList.remove("hidden");
  }

  function getSelectedPhotosForRound(round) {
    return state.photos.filter((p) => getPhotoRound(p.relPath) >= round);
  }

  function updateExportDetails() {
    const r = Number(dom.exportRoundSelect.value || 1);
    const list = getSelectedPhotosForRound(r);
    dom.exportTargetPath.value = joinPath(state.folderPath, `selected_round_${r}`);

    const rawCount = list.filter((p) => p.hasRawPair).length;
    dom.exportRawHint.textContent =
      rawCount > 0
        ? `선택된 사진 중 ${rawCount}장에 짝꿍 RAW 파일이 감지되었습니다`
        : "감지된 짝꿍 RAW 파일이 없습니다 (.CR3, .ARW, .NEF, .DNG 등)";
    dom.btnExportRun.disabled = list.length === 0;
  }

  async function runExport() {
    const r = Number(dom.exportRoundSelect.value || 1);
    const list = getSelectedPhotosForRound(r);
    const targetDir = dom.exportTargetPath.value.trim();

    if (list.length === 0) {
      showToast("내보낼 사진이 없습니다", "error");
      return;
    }
    if (!targetDir) {
      showToast("저장할 폴더 경로를 지정해 주세요", "error");
      return;
    }

    dom.btnExportRun.disabled = true;
    dom.btnExportRun.textContent = "복사 중...";

    try {
      const res = await invoke("export_round_photos", {
        folderPath: state.folderPath,
        targetDir,
        relPaths: list.map((p) => p.relPath),
        includeRawPairs: dom.chkExportRaw.checked,
      });

      state.lastExportedDir = res.targetDir;
      const rawMsg = res.rawCopiedCount > 0 ? ` + RAW ${res.rawCopiedCount}장` : "";
      dom.exportResultBox.textContent = `복사 완료! 사진 ${res.copiedCount}장${rawMsg}을 저장했습니다.`;
      dom.exportResultBox.classList.remove("hidden");
      dom.btnExportOpenDir.classList.remove("hidden");
      showToast(`${res.copiedCount}장 내보내기 완료!`, "success");
    } catch (err) {
      showToast(`내보내기 실패: ${err}`, "error");
    } finally {
      dom.btnExportRun.disabled = false;
      dom.btnExportRun.textContent = "선택 사진 복사 시작";
    }
  }

  async function copyExportFilenames() {
    const r = Number(dom.exportRoundSelect.value || 1);
    const list = getSelectedPhotosForRound(r);
    if (list.length === 0) {
      showToast("복사할 파일명이 없습니다", "error");
      return;
    }
    const text = list.map((p) => p.fileName).join("\n");
    try {
      await navigator.clipboard.writeText(text);
      showToast(`${r}차 통과 파일명 ${list.length}개를 클립보드에 복사했습니다`, "success");
    } catch {
      showToast("클립보드 복사에 실패했습니다", "error");
    }
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // --- Event Bindings ---
  function bindEvents() {
    // Open folder & Save/Load project buttons
    dom.btnOpenFolder.addEventListener("click", pickAndOpenFolder);
    dom.btnWelcomeOpen.addEventListener("click", pickAndOpenFolder);
    dom.btnWelcomeLoad.addEventListener("click", loadSelectionFromFile);
    dom.btnSaveProject.addEventListener("click", saveSelectionToFile);
    dom.btnLoadProject.addEventListener("click", loadSelectionFromFile);

    dom.folderPill.addEventListener("click", () => {
      if (state.folderPath) {
        invoke("reveal_in_explorer", { path: state.folderPath }).catch(() => {});
      }
    });

    dom.chkSubfolders.addEventListener("change", () => {
      state.includeSubfolders = dom.chkSubfolders.checked;
      if (state.folderPath) {
        openFolderPath(state.folderPath, state.includeSubfolders);
      }
    });

    dom.btnUndo.addEventListener("click", undo);
    dom.btnRedo.addEventListener("click", redo);
    dom.btnExport.addEventListener("click", openExportModal);
    dom.btnNextRound.addEventListener("click", goToNextRound);

    // Filter tabs
    dom.filterSegmented.addEventListener("click", (e) => {
      const btn = e.target.closest(".seg-btn");
      if (!btn) return;
      state.filter = btn.dataset.filter;
      renderAll();
    });

    // Search & Sort
    dom.inputSearch.addEventListener("input", () => {
      state.searchQuery = dom.inputSearch.value;
      renderAll();
    });
    dom.selectSort.addEventListener("change", () => {
      state.sortBy = dom.selectSort.value;
      renderAll();
    });

    dom.btnFitMode.addEventListener("click", () => {
      state.fitCover = !state.fitCover;
      dom.fitModeLabel.textContent = state.fitCover ? "꽉 채우기" : "비율 맞춤";
      dom.photoGrid.classList.toggle("mode-cover", state.fitCover);
    });

    dom.sliderThumbSize.addEventListener("input", () => {
      state.thumbSize = Number(dom.sliderThumbSize.value);
      dom.photoGrid.style.setProperty("--thumb-size", `${state.thumbSize}px`);
    });

    dom.btnSelectAllVisible.addEventListener("click", selectAllVisibleInCurrentRound);
    dom.btnClearRound.addEventListener("click", clearCurrentRoundSelections);

    dom.btnEmptyReset.addEventListener("click", () => {
      state.filter = "all";
      state.searchQuery = "";
      dom.inputSearch.value = "";
      renderAll();
    });

    // Photo Grid Delegation
    dom.photoGrid.addEventListener("click", (e) => {
      const card = e.target.closest(".photo-card");
      if (!card) return;
      const relPath = card.dataset.relPath;
      const idx = Number(card.dataset.index);

      if (e.target.closest(".card-pick-btn")) {
        e.stopPropagation();
        state.focusedRelPath = relPath;
        updateFocusDOM(false);
        togglePhotoPass(relPath);
        return;
      }

      if (e.target.closest(".card-zoom-btn")) {
        e.stopPropagation();
        openLightbox(idx);
        return;
      }

      state.focusedRelPath = relPath;
      updateFocusDOM(false);
    });

    dom.photoGrid.addEventListener("dblclick", (e) => {
      if (e.target.closest(".card-pick-btn")) return;
      const card = e.target.closest(".photo-card");
      if (!card) return;
      openLightbox(Number(card.dataset.index));
    });

    // Lightbox Controls
    dom.lbBtnClose.addEventListener("click", closeLightbox);
    dom.lbNavPrev.addEventListener("click", () => {
      if (state.lbIndex > 0) {
        state.lbIndex--;
        syncLightboxView(true);
      }
    });
    dom.lbNavNext.addEventListener("click", () => {
      if (state.lbIndex < state.visiblePhotos.length - 1) {
        state.lbIndex++;
        syncLightboxView(true);
      }
    });

    dom.lbBtnPick.addEventListener("click", () => {
      const cur = getActiveLightboxPhoto();
      if (cur) togglePhotoPass(cur.relPath);
    });

    dom.lbBtnNextRound.addEventListener("click", goToNextRound);
    dom.lbBtnCompare.addEventListener("click", toggleCompareMode);

    dom.lbComparePick.addEventListener("click", () => {
      const cur = getActiveLightboxPhoto();
      if (cur) togglePhotoPass(cur.relPath);
    });
    dom.lbComparePin.addEventListener("click", () => {
      const cur = getActiveLightboxPhoto();
      if (!cur) return;
      state.comparePinRelPath = cur.relPath;
      syncLightboxView(false);
      showToast(`기준 사진을 ${cur.fileName}으로 변경했습니다`);
    });

    dom.chkAutoAdvance.addEventListener("change", () => {
      state.autoAdvance = dom.chkAutoAdvance.checked;
    });

    dom.lbBtnReveal.addEventListener("click", () => {
      const cur = getActiveLightboxPhoto();
      if (cur) invoke("reveal_in_explorer", { path: cur.fullPath }).catch(() => {});
    });

    dom.lbZoomIn.addEventListener("click", () => setZoomRelative(1.35));
    dom.lbZoomOut.addEventListener("click", () => setZoomRelative(1 / 1.35));
    dom.lbZoomFit.addEventListener("click", resetZoom);
    dom.lbZoom100.addEventListener("click", () => setZoomNative(1));
    dom.lbZoom200.addEventListener("click", () => setZoomNative(2));

    // Filmstrip Click
    dom.lbFilmstrip.addEventListener("click", (e) => {
      const item = e.target.closest(".film-item");
      if (!item) return;
      state.lbIndex = Number(item.dataset.index);
      syncLightboxView(true);
    });

    // Zoom & Pan Mouse Handlers for Both Lightbox Viewports
    for (const vp of [dom.lbViewportPrimary, dom.lbViewportCompare]) {
      vp.addEventListener(
        "wheel",
        (e) => {
          if (!state.lightboxOpen) return;
          e.preventDefault();
          const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
          zoomAtPoint(state.zoom * factor, e.clientX, e.clientY, vp);
        },
        { passive: false }
      );

      vp.addEventListener("dblclick", (e) => {
        if (e.target.closest(".lb-compare-bar")) return;
        if (state.zoom > 1.05) {
          resetZoom();
        } else {
          const nativeScale = getNative100Scale(dom.lbImgPrimary);
          zoomAtPoint(Math.max(2.2, nativeScale), e.clientX, e.clientY, vp);
        }
      });

      vp.addEventListener("mousedown", (e) => {
        if (e.button !== 0 || state.zoom <= 1.01) return;
        if (e.target.closest(".lb-compare-bar")) return;
        state.isDragging = true;
        state.dragStartX = e.clientX;
        state.dragStartY = e.clientY;
        state.dragOriginX = state.panX;
        state.dragOriginY = state.panY;
        dom.lbViewportPrimary.classList.add("is-dragging");
        dom.lbViewportCompare.classList.add("is-dragging");
      });
    }

    window.addEventListener("mousemove", (e) => {
      if (!state.isDragging) return;
      state.panX = state.dragOriginX + (e.clientX - state.dragStartX);
      state.panY = state.dragOriginY + (e.clientY - state.dragStartY);
      applyZoomTransform();
    });

    window.addEventListener("mouseup", () => {
      if (!state.isDragging) return;
      state.isDragging = false;
      dom.lbViewportPrimary.classList.remove("is-dragging");
      dom.lbViewportCompare.classList.remove("is-dragging");
    });

    // Export Modal Events
    dom.exportClose.addEventListener("click", () => dom.exportModal.classList.add("hidden"));
    dom.exportModal.addEventListener("click", (e) => {
      if (e.target === dom.exportModal) dom.exportModal.classList.add("hidden");
    });
    dom.exportRoundSelect.addEventListener("change", updateExportDetails);
    dom.btnPickExportDir.addEventListener("click", async () => {
      try {
        const dir = await openDialog({
          directory: true,
          multiple: false,
          title: "사진을 복사해 저장할 폴더 선택",
        });
        if (dir && typeof dir === "string") {
          dom.exportTargetPath.value = dir;
        }
      } catch (err) {
        showToast(`폴더 선택 오류: ${err}`, "error");
      }
    });
    dom.btnExportRun.addEventListener("click", runExport);
    dom.btnCopyFilenames.addEventListener("click", copyExportFilenames);
    dom.btnExportOpenDir.addEventListener("click", () => {
      if (state.lastExportedDir) {
        invoke("reveal_in_explorer", { path: state.lastExportedDir }).catch(() => {});
      }
    });

    // Help Modal Events
    dom.btnHelp.addEventListener("click", () => dom.helpModal.classList.remove("hidden"));
    dom.helpClose.addEventListener("click", () => dom.helpModal.classList.add("hidden"));
    dom.helpModal.addEventListener("click", (e) => {
      if (e.target === dom.helpModal) dom.helpModal.classList.add("hidden");
    });

    // Global Keyboard Shortcuts
    window.addEventListener("keydown", (e) => {
      const tag = document.activeElement?.tagName;
      const isTyping = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

      // Undo / Redo always active unless typing in text input
      if ((e.ctrlKey || e.metaKey) && !isTyping) {
        if (e.key.toLowerCase() === "z") {
          e.preventDefault();
          if (e.shiftKey) redo();
          else undo();
          return;
        }
        if (e.key.toLowerCase() === "y") {
          e.preventDefault();
          redo();
          return;
        }
        if (e.key.toLowerCase() === "o") {
          e.preventDefault();
          pickAndOpenFolder();
          return;
        }
        if (e.key.toLowerCase() === "s") {
          e.preventDefault();
          saveSelectionToFile();
          return;
        }
        if (e.key.toLowerCase() === "l") {
          e.preventDefault();
          loadSelectionFromFile();
          return;
        }
      }

      if (e.key === "Escape") {
        if (!dom.exportModal.classList.contains("hidden")) {
          dom.exportModal.classList.add("hidden");
          return;
        }
        if (!dom.helpModal.classList.contains("hidden")) {
          dom.helpModal.classList.add("hidden");
          return;
        }
        if (state.lightboxOpen) {
          closeLightbox();
          return;
        }
      }

      if (isTyping) return;
      if (!dom.exportModal.classList.contains("hidden") || !dom.helpModal.classList.contains("hidden")) {
        return;
      }

      if (e.key === "?" || (e.shiftKey && e.key === "/")) {
        dom.helpModal.classList.toggle("hidden");
        return;
      }

      if (!state.folderPath) return;

      // Number keys 1..9 switch rounds directly
      if (!e.ctrlKey && !e.altKey && !e.metaKey && /^[1-9]$/.test(e.key)) {
        const r = Number(e.key);
        if (r <= state.maxRound) {
          e.preventDefault();
          switchRound(r);
          return;
        }
      }

      // Lightbox Mode Shortcuts
      if (state.lightboxOpen) {
        switch (e.key) {
          case "ArrowLeft":
            e.preventDefault();
            if (state.lbIndex > 0) {
              state.lbIndex--;
              syncLightboxView(true);
            }
            break;
          case "ArrowRight":
            e.preventDefault();
            if (state.lbIndex < state.visiblePhotos.length - 1) {
              state.lbIndex++;
              syncLightboxView(true);
            }
            break;
          case " ":
          case "p":
          case "P": {
            e.preventDefault();
            const cur = getActiveLightboxPhoto();
            if (cur) togglePhotoPass(cur.relPath);
            break;
          }
          case "c":
          case "C":
            e.preventDefault();
            toggleCompareMode();
            break;
          case "+":
          case "=":
            e.preventDefault();
            setZoomRelative(1.3);
            break;
          case "-":
          case "_":
            e.preventDefault();
            setZoomRelative(1 / 1.3);
            break;
          case "0":
            e.preventDefault();
            resetZoom();
            break;
          case "z":
          case "Z":
            e.preventDefault();
            if (state.zoom > 1.05) resetZoom();
            else setZoomNative(1);
            break;
        }
        return;
      }

      // Grid Mode Shortcuts
      switch (e.key) {
        case "ArrowLeft":
          e.preventDefault();
          moveGridFocus(-1);
          break;
        case "ArrowRight":
          e.preventDefault();
          moveGridFocus(1);
          break;
        case "ArrowUp":
          e.preventDefault();
          moveGridFocus(-getGridColumnCount());
          break;
        case "ArrowDown":
          e.preventDefault();
          moveGridFocus(getGridColumnCount());
          break;
        case " ":
        case "p":
        case "P":
          e.preventDefault();
          if (state.focusedRelPath) {
            togglePhotoPass(state.focusedRelPath);
          }
          break;
        case "Enter":
        case "f":
        case "F": {
          e.preventDefault();
          const idx = state.visiblePhotos.findIndex((p) => p.relPath === state.focusedRelPath);
          openLightbox(idx >= 0 ? idx : 0);
          break;
        }
      }
    });
  }

  // Init
  bindEvents();
  loadRecentFolders();
})();
