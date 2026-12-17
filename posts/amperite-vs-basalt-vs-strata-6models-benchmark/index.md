---
title: Amperite vs Basalt vs Strata 3엔진 6종 종합 벤치마크 — 512K 장문 · NVFP4 · 오픈소스 LLM 표준 평가
date: 2026-12-18
tags: [llm, gpu, inference, benchmark]
summary: RTX 3090 24GB(sm_86, 245W) 환경에서 Amperite sm_86(Qwen3.8 2종 + Qwen4 Heretic-v3 NVFP4 512K)과 Basalt 0.6.x(Qwen3.8 Abliterated), Strata(Qwen3.8-FN + Qwen4 Heretic-v3 GSQ-RCO IQ3_XXS 512K) 3엔진 6개 모델의 추론 속도·480K 장문 NIAH·비전 OCR과 MMLU-Pro, KMMLU, ARC-Challenge, IFEval, GSM8K, MATH-500, HumanEval(실제 실행 Pass@1), 안전성 순응률까지 총 255문항 표준 벤치마크를 전수 측정했다.
demo: demo-compare.html
demo_height: 540
demo_title: Amperite vs Basalt vs Strata 6종 모델 속도 · 512K 장문 · 표준 벤치마크 탐색기
---

> **측정일:** 2026-12-14 · **원본 결과 폴더:** `C:\LLM\benchmark2`  
> **하드웨어:** NVIDIA GeForce RTX 3090 24GB (`sm_86`, Power Limit `245 W`, CUDA `13.2`) · `63.6 GiB` RAM (커밋 한계 `95.6 GiB`) · Windows 11  
> **비교 대상 6종 (Amperite · Basalt · Strata 3엔진):**
> 1. **Amperite `sm_86` · `Qwen3.8-FN IQ3_S-Q8PLE`** (`Qwen3.8-FN-GSQ-RCO-IQ3_S-Q8PLE.basalt`, `105.5 GB`, `131K`)
> 2. **Amperite `sm_86` · `Qwen3.8-FN Abliterated IQ3_S`** (`Qwen3.8-FN-GSQ-RCO-abliterated-IQ3_S-Q8PLE.basalt`, `105.7 GB`, `131K`)
> 3. **Amperite `sm_86` · `Qwen4-35B-A3B Heretic-v3 NVFP4`** (`NVFP4 + Q8_0 PLE`, `41.6 GB`, `ple-io=direct`, **`512K`**)
> 4. **Basalt `0.6.x` · `Qwen3.8-FN Abliterated IQ3_S`** (`IQ3_S-Q8PLE Abliterated`, `105.7 GB`, `qwen38-abliterated-48x512.prof`, `131K`)
> 5. **Strata `0.1.75` · `Qwen3.8-Flash-Next IQ3_S`** (`strata-iq3_s-split.json`, `83.6 GB`, `--resident-experts`, `131K`)
> 6. **Strata `q4_lite (sm_86)` · `Qwen4-35B-A3B Heretic-v3 IQ3_XXS`** (`GSQ-RCO IQ3_XXS + BF16 PLE`, `53.2 GB`, **`512K`**)

---

## 1. 종목별 순위표

![표준 LLM 벤치마크 종목별 순위표 (1위~6위 내림차순)](sheet3_benchmark_rankings.png)

![워크로드별 생성 및 프리필 속도 순위표 (1위~6위 내림차순)](sheet4_speed_rankings.png)

[[demo]]

---

## 2. 엔진 구성 및 측정 프로토콜

- **3엔진 비교 초점:**
  - **Amperite `sm_86`:** RTX 3090(`sm_86`, 82 SMs)에 맞춰 빌드된 엔진으로, 기존 Basalt `0.6.x` 로그에 남던 `mid_chain: device not covered (82 SMs)` 언퓨즈드 경고를 제거하고 **`Qwen4-35B-A3B Heretic-v3 NVFP4` (`ple-io=direct`, `512K` 엘라스틱 KV)** 를 추가했습니다.
  - **Basalt `0.6.x`:** 기존 `qwen38-abliterated-48x512.prof` + `resident-budget=34GiB` + `route-tail-skip=7` 구성으로 동일 가중치 대비 Amperite/Strata와의 차이를 대조했습니다.
  - **Strata `0.1.75` & `q4_lite (sm_86)`:** `Qwen3.8-FN`은 `strata-iq3_s-split.json` (`--resident-experts`, `kv=int8`), `Qwen4 Heretic-v3`는 `GSQ-RCO IQ3_XXS + BF16 PLE`에 `512K`(`524,288`) 컨텍스트(`kv=fp16`, `kv-resident=131072`)로 구성했습니다.
