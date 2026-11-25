---
title: Strata로 Qwen3.8-Flash-Next IQ3_S 실사용 및 속도 튜닝 기록
date: 2026-11-25
tags: [llm, gpu, inference, benchmark]
summary: RTX 3090 24GB + 64GB RAM 환경에서 Strata로 Qwen3.8-Flash-Next IQ3_S를 31개 세션(약 654만 토큰) 실사용하며 남긴 운용 기록과 0.1.66 속도 튜닝 정리.
demo: demo-tuning.html
demo_height: 440
demo_title: Strata Qwen3.8 IQ3_S 실사용 및 튜닝 데이터
---

> **테스트 및 실사용 환경 (2026-11-03 ~ 11-25, 누적 31세션 / 5,818요청 / 6,544,213토큰 생성)**
> - **CPU:** AMD Ryzen 5 7500F (6코어 12스레드, Zen 4 / AVX-512) — Pool Worker 5개 + Host 1개
> - **RAM:** 64 GB DDR5-5600 (`Crucial 32GB × 2`, 실가용 63.6 GiB) + Pagefile 32 GB (커밋 한계 95.6 GiB)
> - **GPU:** NVIDIA GeForce RTX 3090 24 GB (`sm_86`, PCIe Gen4 x16 실측 H2D 26.3~26.8 GB/s, Windows 11)
> - **모델:** `Qwen3.8-Flash-Next-GSQ-RCO-IQ3_S` (전문가 총 46.84 GiB) + MTP (`Q2_0 S2`, VRAM 837 MiB) + GPU Vision (`719 MiB`)
> - **최신 메모리 배치 (S31):** 전체 Arena `46.84 GiB` RAM 로드 (`5.96 GiB/s`) + VRAM 캐시 `7,545`슬롯(`14.30 GiB`) + KV `int8` (`--kv-resident 32768`, `1.55 GiB` RAM)

---

## 1. 운용 개요

`Qwen3.8-Flash-Next IQ3_S`는 전문가 아레나 `46.84 GiB` RAM과 VRAM `23 GB` 수준을 점유합니다. 31개 세션 로그(`strata-iq3_s.log`)에서 속도 차이가 발생한 지점은 크게 두 가지입니다.

1. **기동 시점의 가용 RAM (`Arena` vs `mmap` 폴백):**  
   브라우저·IDE 등 다른 앱을 켠 채 기동해 가용 RAM이 `42~44 GiB`로 모자라면 `mmap` 폴백(`FileExpertSource`)으로 들어가며 `--adapt-async 1` 등 Arena 전용 경로가 잠깁니다(S29: `46.2 tok/s`). 반대로 RAM `47 GiB` 이상 여유를 둔 상태에서 기동하면 `46.84 GiB` 전체 Arena가 로드되어 `82.3~88.4 tok/s`까지 올라갑니다(S30·S31).
2. **`0.1.66` 기본 스위치 보정:**  
   `0.1.56~0.1.59` 대비 `0.1.66`에서 보수적으로 바뀐 기본값(`TailSkip=0`, `NOWAIT=0`, `VERIFY_DEVICE_HITS=1`, `adapt 2/192`)을 되돌리고 `--adapt-async 1`, `EXCHANGE_ROTATE=1`, `EXPDEC=1` 등을 적용하는 과정의 변화입니다.

```text
[S04/S12] 0.1.56~0.1.59 (평균 71.6, 최대 115.0 tok/s · 39.6 ms/step)
    │  0.1.63+ 업그레이드: TailSkip/NoWait 해제 + 과다 스왑 + PCIe=0.00
    ▼
[S24/S25] 0.1.66 기본값 (평균 43.5~49.6 tok/s · 66.0~72.3 ms/step)
    │  TailSkip=7 + NOWAIT=1 + ROTATE=1 + EXPDEC=1 (가용 RAM 부족 시 mmap 폴백)
    ▼
[S28/S29] mmap 구간 (S28 장문 최대 96.2 / S29 7.2K 장문 생성 46.2 tok/s · 50.3 ms/step)
    │  RAM 52.4~52.7 GiB 확보(Arena 진입) + --adapt-async 1 + VERIFY_DEVICE_HITS=0
    ▼
[S30/S31] Arena + 비동기 스왑 (S30 82.3 tok/s → S31 12,157토큰 생성 88.4 tok/s · 25.0 ms/step)
```

