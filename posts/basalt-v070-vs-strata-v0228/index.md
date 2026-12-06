---
title: Basalt 0.7.0 vs Strata 0.2.28 — RTX 3090 사용 가능 5종 모델 실측 비교 분석
date: 2026-12-07
tags: [llm, gpu, inference, benchmark]
summary: RTX 3090 24GB(sm_86) + 64GB RAM 환경에서 현재 Basalt 0.7.0(Qwen3.8 2종)과 Strata 0.2.28(Qwen3.8 2종 · Qwen4-35B-A3B Heretic Q5_K_M) 전체 5개 모델을 동일 조건으로 실측 비교했다. Strata q4-lite 기반 Qwen4 Heretic Q5_K_M이 단문 139 tok/s·51K 프리필 3,962 tok/s·90K 디코드 152 tok/s·여유 RAM 12.8 GiB로 전 항목을 휩쓸었고, 동일 Qwen3.8 IQ3_S 비교에서는 Basalt가 프리필(+12%)·여유 RAM(+10 GiB)·고해상도 비전(4,122 tok)에서 우위를 보였다.
demo: demo-compare.html
demo_height: 540
demo_title: Basalt 0.7.0 vs Strata 0.2.28 — 5종 모델 성능 비교 그래프 탐색기
---

> **측정일:** 2026-12-07 (모델별 단독 실행, 매 시작 시 가용 RAM `53.1 ~ 53.9 GiB` 확보)  
> **하드웨어:** NVIDIA GeForce RTX 3090 24 GB (`sm_86`, 82 SMs, `245 W`) / AMD Ryzen 5 7500F (6C) / `63.59 GiB` RAM / Windows 11 (`Driver 610.88 · CUDA 13.3`)  
> **비교 대상 5종 (사용 가능 전 모델):**
> 1. **Basalt 0.7.0 (`38da720d`) · `Qwen3.8-FN`** (`Qwen3.8-Flash-Next-IQ3_S.basalt`, `81.62 GiB`)
> 2. **Basalt 0.7.0 (`38da720d`) · `Qwen3.8-FN-Abliterated`*** (`Qwen3.8-FN-GSQ-RCO-abliterated-IQ3_S-Q8PLE.basalt`, `105.70 GiB`)
> 3. **Strata 0.2.28 (`209be8e61`) · `qwen3.8-flash-next-iq3_s`** (`strata-iq3_s.json`, GGUF `77.87 GiB` + Pack + MTP)
> 4. **Strata 0.2.28 (`209be8e61`) · `qwen3.8-flash-next-abliterated-iq3_s`** (`strata-iq3_s-abliterated.json`, SC117 GGUF `78.10 GiB` + Pack + MTP)
> 5. **Strata 0.2.28 (`strata-q4-lite 0.1.75.1`) · `qwen4-35b-a3b-custom-heretic-v3-ko-gate-q5-k-m`** (`trunk40 Q5_K_M 22.6 GiB` + `BF16 mmproj`)
>
> **공통 조건:** `max-context 131,072`, `kv int8` (`kv-resident 32,768`), `vram-reserve-mib 1,024`, `temperature=0`, `seed=1` (장문 프리필은 모델별 고유 salt로 `cache_n=0` 강제, `Thinking High` 외 항목은 `reasoning_effort=none`; 각 설정의 `T0.3`/`temp03` 별칭은 동일 가중치이므로 대표 프로파일로 통합 평가)

*(참고: `C:\LLM\basalt\basalt_config.json`의 `Qwen3.8-FN-Abliterated` 항목은 현재 존재하지 않는 `models/qwen38-abliterated-48x512.prof`를 지정해 기본 설정으로는 503 로드가 실패했습니다. 이번 실측에서는 해당 키만 임시 제외한 설정으로 가중치 실제 성능을 측정했습니다.)*

---

## 1. 모델별 메모리 배치 및 기동 특성

