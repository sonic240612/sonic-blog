---
title: 로컬 LLM 에이전트가 띄운 헤드리스 Chrome 때문에 추론 속도가 급락한 원인과 해결 (pi-vision-guard)
date: 2026-11-26
tags: [llm, agent, gpu, inference]
summary: RTX 3090 · Ryzen 7500F · Windows 11 환경에서 비전 모델 사용 중 토큰 속도가 11~17 tok/s까지 추락한 원인을 추적해 SwiftShader CPU 기아와 Git Bash pkill 무효화 문제를 해결하고, Pi 확장 패키지 pi-vision-guard를 제작·검증한 기록.
---

> **테스트 환경 (2026-11-26)**  
> - **CPU:** AMD Ryzen 5 7500F (6코어 12스레드 — Strata CPU 워커 5 + 호스트 1 공유)  
> - **RAM:** 64 GB DDR5-5600 (`63.6 GiB` 가용, `46.84 GiB` 전문가 아레나 상주)  
> - **GPU:** NVIDIA GeForce RTX 3090 24 GB (`sm_86`, 드라이버 `610.88`, PCIe `26.3~26.8 GB/s`)  
> - **OS:** Windows 11 Education (`10.0.26200`)  
> - **엔진 / 에이전트:** [Strata](https://github.com/Niko1221/Strata) (`0.2.20` / 엔진 `0.1.66`), `Qwen3.8-Flash-Next IQ3_S` + GPU Vision (`strata-vision.exe`), `pi` (`@earendil-works/pi-coding-agent`)

---

## 1. 증상: 비전 작업을 돌리고 나면 갑자기 `11~17 tok/s`로 추락

로컬에서 웹/3D 결과물을 스크린샷으로 찍어 비전 모델로 검수하는 작업을 돌릴 때 이상한 현상이 반복됐습니다.

- 평소 텍스트나 단독 비전 요청은 **`90~100 tok/s`**로 매끄럽게 나옵니다.
- 그런데 에이전트(`pi`)로 브라우저 캡처를 한 번 돌리고 나면 작업이 끝난 뒤에도 `chrome.exe`가 CPU를 **70~96%** 점유한 채 내려오지 않고, 그때부터 Strata 토큰 생성 속도도 **`11.3~16.9 tok/s`**까지 추락했습니다.

처음에는 `strata-vision.exe`나 VRAM / `--pcie-frac` 문제로 의심했지만, 통제된 A/B 실험 결과 범인은 비전 모델이 아니라 **에이전트가 실행한 헤드리스 Chrome의 플래그와 종료 방식**이었습니다.

---

## 2. 원인 분석: 세 가지가 동시에 겹친 Windows 함정

### ① `--disable-gpu --use-angle=swiftshader`가 6코어 CPU를 독점

로컬 LLM 코딩 에이전트는 헤드리스 Chrome을 띄울 때 습관적으로 `--disable-gpu --use-angle=swiftshader --enable-unsafe-swiftshader`를 붙입니다. Three.js WebGL 씬(`233,520` tris)처럼 `requestAnimationFrame`이 계속 도는 페이지를 이 옵션으로 열면 GPU 대신 CPU 소프트웨어 래스터라이저(SwiftShader)가 돌아갑니다.

Ryzen 5 7500F는 물리 코어가 6개뿐인데, Strata도 미스 전문가 연산과 비동기 스왑에 CPU 풀(워커 5 + 호스트 1)을 씁니다. Chrome이 CPU를 90% 가까이 갉아먹으면 Strata CPU 워커와 어댑티브 스왑이 굶주리면서(`24.0 ms → 107.3 ms/round`) 디코드 속도가 직격탄을 맞습니다.

### ② Windows Git Bash에서 `pkill -f`가 `chrome.exe`를 죽이지 못함

실제 에이전트 세션 로그를 확인해 보니 모델은 캡처 후 아래처럼 종료를 시도하고 있었습니다.

```bash
pkill -f "remote-debugging-port=9333" 2>/dev/null
```

Windows Git Bash의 `pkill -f`는 네이티브 Windows 바이너리인 `chrome.exe`를 찾지 못해 조용히 무시하고 넘어갑니다. 그 결과 WebGL 렌더링 루프가 백그라운드에서 **캡처가 끝난 뒤에도 영구히 CPU를 점유**하는 고아 프로세스로 남았습니다.

### ③ `--screenshot=...` + `--remote-debugging-port=...` 동시 사용 시 행(Hang)

`pi` 테스트 디렉터리(`C:\Workspace\pi-test`)에서 가드 없이 에이전트를 돌려본 기준 실험에서는 또 다른 문제도 재현됐습니다. 모델이 한 번에 스크린샷을 찍겠다며 `--screenshot=...`과 `--remote-debugging-port=50400`을 함께 넘기자 `chrome.exe --headless=new`가 PNG를 저장하고도 종료되지 않아 **180초 타임아웃**으로 작업이 실패했고, 종료 후에도 `chrome.exe` 3개가 그대로 남았습니다.

*(덤으로 `~/.pi/agent/models.json`의 로컬 엔드포인트 설정에 `"input": ["text"]`만 적혀 있으면, Pi의 `read` 도구와 `openai-completions` 어댑터가 이미지 페이로드를 스트립해 로컬 비전 서버까지 사진이 전달되지 않는 점도 확인했습니다.)*

---

## 3. 실측 비교: `SwiftShader` vs `GPU D3D11` vs `Strata 우선순위 방어`

먼저 `shot.mjs` 단독 테스트(`233,520` tris Three.js WebGL 씬, `1280x800`)에서 Chrome 렌더링 모드와 캡처 후 `about:blank` 이동 정리 효과를 측정했습니다.

| Chrome 모드 | 캡처 시간 | 완료 3초 후 Chrome CPU | GPU / VRAM 변화 | 비고 |
| :--- | :---: | :---: | :---: | :--- |
| **기존 SwiftShader (정리 없음)** | `8.5 s` | **`92.1%`** | GPU `2%` (`818 MiB`) | 종료 전까지 CPU 풀로드 유지 |
| **GPU D3D11 (정리 없음)** | `6.8 s` | **`5.2%`** | GPU `12%` (`940 MiB`) | 경고 없이 GPU 가속 렌더링 |
| **SwiftShader + `about:blank` 정리** | `8.6 s` | **`4.9%`** | GPU `0%` (`853 MiB`) | CDP 유지 상태에서 WebGL 루프 정지 |
| **GPU D3D11 + `about:blank` 정리** | **`6.9 s`** | **`0.4%`** | GPU **`0%`** (`1,044 MiB`) | 캡처도 빠르고 유휴 CPU 사실상 `0%` |

이어서 동일 `Qwen3.8-Flash-Next IQ3_S`(`46.84 GiB` Arena, `--vram-reserve-mib 1024`) 서버에 비전 질문(`preview.png`)과 후속 텍스트 질문을 순차로 넣어 실제 디코드 속도를 비교했습니다.

| 실험 조건 | 단계 | Chrome CPU | Prefill (`tok/s`) | Decode (**`tok/s`**) | 전체 시간 |
| :--- | :--- | :---: | :---: | :---: | :---: |
| **Baseline** (`Normal` 우선순위, 정리 없음) | Clean 비전 (Chrome 없음) | `0.0%` | `617.2` | **`97.8`** | `4.7 s` |
| | Clean 후속 텍스트 | `0.0%` | `153.5` | **`92.5`** | `3.1 s` |
| | **SwiftShader 방치 + 비전** | **`94.2%`** | `492.3` | **`16.9`** | `17.3 s` |
| | **SwiftShader 방치 + 텍스트** | **`84.0%`** | **`15.1`** | **`11.3`** | **`27.3 s`** |
| **Strata 방어** (`--pcie-frac 0.45`, `above_normal`) | **SwiftShader 방치 + 비전** | **`92.1%`** | `626.8` | **`79.8`** *(4.7배)* | `5.0 s` |
| | **SwiftShader 방치 + 텍스트** | **`89.1%`** | `80.1` | **`61.0`** *(5.4배)* | `5.1 s` |
| **Chrome GPU + 정리** (`D3D11` + `about:blank`) | CDP 2차 캡처 + 비전 | `0.0%` | `567.5` | **`100.8`** | `4.8 s` |
| | 후속 텍스트 턴 | `0.2%` | `144.6` | **`97.9`** | `3.0 s` |

- Strata 쪽에 `STRATA_WIN_PRIORITY=above_normal` 옵트인을 추가하면 Chrome이 CPU를 90% 가까이 점유하는 악조건에서도 **`61.0~79.8 tok/s`**까지 방어는 됩니다.
- 하지만 근본적으로 **Chrome을 GPU D3D11 모드로 실행하고 작업 후 깔끔히 정리**해야 제 성능(**`97.9~100.8 tok/s`**, 유휴 CPU **`0%`**)이 온전히 나옵니다.

---

## 4. 해결: `pi-vision-guard` 확장 패키지 제작 및 라이브 검증

프롬프트나 `AGENTS.md`에만 규칙을 적어 두면 로컬 모델이 실수로 `--disable-gpu`나 `pkill -f`를 다시 호출할 수 있습니다. 이를 실행 직전 훅에서 원천 차단하기 위해 Pi 확장 패키지 **[pi-vision-guard](https://github.com/sonic240612/pi-vision-guard)**를 작성했습니다.

### 핵심 동작

1. **`before_agent_start`**: Windows 환경에서 `--use-gl=angle --use-angle=d3d11 --ignore-gpu-blocklist` 사용, `--screenshot` + `--remote-debugging-port` 혼합 금지, `pkill -f` 금지 규칙을 시스템 프롬프트에 주입합니다.
2. **`tool_call` (`bash`, `powershell`, `write`, `edit`) 자동 치환**:
   - `--disable-gpu`, `--use-angle=swiftshader`, `--enable-unsafe-swiftshader`를 제거하고 D3D11 ANGLE 플래그를 삽입합니다.
   - `--screenshot=`과 `--remote-debugging-port=`가 한 명령에 같이 들어오면 `--remote-debugging-port`를 제거해 무한 대기를 막습니다.
   - Chrome/디버깅 포트를 겨냥한 Windows `pkill -f`를 PowerShell `Stop-Process`로 바꿔 줍니다.
   - `.md`, `.json`, `.txt` 문서는 건드리지 않고 `.js`, `.mjs`, `.ts`, `.py`, `.sh` 등 실행 스크립트만 치환합니다.
3. **`agent_end` & `session_shutdown` 고아 프로세스 스윕**:
   - 세션에서 추적한 디버깅 포트·프로필 경로·작업 폴더와 연결된 `--headless` `chrome.exe`가 남아 있으면 즉시 정리합니다(일반 데스크톱 Chrome 창은 건드리지 않음).
4. **`/vision-guard` 상태 확인 및 `models.json` 경고**:
   - 로컬 OpenAI 호환 프로바이더의 `"input"`에 `"image"`가 빠져 있으면 알림으로 안내합니다.

### 라이브 `pi` 검증 결과 (`C:\Workspace\pi-test`)

| 테스트 시나리오 | 실행 결과 | 종료 후 headless Chrome | Strata 디코드 속도 |
| :--- | :---: | :---: | :---: |
| **가드 없음** (`--no-extensions`, `AGENTS.md` 없음) | **180.03s 타임아웃 (`rc=1`)** (`--screenshot` + `--remote-debugging-port` 행) | **3개 잔존** | `96.0 ~ 115.7 tok/s` |
| **가드 적용** (`pi-vision-guard` 훅 + 규칙) | **`147.2s` 정상 완료 (`rc=0`)** | **0개 (`0.0%` CPU)** | 20턴(최대 `20,261` ctx) **`95.5 ~ 139.1 tok/s`** |
| **강제 악성 플래그 테스트** (`swiftshader` + `about:blank` 미종료 지시) | **`9.21s` 정상 완료 (`rc=0`)**, `tool_call`이 실행 전 D3D11로 치환 | `agent_end`가 미종료 PID 2개(`25200, 10344`) 강제 종료 → **0개** | - |

캡처된 WebGL 렌더러 문자열도 의도대로 GPU 가속(`Renderer: ANGLE (NVIDIA, NVIDIA GeForce RTX 3090 (0x00002204) Direct3D11 vs_5_0 ps_5_0, D3D11)`)으로 확인됐고, 단위 테스트(`node --test test/`) 7건과 TypeScript 검사(`tsc --noEmit`) 모두 통과했습니다.

---

## 5. 적용 및 설치

```bash
# Pi 전역 패키지 등록
pi install C:\Workspace\pi-vision-guard

# GitHub 배포 후 원격 설치 시
pi install git:github.com/sonic240612/pi-vision-guard
```

로컬 비전 서버(예: Strata `--vision`)를 `pi`와 연동해 스크린샷(`read`)을 모델에 직접 넘기려면 `~/.pi/agent/models.json`의 해당 모델 항목에 `"input": ["text", "image"]`가 들어 있는지도 함께 확인해 두는 것이 안전합니다.
