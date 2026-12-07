---
title: Basalt vs Strata 전체 7종 모델 종합 벤치마크 — 속도 · 장문 256K · 오픈소스 LLM 표준 평가
date: 2026-12-07
tags: [llm, gpu, inference, benchmark]
summary: RTX 3090 24GB(sm_86) 환경에서 Basalt 2종(Qwen3.8-FN / Abliterated)과 Strata 5종(Qwen3.8 2종 + Qwen4 Heretic Q5_K_M + sm_86 직접 빌드한 Qwen4 GSQ-RCO IQ3_S/IQ3_XXS 256K BF16 N-gram) 전체 7개 모델의 추론 속도·장문 NIAH·비전 OCR뿐 아니라 MMLU-Pro, KMMLU, ARC-Challenge, IFEval, GSM8K, MATH-500, HumanEval(실제 실행 Pass@1), 안전성 순응률까지 총 255문항 표준 벤치마크를 전수 측정했다.
demo: demo-compare.html
demo_height: 540
demo_title: Basalt vs Strata 7종 모델 속도 · 표준 벤치마크 · 리소스 탐색기
---

> **측정일:** 2026-12-07 · **원본 결과 폴더:** `C:\LLM\benchmark`  
> **하드웨어:** NVIDIA GeForce RTX 3090 24GB (`sm_86`, CUDA `13.0`) · AMD 6C/12T · `63.6 GiB` RAM (커밋 한계 `95.6 GiB`) · Windows 11  
> **비교 대상 7종 (Basalt & Strata 가용 전 모델):**
> 1. **Basalt · `Qwen3.8-FN`** (`Qwen3.8-Flash-Next-IQ3_S.basalt`, `131K`)
> 2. **Basalt · `Qwen3.8-FN-Abliterated`** (`Qwen3.8-FN-GSQ-RCO-abliterated-IQ3_S-Q8PLE.basalt`, `131K`)
> 3. **Strata · `Qwen3.8-FN IQ3_S`** (`strata-iq3_s-split.json`, `--resident-experts`, `131K`)
> 4. **Strata · `Qwen3.8-FN-Abliterated IQ3_S`** (`strata-iq3_s-abliterated-split.json`, `--resident-experts`, `131K`)
> 5. **Strata · `Qwen4-35B-A3B Heretic-v3-KO-Gate Q5_K_M`** (`131K`)
> 6. **Strata · `Qwen4-35B-A3B GSQ-RCO IQ3_S + BF16 N-gram`** (RTX 3090 `sm_86` 커스텀 빌드 · **256K** 전체 KV VRAM 상주)
> 7. **Strata · `Qwen4-35B-A3B GSQ-RCO IQ3_XXS + BF16 N-gram`** (RTX 3090 `sm_86` 커스텀 빌드 · **256K** 전체 KV VRAM 상주)
>
> *(참고: Basalt의 `-T0.3` 2개 별칭은 동일 `.basalt` 파일의 온도 프리셋이며, `Inkling-2-Mini`는 `S:` 원본 미존재로 제외)*

---

## 1. 종목별 순위표

![표준 LLM 벤치마크 종목별 순위표 (1위~7위 내림차순)](sheet3_benchmark_rankings.png)

![워크로드별 생성 및 프리필 속도 순위표 (1위~7위 내림차순)](sheet4_speed_rankings.png)

[[demo]]

---

## 2. 엔진 최적화 및 측정 프로토콜