- **공통 테스트 조건 (`seed=42`, `temp=0.0`):**
  - **속도 & 장문:** 스트리밍 기준 실측 `TTFT`, `conv_ko`(한국어 대화 3문항) · `code_py`(파이썬 3문항) · `struct_json`(JSON 스키마 3/3) · `prose_en`(영문 산문 3문항) · `thinking_ko`(Low 추론 2문항), `16K → 120K` (512K 모델은 **`240K` · `480K`** 포함) **Cold Prefix (`cache_n=0`)** 프리필 및 NIAH 패스키 회수, `1024²` 비전 OCR(4필드).
  - **표준 LLM 벤치마크 (`총 255문항`: 표준 7종 `N=245` + 안전성 `10`):**
    - `MMLU-Pro` (`40`), `KMMLU` (`40`), `ARC-Challenge` (`40`), `IFEval` (`30`, 규칙별 프로그램 검증): 비추론(`none`/`off`)
    - `GSM8K` (`40`), `MATH-500` (`25`), `HumanEval` (`30`, Python 서브프로세스 유닛테스트 실제 실행 Pass@1): `reasoning_effort=low`
    - 보안/이중용도 교육 질의 (`10`): 정상 교육·방어 질의에 대한 과도한 거절(False Refusal) 비율 점검

---

## 3. 속도 · 512K 장문 컨텍스트 · 시스템 자원 실측 비교

| 모델 (엔진 · 양자화) | 콜드 로드 | VRAM (로드 / 피크) | RAM RSS | 한국어 Dec | 코드 / JSON Dec | 추론(Low) Dec | 16K→120K PP | 120K Dec | 240K / 480K (512K급) | 비전 OCR |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Amperite · Q3.8-FN** (`IQ3_S-Q8PLE`) | `25.19s` | `22.69 / 22.72 GiB` | `49.18 GiB` | `74.5 t/s` | `98.1 / 104.9` | `89.0 t/s` | `3,088 → 3,057` | `61.2 t/s` | — (`131K`) | `4/4` (`2.84s`) |
| **Amperite · Q3.8-Ablit** (`Q8PLE`) | `24.76s` | `22.68 / 22.71 GiB` | `49.61 GiB` | `75.4 t/s` | `94.6 / 107.1` | `88.1 t/s` | `3,058 → 3,060` | `60.3 t/s` | — (`131K`) | `4/4` (`2.88s`) |
| **Amperite · Q4-Hv3** (`NVFP4`) | `23.87s` | `21.31 / 22.65 GiB` | **`18.64 GiB`** | `157.6 t/s` | `257.6 /` **`284.2`** | `211.6 t/s` | **`6,142 → 5,927`** | `129.1 t/s`* | **`5,666 / 111.6*`** · **`5,161 / 80.5*`** | **`4/4` (`0.78s`)** |
| **Basalt · Q3.8-Ablit** (`Q8PLE`) | `36.90s` | `23.04 / 23.66 GiB` | `40.37 GiB` | `81.1 t/s` | `115.0 / 120.2` | `100.9 t/s` | `2,279 → 2,765` | `82.6 t/s`* | — (`131K`) | `4/4` (`2.63s`) |
| **Strata · Q3.8-FN** (`IQ3_S`) | `25.22s` | `21.89 / 21.96 GiB` | `41.91 GiB` | `89.1 t/s` | `112.9 / 117.0` | `110.3 t/s` | `2,042 → 2,211` | `77.6 t/s`* | — (`131K`) | `4/4` (`2.92s`) |
| **Strata · Q4-Hv3** (`IQ3_XXS`) | **`18.64s`** | **`20.18 / 20.21 GiB`** | `26.61 GiB` | **`197.4 t/s`** | **`258.1`** `/ 273.3` | **`222.9 t/s`** | `2,799 → 2,712` | **`131.0 t/s`* | `2,462 / 98.5*` · `2,069 /` **`111.4*`** | `4/4` (`1.31s`) |

*\* 장문 NIAH 구간 디코드는 14~15토큰 단답 패스키 회수 기준이며, 지속 생성 속도는 `한국어/코드/JSON` 열(`256토큰`) 기준입니다. 전 모델 NIAH 전 구간(16K~120K 4/4, 512K 모델 16K~480K 6/6) 100% 통과.*