| 엔진 · 모델 | 패키지 / 파일 용량 | 기동·적재 시간 | VRAM / RAM 배치 (로그) | 적재 후 여유 RAM | 피크 VRAM · 최고 온도 |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Basalt · Qwen3.8-FN** | `.basalt` (`81.62 GiB`) | HTTP `1.92s` + 적재 **`25.64s`** | `cuda0=20.4G` + `ram=30.9G` (`51.3G`, `kv=0.8G`) | **`12.43 GiB`** | `23.62 GiB` (`24,186 MiB`) · `74 °C` |
| **Basalt · Qwen3.8-Abliterated*** | `.basalt` (`105.70 GiB`) | HTTP `1.88s` + 적재 **`25.99s`** | `cuda0=20.6G` + `ram=30.9G` (`51.5G`, `kv=0.8G`) | **`13.07 GiB`** | `23.61 GiB` (`24,179 MiB`) · `74 °C` |
| **Strata · Qwen3.8 IQ3_S** | GGUF `77.87G` + Pack + MTP | 선적재 **`24.11s`** | 풀 아레나 `46.84G` + VRAM `14.02G` (`7,395`개) | `2.63 GiB` | `22.16 GiB` (`22,694 MiB`) · `73 °C` |
| **Strata · Qwen3.8 Abliterated** | GGUF `78.10G` + Pack + MTP | 선적재 **`22.58s`** | 풀 아레나 `46.84G` + VRAM `13.89G` (`7,319`개) | `2.75 GiB` | `22.19 GiB` (`22,722 MiB`) · `73 °C` |
| **Strata · Qwen4 Heretic Q5_K_M** | `trunk40 22.6G` + `BF16` 비전 | 선적재 **`22.64s`** | RAM `21.29G` + VRAM **`18.83G` (`9,056`개, 99%+ 적중)** | **`12.82 GiB`** | `22.76 GiB` (`23,309 MiB`) · `72 °C` |

- **시스템 메모리 여유 격차:** Strata의 `Qwen3.8 IQ3_S` 2종은 `46.84 GiB` 풀 아레나를 한 번에 잠그기 때문에 기동 직후 물리 RAM 여유가 **`2.6~2.8 GiB`** 만 남습니다. 반면 **Basalt 2종(`12.4~13.1 GiB` 여유)** 과 **Strata `Qwen4 Heretic Q5_K_M`(`12.82 GiB` 여유)** 은 64GB 시스템에서도 여유 RAM을 `12 GiB` 이상 보존합니다.
- **Basalt `Q8PLE`(`105.70 GiB`) 효율:** Abliterated `.basalt` 파일은 `Q8_0` PLE 테이블 때문에 디스크 용량이 `24 GiB` 더 크지만, 실측 RAM 적재량(`30.9 GiB`)과 여유 RAM(`13.07 GiB`)은 순정과 거의 동일했습니다.

[[demo]]

---

## 2. 단문 · 추론 · 비전 실측 비교 (`temperature=0`)