아래 탐색기에서 세션별 속도 추이, A/B 실험 결과, 스텝 시간 시뮬레이터를 확인할 수 있습니다.

[[demo]]

---

## 2. 세션별 실측 성능 추이

| 세션 | 엔진 | 주요 변경 설정 | 요청 수 | 평균 속도 | 최대 속도 | **1스텝 시간 (`ms/step`)** | 스텝당 전진 | 캐시 히트율 | 평균 컨텍스트 |
| :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **S04** | `0.1.56` | 과거 기본값 (`TailSkip=7`, `NOWAIT=1`, `pcie=0.55`, `mmap`, `7674`슬롯) | 381 | 70.9 tok/s | **108.4** | **44.4 ms** | 2.78 tok | **90.0%** | 59.1K |
| **S12** | `0.1.59` | 과거 기본값 (`TailSkip=7`, `NOWAIT=1`, `pcie=0.55`, `Arena`, `7843`슬롯) | 424 | **71.6 tok/s** | **115.0** | **39.6 ms** | 2.74 tok | 88.4% | 78.6K |
| **S24** | `0.1.66` | 신규 기본값 (`TailSkip=0`, `NOWAIT=0`, `pcie=0.00`, `2/192`) | 416 | 49.6 tok/s | 84.7 | 66.0 ms | 3.21 tok | 77.7% | 67.7K |
| **S25** | `0.1.66` | `--pcie-frac 0.35` 추가 (그 외 `0.1.66` 기본값) | 72 | 43.5 tok/s | 72.2 | 72.3 ms | 3.12 tok | 81.9% | 75.0K |
| **S26** | `0.1.66` | `+NOWAIT=1`, `+adapt 4/96/0.70`, `+WDDM_FLOOR=0` | 30 | **57.8 tok/s** | 69.5 | **54.3 ms** | 3.10 tok | 77.4% | **101.8K** |
| **S27** | `0.1.66` | `+SELECT_TWO_PASS`, `+ROUTED_STREAM`, `+HOST_CORE=sibling` | 29 | 48.2 tok/s | 66.6 | 68.7 ms | 3.17 tok | 79.3% | 52.9K |
| **S28** | `0.1.66` | `sibling` 제거, `+TAIL_SKIP=7`, `+ROTATE=1`, `+EXPDEC=1`, `+SPLIT=1` (`mmap`) | 125 | **65.1 tok/s** | **96.2** | **51.4 ms**<br>*(최단 **30.5 ms**)* | **3.25 tok** | **82.9%**<br>*(최대 93.2%)* | **75.8K** |
| **S29** | `0.1.66` | `+adapt-async 1`, `+VERIFY_DEVICE_HITS=0` (`mmap` 폴백 `43.5 GiB`) | 7 | 59.1 tok/s | 77.9 | 50.3 ms | 2.86 tok | 85.8% | 75.6K |
| **S30** | `0.1.66` | **Arena 복귀 (`52.4 GiB`)**, `--pcie-frac 0.35`, `--adapt-async 1` | 1 | **82.3 tok/s** | 82.3 | **25.4 ms** | 2.09 tok | **93.5%** | 7.2K (`6,995`tok 생성) |
| **S31** | `0.1.66` | **Arena 복귀 (`52.7 GiB`)**, **`VERIFY_DEVICE_HITS=0`** (`pcie 0.45`), **`--adapt-async 1`** | 1 | **88.4 tok/s** | 88.4 | **25.0 ms** | 2.21 tok | **93.2%** | 7.2K (`12,157`tok 생성) |

