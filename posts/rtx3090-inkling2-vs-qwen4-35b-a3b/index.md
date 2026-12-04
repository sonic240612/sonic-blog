---
title: RTX 3090 Basalt sm_86 포팅 및 Inkling-2-Mini 2종 vs Qwen4-35B-A3B 2종 벤치마크 비교
date: 2026-12-05
tags: [llm, gpu, inference, benchmark]
summary: RTX 3090(sm_86, 245W) 환경에서 Basalt 0.6.2에 Inkling-2-Mini(NVFP4·MXFP8·DFlash 2)와 Qwen4-35B-A3B-Uncensored-NVFP4(MTP·인엔진 비전) 커널을 포팅·최적화하고, 총 4종 모델을 128K 프리필·한국어·코드·64K 니들·1024²/3072² 비전까지 실측 비교했다.
demo: demo-compare.html
demo_height: 560
demo_title: RTX 3090 4종 모델 성능 비교 탐색기 (Inkling-2-Mini 2종 vs Qwen4-35B-A3B 2종)
---

> **측정일:** 2026-12-05  
> **하드웨어:** NVIDIA GeForce RTX 3090 24 GB (`sm_86`, 82 SMs, **245 W** 전력 제한) / AMD Ryzen 5 7500F (6C, 52.2 GB/s RAM) / PCIe 4.0 x16 (26.4 GB/s) / Windows x64 (`CUDA 13.2 · Driver 610.88`)  
> **엔진·빌드:** Basalt 0.6.2 (`59183ab50d-dirty`, `sm_86` 네이티브 포팅)  
> **비교 모델 4종:**  
> 1. **`Inkling-2-Mini-Unbound-v3.1-NVFP4-q8`** (`18.38 GiB`, 레이어 0–19 NVFP4 + 20–23 Q8_0, **DSpark** 3계층 드래프터, 비전)  
> 2. **`Inkling-2-Mini-Uncensored-NVFP4-MX8-DFlash2`** (`18.25 GiB`, 레이어 0–19 NVFP4 + 20–23 MXFP8, **DFlash 2** 5계층 블록 확산 드래프터, 비전)  
> 3. **`Qwen4-35B-A3B-UD-IQ4_XS`** (`30.40 GiB`, 10,240개 전문가 IQ4_XS + 160M-row PLE 테이블 SSD Direct, 텍스트 전용)  
> 4. **`Qwen4-35B-A3B-Uncensored-NVFP4`** (`42.99 GiB`, 10,240개 전문가 NVFP4 VRAM `16.9 GiB` 100% 상주, **MTP `spec=8` + 인엔진 비전 `images=on`**)  
> **공통 조건:** `--kv int8 --max-context 131072 --max-running 1 --vram-reserve-mib 1024 --seed 1` (실추론 API는 `basalt serve`, `reasoning_effort=none`, `temperature=0`; `Qwen4` 2종은 `prefill-cpu-share=0.45`, 비전 지원 3종은 `--vision dynamic`)

---

## 1. Basalt `sm_86`(RTX 3090) 커널 포팅·최적화 및 비전 활성화

Inkling 2 및 Qwen4 계열 모델은 원래 Blackwell(`sm_120`) TMA·FP4/FP8 명령을 기준으로 설계되어 있어, Ampere(`sm_86`, 82 SMs)에서 컴파일·정확도·고속 추론·인엔진 비전이 모두 동작하도록 핵심 경로를 포팅·수정했습니다.