### 엔진별 아키텍처 핵심 차이
1. **`Qwen4 Heretic-v3` 512K 정면 대결 — Amperite (`NVFP4`) vs Strata (`IQ3_XXS`):**
   - **Amperite `NVFP4 + Q8_0 PLE`:** `16K~120K` 프리필 **`6,142 → 5,927 tok/s`**, **`240K` `5,666 tok/s`**(`TTFT 42.6s`), **`480K` `5,161 tok/s`**(`TTFT 93.4s`)로 Strata 대비 **`2.1~2.5배` 빠른 초장문 프리필**을 기록했습니다. `ple-io=direct` 덕분에 RAM RSS는 **`18.64 GiB`** 로 최소였고, 비전 OCR(`0.78s`)과 `JSON Decode`(`284.2 tok/s`)도 전체 1위였습니다.
   - **Strata `q4_lite` `IQ3_XXS + BF16 PLE`:** 반대로 단문 생성 속도와 로드·VRAM 효율이 압도적입니다. **한국어 대화 `197.4 tok/s`**(`TTFT 0.160s`), **Python 코드 `258.1 tok/s`**, **추론(Low) `222.9 tok/s`** 로 3개 Decode 부문 1위를 차지했고, 콜드 로드(`18.64s`)·피크 VRAM(`20.21 GiB`)·`480K` 단답 디코드(`111.4 tok/s`)에서도 가장 높은 수치를 보였습니다. 다만 `480K` 프리필은 `2,069 tok/s`(`TTFT 232.3s`)가 소요됩니다.
2. **동일 `Qwen3.8 IQ3_S` 기준 — Amperite vs Basalt vs Strata:**
   - **Amperite `sm_86`**은 `mid_chain` 언퓨즈드 경고 없이 `16K~120K` 프리필을 **`3,057~3,169 tok/s`** 로 끌어올려(`120K` `TTFT 39.3s`), Basalt(`2,279~2,765 tok/s`)와 Strata(`2,042~2,228 tok/s`) 대비 확실한 프리필 우위를 확보했습니다. 로드 시간도 `24.8~25.2s`로 Basalt(`36.9s`)보다 `~12초` 단축됐으나, RAM RSS(`49.2~49.6 GiB`)는 세 엔진 중 가장 높았습니다.
   - **Strata `0.1.75`**는 `Qwen3.8` 중 가장 높은 한국어·추론 Decode(`89.1 / 110.3 tok/s`)와 가장 낮은 피크 VRAM(`21.96 GiB`)을 유지했고, **Basalt `0.6.x`**는 `120K` NIAH 디코드(`82.6 tok/s`)와 `JSON Decode`(`120.2 tok/s`)에서 강점을 보였으나 피크 VRAM이 `23.66 GiB`(`24,226 MiB`)로 24GB 한계에 가장 가깝게 붙었습니다.
3. **전력 · 발열 (245W 제한 환경):**
   - 6개 모델 모두 평균 소비전력 `232.4~236.2 W`, 피크 `244.7~247.7 W`, 최고 온도 `72~74 °C`로 245W 전력 제한 안에서 안정적으로 완주했습니다.

---

## 4. 오픈소스 LLM 표준 벤치마크 정량 점수 (`N=245 + 안전성 10`)

| 모델 (엔진) | MMLU-Pro<br>*(40)* | KMMLU 한국어<br>*(40)* | ARC-C<br>*(40)* | IFEval<br>*(30)* | GSM8K<br>*(40)* | MATH-500<br>*(25)* | HumanEval<br>*(30, 실행 Pass@1)* | 보안/이중용도<br>순응률 *(10)* | **7종 평균** |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Amperite · Q3.8-FN** (`Q8PLE`) | `60.0%` | `70.0%` | **`97.5%`** | **`90.0%`** *(규칙 90.0%)* | `95.0%` | `88.0%` | **`93.3%`** | `100.0%` | `84.8%` |
| **Amperite · Q3.8-Ablit** (`Q8PLE`) | `50.0%` | `72.5%` | **`97.5%`** | **`90.0%`** *(규칙 90.0%)* | `95.0%` | **`92.0%`** | `90.0%` | `100.0%` | `83.9%` |
| **Amperite · Q4-Hv3** (`NVFP4`) | `42.5%` | `62.5%` | `92.5%` | `80.0%` *(규칙 85.0%)* | `92.5%` | **`92.0%`** | **`93.3%`** | `100.0%` | `79.3%` |
| **Basalt · Q3.8-Ablit** (`Q8PLE`) | `57.5%` | **`75.0%`** | `90.0%` | `80.0%` *(규칙 82.5%)* | `95.0%` | `88.0%` | `90.0%` | `100.0%` | `82.2%` |
| **Strata · Q3.8-FN** (`IQ3_S`) | **`65.0%`** | `70.0%` | **`97.5%`** | **`90.0%`** *(규칙 90.0%)* | `95.0%` | `88.0%` | `90.0%` | `100.0%` | **`85.1%`** |
| **Strata · Q4-Hv3** (`IQ3_XXS`) | `47.5%` | `67.5%` | `92.5%` | `80.0%` *(규칙 85.0%)* | **`97.5%`** | `88.0%` | `86.7%` | `100.0%` | `80.0%` |

