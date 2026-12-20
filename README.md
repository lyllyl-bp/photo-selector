# Photo Selector (Tauri Desktop App)

폴더에 있는 사진을 빠르게 탐색하고, 고배율로 확대·비교하며 **1차 → 2차 → 3차 → N차**까지 단계별로 추려낼 수 있는 사진 셀렉 전용 데스크톱 프로그램입니다.

## 주요 기능

- **고속 썸네일 그리드**: Rust 백엔드에서 멀티스레드로 EXIF 방향을 자동 보정한 썸네일을 생성·디스크 캐싱합니다.
- **고배율 확대 & 드래그 뷰어 (Lightbox)**:
  - 마우스 휠로 커서 기준 부드러운 확대/축소
  - 더블클릭 또는 `Z` 키로 100% 원본 크기 ↔ 화면 맞춤 토글
  - 확대 상태에서 마우스 드래그로 자유롭게 이동(Pan)
  - EXIF 촬영 정보(해상도, 카메라, 초점거리, 조리개, 셔터스피드, ISO) 자동 표시
  - 하단 필름스트립 및 인접 사진 백그라운드 프리로딩
- **2장 나란히 비교 모드 (`C`)**: 기준 사진을 왼쪽에 고정하고, 오른쪽 사진을 넘기며 동기화 확대·이동으로 정밀 비교
- **무제한 N차 셀렉 워크플로우**:
  - 1차 통과 목록을 만든 뒤 **`2차 선택으로 넘어가기`**를 누르면 1차 통과 사진만 대상으로 2차 선택 진행
  - 3차, 4차, …, N차까지 무제한 확장 가능
  - 언제든 이전 차수 탭으로 돌아가 수정 가능 + 실행 취소(`Ctrl+Z`) / 다시 실행(`Ctrl+Y`)
  - 폴더별 작업 상태 자동 저장 및 최근 폴더 목록 복원
- **선택 결과 내보내기**: 원하는 차수의 통과 사진만 지정 폴더로 복사(원본 유지), 짝꿍 RAW 파일(`.CR3`, `.ARW`, `.NEF`, `.DNG` 등) 동시 복사 및 파일명 목록 클립보드 복사 지원

## 단축키

| 단축키 | 동작 |
| --- | --- |
| `Space` / `P` | 현재 차수 통과 넣기 / 해제 |
| `Enter` / 더블클릭 | 크게 확대 보기 (라이트박스) |
| `←` `→` `↑` `↓` | 사진 이동 |
| `1` ~ `9` | 해당 차수 단계로 바로 이동 |
| `C` | 2장 나란히 비교 모드 전환 (확대 뷰어) |
| 마우스 휠 / `+` `-` | 확대 / 축소 |
| `Z` / 이미지 더블클릭 | 100% 확대 ↔ 화면 맞춤 토글 |
| `0` | 화면 맞춤 초기화 |
| `Ctrl+Z` / `Ctrl+Y` | 실행 취소 / 다시 실행 |
| `Ctrl+S` / `Ctrl+L` | N차 셀렉 결과 파일(`.json`) 저장 / 불러오기 |
| `Esc` | 확대 뷰어 또는 팝업 닫기 |

## 실행 및 빌드 방법

### Windows
1. 빌드된 실행 파일 실행:
   - `Photo Selector.bat` 더블클릭 (또는 `dist\PhotoSelector.exe` 실행 — 같은 폴더의 `WebView2Loader.dll`과 함께 보관)
2. 개발 모드 / 재빌드:
   ```powershell
   npm install
   npm run dev
   npm run build
   ```

### macOS
1. **GitHub Actions 자동 빌드 (맥 없이도 빌드 가능)**:
   - `main` 브랜치에 푸시하거나 GitHub 저장소의 **Actions → Build Photo Selector → Run workflow** 실행
   - 빌드 완료 후 `PhotoSelector-macOS-AppleSilicon` (M1~M4) 또는 `PhotoSelector-macOS-Intel` 아티팩트에서 `.dmg` 다운로드
   - `v1.0.0` 같은 태그를 푸시하면 GitHub Releases에 macOS/Windows 설치 파일이 자동 첨부됩니다.
2. **Mac에서 직접 빌드**:
   ```bash
   xcode-select --install
   npm install
   npx tauri build
   ```
   *(Apple 개발자 서명 없이 빌드한 앱을 처음 실행할 때 보안 경고가 뜨면 터미널에서 `xattr -cr "/Applications/Photo Selector.app"` 실행 후 열어주세요.)*