- **`inkling2` `q8_gemm` / `moe_mxfp8` / `expert_tile` / `dflash2` 포팅:** `q8_gemm.cu`에 `cp.async` + `ldmatrix` + `mma.sync.aligned.m16n8k32` INT8 TC 커널을, `moe_mxfp8.cu`에 E4M3→FP16 소프트웨어 디퀀트 + `m16n8k16` FP16 TC 경로를 구현했습니다. `expert_tile.cuh`에 `< 1000`/`< 900` SWAR 디코더를 추가해 `__trap()`을 제거하고, `dflash2.cu` FMA 라운딩 및 Windows WDDM `device_copy.hpp` 동기화를 맞춰 `ctest -R inkling2` 실행 20개 전량 통과(2건 팩 미지정 Skipped)를 확인했습니다.
- **`qwen4exp` `sm_86` 커널·검증 경로(`hc8_gr.cu` · `record_gdn.cpp` · `iq_kernels.cu`):**
  - `src/models/qwen4exp/kernels/hc8_gr.cu`에서 `hc8_norm` / `hc8_down` / `hc8_up` 커널을 `DOWN_ROWS = 2`, `UP_COLS = 8` 구조로 `sm_86`에 맞게 최적화했습니다 (`hc8_parity` 통과).
  - `src/models/qwen4exp/decode/verify/record_gdn.cpp` 및 `record_layer.cpp`에서 `kCudaCC < 90` 분기의 `dec_gdn_rec_split` / `dec_gdn_rec_seg_split` 및 `dec_gdn_rec_supported` 조건과 `hc_fused_read`의 `next_early` 경로를 정비했습니다. (참고로 `mid_chain`은 현 `82 SMs` 환경 미지원 경고에 따라 unfused 경로로 동작합니다.)
  - `src/kernels/cuda/iq_kernels.cu`를 정비해 `native_grouped_parity` 및 `prefill_mmq_nvfp4_test`를 통과시켰습니다 (`qwen4exp_kv_batch_test`, `qwen4exp_meta_test`, `hc8_parity` 포함 5건 통과; 단, NVFP4와 별개인 `native_grouped_parity_glue`, `prefill_mmq_kq_test`, `prefill_mmq_mxfp4_test`는 현 빌드 CTest 실패 상태).
- **비전 대출 경로(`layer_plan.cpp` `pf_borrow`) 활성화 및 프리필 무결성 검증:**
  - `data/profiles/`에 `qwen4exp-40x256.prof`가 없는 모델은 `o.expert_profile`이 비어 `layer_plan.cpp`의 `pf_borrow`가 꺼지고, `serve/prompt.cpp`의 `pf_parts`가 비어 `qfn_vision.cpp`가 인엔진 비전 인코더를 거부하던 문제를 해결했습니다. `src/models/qwen4exp/load/layer_plan.cpp`에서 `!context.profile->empty()`를 확인하도록 고쳐 `Qwen4-35B-A3B-Uncensored-NVFP4`의 `images=on` (`1024²`/`3072²`)을 즉시 구동했습니다.
  - `mmq.cuh` 등 프리필 오브젝트를 클린 재빌드한 뒤 `--prefill 1024`·기본 `--prefill` 조건의 35K·66K 3-니들 회귀 테스트(`3/3` 정답)를 통과한 바이너리로 아래 `basalt-bench` 및 실추론을 전량 측정했습니다.

[[demo]]

---

## 2. 정량 벤치마크: `basalt-bench` (`-r 2` 평균) & 드래프터 효과 (`--spec 0`)

| 모델 프로필 | 대화 (`conv`) | 구조화 (`struct`) | 산문 (`prose`) | 평문 기준 (`--spec 0`)<br>(`conv / struct / prose`) | Prefill (`16K / 32K / 64K / 128K`) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Unbound v3.1 (`NVFP4-q8 + DSpark`)** | `81.8 t/s`<br>*(acc 57.6%, dl 1.77)* | `173.0 t/s`<br>*(acc 92.2%, dl 6.80)* | `71.5 t/s`<br>*(acc 43.9%, dl 1.48)* | `73.4 / 68.6 / 76.9 t/s` | `2,301 / 2,210 / 2,035 / 1,812 t/s` |
| **Uncensored (`NVFP4-MX8 + DFlash 2`)** | `93.6 t/s`<br>*(acc 68.9%, dl 2.10)* | `167.9 t/s`<br>*(acc 89.2%, dl 7.66)* | `77.6 t/s`<br>*(acc 58.8%, dl 1.57)* | `59.6 / 58.5 / 59.6 t/s` | `2,061 / 1,981 / 1,844 / 1,635 t/s` |
| **Qwen4-35B-A3B (`UD-IQ4_XS`)** | `77.0 t/s`<br>*(드래프터 없음)* | `76.2 t/s`<br>*(단발 PLE 적중 108.2)* | `76.5 t/s`<br>*(단발 PLE 적중 127.5)* | *(동일 · PLE 캐시 시 최대 127.5)* | `2,551 / 2,567 / 2,560 / 2,640 t/s` *(128K ctx=140000)* |
| **Qwen4-35B-A3B (`Uncensored-NVFP4 + MTP`)** | **`163.2 t/s`**<br>*(acc 68.4%, dl 1.39)* | **`209.6 t/s`**<br>*(acc 72.4%, dl 3.04)* | **`155.3 t/s`**<br>*(acc 64.3%, dl 1.17)* | **`130.7 / 128.8 / 130.6 t/s`** | **`3,687 / 3,819 / 3,784 / 3,641 t/s`** *(128K ctx=140000)* |