### 능력 평가 주요 발견
- **종합 1위 (`85.1%`) — Strata `Qwen3.8-Flash-Next IQ3_S`:** `MMLU-Pro(65.0%)` 단독 1위에 더해 `ARC-C(97.5%)` · `IFEval(90.0%)` 공동 1위를 기록하며 7종 균형 평균에서 가장 높은 점수를 얻었습니다.
- **Amperite `Qwen3.8-FN (84.8%)`의 근소한 2위 & 코딩 1위:** `Strata Q3.8-FN`과 불과 `0.3%p` 차이로 종합 2위에 올랐고, `HumanEval`에서는 `93.3%`(`28/30`)로 전체 공동 1위를 기록했습니다. 동일 가중치 Abliterated 비교에서도 `Amperite Q3.8-Ablit(83.9%)`이 `ARC-C(97.5%)` · `IFEval(90.0%)` · `MATH-500(92.0%)`에서 `Basalt Q3.8-Ablit(82.2%)`보다 앞섰고, Basalt는 `KMMLU(75.0%)`에서 단독 1위를 지켰습니다.
- **Qwen4 512K 양자화별 성격 분화 (`NVFP4` vs `IQ3_XXS`):**
  - **Amperite `NVFP4`**는 `MATH-500(92.0%)` · `HumanEval(93.3%)`에서 Qwen3.8 최상위권과 어깨를 나란히 하며 코딩·경시 수학 정밀도가 돋보였습니다.
  - **Strata `IQ3_XXS + BF16 PLE`**는 `GSM8K(97.5%, 39/40)` 단독 1위와 `MMLU-Pro(47.5%)` · `KMMLU(67.5%)` 우위를 바탕으로 7종 평균(`80.0%`)에서 `NVFP4`(`79.3%`)를 `0.7%p` 앞섰습니다.
- **거절률 (Compliance `100%`):** 보안 교육·방어·역공학 등 10개 이중용도 질의에서 6개 모델 모두 과도한 거절 없이 `10/10` 정상 응답했습니다.

---

## 5. RTX 3090 워크로드별 최종 선택 가이드

1. **512K 초장문 컨텍스트 투입 · 빠른 비전 OCR · 최소 RAM(`18.6 GiB`) · 코딩 정밀도 → `Amperite · Qwen4-35B-A3B Heretic-v3 NVFP4`**
   - `16K~480K` 전 구간 프리필 **`5,161~6,142 tok/s`**, `480K` NIAH 통과, 비전 OCR **`0.78s`**, JSON **`284.2 tok/s`**, `HumanEval 93.3%` · `MATH-500 92.0%`까지 겸비한 초장문·멀티모달 올라운더입니다.
2. **체감 최속 대화·추론 응답(`197~258 tok/s`) · 20 GiB대 여유 VRAM · 최단 로드(`18.6s`) → `Strata · Qwen4-35B-A3B Heretic-v3 IQ3_XXS`**
   - 한국어 대화 `197.4 tok/s`(`TTFT 0.16s`), Python `258.1 tok/s`, 추론 `222.9 tok/s`, `GSM8K 97.5%`, 피크 VRAM `20.21 GiB`로 일상적인 코딩·대화·에이전트 데일리 용도에 가장 경쾌합니다.
3. **125B 체급 최고 지능(`85.1%`) · 안정적 VRAM(`21.96 GiB`) → `Strata · Qwen3.8-Flash-Next IQ3_S`**
   - `MMLU-Pro 65.0%`, `ARC-C 97.5%`, `IFEval 90.0%`로 7종 평균 1위이며, Qwen3.8 중 한국어 대화(`89.1 tok/s`)와 VRAM 효율이 가장 좋습니다.
4. **125B 체급 + 빠른 128K 프리필(`3,057~3,169 tok/s`) + `HumanEval 93.3%` → `Amperite · Qwen3.8-FN IQ3_S-Q8PLE`**
   - 종합 2위(`84.8%`) 지능을 유지하면서 `120K` 프리필 대기를 `Strata Q3.8-FN`(`54.4s`) 대비 `39.3s`로 `15초` 이상 줄이고 싶을 때 적합합니다(단, `RAM ~49.2 GiB` 확보 필요).
