---
title: ampere-turbo v2 개발기 — Rust 인프로세스 리뉴얼, sm_86 무손실 타일 재설계, 0ms 핫스위치까지
date: 2027-01-02
tags: [llm, gpu, inference, benchmark, devlog, rust]
summary: 이전 9-패치 v1 연대기 이후 진행한 Rust 5-크레이트·인프로세스 FFI(ampere-bridge.dll) 전면 리뉴얼, 10번째 패치(ampere-v2.patch), EOM·씽킹 루프 가드, 폐기한 cuBLASLt INT8·S8 v3·4x2 실험과 채택한 u4_verify16_kernel, 비전 상시 적재 VRAM 실측, 0ms 프리필·스파스 핫스위치 및 245W 최신 벤치마크를 정리했다.
---

> **기록일:** 2027-01-02 · **저장소:** [sonic240612/ampere-turbo](https://github.com/sonic240612/ampere-turbo) (`5a35cbb`)  
> **이전 기록:** [ampere-turbo 엔진 개발·최적화 연대기 (v1, `b878903`)](#/blog/ampere-turbo-sm86-engineering-log)  
> **측정 환경:** NVIDIA GeForce RTX 3090 24GB (`sm_86`, 공식 벤치마크 `245 W` / 타일 재설계 A/B `280 W`, CUDA `13.2`) · Windows 11 x64  
> **베이스 엔진:** `ggml-org/llama.cpp` (`2fead039f`, 10개 패치 스택 검증 완료)  
> **측정 모델:** `Muse-Glimmer-1.5-30B` — `INT4-Q4_K` (`Q4_U`), `UD-Q4_K_XL` (`Q4_US`) *(이번 벤치마크 표·차트에서는 `IQ3_XXS` 제외)*

---

이번 글은 이전 [v1 9-패치 개발 연대기(`2026-12-26`)](#/blog/ampere-turbo-sm86-engineering-log) **이후에 새로 진행된 작업만** 추려서 정리한 v2 후속 개발기다. 핵심 변화는 크게 다섯 가지다.

1. Python 프록시(`serve/server.py`)를 버리고 **Rust 단일 바이너리 + 인프로세스 FFI(`ampere-bridge.dll`)**로 전면 리뉴얼해 `main`에 승격
2. 에이전트 장기 실행 안정성을 위한 **`EOM Guard` 및 씽킹 전용 루프·코드블록 차단기** 도입
3. **순정 GGUF 무손실 가속 실험**을 진행해 실패한 3개 커널 실험을 폐기하고 **`u4_verify16_kernel` + `SPEC_TREE_N=16`** 채택
4. **`23.67 GiB` VRAM 급증 원인 규명**(`image_max_tokens=4096` + `lazy_mmproj` 오탐 버그) 및 전 모델 상시 적재(`img=2048`) 최적화
5. `AMPERE_SPARSE_PREFILL` 라이브 전환과 **`10.9–28.9 ms` 0초 핫스위치 변형(`-w4a4`, `-sp64`, `-w4a4-sp64`)** 구현 및 `245 W` 공식 벤치마크 재측정

---

## 1. Rust + 인프로세스 FFI 전면 리뉴얼 (`v1 → v2` 및 `main` 승격)

v1 구조에서는 `serve/server.py`가 HTTP 프록시 계층으로 동작하며 `llama-server.exe` 서브프로세스를 감쌌다. v2에서는 이 중간 홉을 없애고 `llama.cpp` 서브모듈을 `4d2408ea → 2fead039f`로 끌어올린 뒤, **단일 Rust 바이너리(`ampere-turbo.exe`)**가 `ampere-bridge.dll`을 통해 `server-context`와 `server_routes`를 **인프로세스 C ABI v2**로 직접 호출하도록 갈아엎었다.

### 아키텍처 변경 핵심

- **5-크레이트 Rust 워크스페이스:** `ampere-core`(설정·GGUF 파서·모니터·미디어), `ampere-ffi`(동적 ABI 로더 및 `ampere_bridge.{h,cpp}`), `ampere-engine`(`InProcessBackend` + `--backend proc` 서브프로세스 폴백 + NVML 텔레메트리), `ampere-server`(`axum 0.7`, `rust-embed` 기반 대시보드 내장, **4 MiB 초과 요청 본문 `413` 오류 해결**), `ampere-cli`(`serve`, `doctor`, `models`, `bench`).
- **커널 모듈화 및 엄격 스필 감사:** `iq3u4.{cu,cuh}`, `ampere-sparse-attn.{cu,cuh}`, `t2.{cu,cuh}` 6개 파일을 `kernels/sm86/`로 분리해 `-DAMPERE_KERNELS_DIR` CMake 훅으로 연결했다. `build-v2.bat`이 빌드 직후 `tools/audit-ptxas.ps1 -Strict`를 자동 실행하며, 현재 **`381/381`개 `sm_86` 커널 전원 `0 B` STACK/LOCAL 스필**을 강제한다.
- **10번째 패치 `patches/ampere-v2.patch`:** 분리 커널 중복 제거, CMake 훅, Lazy `mmproj`, `EOM Guard`, 씽킹 가드, **Rank-1 LoRA `W4A8` 프리필 직접 퓨전**(`ampere_prefill_mul_mat`, `smallops_attn_combine_u4`), `u4_verify16_kernel`, 그리고 프리필 환경 변수 라이브 `getenv()` 전환을 모두 담았다(`380,416 B`, LF, 23개 파일). `2fead039f` + 기존 9개 패치 위 클린 분리 워크트리 검증에서 **`FILES_COMPARED=80, MISMATCH=0`**을 통과했다.
- **환경 변수 전파 안정화:** Windows에서 `std::env::set_var`만 호출하면 `ucrtbase.dll`을 공유하는 `ampere-bridge.dll`/`ggml-cuda.dll` 쪽 CRT 환경 블록과 어긋날 수 있어, `ampere_bridge_set_env`(`_putenv_s`)를 병행 호출하도록 고정했다.
- **레거시 런처 정리:** v1은 Git 태그 `v1.0`에 보존하고 `main`에서 `run-dashboard.bat`, `run-dashboard-lazy.bat`, 구형 `run.bat`(및 로컬 `run-dashboard-tailscale.bat`)을 제거한 뒤 v2 즉시 로드용 `run-v2.bat`을 추가했다(`run-v2-lazy.bat`, `build-v2.bat`, `build-ninja.bat` 유지).

---

## 2. 실전 에이전트 안정성 가드 2종: `EOM Guard` & `Thinking Guard`

장문 코딩 에이전트(Pi Agent 등)를 실제 운용하면서 가장 자주 겪는 두 가지 실패 모드를 엔진 레벨에서 차단했다. 두 기능 모두 서로 다른 오픈소스 엔진에서 원리를 검증해 `llama.cpp` C++ 구조에 맞게 구현한 것이다.

| 가드 기능 | 영감 출처 | 구현 위치 및 동작 | 기본값 및 검증 |
| :--- | :--- | :--- | :--- |
| **`EOM Guard`** | `DS_SM86` (`DS_EOM_GUARD`) | `tools/server/server-context.cpp`. `to=self`(사고) 또는 `to=commentary`(중간 안내) 직후 모델이 템플릿 규칙(`<|eom|>`) 대신 `<|eot|>`를 뽑아 턴이 조기 종료되는 현상을 감지해 `<|eom|>`으로 치환한다. 최종 `to=user` 답변의 `<|eot|>`는 그대로 종료한다. | `AMPERE_GLIMMER_EOM_GUARD=1`, 요청당 최대 `6`회 |
| **`Thinking Loop / Codeblock Guard`** | `Basalt-Ampere` | `common/reasoning-budget.{h,cpp}`, `common/sampling.cpp`. **씽킹 블록(`REASONING_BUDGET_COUNTING`) 내부에서만** 동작하며 단일 토큰 또는 2–64토큰 주기 반복이 `loop_tokens` 동안 이어지거나, 줄 시작 펜스 코드블록(` ``` `)이 `max_codeblocks`개 완료되면 UTF-8 경계를 지켜 씽킹을 닫고 답변으로 전환한다. 본문 답변은 절대 건드리지 않는다. | `thinking_loop_tokens=256`, `thinking_max_codeblocks=8` · `test-reasoning-budget.cpp` **`17/17 PASS`** |

`/v1/status` 응답에 `eom_guard` 및 `thinking_guard` 트리거 카운터가 실시간 노출되어 실제 개입 여부를 바로 확인할 수 있다.

---

## 3. `sm_86` 무손실 가속 탐구: 폐기한 실험 3종과 `u4_verify16_kernel`

### 3.1 폐기·롤백한 무손실 프리필 실험 3종

순정 GGUF 무손실(추가 재양자화 손실 `0`, LoRA ON)을 유지한 채 프리필을 더 끌어올리기 위해 세 가지 커널 접근을 직접 구현·측정했지만, 실측 근거로 모두 패배가 확인되어 깔끔하게 롤백했다.

| 실험 | 기대 가설 | 실측 결과 및 폐기 원인 |
| :--- | :--- | :--- |
| **`u4-cublas-i8.cuh`** (`cuBLASLt INT8` on 순정 GGUF) | 순정 GGUF 가중치를 언팩해 `cuBLASLt INT8` 텐서코어 경로로 가속 | `1,510 t/s` (NOH) / `1,056 t/s` (H128)로 기존 `W4A8` `1,925 t/s`에 패배. 순정 256원소 블록 언팩·에필로그 DRAM 왕복이 `+185 ms/1K tok` 추가됨. |
| **`u4-prefill-s8.cuh`** (`S8 v3` 직접 읽기 `m16n8k32.s8.s8`) | DRAM 언팩 없이 직접 `s8` 텐서코어 실행 | 단독 마이크로벤치 **`215.2 TOPS`**(`0 B` 스필, `64/64` 정밀)까지 끌어올렸으나 E2E 16K는 `INT4 1,151.4` vs `1,830.4 t/s`, `UD-Q4 1,444.3` vs `1,637.3 t/s`로 패배. `s4×2`와 동일한 `284 TOPS` 이론 피크에서 per-128 SASS 오버헤드(`278 IMAD / 132 FFMA / 68 FMUL / 68 I2FP`) + 미퓨전 SwiGLU DRAM 왕복이 발목을 잡음. |
| **`ampere_prefill_swiglu_2d`** (`4×2`, `64×64`, `REG:127/128`, `2 CTAs/SM`) | SwiGLU 타일 레지스터를 반감해 `2 CTAs/SM` 점유 | 정확도 `64/64` 비트 일치했으나 `INT4 1,803.6 → 1,081.3 t/s`, `UD-Q4 1,635.4 → 1,454.8 t/s`로 회귀. `grid.y` 2배(`156 → 312`), 활성화 `cp.async` 트래픽 2배, Gate/Up 직렬 로드가 원인. |

### 3.2 채택한 무손실 최적화: `carveout=100`, `float4` 에필로그, `u4_verify16_kernel`

반면 아래 세 가지는 **`0 B` 스필(`TOTAL=48 SPILLS=0`) · 영구 VRAM 증가 `0 MiB` · 정밀도 손실 `0`** 조건으로 확실한 이득이 검증되어 최종 채택했다.

1. **프리필 `W4A8` 점유율·코얼레싱 개선 (`u4.cu`, `u4-kernels.cuh`):**
   - `ampere_prefill_launch_kernel`과 `ampere_prefill_launch_nt2`에 `cudaFuncAttributePreferredSharedMemoryCarveout = 100`을 적용해 `P=2` 커널(`33.5 KiB/CTA`)의 `2 CTAs/SM` 구동을 열었다.
   - 추가 SMEM `0 B` 범위에서 뱅크 충돌 없는 **`[64][132]` FP32 SMEM 전치 타일 + 코얼레싱 `float4` 저장**을 적용했다(`lora=true`는 `STACK:8` 방지를 위해 스칼라 유지, `REG:128, STACK:0`). `280 W` No-DFlash `-c 32768` A/B에서 **`UD-Q4_K_XL` `log8k 2,106.7 → 2,461.8 t/s (+16.9%)`, `log16k 1,867.5 → 2,072.6 t/s (+11.0%)`** 달성.
   - `u4_mul_mat<P=2, ncg=4, swiglu=true>`의 숨은 스필 3건을 타일 조합 조정(`nt=2, nw=2, nv=2/1`)으로 완전 제거했다.
2. **디코드 전용 타일 재설계 `u4_verify16_kernel<NW=2, NV=4, swiglu=true>` + `SPEC_TREE_N=16`:**
   - `LPROF=3` 프로파일링에서 `INT4` 검증 라운드(`23.5 ms`)의 절반(`11.81 ms`, `50.2%`)이 `SwiGLU`에 집중됨을 확인했다.
   - `dim3(32, k.warps)` 인덱싱에 맞춘 2-stage `cp.async` SMEM 활성화 스테이징(`17,152 B`, `carveout=100`)으로 `SwiGLU` 검증 레지스터를 **`204–218 → 98 (Q4_U) / 114 (Q4_US) REG, STACK:0`**으로 절반 이하로 압축했다.
   - 드래프트 트리 스윕(`N=32/24/16`)을 거쳐 **`SPEC_TREE_N=16`**으로 고정해 모든 검증 라운드가 `M <= 16` 전용 타일 안에 100% 들어오게 했다.
   - `280 W` 클린 페어 A/B(`LEG → SW1`): **`INT4` `avg 191.7 → 205.2 t/s (+7.0%)`**, **`step 30.96 → 29.00 ms (-1.96 ms)`**, `tgt 26.37 → 24.65 ms (-1.72 ms)` · **`UD-Q4` `avg 195.6 → 210.2 t/s (+7.5%)`** · `V8 vs AR` 동일 프리픽스 일치율 **`INT4 96/96 (100.0%) dl=0.00127`**, **`UD-Q4 96/96 (100.0%) dl=0.00102`**.

*(참고: `AMPERE_U4_DRAFT_BITS=8`, `u4_select<2>` 대안 레이아웃, `ubatch=4096`, `verify16`의 `plain`/`lora` 확장도 모두 A/B 측정했으나 회귀해 기각했다.)*

---

## 4. VRAM `23.67 GiB` 폭증 원인 규명, 상시 비전 적재, `0 ms` 핫스위치

### 4.1 왜 부팅 직후 `19.63 GiB`였다가 작업 중 거의 꽉 찼나?

단계별 `nvidia-smi` 실측과 `llama-server` 메모리 로그(`-lv 4`)를 대조해 두 가지 원인을 한 번에 찾아냈다.

- **진짜 용량 주범 — `image_max_tokens=4096` 비전 연산 버퍼:** 부팅 직후(`lazy_mmproj=1`)는 `20,105 MiB` (`19.63 GiB`), 3K 텍스트 프리필 후에도 `20,542 MiB` (`20.06 GiB`)로 여유가 `4.0 GiB` 이상 남는다. 그러나 `mmproj`가 로드되는 순간 **`+3,128 MiB` (`+3.05 GiB`)**가 한 번에 추가되어 **`23,670 MiB` (`96.3%`)**까지 치솟았다. 내역은 가중치 **`1,587 MiB`** + **`image_max_tokens=4096` 연산 버퍼 `1,433.8 MiB`**였다.
- **숨은 오탐 버그 (`server-context.cpp`):** `AMPERE_LAZY_MMPROJ`가 요청 JSON의 멀티모달 파트 구조를 파싱하는 대신 `req.body.find("image_url")` 같은 단순 문자열 검색을 수행하고 있었다. 이미지가 전혀 없는 코딩 질문에 `"image_url"` 단어만 스쳐도 비전이 강제로 올라와 `+3.05 GiB`를 영구 점유하는 것을 재현으로 확인했다.

모든 모델(30B 본체 + DFlash-2 + LoRA + 비전)을 **VRAM에 상시 적재(`lazy_mmproj=false`)**하고 양자화·`q8_0` KV 품질 손실 `0`으로 줄일 수 있는 버퍼 조합을 실측 비교했다(Windows WDDM 바탕화면 약 `1.3 GiB` 포함).

| 상시 적재 구성 (`muse-glimmer-1.5-int4`) | 비전 연산 버퍼 | LLM 연산 버퍼 | KV 캐시 | 총 VRAM | 여유 공간 |
| :--- | ---: | ---: | ---: | ---: | ---: |
| 기존 (`img=4096`, `ctx=262K`, `ub=2048`) | `1,434 MiB` | `1,500 MiB` | `1,931 MiB` | `23,214 MiB` (`22.67 GiB`) | `1.3 GiB` |
| **채택 (`img=2048`, `ctx=262K`, `ub=2048`)** | **`613 MiB` (`-821`)** | `1,500 MiB` | `1,931 MiB` | **`22,379 MiB` (`21.85 GiB`)** | **`2.15 GiB`** |
| `img=1024`, `ctx=262K`, `ub=2048` | `262 MiB` (`-1,171`) | `1,500 MiB` | `1,931 MiB` | `21,938 MiB` (`21.42 GiB`) | `2.58 GiB` |
| `img=1024`, `ctx=262K`, `ub=1024` | `262 MiB` | `876 MiB` (`-624`) | `1,890 MiB` | `21,336 MiB` (`20.84 GiB`) | `3.16 GiB` |
| `img=1024`, `ctx=131K`, `ub=2048` | `262 MiB` | `976 MiB` (`-524`) | `1,047 MiB` (`-884`) | `20,571 MiB` (`20.09 GiB`) | `3.91 GiB` |

고해상도 OCR 해상도를 보존하면서도 `262K`·`ub=2048` 텍스트 성능을 100% 유지하는 **`image_max_tokens=2048` + `lazy_mmproj=false`**를 채택했다. 실제 `ampere-turbo.exe` 검증에서 부팅 **`22,373 MiB`**, `"391"` 생성 `22,685 MiB`, `"image_url"` 포함 3K 프리필 **`22,744–22,810 MiB`**(`1.72–1.79 GiB` 여유, 추가 점프 `0`)를 기록했다.

### 4.2 `prefill_variants` 자동 확장과 `10.9–28.9 ms` `0 ms` 핫스위치

`W4A8`·`W4A4`·`AMPERE_SPARSE_PREFILL=64`는 가중치 리패킹과 KV 캐시 구조가 100% 동일하므로 매번 `15 GB` 모델을 다시 올릴 필요가 없다. 기존에 `static` 캐시로 고정되어 있던 `kernels/sm86/ampere-sparse-attn.cu::get_cfg()`를 **라이브 `getenv()`**(값 변경 시에만 로그 출력)로 바꾸고, Rust 설정 계층에 `"prefill_variants": true` 자동 확장을 넣었다.

- 설정 한 줄만으로 4개 ID가 자동 노출된다:
  - `muse-glimmer-1.5-int4` (`W4A8`, `SP=0`, 기본)
  - `muse-glimmer-1.5-int4-w4a4` (`W4A4`, `SP=0`)
  - `muse-glimmer-1.5-int4-sp64` (`W4A8`, `SP=64`)
  - `muse-glimmer-1.5-int4-w4a4-sp64` (`W4A4`, `SP=64`)
- **`same_physical_model()` 기반 0초 핫스위치:** 같은 물리 모델 변형 간 전환 시 가중치를 언로드하지 않고 `std::env::set_var` + `bridge.set_env`로 환경 변수만 즉시 교체한다.
- **Pi Agent 무설정 호환:** 외부 클라이언트가 변형 이름(`-sp64` 등)을 명시하면 자동 핫스위치하고, **기본 이름(`muse-glimmer-1.5-int4`)으로 요청하면 현재 로드된 변형을 덮어쓰지 않고 그대로 유지**한다.
- **라이브 E2E 실측 결과:** 부팅 `13.9 s`(`bits=8, sp=0`) → `-sp64` 전환 **`28.9 ms`**(`prefill_topk=64`) → 기본명 `"muse-glimmer-1.5-int4"`로 28.7K 요청 시 **`muse-glimmer-1.5-int4-sp64` 유지**, `FIRST DISPATCH (prefill): n_rows=2048 n_kv=25088 topk=64`, 응답 `'OK'`(`1,567.3 t/s`) → `-w4a4-sp64` 전환 **`10.9 ms`**, 4K 프리필 `'OK'`(**`2,335.3 t/s`**) → API 명시 `-w4a4` 요청 시 자동 핫스위치(`prefill_topk=0`), 응답 `'YES'`.

---

## 5. 최종 `245 W` 256K 공식 벤치마크 (`Ampere Turbo v2` vs `Basalt-Ampere v0.12.0`)

최신 빌드(`inproc`, `u4_verify16_kernel`, `SPEC_TREE_N=16`, `ubatch=2048`, 상시 비전 적재 `image_max_tokens=2048`, `AMPERE_BLOCK_KV=0` 콜드 실측 `cached_tokens=0`)에서 **`INT4-Q4_K` 및 `UD-Q4_K_XL` 8개 구성(총 38.7분)**을 전수 재측정해 기존 `245 W` `Basalt-Ampere v0.12.0` (`NVFP4` + `--ablate`)과 대조했다.

![Ampere Turbo v2 vs Basalt-Ampere 256K 종합 벤치마크](bench-overview.png)
![Ampere Turbo v2 vs Basalt-Ampere 워크로드·프리필 순위별 비교](bench-rankings.png)
![LoRA ON vs OFF 및 AMPERE_SPARSE_PREFILL=64 스케일링](bench-lora-sparse.png)

### 5.1 256K 전체 매트릭스 (`245 W`, `LoRA ON`, Dense 프리필, `temp=0.0`, `seed=42`, `cached_tokens=0`)

| 엔진 / 모델 및 모드 | 단문 평균 | 16K PP / Dec | 32K PP / Dec | 64K PP / Dec | 120K PP / Dec | 240K PP / Dec | 240K TTFT | Vision OCR | VRAM (로드 / 피크) / 로드 |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **`v2 INT4-Q4_K` (W4A4)** | 174.3 t/s | **2,670.0** / 298.6 | **2,479.8** / 342.6 | **2,128.8** / 308.0 | **1,725.5** / 141.2 | **1,213.5** / 127.7 | **198.6 초** | **4/4 (2.02 초)** | 21.29 / 22.06 GiB / 12.36 초 |
| **`v2 INT4-Q4_K` (W4A8)** | 182.3 t/s | 1,884.3 / 255.4 | 1,797.8 / 330.2 | 1,603.5 / **402.5** | 1,365.0 / **161.5** | 1,024.6 / 139.5 | 235.1 초 | 4/4 (2.31 초) | 21.33 / 22.10 GiB / 12.36 초 |
| **`v2 UD-Q4_K_XL` (W4A4)** | 178.6 t/s | 2,596.8 / 249.1 | 2,411.2 / **346.4** | 2,083.0 / 337.2 | 1,695.5 / 142.0 | 1,196.4 / 109.2 | 201.4 초 | 4/4 (2.06 초) | 21.44 / 22.17 GiB / 17.95 초 |
| **`v2 UD-Q4_K_XL` (W4A8)** | **183.1 t/s** | 1,878.0 / **349.8** | 1,787.0 / 301.0 | 1,594.5 / 306.4 | 1,356.3 / 144.2 | 1,015.6 / **171.6** | 237.1 초 | 4/4 (2.34 초) | 21.44 / 22.21 GiB / 11.80 초 |
| **`Basalt-Ampere` (`NVFP4` + `--ablate`)** | 101.1 t/s | 1,811.0 / 112.0 | 1,752.7 / 149.4 | 1,634.2 / 138.5 | 1,460.2 / 133.8 | 1,102.5 / 98.6 | 218.0 초 | 4/4 (3.58 초) | **18.93 / 20.76 GiB** / **7.46 초** |

### 5.2 단문 5종 워크로드 세부 속도 (`tok/s`, `temp=0.0`, `seed=42`)

| 엔진 / 모델 및 모드 | 한국어 대화 | Python 코드 | 구조화 JSON | 영문 산문 | 한국어 추론 | 단문 평균 |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| **`v2 INT4-Q4_K` (W4A4)** | **103.4** | 185.6 | 303.8 | 116.7 | 162.1 | 174.3 |
| **`v2 INT4-Q4_K` (W4A8)** | 103.3 | 205.3 | 299.4 | **121.6** | **181.9** | 182.3 |
| **`v2 UD-Q4_K_XL` (W4A4)** | 102.9 | 189.2 | **312.5** | 121.3 | 166.9 | 178.6 |
| **`v2 UD-Q4_K_XL` (W4A8)** | 97.7 | **212.9** | 309.6 | 117.0 | 178.4 | **183.1** |
| **`Basalt-Ampere` (`NVFP4` + `--ablate`)** | 60.5 | 107.0 | 167.4 | 69.2 | 101.2 | 101.1 |

### 5.3 `LoRA ON` vs `LoRA OFF` 속도 비교 (`W4A8`, `245 W`)

| 모델 | 워크로드 / 지표 | LoRA ON (퓨전) | LoRA OFF (순정) | ON vs OFF |
| :--- | :--- | ---: | ---: | ---: |
| **`INT4-Q4_K`** | 한국어 대화 / Python 코드 | 103.3 / 205.3 | 94.0 / 182.4 | **+9.9% / +12.6%** |
| **`INT4-Q4_K`** | 구조화 JSON / 영문 산문 / 한국어 추론 | 299.4 / 121.6 / 181.9 | 298.1 / 122.9 / 160.9 | +0.4% / -1.1% / **+13.1%** |
| **`INT4-Q4_K`** | **단문 평균 / 16K 콜드 프리필** | **182.3** / **1,884.3** | 171.7 / 1,882.1 | **+6.2% / +0.1%** |
| **`UD-Q4_K_XL`** | 한국어 대화 / Python 코드 | 97.7 / 212.9 | 95.3 / 203.7 | +2.5% / +4.5% |
| **`UD-Q4_K_XL`** | 구조화 JSON / 영문 산문 / 한국어 추론 | 309.6 / 117.0 / 178.4 | 311.2 / 124.0 / 181.3 | -0.5% / -5.6% / -1.6% |
| **`UD-Q4_K_XL`** | **단문 평균 / 16K 콜드 프리필** | **183.1** / 1,878.0 | **183.1** / **1,897.5** | **0.0% / -1.0%** |

Rank-1 LoRA가 `W4A8` 커널에 직접 퓨전되어 있어 **16K 프리필 오버헤드는 사실상 `0–1%`** 수준이며, 단문 디코드 편차는 프롬프트별 DFlash-2 드래프트 수락률 변동 범위다.

### 5.4 `AMPERE_SPARSE_PREFILL=64` vs Dense (`0`) 프리필 비교 (`W4A8`, `LoRA ON`, `245 W`, `cached_tokens=0`)

| 깊이 | `INT4` Dense (0) | `INT4` SP64 (`Δ`) | `INT4` TTFT (SP64 vs Dense) | `UD-Q4` Dense (0) | `UD-Q4` SP64 (`Δ`) | `UD-Q4` TTFT (SP64 vs Dense) | NIAH (I / U) |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | :---: |
| **16K** | 1,884.3 t/s | 1,885.4 t/s (+0.1%) | 8.9초 vs 8.9초 | 1,878.0 t/s | 1,883.0 t/s (+0.3%) | 8.9초 vs 8.9초 | PASS / PASS |
| **32K** | 1,797.8 t/s | 1,870.2 t/s (+4.0%) | 17.7초 vs 18.5초 | 1,787.0 t/s | 1,863.2 t/s (+4.3%) | 17.8초 vs 18.5초 | PASS / PASS |
| **64K** | 1,603.5 t/s | **1,889.0 t/s (+17.8%)** | 35.0초 vs 41.2초 | 1,594.5 t/s | **1,889.3 t/s (+18.5%)** | 35.0초 vs 41.4초 | PASS / PASS |
| **120K** | 1,365.0 t/s | **1,888.2 t/s (+38.3%)** | 64.0초 vs 88.4초 | 1,356.3 t/s | **1,886.3 t/s (+39.1%)** | 64.1초 vs 88.9초 | PASS / PASS |
| **240K** | 1,024.6 t/s | **1,848.2 t/s (+80.4%)** | **130.6초** vs 235.1초 | 1,015.6 t/s | **1,841.3 t/s (+81.3%)** | **131.1초** vs 237.1초 | PASS / PASS |

- **디코드 격차 확대:** `Ampere Turbo v2` 전 구성이 `Basalt-Ampere`(`101.1 t/s`) 대비 **`+72.4%`부터 `+81.1%`까지** 앞섰다(`UD-Q4_K_XL W4A8` **`183.1 t/s`**).
- **`O(1)` 초장문 프리필:** `AMPERE_SPARSE_PREFILL=64` 핫스위치 한 번으로 16K부터 240K까지 평탄한 **`1,841.3–1,889.3 t/s`**(**`+80.4% / +81.3%`**, 240K TTFT **`104.5–106.0초` 단축**)를 유지하면서 **NIAH `10/10 PASS`**를 달성했다.
- **전체 검증 요약:** **NIAH `32/32`**, **Vision OCR `16/16` (`2.02–2.34초`, `Basalt-Ampere` `3.58초` 대비 단축)**, **엄격 JSON `18/18`**, 평균 전력 `236.3–239.5 W`, 최고 온도 `73–74 °C`, 최대 VRAM `22,743 MiB`.

---

## 6. 정리 및 실전 사용 팁

이번 v2 리뉴얼과 무손실 타일 재설계로 `ampere-turbo`는 이제 단순 실험용 패치 모음이 아니라, **평소 코딩·대화에는 `muse-glimmer-1.5-int4`/`ud-q4` (`W4A8`, Dense)**로 최고 품질과 `182–183 t/s` 디코드를 쓰고, **초장문 문서 투입이나 빠른 프리필이 필요할 때만 재로드 없이 `0 ms`로 `-sp64` / `-w4a4-sp64` 변형으로 전환**해 쓸 수 있는 실전용 엔진이 되었다.