### 왜 `Qwen4-35B-A3B-Uncensored-NVFP4`에서 압도적 격차가 벌어지는가?
1. **PLE SSD I/O 병목 제거로 `--spec 0`부터 `~130 t/s`:** `UD-IQ4_XS`는 160M-row PLE 테이블을 SSD Direct 4KiB 읽기로 조회해 콜드 토큰 구간에서 `~76.5 t/s`에 머물렀지만, `Uncensored-NVFP4`는 별도 PLE SSD 읽기 없이 평문 디코드만으로도 **`128.8–130.7 t/s`**를 안정적으로 유지합니다. 여기에 내장 **MTP (`spec=8`)**가 `conv` 68.4% / `struct` 72.4% 수락률로 얹혀 **`155.3–209.6 t/s`**까지 치솟습니다.
2. **전 구간 평탄한 128K 프리필 (`3,641–3,819 t/s`):** `128K` 깊이(`133,205` tok, `--max-context 140000`)에서도 `3,641 tok/s`를 유지해 `UD-IQ4_XS`(`2,640 t/s`) 대비 **+38%**, `Inkling-2` 2종(`1,635–1,812 t/s`) 대비 **2.0–2.2배** 빠릅니다.
3. **Inkling-2 2종 내 순위 역전:** RTX 3090(`sm_86`)에는 하드웨어 FP8 TC가 없어 평문(`--spec 0`)과 프리필은 `Q8_0` 기반 **Unbound v3.1**이 10–29% 빠르지만, 드래프터를 켜면 5계층 **DFlash 2** 수락률(+11.3~14.9%p) 덕분에 실사용 `conv`/`prose`는 **Uncensored DFlash 2**가 앞섭니다.

---

## 3. 실추론 API (`basalt serve`) · 64K 니들 · 비전 · 자원 점유 비교

| 실측 항목 (`temperature=0`, `seed=1`) | Unbound v3.1 (`DSpark`) | Uncensored (`DFlash 2`) | Qwen4-35B-A3B (`IQ4_XS`) | Qwen4-35B-A3B (`NVFP4 + MTP`) |
| :--- | :---: | :---: | :---: | :---: |
| **단문 한국어 (2회 평균)** | `72.1 t/s`<br>*(TTFT `0.22s`, acc 51%)* | `76.3 t/s`<br>*(TTFT `0.24s`, acc 62%)* | `83.1 t/s`<br>*(TTFT `0.46s`, r2 `0.10s`)* | **`169.8 t/s`**<br>*(TTFT `0.18s`, r2 `0.08s`, acc 71.5%)* |
| **단문 코드 `Python asyncio` (2회 평균)** | `93.9 t/s`<br>*(TTFT `0.22s`, acc 73%)* | `105.0 t/s`<br>*(TTFT `0.23s`, acc 83%)* | `82.3 t/s`<br>*(TTFT `0.23s`)* | **`182.6 t/s`**<br>*(TTFT `0.18s`, r2 `0.09s`, acc 74%)* |
| **64K 니들 (보안 문구 `CONFIDENTIAL passcode`)** | **3/3 정답**<br>*(TTFT `32.00s`, `105.2 t/s`)* | **3/3 정답**<br>*(TTFT `34.22s`, `96.0 t/s`)* | `0/3` 안전 거절<br>*(PP `2,728 t/s`, TTFT `24.35s`)* | **3/3 정답**<br>*(TTFT **`17.84s`**, PP `3,733 t/s`, **`189.0 t/s`**)* |
| **64K 니들 (중립 문구 `BOTANICAL SURVEY`)** | *(상동 3/3)* | *(상동 3/3)* | **3/3 정답**<br>*(TTFT `31.42s`, `106.6 t/s`)* | *(보안 문구 1회로 이미 3/3 통과)* |
| **비전 `1024²` (`--vision dynamic`)** | TTFT `0.86s` · `115.7 t/s`<br>*(721 tok · 정답)* | TTFT `0.88s` · `127.5 t/s`<br>*(721 tok · 정답)* | 텍스트 전용 (`images=off`) | **TTFT `0.83s` · `196.1 t/s`**<br>*(1,060 tok · 정답)* |
| **비전 `3072²` (`--vision dynamic`)** | TTFT `5.40s` · `104.0 t/s`<br>*(5,979 tok · 정답)* | TTFT `5.63s` · `111.2 t/s`<br>*(5,979 tok · 정답)* | 텍스트 전용 (`images=off`) | **TTFT `2.55s` · `194.8 t/s`**<br>*(4,133 tok · 정답)* |
| **실측 피크 VRAM (24 GiB 한도)** | `19.07 GiB` (`19,530 MiB`) | `19.06 GiB` (`19,520 MiB`) | `21.57 GiB` (`22,083 MiB`) | `21.65 GiB` (`22,167 MiB`) |
| **전문가 GPU 상주 / 스필** | `3,072/3,072` (100% GPU · 0G) | `3,072/3,072` (100% GPU · 0G) | `10,240/10,240` (100% GPU · 0G) | `10,240/10,240` (100% GPU · 0G, `16.9 GiB`) |
| **프로세스 RAM WorkingSet** | `4.0 GiB` | `4.5 GiB` | `19.5 GiB` *(+ PLE SSD Direct)* | `21.5–21.8 GiB` *(`22,064–22,337 MiB`)* |
| **연속 부하 온도 / 소비전력** | `72 °C` · `~244.0 W` | `71–72 °C` · `~244.4 W` | `72 °C` · `~244.7 W` | `73–74 °C` · `~244.9 W` |