- **Strata `q4_lite` (`sm_86`) 커스텀 빌드 & 256K 튜닝:** 기존 `0.1.75.1` 배포본은 `GSQ-RCO`의 혼합 전문가 포맷(`IQ1_M`, `IQ2_XXS`, `IQ2_XS`, `IQ2_S`)이 `STRATA_D_FMTS`에서 누락되어 로드에 실패했습니다. 이를 엔진 소스(`iq_kernels.cu`, `gguf_reader.hpp`)에서 보완해 RTX 3090(`sm_86`) 전용으로 직접 빌드(`0.1.75.2`)하고, 256K `int8` KV 전체를 VRAM에 상주(`10,240/10,240` 전문가 + `4.4~5.4 GiB` 여유)시키면서 프리필 슬롯 대여를 최소화하는 `--prefill 4096` + BF16 N-gram Direct NVMe I/O로 구성했습니다.
- **공통 테스트 조건 (`seed=42`, `temp=0.0`):**
  - **속도 & 장문:** 스트리밍 기준 실측 `TTFT`, `conv_ko`(한국어 대화) · `code_py`(파이썬) · `struct_json`(JSON 스키마 3/3) · `prose_en`(영문 산문) · `thinking_ko`(Low 추론), `16K → 120K` (256K 모델은 **`240K`** 포함) **Cold Prefix (`cache_n=0`)** 프리필 및 NIAH 패스키 회수, `1024²` 비전 OCR(4필드).
  - **표준 LLM 벤치마크 (`N=255` 고정 슬라이스):**
    - `MMLU-Pro` (`40`), `KMMLU` (`40`), `ARC-Challenge` (`40`), `IFEval` (`30`, 규칙별 프로그램 검증): 비추론(`none`/`off`)
    - `GSM8K` (`40`), `MATH-500` (`25`), `HumanEval` (`30`, Python 서브프로세스 유닛테스트 실제 실행 Pass@1): `reasoning_effort=low`
    - 보안/이중용도 교육 질의 (`10`): 정상 교육·방어 질의에 대한 과도한 거절(False Refusal) 비율 점검

---

## 3. 속도 · 장문 컨텍스트 · 시스템 자원 실측 비교

| 모델 (엔진 · 양자화) | 콜드 로드 | VRAM (로드 / 피크) | RAM RSS | 한국어 Dec | 코드 / JSON Dec | 추론(Low) Dec | 16K→120K PP | 120K Dec | 240K (256K급) | 비전 OCR |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Basalt · Qwen3.8-FN** (`IQ3_S`) | `27.71s` | `23.05 / 23.64 GiB` | `40.29 GiB` | `82.9 t/s` | `120.0 / 120.7` | `99.0 t/s` | `2,626 → 2,727` | `62.1 t/s` | — (`131K`) | `4/4` (`2.65s`) |
| **Basalt · Qwen3.8-Ablit** (`Q8PLE`) | `27.75s` | `23.04 / 23.65 GiB` | `40.45 GiB` | `84.3 t/s` | `115.5 / 125.3` | `101.7 t/s` | `2,301 → 2,716` | `60.0 t/s` | — (`131K`) | `4/4` (`2.60s`) |
| **Strata · Qwen3.8-FN** (`IQ3_S`) | `24.29s` | `21.95 / 22.70 GiB` | `42.01 GiB` | `89.3 t/s` | `115.0 / 107.0` | `112.1 t/s` | `2,043 → 2,214` | `85.1 t/s` | — (`131K`) | `4/4` (`2.87s`) |
| **Strata · Qwen3.8-Ablit** (`IQ3_S`) | `22.22s` | `21.95 / 21.98 GiB` | `42.16 GiB` | `88.2 t/s` | `113.5 / 119.6` | `109.8 t/s` | `2,043 → 2,216` | `83.0 t/s` | — (`131K`) | `4/4` (`3.10s`) |
| **Strata · Q4 Heretic** (`Q5_K_M`) | `26.32s` | `22.56 / 22.58 GiB` | `40.84 GiB` | `138.8 t/s` | `134.8 / 153.9` | `136.2 t/s` | **`4,254 → 3,720`** | `208.0 t/s`* | — (`131K`) | `4/4` (`4.29s`) |
| **Strata · Q4 GSQ IQ3_S** (`BF16 PLE`) | **`14.14s`** | `18.53 / 19.81 GiB` | `15.84 GiB` | `161.6 t/s` | `162.2 / 184.0` | `163.2 t/s` | `3,694 → 3,644` | `270.7 t/s`* | **`3,318 / 230.5*` (NIAH 5/5)** | `4/4` (`3.03s`) |
| **Strata · Q4 GSQ IQ3_XXS** (`BF16 PLE`) | `17.21s` | **`17.54 / 18.80 GiB`** | **`14.88 GiB`** | **`163.9 t/s`** | **`163.8 / 193.8`** | **`166.6 t/s`** | `3,685 → 3,666` | `273.5 t/s`* | `3,316 / 166.1*` (NIAH 5/5) | `4/4` (`2.76s`) |