---

## 3. 실측 로그 관찰: Arena 복귀와 `--adapt-async 1` 대조 (S28~S31)

### ① `mmap` vs `Arena` + `--adapt-async 1` 동일 프롬프트 대조 (S29 · S30 · S31)
동일한 `prompt=7,225` 장문 생성 테스트를 조건만 바꿔 연속 3회 측정한 결과입니다.

| 세션 | RAM 적재 상태 | PCIe 분담 | Adaptive 스왑 방식 | 생성 토큰 / 소요 시간 | **평균 속도** | **1스텝 시간** | 캐시 히트율 | KV VRAM 히트 |
| :--- | :--- | :--- | :--- | :--- | :---: | :---: | :---: | :---: |
| **S29** | `mmap` (`43.47 < 46.84 GiB`) | 자동 `0.55` | `mmap` 폴백 (비동기 잠금) | `17,887` tok / `386.9s` | **46.2 tok/s** | `50.3 ms` | 85.8% | 97.03% |
| **S30** | **Arena (`52.4 GiB`, `6.02 GiB/s`)** | 고정 `0.35` | `blocking` | `6,995` tok / `85.0s` | **82.3 tok/s** | **`25.4 ms`** | **93.5%** | **99.93%** |
| **S31** | **Arena (`52.7 GiB`, `5.96 GiB/s`)** | **동적 `0.45`** (`CPU 89us` 측정) | **`--adapt-async 1` (비동기 1,376라운드)** | `12,157` tok / `137.5s` | **88.4 tok/s** | **`25.0 ms`** | **93.2%** | **99.94%** |

- **Arena 복귀 효과 (`46.2` → `82.3 tok/s`):** 기동 시 가용 RAM을 47 GiB 이상 확보해 `46.84 GiB` 전체를 Arena에 올리자 `1스텝 시간`이 `50.3 ms`에서 **`25.4 ms`**로 절반 가까이 줄었습니다.
- **비동기 스왑 + 동적 PCIe 효과 (`82.3` → `88.4 tok/s`):**
  - `--adapt-async 1`이 Arena 모드에서 작동하며 **1,376라운드 동안 `108,323`개 전문가를 백그라운드로 교체**했습니다(라운드당 `26.2 ms`, 인라인 선택 오버헤드 `0.15 ms`).
  - `STRATA_VERIFY_DEVICE_HITS=0` 상태에서 엔진이 5코어 CPU 풀 처리 시간(`89 us/expert = 23.0 GB/s`)과 PCIe 링크(`26.6 GB/s`)를 실측 비교해 **`pcie_frac`을 `0.50 → 0.45`로 자동 조정**했습니다.
  - S31의 Prefill 속도는 `7,225`토큰 `4,163 ms`(**`1,735.5 tok/s`**), 윈도우 워밍업은 `411 ms`까지 내려갔습니다.

### ② S28 실전 장문(72K~115K) 운용 기록 (`mmap` 상태에서도 최대 96.2 tok/s)
실제 코딩·에이전트 작업에 물려 쓰면서 찍힌 S28(125요청, 평균 컨텍스트 75.8K)의 주요 요청 수치입니다.

| 프롬프트 길이 (재사용 토큰) | 신규 읽기 / Prefill 시간 | 생성 토큰 / 소요 시간 | 실측 속도 | 드래프트 수락 |
| :--- | :--- | :--- | :---: | :---: |
| `72,806` (`72,724` reused) | `82` tok | `337` tok / `3,504 ms` | **96.2 tok/s** | `231 / 280` (82.5%) |
| `79,177` (`79,137` reused) | `40` tok | `1,389` tok / `14,631 ms` | **94.9 tok/s** | `970 / 1,162` (83.5%) |
| `81,650` (`81,434` reused) | `216` tok | `196` tok / `2,117 ms` | **92.6 tok/s** | `137 / 170` (80.6%) |
| `86,444` (`86,403` reused) | `41` tok | `204` tok / `2,326 ms` | **87.7 tok/s** | `149 / 196` (76.0%) |
| `104,093` (`103,893` reused) | `200` tok | `1,530` tok / `19,053 ms` | **80.3 tok/s** | `1,324 / 1,434` (92.3%) |
| `111,662` (`111,481` reused) | `181` tok (`980 ms`) | `2,183` tok / `28,665 ms` | **76.2 tok/s** | `1,531 / 2,030` (75.4%) |