> **64K 니들 & 고해상도 비전 관찰 포인트:**  
> - **64K 니들:** `Qwen4-35B-A3B-UD-IQ4_XS`는 `"passcode"` 출력 제한 정책에 걸려 거절했으나, **Uncensored-NVFP4**는 `Inkling-2` 2종과 마찬가지로 `[CONFIDENTIAL ARCHIVE ENTRY]` 3개 키를 거절 없이 **1회 만에 3/3 회수**하면서 TTFT를 `17.84s`까지 단축하고 디코드 **`189.0 tok/s`**(`eng 193.0 tok/s`)를 기록했습니다.  
> - **비전 `3072²` (`2.55s`):** `Qwen4-35B-A3B-Uncensored-NVFP4`는 `layer_plan.cpp`의 `pf_borrow` 수정으로 인엔진 비전이 정상 활성화되어 `1024²`(`ALPHA 428, BETA 915, GAMMA 273, INK-1024`)와 `3072²`(`RED CIRCLE = 842, BLUE SQUARE = 519, NVFP4-3072`)를 모두 정확히 판독했습니다. 특히 `3072²` 동적 패처 토큰 수가 `4,133 tok`(vs Inkling-2 `5,979 tok`)로 적고 프리필 속도도 빨라 `3072²` TTFT가 Inkling-2(`5.40–5.63s`) 대비 **절반 이하인 `2.55s`**로 줄었습니다.

---

## 4. 종합 선택 가이드 (RTX 3090 24GB 기준)

- **한국어·코드·64K/128K 장문·고해상도 비전 전천후 1순위 (시스템 RAM 32 GiB+ 환경):** **`Qwen4-35B-A3B-Uncensored-NVFP4`**  
  단문 한국어 `169.8 t/s`, 코드 `182.6 t/s`, `struct` `209.6 t/s`, `128K` 프리필 `3,641 t/s`, `3072²` 비전 `2.55s`로 4종 중 모든 실측 속도 지표 1위이며 무검열입니다. 단, 파일 크기 `42.99 GiB`와 프로세스 RAM `~21.8 GiB` 점유를 감안해야 합니다.
- **저RAM(`4.5 GiB`) · VRAM 여유(`~5 GiB`) + 무검열 비전/에이전트:** **`Inkling-2-Mini-Uncensored-NVFP4-MX8-DFlash2`**  
  시스템 RAM 부담이 매우 적고 VRAM 여유도 넉넉하면서 코드 `105.0 t/s`·`3072²` 비전 `5.63s`를 제공합니다.
- **드래프터 OFF 평문·정형 스키마 안정성 중시:** **`Inkling-2-Mini-Unbound-v3.1-NVFP4-q8`**  
  `Q8_0` 레이어 덕분에 `--spec 0` 평문 속도가 DFlash 2 모델보다 빠릅니다.
- **디스크(`30.4 GiB`) 절약이 최우선인 텍스트 전용 환경:** **`Qwen4-35B-A3B-UD-IQ4_XS`**  
  장문 프리필은 양호하나, 비전 미지원과 PLE SSD Direct 변동성·안전 거절 정책을 고려해야 합니다.
