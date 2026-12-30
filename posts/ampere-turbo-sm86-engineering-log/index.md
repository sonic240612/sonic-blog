---
title: ampere-turbo 엔진 개발·최적화 연대기 — RTX 3090 sm_86 커널 튜닝 전체 기록
date: 2026-12-26
tags: [llm, gpu, inference, benchmark, devlog]
summary: 단일 RTX 3090 24GB(245W)에서 llama.cpp 기반 9-패치 하이브리드 엔진 ampere-turbo를 구축하고, GSQ-RCO-IQ3_XXS 568 TOPS 프리필 피벗, DS_SM86 3트랙 실증 A/B, Option B Exact Dense W4A8 2,000+ tok/s 돌파 및 WAR 레이스 수정까지 완료한 전체 엔지니어링 기록과 5종 256K 공식 벤치마크를 정리했다.
---

> **기록일:** 2026-12-26 · **저장소:** [sonic240612/ampere-turbo](https://github.com/sonic240612/ampere-turbo) (`b878903`)  
> **측정 환경:** NVIDIA GeForce RTX 3090 24GB (`sm_86`, Power Limit **`245 W`** 고정, CUDA `13.2`) · Windows 11 x64  
> **베이스 엔진:** `ggml-org/llama.cpp` (`4d2408ea`, 9개 패치 스택 검증 완료)  
> **측정 모델 3종:** `Muse-Glimmer-1.5-30B` — `INT4-Q4_K`, `UD-Q4_K_XL`, `GSQ-RCO-IQ3_XXS`  
> **공통 조건:** `ctx=262,144` (`256K`) · `q8_0` KV 캐시 · `temp=0.0` · DFlash-2 32-node 트리 · 비전 활성화 · `AMPERE_SPARSE_PREFILL=0` (Exact Dense 기본)

---

## 1. 출발점과 9-패치 하이브리드 아키텍처

이전 [Muse Glimmer 1.5 4대 엔진 속도 비교](#/blog/muse-glimmer-15-4engines-speed)와 [glimmer-turbo Q4_US 커널 튜닝 기록](#/blog/glimmer-turbo-q4us-tuning-vs-int4)을 거치며 확인한 결론은 명확했습니다. 단일 **RTX 3090 24GB (`sm_86`)** 환경에서 `Muse-Glimmer-1.5-30B`(52레이어: 39 SWA-2048 + 13 Global NoPE, `n_embd=6656`, `n_ff=19968`, `32Q/2KV`)를 실용적으로 운용하려면, 어느 한 계층의 최적화만으로는 부족하고 **Decode · Prefill · Long-Context · 멀티모달**을 하나의 일관된 엔진으로 통합해야 했습니다.

그래서 순정 `llama.cpp`의 핀 커밋(`4d2408eae12dd2c937c6ee5d3325f2fcbcd9b009`) 위에 `glimmer-turbo`의 INT4 Tensor Core 디코드, `Amperite`에서 이식한 `sm_86` W4A4/W4A8 타일드 프리필, `Q4_US` 동적 양자화 확장, `GSQ-RCO-IQ3_XXS` 전용 엔진, 장문 최적화, `ampere-prefill-v2`, 그리고 `Basalt` 스타일의 무의존성 웹 대시보드와 네이티브 비디오 지원(`MTMD_VIDEO=ON`, FFmpeg)을 **9개의 독립 패치 스택**으로 체계화했습니다.

| 순서 | 패치 파일 | 주요 역할 및 변경 요약 |
| :---: | :--- | :--- |
| 1 | `patches/glimmer-turbo.patch` | `Q4_U` (`133 B/256`) INT4 Tensor Core 디코드, DFlash-2 적응형 32-node 트리, `smallops` 퓨전 |
| 2 | `patches/glimmer-w8-attn.patch` | 장문 컨텍스트용 선택적 `W=8` FlashAttention 경로 |
| 3 | `patches/q4-us.patch` | 임의 6-bit 균일 스케일 `GGML_TYPE_Q4_US` (`134 B/256`, `UD-Q4_K_XL` / `Q4_K_M` 지원) |
| 4 | `patches/ampere-prefill.patch` | Amperite 기반 `sm_86` W4A4/W4A8 타일드 프리필 GEMM (`128 × 64`) |
| 5 | `patches/prism-explicit-post.patch` | `explicit-post` Hadamard 부호 모드 지원 |
| 6 | `patches/t2-ternary-sm86.patch` | 선택적 `GGML_TYPE_T2` 무손실 삼진(Ternary) 리패킹 |
| 7 | `patches/iq3-u4.patch` (`326,810 B`) | `GSQ-RCO-IQ3_XXS` 11-모드 엔진 v2 + **1-Shot `Q4_U` 풀 스크래치 언팩** + 568 TOPS 프리필 + SwiGLU 퓨전 |
| 8 | `patches/ampere-longctx.patch` (`65,888 B`) | `NoPE + SWA` Dynamic Block-KV (`AMPERE_BLOCK_KV=1`) + `O(1)` Near-Sparse 글로벌 어텐션 |
| 9 | `patches/ampere-prefill-v2.patch` (`32,615 B`) | 2-Stage `cp.async`, `smallops` 프리필 퓨전, 무스필 Exact `W=8` FA, Wave Chunking |

전체 9개 패치는 `4d2408ea` 기준 클린 분리 워크트리(detached sparse worktree)에서 `git apply --check`와 `git apply`를 모두 통과했습니다(`FILES=80`, `NORM_LF_MISMATCH=0`).

![ampere-turbo 9-패치 아키텍처 및 최종 5종 256K 속도 종합 대시보드](sheet1_arch_and_5config_speed_kr.png)

---

## 2. `GSQ-RCO-IQ3_XXS` 전용 엔진 — v1에서 v2, 그리고 568 TOPS 피벗까지

`INT4-Q4_K`와 `UD-Q4_K_XL`이 `Q4_U`/`Q4_US` 커널 덕분에 고속 궤도에 올라탄 뒤에도, VRAM 여유가 가장 넉넉한 **`GSQ-RCO-IQ3_XXS`**는 복잡한 혼합 양자화 구조 때문에 순정 `1,045.5 tok/s` 프리필, `89.2 tok/s` 단문 디코드에 머물러 있었습니다. 이 격차를 좁히기 위해 2단계에 걸쳐 전용 커널을 새로 설계했습니다.

### 2.1 `IQ3_U4` v2 — 레지스터 스케일 폴딩과 LDC 직렬화 제거 (`72c1aa8`)

- **11-모드 리패킹 및 가드형 `Q80_U4` (type ID `57`):** 기존 2b/3b/4b 컴팩트 리패킹(`IQ1S_U4`, `Q4K_U4` 등)에 더해, `Q8_0`과 동일한 크기(`272 B/256`)로 언팩 없이 `m16n8k32.s8`에 바로 들어가는 `Q80_U4`를 추가했습니다. 모델 로더에 `has_iq` 가드를 두어 `INT4-Q4_K`, `UD-Q4_K_XL`, `mmproj`, 드래프터는 전혀 건드리지 않습니다.
- **Per-256 레지스터 INT8 스케일 폴딩:** `iq8_act_p256` (`2,080 B`) 활성화를 `smallops`와 `dflash2-fuse`까지 직결했습니다(`LLAMA_IQ3_FOLD=1` 기본값, `0`으로 두면 Phase 1 무손실 폴백).
- **LDC-Free FP32 `__frcp_rn` ALU 전환:** 기존 `__constant__` 메모리 기반 8-way `LDC` 직렬화 병목을 FP32 `__frcp_rn` ALU 계산으로 치환하고, `IQ2`/`IQ1` 폴딩 LUT는 읽기 전용 전역 메모리(`__ldg()`)로 이동했습니다.
- **워프 타일링 및 스필 관리:** `iq3x_u4`를 `NT=1, NW=3, NV=1` (`REG=64, STACK=0`)로 고정해 `ffn_down x12` p50 지연을 `3,154.9 us → 2,921.5 us`로 단축했습니다.

그 결과 `IQ3_XXS`는 **추가 VRAM 오버헤드 사실상 0 (`+24 MiB` vs v1, 240K 피크는 순정 대비 `-840 MiB`)** 상태에서 다음과 같이 도약했습니다.

- **단문 5종 평균 Decode:** `89.2` (순정) → `99.9` (v1) → **`116.2 tok/s`** (v2, 순정 대비 **`+30.3%`**)
- **16K Cold Prefill:** `1,045.5` → `1,109.2` → **`1,238.3 tok/s`**
- **240K Decode:** `114.2` → `143.0` → **`164.3 tok/s`** (순정 대비 **`+43.9%`**)
- **정확도 감사 (128-tok KV-cached PPL):** 순정 `6.38973` → v2 `6.41382` (**`ΔPPL=+0.02409`, `+0.377%`**, Top-1 일치 `96.88%`)

### 2.2 실패한 인-GEMM `s4` 프로토타입과 1-Shot `Q4_U` 풀 스크래치 언팩 (`05244c3`)

v2 이후에도 `GSQ-RCO-IQ3_XXS`의 프리필을 `2,000 tok/s` 이상으로 끌어올리기 위해 RTX 3090의 568 TOPS `mma.sync.aligned.m16n8k64.s4` 파이프라인에 도전했습니다.

첫 번째 시도는 각 CTA가 GEMM 루프 내부에서 `IQ3_U4` 가중치를 실시간으로 `s4`로 푸는 **인-GEMM 언팩**이었습니다. NIAH 2/2는 통과했지만 16K 프리필은 **`1,286.9 tok/s` (`W4A4`) / `1,025.5 tok/s` (`W4A8`)**에서 완전히 정체되었습니다. `cuobjdump --dump-sass`로 `Q4_U` 커널과 직접 비교해 보니 원인은 두 가지였습니다.

1. **16배 중복 언팩:** `-ub 1024`에서 `nsets=16`개 CTA가 완전히 동일한 가중치 타일을 각자 16번 다시 풀고 있었습니다.
2. **약 12배 SASS 명령어 폭증:** 256원소 유닛당 `Q4_U`는 약 250개 명령어인 반면, 인-GEMM `s4`는 약 **3,000개 명령어**로 부풀어 명령어 캐시와 레지스터 스케줄링이 무너졌습니다.

해결책은 **발상의 전환**이었습니다. GEMM 안에서 풀지 않고, 레이어마다 `ctx.pool()` 임시 스크래치 버퍼에 **`IQ3_U4 → Q4_U` (`136 B/256`, 영구 가중치 VRAM 증가 `0 MiB`)**로 **딱 1회만 언팩(`iq3u4_unpack_to_q4u_kernel`)**한 뒤, 통합 4개 커널(`iq3u4_q4u_prefill_kernel<P, swiglu>`)로 52/52 이종 SwiGLU까지 단숨에 처리했습니다. 정확도 민감도가 높은 `MODE 10` (`Q8_0` KV 프로젝션)은 무손실 `m16n8k32.s8` 경로를 그대로 유지했습니다.

- **스필 감사 (`cuobjdump --dump-resource-usage`):** `18/18` 전체 커널 **`STACK:0 LOCAL:0`**
- **W8A8 (`BITS=0`) 대비 속도 도약 (245W, `ctx=245,760`):**
  - **W4A8 (`BITS=8`):** 16K `1,199.1 →` **`1,681.5 tok/s` (`+40.2%`)** · 224K `779.8 → 950.5 tok/s` (`+21.9%`) · `ΔPPL=+0.05931` (Top-1 `93.0%`)
  - **W4A4 (`BITS=4`):** 16K `1,199.1 →` **`2,136.0 tok/s` (`+78.1%`)** · 224K `779.8 → 1,081.0 tok/s` (`+38.6%`) · `ΔPPL=+0.23363` (Top-1 `85.2%`)

---

## 3. `DS_SM86` 리서치와 3트랙 실증 A/B — 버린 것과 취한 것

외부 고성능 엔진인 `DS_SM86`(돌쇠엔진)의 아이디어를 그대로 추종하지 않고, 우리 엔진(`ampere-turbo`)의 245W 환경에 실제로 이득이 되는지 **3개 트랙으로 분리해 A/B 검증**했습니다.

1. **Track 1 — `IQ3_XXS` FP16 cuBLAS 프리필 (`폐기 및 롤백`):**
   - `2K: 1,225.4 → 842.9 tok/s (-31.2%)`, `16K: 1,228.3 → 1,052.6 tok/s (-14.3%)`, `64K: 1,047.8 → 968.5 tok/s (-7.6%)`, VRAM `+361 MiB`로 전 구간 회귀했습니다.
   - 원인: GeForce RTX 3090의 FP16 Tensor Core 이론 피크는 INT8의 절반이고, `ubatch=1024`에서 `W_f16`을 DRAM에 썼다 다시 읽는 왕복 트래픽(청크당 약 65 GB)이 `IQ3_U4` 단일 읽기(약 11.7 GB)보다 훨씬 무거웠기 때문입니다. 즉시 롤백했습니다.

2. **Track 3 — `NoPE + SWA` Dynamic Block-KV 캐시 재조립 (`AMPERE_BLOCK_KV=1`, 기본 채택):**
   - 위치 독립적 Walsh-Hadamard 회전과 호환되는 **`4,096`-토큰 Global NoPE KV 블록**을 호스트 RAM(`8 GiB` LRU)에 보관하고, 프리픽스가 재배치되거나 시스템 프롬프트가 바뀌어도 재계산 없이 블록을 즉시 재조립합니다(`tail_min=max(n_swa, 2048)`).
   - `INT4-Q4_K` (`ctx=98,304`) 실증 결과:
     - `cold_ABC` (57,868 tok): `28.98s → 28.93s` (추출 `79.0 ms`, 오버헤드 **`0.27%`**)
     - `reorder_CAB` (57,868 tok, `LCP=0`): `29.04s →` **`5.32s` (`5.46×`**, 블록 정렬 기준 `9.48×`), `exact_match=True`
     - `shifted_sys_BC` (38,080 tok, `LCP=0`): `17.51s →` **`3.52s` (`4.98×`**, 블록 정렬 기준 `5.97×`), `exact_match=True`

3. **Track 2 — `O(1)` Near-Sparse 글로벌 어텐션 (`DECODE=160` 기본, `PREFILL=0` opt-in `64`):**
   - 핵심 발견: `-ctk q8_0 -ctv q8_0` 구성에서는 `fattn.cu`가 아니라 `smallops.cu::so_fuse_attn()`이 프리필·디코드를 모두 담당합니다. 따라서 `smallops-fattn.cuh` 내부의 `smallops_attn<W, SPARSE>`에 희소 블록 인덱싱을 직접 연결해 `Q8_0` KV, `s8`/`f16` Tensor Core, Hadamard V 회전, 게이트, `out_proj` 퓨전을 단 하나도 깨지 않았습니다.
   - 스모크 테스트 중 잡은 버그 2건:
     - 반복 필러 블록에서 점수가 동률일 때 실제 바늘 블록이 밀려나는 **타이 스타베이션(tie starvation)** → 2-패스 히스토그램(`bin > thr` 우선 선별 후 `bin == thr`)으로 해결.
     - 바운딩 박스 중점 대신 **산술 평균(`k_mean`) + 최대 반경(`k_rad`)**으로 블록 바운드를 변경해 `dk=160` 누락을 수정.
   - 효과: **`AMPERE_SPARSE_DECODE=160`**만으로 `IQ3_XXS` 224K Decode가 `57.4 →` **`94.1 tok/s` (`+63.9%`)** 상승했습니다. `AMPERE_SPARSE_PREFILL=64`는 정확도 보수 정책상 기본값 `0`으로 두었으며, opt-in 활성화 시 **`IQ3 W4A4` 224K PP `2,176.3 tok/s` (`105.4s`, `+179.1%`)**, **`INT4` 120K PP `2,521.4 tok/s` (`+51.5%`)**, 전 모드 `SP3` 다중 바늘 **`3/3`** 통과를 확인했습니다.

![GSQ-RCO-IQ3_XXS 전용 커널 진화 및 장문 3트랙 실증 결과](sheet2_iq3_evolution_and_longctx_kr.png)

---

## 4. Option B (`ampere-prefill-v2`) — Sparse 없이 Exact Dense `W4A8` 2,000+ tok/s 돌파

희소 프리필(`AMPERE_SPARSE_PREFILL=64`)을 쓰면 쉽게 2,000 tok/s를 넘지만, 목표를 더 높게 잡았습니다. **100% Exact Dense (`AMPERE_SPARSE_PREFILL=0`) 상태에서 `UD-Q4_K_XL (W4A8)` 프리필을 `2,000 tok/s` 이상으로 돌파하는 것(Option B)**이었습니다. 결과물은 6개 파일(`32,615 B`)의 `patches/ampere-prefill-v2.patch`입니다.

### 단계별 누적 개선 (16K Probe, `UD-Q4_K_XL W4A8`, `SPARSE_PREFILL=0`)

- **Stage 1a (`4×2` SwiGLU + `carveout=100`) — 폐기:** 레지스터는 `170 → 128` (`STACK:0`)로 줄었지만 `grid.y`가 `156 → 312`로 두 배 커지며 `act` L2/HBM 트래픽이 폭증하고 L1이 고갈되어 `1,936.6 → 1,855.6 tok/s (-4.2%)`로 회귀했습니다. 즉시 폐기했습니다.
- **Stage 1b (`8×1` 유지 + 2-Stage `cp.async.cg.L2::128B`):** 활성화 SMEM 재사용을 유지하면서 2-버퍼 비동기 적재와 `fmaf` 간소화를 적용해 **`1,992.1 tok/s` (`+2.9%`)**를 달성했습니다.
- **Stage 2 (`smallops` 프리필 활성화 퓨전, `AMPERE_PREFILL_SO_FUSE=1`):** `smallops_norm_add_norm_u4`와 `smallops_attn_combine_u4`를 프리필까지 확장해 청크당 **FP32 DRAM 왕복 약 `7.42 GB`를 제거**하고 **`2,046.9 tok/s` (`+5.7%`)**로 2,000 tok/s 벽을 넘었습니다. (`so_plan_weights()` 실패 후 더티 `plan.mats.n` 재사용으로 터진 세그폴트 `rc=3221225477`는 `so_plan_weights_prefill()` 최상단 `plan = {};` 초기화로 해결했습니다.)
- **Stage 3 (Spill-Free Exact `W=8` FlashAttention + Wave Chunking):**
  - `so_unpack_rows<W>`를 K/V 순차 패스로 분리해 live register를 반감시켜 **`smallops_attn<8, false>`의 `STACK:8` 스필을 `0 B`로 완전히 제거**했습니다.
  - 비희소 어텐션에 **`-INFINITY` (`0xFC00FC00u`) `__syncthreads_or` 블록 스킵**을 추가해 SWA·인과 마스크로 완전히 가려진 블록의 K/V DRAM 로드·언팩·MMA를 오차 `0`으로 건너뜁니다.
  - `GLIMMER_ATTN_W8=1` 기본값을 `n_rows >= 256`까지 확대하고, RTX 3090의 **82개 SM**에 맞춘 **Wave-Quantization Chunking (`AMPERE_ATTN_WAVE_CHUNKS=1`, `c=4`, 스크래치 `96 MiB` 상한)**으로 웨이브 비용을 `4.00 → 3.25`로 낮췄습니다.

### 결정적 디버깅: 2-Stage `cp.async` WAR 공유 메모리 레이스

속도가 `2,117.2 tok/s`까지 치솟은 직후 돌린 **128-토큰 PPL 결정성 감사**가 치명적인 버그를 잡아냈습니다. 동일 실행을 두 번 반복한 `b8_r1`과 `b8_r2` 사이에서 `ΔPPL=-0.04074`, Top-1 일치 `122/128 (95.31%)`, `max|Δlogprob|=0.729389`라는 비결정성 드리프트가 나타난 것입니다.

원인은 2-Stage 더블 버퍼링 루프 안의 **WAR(Write-After-Read) 공유 메모리 레이스**였습니다. 빠른 워프가 다음 유닛(`u+1`)으로 먼저 진입해 `stage_act(buf=0, u+2)`를 발행하면서, 느린 워프가 아직 `sh_buf[0]`을 읽고 있는 데이터를 덮어쓰고 있었습니다.

루프 구조를 **`u=0` 사전 로드 → `stage_act(nxt, u+1)` → `run_tile(cur)` → `cp_async_wait_all(); __syncthreads();`**로 재배치해 유닛당 배리어 1회를 유지하면서도 WAR 경합을 완전히 차단했습니다. 수정 직후 재감사 결과는 완벽했습니다.

- **`on_r1` vs `on_r2` (재현성):** `ppl=7.09949` vs `7.09949`, **`ΔPPL=+0.00000`**, **`128/128 (100.00%)`**, `max|Δlogprob|=0.000000`
- **`off_b8` vs `on_r1` (v1 vs v2 동등성):** `ΔPPL=-0.00372`, **`128/128 (100.00%)`**
- **`off_b0` (12-bit) vs `on_r1`:** **`ΔPPL=+0.00460`**, `126/128 (98.44%)` (구버전 `off_b8`의 `+0.00832`보다 오히려 정밀도가 더 촘촘해짐)

최종 `UD-Q4_K_XL (W4A8)`는 공식 256K 벤치마크(`--mmproj` 포함, `SPARSE_PREFILL=0`)에서 **`2,062.4 tok/s`**를 기록하며 목표를 완벽하게 달성했습니다.

![Option B Exact Dense W4A8 단계별 돌파 및 WAR 레이스 검증](sheet3_prefill_v2_option_b_and_war_fix_kr.png)

---

## 5. 최종 5종 256K 공식 벤치마크 결과 (v1 → v2)

9-패치 최종 빌드(`b878903`)로 **`INT4-Q4_K`**, **`UD-Q4_K_XL`**, **`GSQ-RCO-IQ3_XXS`** 총 5개 구성을 동일 **`245 W` · `256K` · `--mmproj` · DFlash-2 · `SPARSE_PREFILL=0`** 조건에서 전수 재측정했습니다. 모든 구성이 **NIAH `25/25`, 비전 OCR `20/20`, 엄격 JSON `15/15`**를 통과했으며 평균 전력은 `235.9–239.4 W`, 피크 온도는 `75 °C`, 피크 VRAM은 `23,038 MiB` 이하를 기록했습니다.

| 구성 | 단문 5종 평균<br>(v1 → v2) | 16K PP<br>(v1 → v2) | 32K PP<br>(v1 → v2) | 64K PP<br>(v1 → v2) | 120K PP<br>(v1 → v2) | 240K PP<br>(v1 → v2) | 240K TTFT<br>(단축폭) | 비전 OCR<br>(4/4) | 피크 VRAM<br>(MiB) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **`INT4-Q4_K (W4A4)`** | `178.6 → 176.2` | `2,597.6 →` **`2,917.4`**<br>*(`+12.3%`)* | `2,411.2 →` **`2,667.3`**<br>*(`+10.6%`)* | `2,089.2 →` **`2,301.4`**<br>*(`+10.2%`)* | `1,699.7 →` **`1,866.7`**<br>*(`+9.8%`)* | `1,190.0 →` **`1,308.9`**<br>*(`+10.0%`)* | **`184.2 s`**<br>*(`-18.3 s`)* | `2.01 s` | `22,895` |
| **`INT4-Q4_K (W4A8)`** | `179.4 → 180.9` | `1,928.4 →` **`2,063.8`**<br>*(`+7.0%`)* | `1,813.3 →` **`1,939.7`**<br>*(`+7.0%`)* | `1,594.0 →` **`1,735.0`**<br>*(`+8.8%`)* | `1,337.3 →` **`1,476.8`**<br>*(`+10.4%`)* | `1,008.8 →` **`1,103.1`**<br>*(`+9.3%`)* | `218.4 s`<br>*(`-20.3 s`)* | `2.31 s` | `22,918` |
| **`UD-Q4_K_XL (W4A4)`** | `165.4 → 177.2` | `2,547.9 →` **`2,891.5`**<br>*(`+13.5%`)* | `2,325.6 →` **`2,634.2`**<br>*(`+13.3%`)* | `2,037.3 →` **`2,285.7`**<br>*(`+12.2%`)* | `1,649.0 →` **`1,858.1`**<br>*(`+12.7%`)* | `1,032.2 →` **`1,304.3`**<br>*(`+26.4%`)* | `185.0 s`<br>*(`-48.4 s`)* | **`1.99 s`** | `23,018` |
| **`UD-Q4_K_XL (W4A8)`** | `177.0 →` **`181.5`** | `1,905.8 →` **`2,062.4`**<br>*(`+8.2%`)* | `1,788.0 →` **`1,937.5`**<br>*(`+8.4%`)* | `1,612.2 →` **`1,735.0`**<br>*(`+7.6%`)* | `1,376.4 →` **`1,478.3`**<br>*(`+7.4%`)* | `1,030.3 →` **`1,105.7`**<br>*(`+7.3%`)* | `217.9 s`<br>*(`-15.9 s`)* | `2.27 s` | `23,038` |
| **`GSQ-RCO-IQ3_XXS (W4A8)`** | `121.0 → 117.0` | `1,728.5 →` **`1,747.4`**<br>*(`+1.1%`)* | `1,646.9 →` **`1,660.0`**<br>*(`+0.8%`)* | `1,493.3 →` **`1,513.4`**<br>*(`+1.3%`)* | `1,285.6 →` **`1,314.1`**<br>*(`+2.2%`)* | `976.2 →` **`1,009.6`**<br>*(`+3.4%`)* | `238.7 s`<br>*(`-8.2 s`)* | `2.52 s` | **`22,082`** |

*(참고: `GSQ-RCO-IQ3_XXS (W4A8)`는 구버전 `IQ3_U4 v2 W8A8` 대비 16K 프리필 `+41.1%`, 240K TTFT **`-72.8 s`** 단축되었습니다. `UD-Q4_K_XL (W4A8)`는 240K Decode에서도 **`275.6 tok/s`**로 전체 1위를 기록했습니다.)*

### 실전 선택 가이드

- **품질·단문·초장문 균형 최우선:** **`UD-Q4_K_XL (W4A8)`** — Exact Dense `2,062.4 tok/s`, 단문 평균 `181.5 tok/s`, 240K Decode `275.6 tok/s`
- **최대 프리필 처리량 및 최단 OCR:** **`INT4-Q4_K (W4A4)` (`2,917.4 tok/s`)** 또는 **`UD-Q4_K_XL (W4A4)` (`2,891.5 tok/s`, OCR `1.99 s`)**
- **최소 VRAM 여유 확보:** **`GSQ-RCO-IQ3_XXS (W4A8)`** (`22,082 MiB`, `Q4_US` 대비 약 `956 MiB` 절감)

---

## 6. `DS_SM86 v2.1.5`와의 아키텍처·철학 비교 및 마무리

영감을 받았던 `DS_SM86 v2.1.5`(돌쇠엔진)와 최종 `ampere-turbo` 9-패치 엔진은 어느 한쪽의 일방적 우열이라기보다, **각자 다른 제약과 우선순위**를 선택한 결과물입니다.

| 비교 항목 | `ampere-turbo` (9-Patch) | `DS_SM86 v2.1.5` (공개 사양 기준) |
| :--- | :--- | :--- |
| **양자화 · 포맷** | 표준 GGUF 호환 (`INT4-Q4_K`, `UD-Q4_K_XL`, `GSQ-RCO-IQ3_XXS`) 런타임 무손실 리패킹 | 전용 패킹 포맷 (`FITQ-t4` 등) 중심 최적화 |
| **측정 전력 기준** | RTX 3090 **`245 W`** 고정 (`75 °C` 피크) | RTX 3090 **`290 W`**급 고전력 최대 처리량 지향 |
| **프리필 파이프라인** | 커스텀 `m16n8k64.s4` 2-Stage `cp.async` + `smallops` 퓨전 | `cuBLAS INT8` 중심 고속 프리필 파이프라인 |
| **어텐션 기본 정책** | **Exact Dense 기본** (`SPARSE_PREFILL=0`, opt-in `64`) | 하이브리드 희소 어텐션 적극 활용 |
| **초장문 컨텍스트** | `256K` VRAM `Q8_0` KV + `AMPERE_BLOCK_KV=1` 호스트 LRU | `1M` Pinned Host KV 등 시스템 RAM 오프로드 |
| **멀티모달 · UX** | GPU 비전 + **네이티브 비디오(`MTMD_VIDEO`)** + 무의존성 웹 대시보드 | Zero-VRAM Vision 및 경량 CLI/TUI 운용 |

![최종 5종 부문별 속도 랭킹 및 DS_SM86 아키텍처 비교](sheet4_rankings_and_ds_sm86_comparison_kr.png)

### 주요 런타임 튜닝 환경 변수 요약

| 환경 변수 | 기본값 | 설명 |
| :--- | :---: | :--- |
| `AMPERE_PREFILL_BITS` | `4` (`8` 선택) | `Q4_U`/`Q4_US` 프리필 정밀도 (`4` = W4A4, `8` = W4A8) |
| `AMPERE_IQ3_PREFILL_BITS` | `4` (`8`/`0` 선택) | `IQ3_XXS` 프리필 정밀도 (`0` = 기존 W8A8) |
| `AMPERE_PREFILL_SO_FUSE` | `1` | `smallops` 프리필 `RMSNorm`/`attn_combine → u4_act` 퓨전 |
| `GLIMMER_ATTN_W8` | `1` | 무스필 Exact `W=8` FlashAttention 활성화 |
| `AMPERE_ATTN_WAVE_CHUNKS` | `1` | 82 SM 기준 Wave-Quantization Chunking (`c <= 4`) |
| `AMPERE_BLOCK_KV` | `1` | `4,096`-토큰 Global NoPE 블록 호스트 LRU 재조립 |
| `AMPERE_SPARSE_DECODE` | `160` | 디코드 `O(1)` Near-Sparse 글로벌 어텐션 상한 |
| `AMPERE_SPARSE_PREFILL` | `0` (`64` opt-in) | 프리필 희소 어텐션(기본 꺼짐 = Exact Dense) |

이번 연대기에서 가장 큰 교훈은 **"이론상 빠를 것 같은 최적화"가 실제 RTX 3090에서 번번이 뒤집혔다는 점**입니다. 인-GEMM `s4` 언팩, FP16 cuBLAS 프리필, `4×2` 타일 + `carveout=100` 모두 실측으로 폐기했고, 반대로 2-Stage `cp.async` WAR 레이스는 **128-토큰 PPL 결정성 감사**가 없었다면 조용히 품질을 갉아먹었을 버그였습니다. 모든 가설을 `cuobjdump`, A/B 프로브, PPL/NIAH/OCR 게이트로 검증하며 쌓아 올린 덕분에, `245 W` 단일 RTX 3090 위에서 **속도 · 정확도 · 재현성 · 표준 GGUF 호환성**을 모두 잡은 `ampere-turbo`가 완성되었습니다.