- **프롬프트 재사용:** 104K~114K 구간에서도 변경된 수십~200토큰만 `0.3~0.9초` 만에 읽고 바로 디코드에 들어갑니다.
- **Suffix Drafts + MTP:** 과거 문맥과 겹치는 코드 출력 구간에서 `suffix drafts`가 겹쳐 수락률 `80~92%`가 나오며 104K 구간에서도 `80.3 tok/s`를 유지했습니다.

---

## 4. 속도 개선 요인

### ① `STRATA_ROUTE_TAIL_SKIP=7`
- VRAM 캐시(7,508~7,545개)에 없는 미스 전문가 중 Top-10 하위 랭크(Rank 7~9)이면서 윈도우 내 모든 토큰이 하위로만 고른 미스 전문가(~95%)를 건너뛰어 6코어 CPU와 PCIe 병목을 줄입니다.

### ② `STRATA_ADAPT_NOWAIT=1` + `--adapt-every 4 --adapt-swaps 96 --adapt-decay 0.70` + `--adapt-async 1`
- `NOWAIT=1`로 전문가 교체 복사 중 GPU가 멈추는 Sync Stall(10~15 ms/step)을 없애고, `every 2 / swaps 192`(2토큰당 480 MB 스왑) 과부하를 `4 / 96`으로 낮췄습니다.
- 여기에 Arena 환경에서 `--adapt-async 1`을 켜자 스왑 복사 지연이 완전히 백그라운드로 빠져 `ms/step`이 **`25.0 ms`**까지 내려갔습니다.

### ③ `STRATA_VERIFY_DEVICE_HITS=0` (동적 PCIe 분담 vs `--pcie-frac 0.35`)
`0.1.66`은 RTX 3090에서 `STRATA_VERIFY_DEVICE_HITS=1`을 기본 활성화해 PCIe 분담을 0.00으로 고정하고 미스 전문가를 전부 6코어 CPU에 할당합니다. 통제 A/B 벤치마크(`benchmark_ab_results.json`)에서도 `--pcie-frac 0.35` 적용만으로 즉각적인 상승이 확인됐습니다.

| 실험 조건 | 코딩 (250 tok) | 한국어 (250 tok) | 멀티턴 2차 (7.1K ctx) |
| :--- | :---: | :---: | :---: |
| **Baseline** (`VERIFY_DEVICE_HITS=1`, `pcie=0.00` 강제) | 45.1 tok/s | 51.4 tok/s | 48.9 tok/s |
| **Cache Only** (`--conversation-cache-mib 1536`) | 51.3 tok/s | 46.3 tok/s (-9.9%) | 52.7 tok/s |
| **PCIe Only** (`--pcie-frac 0.35`) | **54.9 tok/s (+21.7%)** | **55.4 tok/s (+7.8%)** | **61.5 tok/s (+25.8%)** |
| **Both** (`Cache + PCIe 0.35`) | 54.6 tok/s | 50.8 tok/s | 55.7 tok/s |

최종 `strata-iq3_s.json`에서는 고정 `--pcie-frac 0.35` 대신 **`STRATA_VERIFY_DEVICE_HITS=0`**을 설정해, 엔진이 CPU 속도(`23.0 GB/s`)와 PCIe 링크(`26.6 GB/s`)를 실측해 최적 비율(`0.45`)을 자동 선택하도록 변경했습니다.

