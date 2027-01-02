# AGENTS.md — sonic-blog

## 목표
개인 프로젝트 쇼케이스(`Projects`)와 기술 기록(`Blog`)을 단일 정적 사이트(`Liquid Glass` UI)로 제공하는 GitHub Pages 포털.

## 구조
- `index.html` — 프로젝트 카드 목록, 테마/모션/정렬/섹션 제어, 아트워크 매핑(`artwork`)
- `blog.js`, `blog.css` — Markdown/frontmatter 파서, `#/blog` 및 `#/blog/<slug>` 해시 라우팅, 데모 iframe 샌드박스
- `liquid-glass.js`, `liquid-glass.css`, `liquid-glass-ui.js` — Liquid Glass 배경·굴절·렌즈 UI
- `assets/project-icons/` — 128×128 스쿼클 SVG 프로젝트 아이콘
- `posts/` — 게시글 폴더(`posts/<slug>/index.md`), 인덱스(`posts/index.json`), `file://` 미리보기 사본(`posts/posts.js`)
- `tools/build-posts.mjs` — `posts/index.json` 및 `posts/posts.js` 빌드 스크립트
- `.github/workflows/deploy.yml` — `main` 푸시 시 `node tools/build-posts.mjs` 실행 후 정적 자산만 `_site`로 배포

## 기술 스택
- Vanilla HTML5, CSS3, ES6+ JavaScript (외부 런타임 의존성 없음)
- Node.js 22 (`tools/build-posts.mjs`)

## 실행 · 빌드 · 검증
- 포스트 인덱스 재생성: `node tools/build-posts.mjs`
- 로컬 서버 미리보기: `python -m http.server 8000` 후 `http://localhost:8000`
- 문법 확인: `node -c blog.js`

## 주요 설계 결정
- **초기 섹션 결정 (`index.html`)**: 루트 URL 접속 시 직전 방문 섹션(`projects-portal-section`)을 `localStorage`에서 복원하지 않고, URL 해시가 `#/blog`로 시작할 때만 `blog`로 열고 기본 접속은 항상 `projects`로 시작함. (`mode`, `motion`, `category`, `sort` 설정은 계속 `localStorage` 유지)
- **게시물 정렬 (`tools/build-posts.mjs`, `blog.js`)**: 동일 날짜 포스트도 `posts/index.json` 순서를 보조 키로 유지해 최신 추가 글이 상단에 노출됨.
- **본문 이미지 확대 라이트박스 (`blog.js`, `blog.css`)**: 마크다운 본문 이미지 중 링크(`<a>`) 내부가 아닌 `.prose img`에 `post-zoomable`을 부여해 클릭·키보드(`Enter`/`Space`)로 Liquid Glass 오버레이 라이트박스(`#post-lightbox`, `z-index: 100`)를 연다. 커서 위치 기준 마우스 휠 연속 확대·축소(`Fit`–`400%`), 상단 버튼·이미지 클릭(`화면 맞춤` ↔ `원본 크기`/소형 이미지는 `200%`), 확대 시 마우스 드래그 이동(드래그 직후 오작동 `click` 차단), 키보드 줌 단축키(`+`/`=`/`-`/`0`), `alt` 캡션, 다중 이미지 카운터 및 이전/다음(`←`/`→`, `A`/`D` — 한영 입력기 대응 `event.code` 체크, 수정키 조합 제외) 이동을 지원하며, 라이트박스가 열려 있을 때 `Escape`는 `backToList()`보다 우선해 라이트박스만 닫는다. 좌우 이동 버튼은 밝은 차트 위 가독성을 위해 어두운 반투명 유리 배경을 사용한다.

## 현재 상태 및 검증 결과 (2027-01-02)
- `index.html`: `projects-portal-section`의 `localStorage` 저장·복원 제거 및 `location.hash` 기반 초기화 적용 완료 (`origin/main` 푸시 완료).
- `blog.js`, `blog.css`: 본문 이미지 확대 라이트박스(1안) + 마우스 휠 확대·축소 및 드래그 이동 구현 완료.
- `node -c blog.js` 및 로컬 HTTP 서버 + Edge 헤드리스 CDP 검증 완료 (`amperite-strata-glimmer-turbo-8models-benchmark`, 이미지 5장):
  - 기본 Fit(`822×669`, `원본 크기`) → 휠 확대 4단계(`154%`, `1948×1587`, `cursor: grab`, 커서 기준 스크롤 `477, 384`) 확인
  - 드래그(`-120, -80`) → `scrollLeft +120`, `scrollTop +80`, `is-dragging` 적용 및 드래그 후 클릭 오작동 차단(`isZoomed: true`, `hidden: false`) 확인
  - 최대 배율 상한(`400%`, `5056px` = `1264×4`) 및 휠 축소 시 `Fit`(`원본 크기`, inline 크기 초기화) 복귀 확인
  - 키보드 줌(`+` → `81%`, `-` → `65%`, `0` → `Fit`), `ArrowRight` → `2 / 5` 이동 시 줌 자동 초기화 확인
  - 첫 `Escape` → 라이트박스만 닫히고 `post` 뷰 유지, 두 번째 `Escape` → `list` 뷰(`#/blog`) 복귀
  - 휠 확대(`154%`) 스크린샷 육안 확인 완료
- 상태: `origin/main` 커밋 및 푸시 완료 (GitHub Pages 자동 배포 대상)