| 테스트 시나리오 | Basalt<br>Qwen3.8-FN | Basalt<br>Abliterated* | Strata<br>Qwen3.8 IQ3_S | Strata<br>Qwen3.8 Abliterated | Strata<br>**Qwen4 Heretic Q5_K_M** |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **단문 한국어 (2회 평균)** | `96.1 tok/s`<br>*(TTFT `0.59s`)* | `93.5 tok/s`<br>*(TTFT `0.47s`)* | `107.3 tok/s`<br>*(TTFT `0.55s`)* | `98.1 tok/s`<br>*(TTFT `0.61s`)* | **`139.3 tok/s`**<br>*(TTFT **`0.23s`**)* |
| **단문 코드 `asyncio` (2회 평균)** | `130.2 tok/s`<br>*(TTFT `0.51s`)* | `124.4 tok/s`<br>*(TTFT `0.54s`)* | `122.5 tok/s`<br>*(TTFT `0.44s`)* | `123.2 tok/s`<br>*(TTFT `0.53s`)* | **`137.2 tok/s`**<br>*(TTFT **`0.22s`**)* |
| **Thinking High (정답률)** | `107.3 tok/s` ✓<br>*(TTFT `0.67s` · 682t)* | `110.0 tok/s` ✓<br>*(TTFT `0.64s` · 768t)* | `108.7 tok/s` ✓<br>*(TTFT `0.96s` · 768t)* | `101.9 tok/s` ✓<br>*(TTFT `0.95s` · 768t)* | **`144.6 tok/s` ✓**<br>*(TTFT **`0.25s`** · 768t)* |
| **비전 `1024²` (콜드 → 웜)** | `1.75s → 0.23s`<br>`71.4 → 95.4 tok/s` ✓ | `1.77s → 0.24s`<br>`78.0 → 88.5 tok/s` ✓ | `2.04s → 1.72s`<br>`88.3 → 102.5 tok/s` ✓ | `2.05s → 1.72s`<br>`94.0 → 107.6 tok/s` ✓ | `3.95s →` **`0.35s`**<br>**`135.5 → 141.8 tok/s` ✓** |
| **비전 `3072²` (콜드 → 웜)** | `3.26s → 0.30s` (`4,122t`)<br>`98.6 → 70.4 tok/s` ✓ | `3.25s → 0.31s` (`4,122t`)<br>`118.0 → 60.3 tok/s` ✓ | `2.07s → 1.70s` (`1,050t`)<br>`93.2 → 85.4 tok/s` ✓ | `2.05s → 1.73s` (`1,050t`)<br>`97.2 → 129.7 tok/s` ✓ | `3.96s →` **`0.36s`** (`326t`)<br>**`136.1 → 138.1 tok/s` ✓** |

- **비전 동작 특성 차이:**
  - **Basalt (`dynamic`):** `3072²` 이미지를 축소하지 않고 `4,122` 입력 토큰 그대로 넣으면서도 콜드 인코드+프리필을 **`3.25~3.26초`** 만에 끝냈고, 동일 이미지 후속 질의는 프리픽스 캐시(`4,100/4,124` 재사용) 덕분에 **`0.30~0.31초`** 로 즉시 응답했습니다.
  - **Strata Qwen3.8 (`max_tokens=1024` 캡):** `3072²`도 `1,050` 토큰으로 축소해 콜드 `2.05~2.07초`로 빠르지만, `vision.elastic: false` 구성 및 이미지 프리픽스 재사용 미적용으로 웜 상태에서도 매번 `1.70~1.73초`가 소요됩니다.
  - **Strata Qwen4 (`BF16 mmproj` CPU 리더):** 최초 1회 인코더 기동이 `3.95초` 걸리지만, 일단 올라온 뒤 웜 상태에서는 **`0.35~0.36초` TTFT · `138~142 tok/s`** 로 가장 빠르게 답을 냅니다.

---

## 3. 장문 컨텍스트 프리필 (`cache_n = 0`) · Needle · 캐시 재사용 비교

동일 코퍼스에 고유 `salt`를 붙여 캐시 적중 없이 순수 프리필 성능을 잰 결과(`51K` ≈ `50.9~52.3K` tok, `90K` ≈ `89.6~92.1K` tok)입니다.

