---
title: RTX 3090에서 Muse Glimmer 1.5 30B — 4대 엔진(glimmer-turbo · Amperite · llama.cpp · Basalt) 속도 완전 비교
date: 2026-12-20
tags: [llm, gpu, inference, benchmark]
summary: RTX 3090 24GB(245W) 환경에서 Meta Muse Glimmer 1.5 30B를 glimmer-turbo, Amperite 0.10.0, llama.cpp b13526, Basalt v0.10.0 4개 엔진으로 실측해 Decode·Prefill·TTFT·비전 OCR·DFlash-2 가속·512K 운용 세팅까지 속도 중심으로 정리했다.
---

> **측정일:** 2026-12-20 · **측정 환경:** NVIDIA GeForce RTX 3090 24GB (`sm_86`, Power Limit **`245 W`**, 드라이버 `610.88`) · `63.6 GiB` RAM · Windows 11  
> **측정 범위:** 정확도 벤치마크(MMLU/KMMLU/ARC 등)는 제외하고 **생성 속도(Decode) · 프리필(Prefill) · TTFT · 비전 OCR 지연 · DFlash-2 OFF/ON · VRAM/전력**만 비교  
> **공통 API 조건:** `temp=0.0` · `ctx=262,144` · Non-Cache Cold Prefill · 전 엔진 DFlash-2 & 비전 활성화

---

## 1. 측정 대상 4대 엔진 및 모델 구성

| 엔진 | 양자화 / 포맷 | KV 캐시 | DFlash-2 | 비전 | 콜드 로드 | VRAM (로드 / 피크) |
| :--- | :--- | :---: | :--- | :---: | ---: | :---: |
| **`glimmer-turbo`** (`sm_86`) | Meta 공식 `INT4-Q4_K` GGUF → 로딩 시 **Compact INT4 (`133B`)** | `q8_0` | `draft-dflash` + **Adaptive Draft Tree (`N=32`)** | `mmproj` GPU (`4096 tok`) | `12.99s` | `21.0 / 21.2 GiB` |
| **Amperite `0.10.0`** (`sm_86`) | `NVFP4` 전용 팩 (`.basalt`, `17.98 GiB`) | `nvfp4` | 팩 내장 (verify-window `16`) | `dynamic` GPU0 | `2.08s` | **`15.6 / 20.6 GiB`** |
| **`llama.cpp b13526`** (`CUDA 12.4`) | Meta 공식 `INT4-Q4_K` GGUF (`14.61+1.75+1.55 GB`) | `f16` *(벤치 시점)* | `draft-dflash` (`n_max=15`, 체인) | `mmproj` GPU (`4096 tok`) | `10.83s` | `23.5 / 23.6 GiB` |
| **Basalt `v0.10.0`** | `NVFP4` 전용 팩 (`.basalt`, Amperite와 공유) | `nvfp4` | 팩 내장 (verify-window `16`) | `dynamic` GPU0 | **`1.30s`** | `15.9 / 20.6 GiB` |

> **Strata 제외 사유:** 공식 `Niko1221/Strata (v0.2.35)`는 현재 Muse Glimmer 1.5 아키텍처를 아직 지원하지 않습니다(이슈 `#10281` 오픈). 비공식 `glimmer15` 포크는 별도 제외했습니다.

---

## 2. 4대 엔진 속도 · 순위 인포그래픽

![Muse Glimmer 1.5 30B 4대 엔진 속도·컨텍스트 비교표](sheet1_museglimmer_4engine_speed_kr.png)

![워크로드별 생성 및 프리필 속도 순위표 (4대 엔진)](sheet2_museglimmer_4engine_rankings_kr.png)

---

## 3. 워크로드별 Decode 속도 & TTFT · 수락률 비교

단위: **`tok/s ↑`** *(괄호 안: 스트리밍 TTFT / 드래프트 수락률 · 평균 수락 길이 `dl`)*.