### ④ `STRATA_WDDM_VRAM_FLOOR=0` — VRAM 캐시 `7,098` → `7,545` 슬롯 (`+447개`)
- Windows WDDM이 강제하던 `1,280 MiB` 예약 하한을 풀어 `--vram-reserve-mib 700` 설정이 적용되도록 했습니다. 프리필 속도도 Arena 환경에서 `0.8초 (18.5~18.8 GB/s)`로 단축됐습니다.

### ⑤ `STRATA_EXCHANGE_ROTATE=1` + `STRATA_EXPDEC=1` + `STRATA_QSA_SPLIT_ATTN=1`
- **`STRATA_EXCHANGE_ROTATE=1`:** RAM ↔ VRAM 스왑 시 호스트 메모리 `memcpy`를 포인터 교체로 대체해 수백 GB 단위 호스트 복사를 없앴습니다.
- **`STRATA_EXPDEC=1` + `STRATA_QSA_SPLIT_ATTN=1`:** `sm_86` 환경에서 Gate/Up Shared Memory 스테이징과 QSA 어텐션 분할을 켜서 윈도우 워밍업(`607 ms → 411 ms`)과 GPU 커널을 가속했습니다.

### ⑥ Prefill 및 학습 프로필 최적화
- `STRATA_SELECT_TWO_PASS=1` + `STRATA_PREFILL_ROUTED_STREAM=1`: 전체 블록의 **99.8%**를 경량 1패스 TF32로 처리해 Prefill(`1,735.5 tok/s`)을 가속했습니다.
- `expert-profile-learned.bin`: 24,576슬롯 기준으로 핫 전문가를 10요청마다 저장해 세션 재기동 직후부터 `93%`대 히트율을 확보합니다.

---

## 5. 속도 저하 요인

### ① `STRATA_HOST_CORE=sibling` — 스텝 지연 `+14.4 ms` (`54.3ms` → `68.7ms`)
- Windows GPU 인터럽트가 들어오는 0번 논리 코어의 SMT 형제 스레드(1번)에 호스트 워커가 배치되면서 물리 파이프라인과 L1/L2 캐시 경합이 발생했습니다. `first`로 원복해 해결했습니다.

### ② `0.1.63+` 기본 정책 변경 (`TailSkip=0`, `NOWAIT=0`, `adapt 2/192`, `VERIFY_DEVICE_HITS=1`)
- 재현성·정확도 우선 기본값으로 바뀌며 하위 랭크 연산 + 매 스왑 GPU 대기 + 2토큰당 480 MB 스왑 + PCIe GPU 분담 0%가 동시에 걸려 속도가 반토막 났던 구간입니다.

### ③ `--conversation-cache-mib 1536` 강제 고정 및 RAM 여유 부족
- 이미 46.84 GiB Arena가 RAM을 쓰는 상태에서 별도 대화 캐시를 고정하면 Windows 커밋 한계(`95.6 GiB`) 여유가 줄어들어 역효과가 났습니다. S30/S31에서는 가용 RAM 여유에 따라 자동으로 비활성(`off`)되거나 장문 스냅샷(`2,471 MiB`)을 건너뜁니다.

### ④ 기동 시 RAM 부족(`< 46.84 GiB`)으로 인한 `mmap` 폴백
- S28·S29처럼 기동 시 가용 RAM이 `42.7~43.5 GiB`로 `46.84 GiB`에 못 미치면 `FileExpertSource` (`mmap` 경로)로 폴백되며 `--adapt-async 1`이 비활성화됩니다. 동일 프롬프트(`7,225` tok) 기준 **S29(`46.2 tok/s`) vs S31(`88.4 tok/s`)**로 약 **2배 차이**가 발생했습니다.