| 장문 테스트 항목 | Basalt<br>Qwen3.8-FN | Basalt<br>Abliterated* | Strata<br>Qwen3.8 IQ3_S | Strata<br>Qwen3.8 Abliterated | Strata<br>**Qwen4 Heretic Q5_K_M** |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **`51K` 순수 프리필 (PP / TTFT)** | `2,616 tok/s` (`19.84s`) | `2,571 tok/s` (`20.41s`) | `2,359 tok/s` (`21.61s`) | `2,360 tok/s` (`21.85s`) | **`3,962 tok/s` (`12.99s`)** |
| **`51K` 디코드 / Needle 55%** | `115.2 tok/s` ✓ | `122.7 tok/s` ✓ | `93.8 tok/s` ✓ | `95.2 tok/s` ✓ | **`154.0 tok/s` ✓** |
| **`90K` 순수 프리필 (PP / TTFT)** | `2,741 tok/s` (`33.33s`) | `2,736 tok/s` (`33.74s`) | `2,418 tok/s` (`37.14s`) | `2,423 tok/s` (`37.48s`) | **`3,748 tok/s` (`24.16s`)** |
| **`90K` 디코드 / Needle 80%** | `95.2 tok/s` ✓ | `89.5 tok/s` ✓ | `97.7 tok/s` ✓ | `86.7 tok/s` ✓ | **`152.1 tok/s` ✓** |
| **`90K` 재사용 턴 (TTFT / Dec)** | `0.45s` · `63.6 tok/s` | `0.52s` · `74.2 tok/s` | `0.49s` · `70.6 tok/s` | `0.46s` · `81.4 tok/s` | **`0.26s` · `142.4 tok/s`** |

- **`Qwen4-35B-A3B` vs `Qwen3.8-Flash-Next`:** 모델 체급(35B A3B vs 125B급 A6B) 차이 덕분에 Qwen4는 `51K/90K` 프리필이 **`3,748~3,962 tok/s`**, 디코드가 **`152~154 tok/s`** 로, `90K` 컨텍스트에서도 다른 125B급 모델의 단문 속도보다 빠릅니다.
- **동일 `Qwen3.8 IQ3_S` 기준 엔진 비교:** Basalt 0.7.0이 `51K`/`90K` 모두에서 Strata보다 **`+9~13%` 빠른 프리필**(`2,736~2,741` vs `2,418~2,423 tok/s`)을 기록해 `90K` 첫 응답 대기가 약 `3.7~4.1초` 짧았습니다. 다만 Basalt 0.7.0 로그에도 `mid_chain: device not covered (82 SMs)` 언퓨즈드 경고는 여전히 남아 있습니다.

---

## 4. 종합 분석 및 선택 가이드

1. **코딩 · 에이전트(`pi`) · 한국어 · 장문 속도 + RAM 여유 모두 원할 때 → `Strata · Qwen4 Heretic Q5_K_M`**
   - 단문(`137~145 tok/s`), `90K` 장문(`152 tok/s`, PP `3,748 tok/s`), 웜 비전(`0.35s`)까지 전 항목 1위이며, `Q5_K_M` 양자화이면서도 GPU 전문가 히트율이 **`97.5~99.5%`** 에 달해 PCIe 스왑 병목이 거의 없습니다. 여유 RAM도 `12.8 GiB` 남아 백그라운드 IDE·브라우저 운용이 편합니다.
2. **125B급(`Qwen3.8-Flash-Next`) 지식/추론 + 고해상도 비전 + 멀티태스킹 안정성 → `Basalt · Qwen3.8-FN` / `Abliterated`**
   - 동일 `IQ3_S` 기준으로 Strata보다 프리필이 빠르고, `3072²` 이미지를 `4,122` 토큰 원본으로 읽으며, RAM을 `12.4~13.1 GiB` 남겨 두어 장시간 작업 시 안정적입니다. *(단, `basalt_config.json`의 누락 `.prof` 경로 정리 필요)*
3. **웹 대시보드 원클릭 전환 + 무검열 125B 백업 → `Strata · Qwen3.8 Abliterated IQ3_S`**
   - 새로 추가한 `run-tailscale.bat` + 대시보드 모델 스위처에서 **Qwen4 ↔ Qwen3.8 순정 ↔ Qwen3.8 Abliterated** 를 바로 오갈 수 있다는 운영 편의성이 큽니다. 단, 기동 시 RAM 점유가 크므로(`여유 2.7 GiB`) 대용량 앱을 정리한 상태에서 띄우는 편이 안전합니다.