| 엔진 | 한국어 대화<br>*`conv_ko`* | 파이썬 코드<br>*`code_py`* | 구조화 JSON<br>*`struct_json`* | 영문 산문<br>*`prose_en`* | 한국어 추론<br>*`thinking_ko`* |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **`glimmer-turbo`** | **`91.5`**<br>*`0.19s · 9.8% · dl 2.47`* | **`207.3`**<br>*`0.21s · 31.0% · dl 5.62`* | **`293.8`**<br>*`0.23s · 46.2% · dl 8.11`* | **`111.5`**<br>*`0.21s · 13.7% · dl 3.06`* | **`180.0`**<br>*`0.22s · 26.1% · dl 4.96`* |
| **llama.cpp `b13526`** | `43.7`<br>*`0.31s · 6.2% · dl 1.91`* | `104.2`<br>*`0.29s · 25.3% · dl 4.78`* | `169.1`<br>*`0.32s · 43.8% · dl 7.51`* | `53.4`<br>*`0.28s · 10.7% · dl 2.57`* | `104.8`<br>*`0.31s · 24.3% · dl 4.56`* |
| **Amperite `0.10.0`** | `51.0`<br>*`0.44s · 8% · dl 2.7`* | `90.8`<br>*`0.42s · 32% · dl 4.8`* | `145.5`<br>*`0.44s · 44% · dl 7.7`* | `61.6`<br>*`0.43s · 11% · dl 3.3`* | `92.2`<br>*`0.43s · 20% · dl 4.9`* |
| **Basalt `v0.10.0`** | `42.9`<br>*`0.56s · 7% · dl 2.7`* | `73.2`<br>*`0.56s · 32% · dl 4.7`* | `124.1`<br>*`0.57s · 49% · dl 7.8`* | `50.0`<br>*`0.57s · 12% · dl 3.2`* | `86.3`<br>*`0.56s · 23% · dl 5.5`* |

### DFlash-2 OFF 순수 디코드 속도

| 엔진 | 순수 디코드 (`conv` / `code`) | 측정 경로 | `glimmer-turbo` 대비 |
| :--- | :---: | :--- | :---: |
| **`glimmer-turbo`** | **`51.4 / 51.3 tok/s`** | API (`DFlash-2 OFF`) | 기준 |
| **llama.cpp `b13526`** | `32.2 / 32.0 tok/s` | API (`DFlash-2 OFF`) | `glimmer-turbo` **`+59.6%`** |
| **Amperite `0.10.0`** | `27.7 tok/s` | `basalt-bench --spec 1` | `glimmer-turbo` **`+85.6%`** |
| **Basalt `v0.10.0`** | `21.4 tok/s` | `basalt-bench --spec 1` | `glimmer-turbo` **`+140.2%`** |

- **`glimmer-turbo`가 전 워크로드에서 2위 대비 `+71.8% ~ +98.9%` 앞섰습니다.**
  - 한국어 대화: `91.5 vs 51.0 tok/s` (**`+79.2%`** vs Amperite, **`+109.4%`** vs 순정 `llama.cpp`)
  - 파이썬 코드: `207.3 vs 104.2 tok/s` (**`+98.9%`** vs 순정 `llama.cpp`, **`+128.3%`** vs Amperite)
  - 구조화 JSON: `293.8 vs 169.1 tok/s` (**`+73.7%`** vs 순정 `llama.cpp`, **`+101.9%`** vs Amperite)
- **순정 `llama.cpp` vs Amperite:** `Q4_K` MMQ를 쓰는 순정 `llama.cpp`가 순수 디코드(`32.2` vs `27.7 tok/s`)에서 앞서기 때문에 수락률이 높은 코드·JSON·추론에서 Amperite를 이겼고, 반대로 수락률·평균 수락 길이(`dl`)가 더 잘 나온 한국어 대화(`51.0` vs `43.7`)와 영문 산문(`61.6` vs `53.4`)은 Amperite가 앞섰습니다.

---

## 4. 컨텍스트 깊이별 Cold Prefill & 장문 Decode 스케일링 (`16K → 240K`)

단위: **`PP / Dec tok/s`** *(괄호 안: TTFT / NIAH 검증 결과)*. 모든 구간은 캐시 미사용(`cache_n=0`)으로 측정했습니다.