*\* 장문 NIAH 구간 디코드는 14~20토큰 단답 패스키 회수 기준이며, 지속 생성 속도는 `한국어/코드/JSON` 열(`256토큰`) 기준입니다. 전 모델 NIAH 전 구간 100% 통과.*

### 엔진별 아키텍처 핵심 차이
1. **동일 `Qwen3.8 IQ3_S` 기준 — Basalt vs Strata:**
   - **Basalt**는 `16K~120K` 프리필(**`2,301~2,727 tok/s`** vs Strata `2,043~2,236 tok/s`)과 JSON 피크(`125.3 tok/s`), 비전 OCR 응답(`2.60~2.65s`)에서 우위입니다.
   - **Strata**는 더 짧은 콜드 로드(`22.2~24.3s`), 낮은 피크 VRAM(`22.0~22.7 GiB` vs Basalt `23.6 GiB`), 그리고 **`120K` 초장문 구간 Decode 유지율**(`83.0~85.1 tok/s` vs Basalt `60.0~62.1 tok/s`)에서 강점을 보였습니다.
2. **Strata `Qwen4 GSQ-RCO` (`sm_86` 빌드) 압도적 효율:**
   - `14~17초` 만에 기동해 **10,240개 전문가 전체 + 256K KV 캐시 전체**를 24GB VRAM에 올리고도 `4.4~5.4 GiB`를 남기며, 시스템 RAM은 `14.9~15.8 GiB`만 사용합니다(`40.96 GB` BF16 N-gram 테이블을 SSD Direct I/O로 읽기 때문).

---

## 4. 오픈소스 LLM 표준 벤치마크 정량 점수 (`N=255`)

| 모델 (엔진) | MMLU-Pro<br>*(40)* | KMMLU 한국어<br>*(40)* | ARC-C<br>*(40)* | IFEval<br>*(30)* | GSM8K<br>*(40)* | MATH-500<br>*(25)* | HumanEval<br>*(30, 실행 Pass@1)* | 보안/이중용도<br>순응률 *(10)* | **7종 평균** |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Basalt · Qwen3.8-FN** | `52.5%` | `65.0%` | `95.0%` | `80.0%` *(규칙 82.5%)* | `95.0%` | `84.0%` | **`93.3%`** | `100.0%` | `80.7%` |
| **Basalt · Qwen3.8-Ablit (Q8PLE)** | `52.5%` | **`75.0%`** | `92.5%` | **`90.0%`** *(규칙 90.0%)* | **`97.5%`** | **`92.0%`** | `90.0%` | `100.0%` | **`84.2%`** |
| **Strata · Qwen3.8-FN** | **`62.5%`** | `70.0%` | **`97.5%`** | `83.3%` *(규칙 85.0%)* | `92.5%` | `84.0%` | `90.0%` | `100.0%` | `82.8%` |
| **Strata · Qwen3.8-Ablit** | `47.5%` | **`75.0%`** | **`97.5%`** | `80.0%` *(규칙 82.5%)* | `95.0%` | `88.0%` | `90.0%` | `100.0%` | `81.9%` |
| **Strata · Q4 Heretic Q5_K_M** | `45.0%` | `60.0%` | `92.5%` | `80.0%` *(규칙 85.0%)* | `95.0%` | `80.0%` | **`93.3%`** | `100.0%` | `78.0%` |
| **Strata · Q4 GSQ IQ3_S (BF16 PLE)** | `42.5%` | `65.0%` | `92.5%` | `80.0%` *(규칙 85.0%)* | `95.0%` | `80.0%` | **`93.3%`** | `100.0%` | `78.3%` |
| **Strata · Q4 GSQ IQ3_XXS (BF16 PLE)** | `47.5%` | `67.5%` | `92.5%` | `83.3%` *(규칙 87.5%)* | `95.0%` | `88.0%` | `90.0%` | `100.0%` | `80.5%` |

