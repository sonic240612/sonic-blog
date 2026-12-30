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

## 현재 상태 및 검증 결과 (2026-12-31)
- `index.html`에서 `projects-portal-section`의 `localStorage` 저장·복원을 제거하고 `location.hash` 기반 초기화로 변경 완료.
- 로컬 HTTP 서버 + Edge 헤드리스 DOM 검증 완료:
  - `/index.html` → `#projects-view` 표시 (`#blog-view`, `#post-view` 숨김)
  - `/index.html#/blog` → `#blog-view` 표시 (`#projects-view`, `#post-view` 숨김)
  - `/index.html#/blog/writing-guide` → `#post-view` 표시 (`기록 작성 가이드`)
- 상태: `origin/main` 커밋 및 푸시 완료 (GitHub Pages 자동 배포 대상)