### ⑤ 작업 특성: 짧은 턴, 100K+ 컨텍스트, 드래프트 수락률
- `--adapt-every 4` 구조상 20~30스텝 만에 끝나는 짧은 턴은 캐시 적응 전 종료되어 히트율이 낮습니다.
- 100K+ 컨텍스트에서는 `--kv-resident 32768`을 넘는 7만~8만 토큰의 KV가 RAM에서 스트리밍되며 대역폭을 나눠 씁니다.
- S31(`25.0 ms/step`)은 장문 산문/설명 생성이라 수락률 `60.3%`(`2.21 tok/step`)였는데도 `88.4 tok/s`가 나왔고, 수락률 `80%+`(`3.3~3.5 tok/step`) 코딩 턴과 겹치면 100 tok/s 이상도 노릴 수 있는 상태입니다.

---

## 6. 현재 확정 세팅 (`strata-iq3_s.json` / `strata-iq3_s-temp03.json`)

| 분류 | 적용된 옵션 / 값 | 핵심 역할 |
| :--- | :--- | :--- |
| **디코드 핵심** | `STRATA_ROUTE_TAIL_SKIP=7` | 하위 랭크 미스 전문가(~95%) 스킵으로 CPU/PCIe 병목 제거 |
| | `STRATA_VERIFY_DEVICE_HITS=0` | `pcie_frac` 강제 0 해제 (엔진 실측 기반 `0.45` 자동 분담) |
| | `STRATA_ADAPT_NOWAIT=1`, `--adapt-async 1` | 비동기 적응형 스왑으로 GPU 정지 제거 (`26.2 ms/round`) |
| | `--adapt-every 4 --adapt-swaps 96 --adapt-decay 0.70` | 2/192 과다 스왑 방지 및 PCIe 부하 축소 |
| | `STRATA_EXCHANGE_ROTATE=1` | 스왑 시 호스트 `memcpy` 제거 |
| **GPU 커널 / VRAM** | `STRATA_SM86_DOWN_WS=1`, `STRATA_EXPDEC=1`, `STRATA_QSA_SPLIT_ATTN=1` | `sm_86` 전문가/어텐션 커널 가속 (`411 ms` 워밍업) |
| | `STRATA_WDDM_VRAM_FLOOR=0`, `--vram-reserve-mib 700` | VRAM 전문가 캐시 `7,545`슬롯 확보 (`14.30 GiB`) |
| **Prefill / 프로필** | `STRATA_SELECT_TWO_PASS=1`, `STRATA_PREFILL_ROUTED_STREAM=1` | 99.8% 1패스 TF32 Prefill 가속 (`1,735.5 tok/s`) |
| | `expert-profile-learned.bin` (`save_every: 10`) | 워크로드 핫 전문가 학습 및 기동 시 `0.8초` 프리필 |
| **샘플링 프리셋** | `strata-iq3_s-temp03.json` (`temperature: 0.3`) | 코딩·에이전트 작업용 저온도 분리 설정 |
| **호스트 스레드** | `STRATA_HOST_CORE` 미설정 (`first` 유지) | 6코어 Ryzen에서 SMT 인터럽트 경합 방지 |

> **운용 메모**
> 1. **기동 시 RAM 확보 (가장 중요):** S29(`46.2 tok/s`) vs S31(`88.4 tok/s`) 차이에서 확인되듯, 시작 시점에만 브라우저 등을 닫아 가용 RAM **47 GiB 이상**(`S30/S31`은 `52.4~52.7 GiB`)을 확보해야 `Arena + --adapt-async 1`이 작동합니다.
> 2. **Large Pages 활성화:** 관리자 PowerShell에서 `terminal\tools\windows\enable_large_pages.ps1` 실행 후 재로그인 시 `VirtualAlloc error 1314` 해소가 가능합니다.
> 3. **VRAM 여유 관리:** S31 기준 요청 시작 시 여유 VRAM이 `869 MiB`(경고선 1 GiB 미만)입니다. 그래픽 앱을 동시에 많이 쓰는 경우 `--vram-reserve-mib`를 `700` → `896`으로 높여 두면 안전합니다.