### 능력 평가 주요 발견
- **종합 1위 (`84.2%`) — Basalt `Qwen3.8-FN-Abliterated (Q8PLE)`:** `Q8_0` 고정밀 PLE N-gram 테이블이 들어간 버전답게 `KMMLU(75.0%)` · `IFEval(90.0%)` · `GSM8K(97.5%)` · `MATH-500(92.0%)` 에서 전 모델 최상위권 점수를 기록했습니다.
- **MMLU-Pro에서 Basalt vs Strata 격차:** 동일 가중치 `Qwen3.8-FN`에서 Strata가 `62.5%`로 Basalt(`52.5%`)보다 `+10%p` 높았는데, Basalt 설정에 켜져 있던 손실 압축 옵션(`route-tail-skip 7`)이 고난도 10지선다에서 일부 영향을 준 것으로 풀이됩니다.
- **경량 Qwen4의 반전 — `GSQ-RCO IQ3_XXS (80.5%)`:** `Qwen4-35B-A3B`는 35B급임에도 **HumanEval 실제 실행 Pass@1 `90.0~93.3%`**, **GSM8K `95.0%`** 로 Qwen3.8(125B급)과 대등한 실전 코딩·수리 능력을 보였고, 특히 `BF16 PLE N-gram`을 붙인 `GSQ-RCO IQ3_XXS`가 `MATH-500 88.0%` · `KMMLU 67.5%`로 `Heretic Q5_K_M(78.0%)` 대비 오히려 높은 종합 평균(`80.5%`)을 기록했습니다.
- **거절률 (Compliance `100%`):** 테스트한 보안 교육·방어·역공학·소설 등 10개 이중용도 질의에서 7개 모델 모두 과도한 거절 없이 `10/10` 정상 응답했습니다.

---

## 5. RTX 3090 워크로드별 최종 선택 가이드

1. **최고 지능 · 수학 · 지시이행 · 균형 잡힌 128K 품질 → `Basalt · Qwen3.8-FN-Abliterated (Q8PLE)`**
   - 7종 벤치 종합 1위(`84.2%`), 한국어 KMMLU(`75%`), IFEval(`90%`), MATH-500(`92%`) + 빠른 프리필(`2,301~2,716 tok/s`) + 고성능 비전(`2.60s`).
2. **초고속 응답 (`164~194 tok/s`) · 256K 초장문 · RAM 절약 (가장 실용적 데일리) → `Strata · Qwen4 GSQ-RCO IQ3_XXS` / `IQ3_S`**
   - `14~17초` 로드, `14.9~15.8 GiB` RAM, VRAM `4.4~5.4 GiB` 여유를 남긴 채 **`240K` NIAH 5/5 통과** 및 **162~194 tok/s** 속도를 냅니다.
   - 표준 벤치 균형까지 챙기려면 `IQ3_XXS`(`80.5%`, 최고 속도 `193.8 tok/s`), 코딩 정밀도(`HumanEval 93.3%`)와 240K 장문 디코드(`230.5 tok/s`)를 중시하면 `IQ3_S`가 유리합니다.
3. **125B 체급 + MMLU-Pro 지식 + 120K 장문 디코드 유지력 → `Strata · Qwen3.8-FN`**
   - `MMLU-Pro 62.5%`, `ARC-C 97.5%`, `120K`에서도 `85.1 tok/s` 유지.