| 엔진 | `16K` *(`13,959 tok`)* | `32K` *(`27,719 tok`)* | `64K` *(`55,239 tok`)* | `120K` *(`103,399 tok`)* | `240K` *(`206,599 tok`)* |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **`glimmer-turbo`** | **`1,440`** / **`222.7`**<br>*`9.8s · rc=True`* | **`1,390`** / **`261.1`**<br>*`20.1s · PASS`* | **`1,299`** / **`148.6`**<br>*`42.7s · rc=True`* | **`1,152`** / **`172.4`**<br>*`90.1s · PASS`* | **`916`** / **`119.3`**<br>*`226.1s · rc=True`* |
| **Amperite `0.10.0`** | `1,313` / `106.6`<br>*`10.6s · PASS`* | `1,281` / `99.7`<br>*`21.6s · PASS`* | `1,191` / `72.0`<br>*`46.4s · PASS`* | `1,049` / `55.9`<br>*`98.6s · PASS`* | `839` / `38.4`<br>*`246.4s · PASS`* |
| **Basalt `v0.10.0`** | `1,213` / `88.9`<br>*`11.5s · PASS`* | `1,193` / `83.9`<br>*`23.2s · PASS`* | `1,123` / `66.6`<br>*`49.2s · PASS`* | `998` / `41.1`<br>*`103.6s · PASS`* | `805` / `32.9`<br>*`256.7s · PASS`* |
| **llama.cpp `b13526`** | `940` / `140.2`<br>*`14.9s · PASS`* | `931` / `152.0`<br>*`29.9s · PASS`* | `891` / `103.0`<br>*`62.2s · PASS`* | `829` / `80.6`<br>*`125.0s · 64tok 추론`* | `719` / `67.2`<br>*`288.1s · 64tok 추론`* |

- **Prefill 우위:** `glimmer-turbo`는 `16K`에서 `1,440 tok/s`(Amperite 대비 **`+9.7%`**, 순정 `llama.cpp` 대비 **`+53.1%`**), `240K`에서도 `916 tok/s`(Amperite 대비 **`+9.2%`**, 순정 `llama.cpp` 대비 **`+27.4%`**)로 전 구간 1위를 유지했습니다.
- **240K 초장문 직후 Decode:** `glimmer-turbo`가 `119.3 tok/s`를 기록하며 순정 `llama.cpp`(`67.2`), Amperite(`38.4`), Basalt(`32.9`) 대비 압도적인 응답 속도를 보였습니다.
- **NIAH 검증 주석:** `Basalt`/`Amperite`는 49토큰 짧은 NIAH 응답의 SSE 지터를 피하기 위해 서버 로그(`s1 done`)의 `tg`를 사용했으며, 32토큰에서 자동 추론 마무리를 수행합니다. `llama.cpp`/`glimmer-turbo`는 자동 마무리 없이 `max_tokens=64`를 사용했기 때문에 일부 구간이 `reasoning_content` 안에서 종료됐습니다(`glimmer-turbo`는 **5개 구간 모두 추론 텍스트에 정확한 코드 `AMBER-9482-GLIMMER` 인출 확인, `rc=True 5/5`**).

---

## 5. 왜 이 정도 격차가 나는가? — 엔진별 최적화 포인트

### ① `glimmer-turbo` (`llama.cpp e922afc6` + `sm_86` 패치, CUDA `13.2`)
- **Compact INT4 (`144B → 133B`) + INT4 Tensor Core:** Meta 공식 `INT4-Q4_K`의 256-weight 블록 내 중복 scale/offset을 로딩 시 무손실 압축해 VRAM을 절감하고, RTX 3090 INT4 Tensor Core를 직접 사용합니다. 순수 디코드가 `32.2 → 51.4 tok/s`로 크게 뛴 핵심 원인입니다.
- **Adaptive Lossless Draft Tree (`SPEC_TREE_N=32`, `SPEC_TREE_GROW=0.01,0.5,0.8`):** 단순 체인 대신 후보 트리를 검증해 스텝당 수락 토큰 수를 끌어올립니다.
- **`q8_0` KV 퓨전 어텐션 & GPU Top-K:** `f16` KV를 쓰는 순정 `llama.cpp`보다 VRAM을 덜 쓰면서도(`21.2` vs `23.6 GiB` @ `262K`) Prefill과 비전까지 동시에 빨라졌습니다.

### ② Amperite `0.10.0` vs Basalt `v0.10.0` (`NVFP4` `.basalt` 공유, `basalt-bench` 기준)
Amperite에 `Basalt v0.10.0`을 병합한 뒤 `sm_86` 전용 커널(`wgemm_nvfp4_f16_kernel`, `fp4_dense.cu` `vec16` BF16 + `cuBLAS` `128.1 TFLOPS`, `narrow_bf16` 분기 제거, `drafter.cpp` Add 퓨전)을 적용해 동일 팩에서도 확실한 개선을 얻었습니다.

| `basalt-bench` (`-p 16384`, `245 W`) | Basalt `v0.10.0` | Amperite `0.10.0` | 변화 |
| :--- | ---: | ---: | ---: |
| `pp16384` (DFlash-2 OFF / ON) | `1,239 / 1,223 t/s` | **`1,324 / 1,314 t/s`** | **`+6.9% / +7.4%`** |
| `tg conv / struct / prose` (OFF) | `21.4 / 21.2 / 21.5 t/s` | **`27.7 / 27.6 / 27.8 t/s`** | **`+29.3% ~ +30.2%`** |
| `tg conv` (ON, acc) | `64.2 t/s` (`21.2%`) | **`72.8 t/s`** (`20.2%`) | **`+13.4%`** |
| `tg struct` (ON, acc) | `234.5 t/s` (`97.2%`) | **`274.0 t/s`** (`97.1%`) | **`+16.8%`** |
| `tg prose` (ON, acc) | `47.7 t/s` (`14.1%`) | **`54.7 t/s`** (`13.4%`) | **`+14.7%`** |

*(참고: Amperite의 FP16 활성화 반올림 경로로 인해 출력 토큰 수가 Basalt `1200/6162/1200` 대비 `1200/6173/738`로 소폭 다릅니다.)*

### ③ 순정 `llama.cpp b13526` (`CUDA 12.4`)
- 별도 포크 없이 최신 공식 빌드만으로 `INT4-Q4_K` + DFlash-2 + 비전이 동작하며 `f16` KV로도 `262K`가 24GB에 들어갑니다(`23.6 GiB`). 다만 `f16` KV 여유가 얇고 `glimmer-turbo` 대비 Prefill·Decode·비전 모두 절반 수준입니다.

---

## 6. 비전 OCR · 시스템 자원 & 실전 운용 세팅 (`512K` + Basalt 대시보드)

| 엔진 | 비전 OCR (`4/4` exact) | 비전 TTFT | 이미지 인코딩 | VRAM (262K 피크) | 피크 전력 / 온도 |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **`glimmer-turbo`** | **`2.73s`** | **`2.11s`** | `2,028 ms` *(prompt eval)* | `21.2 GiB` | `245.1 W / 71°C` |
| **Amperite `0.10.0`** | `5.74s` | `2.25s` | **`703 ms`** | **`20.6 GiB`** | `244.9 W / 71°C` |
| **Basalt `v0.10.0`** | `6.91s` | `2.94s` | `1,156 ms` | **`20.6 GiB`** | `244.6 W / 74°C` |
| **llama.cpp `b13526`** | `7.51s` | `6.47s` | `6,391 ms` | `23.6 GiB` | `244.3 W / 71°C` |

### 실전 적용한 최종 세팅 요약
벤치마크 이후에는 **`glimmer-turbo`**와 **`llama.cpp`**를 각각 독립 폴더의 **Basalt 대시보드 프록시**로 분리하고, 둘 다 **`512K` (`524,288`) + `q8_0` KV** 및 Pi Agent(`Tailscale`) 연동을 마쳤습니다.

- **`C:\LLM\glimmer-turbo\run-glimmer-turbo.bat` (`512K`, `q8_0` KV):** 로드 `13.10s`, **`VRAM 23.24 GiB`**, `SPEC_TREE_N=32`, `LLAMA_ARG_BATCH=1536`, `--no-context-shift`, `--reasoning-budget 16384`, `--ctx-checkpoints 32`, `--cache-idle-slots`
- **`C:\LLM\llama.cpp\1. run_dashboard.bat` (`512K`, `q8_0` KV):** 로드 `10.74s`, **`VRAM 23.61 GiB`**, 단일 프리셋 `preset.ini`로 정리
- **공통 프록시 기능:** 한국어 Basalt 웹 대시보드(`/`, `/api-monitor`), `max_tokens = ctx - 8 - prompt` 자동 피팅, 누적 토큰/비용(`dashboard.totals.json`), 추론 루프 감시(`ThinkWatch`), `GREEDY_DROPS`, `Win32 Job Object` 좀비 프로세스 방지, Pi Agent `reasoning_effort` 전달

### 한 줄 선택 가이드
- **단일 슬롯 최고 속도 + 512K + 비전:** **`glimmer-turbo`** (`코드 207 / JSON 294 / Prefill 1,440 / 비전 2.73s`)
- **가장 빠른 모델 전환(2초대)과 넉넉한 VRAM 여유(20.6 GiB):** **Amperite `0.10.0`** (`NVFP4` `.basalt` 공유 환경)
- **별도 패치 없는 순정 안정성 / 범용 GGUF:** **`llama.cpp b13526`**
