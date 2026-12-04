---
title: Basalt sm_86 커널 최적화 후 vs Strata 풀 아레나 재대결
date: 2026-12-04
tags: [llm, gpu, inference, benchmark]
summary: Basalt 0.6.2에 Ampere(sm_86) dense_tc MMA/cp.async 및 hc8_gr 벡터화 커널과 route-tail-skip=7·34GiB·10워커 설정을 적용한 뒤 Strata 풀 아레나와 4회 교차 비교했다. 단문 코드(최대 134.8 tok/s)·Thinking(124.1 tok/s)·장문 프리필(2,642 tok/s)에서 Basalt가 Strata를 앞섰고, 시스템 여유 RAM도 12 GiB를 유지했다.
demo: demo-opt-compare.html
demo_height: 460
demo_title: Basalt 최적화 전후 및 Strata 풀 아레나 비교 탐색기
---

> **측정일:** 2026-12-04 (여유 RAM `52.8~53.0 GiB` 상태에서 4사이클 교차 실행: Basalt R1 → Strata R2 → Basalt R3 → Strata R4)  
> **하드웨어:** NVIDIA GeForce RTX 3090 24 GB (`sm_86`, 82 SMs) / 63.59 GiB RAM + Pagefile 32 GiB / Windows 11  
> **비교 대상:**  
> - **Basalt 0.6.2 (`sm_86` 최적화 후)** (`run-basalt.bat` · `basalt_config.json`, `Qwen3.8-Flash-Next-IQ3_S.basalt`)  
> - **Strata 0.1.66 (풀 아레나)** (`run-iq3s-tailscale.bat` · `strata-iq3_s.json`, `Qwen3.8-Flash-Next-GSQ-RCO-IQ3_S`)  
> **공통 조건:** `max-context 131,072`, `kv int8`, `kv-resident 32,768`, `vram-reserve-mib 1,024`, `adapt 4/96/0.70`, `route-tail-skip 7`, 동일 `32K/64K/115K` 고정 코퍼스(`cache_n = 0`)

---

## 1. Basalt에 새로 들어간 최적화 내역

직전 비교([이전 글](#/blog/basalt-vs-strata-qwen38))에서 확인됐던 커널 폴백과 설정 차이를 아래와 같이 정리·튜닝해 다시 맞붙였습니다.

### ① 커널 레벨 (`src/models/qwen4exp/kernels/`)
- **`dense_tc.cu` (`__CUDA_ARCH__ >= 800` 활성화):** 기존 Hopper(`sm_90+`) 전용 가드 때문에 RTX 3090(`sm_86`)에서 `fallback: GDN qkv + z without dense_tc_pair` 경고를 내며 빠지던 경로를 Ampere 텐서코어(`mma.sync.aligned.m16n8k32`)와 `cp.async` 더블버퍼링으로 포팅했습니다. 실제 기동 로그에서 **GDN 폴백 경고가 완전히 사라졌습니다.**
- **`hc8_gr.cu` (벡터화 및 메모리 병합):** `hc8_norm`에 `float4` `__ldg` 벡터 로드·스토어를 적용하고, `hc8_down`은 G8 스케일 그룹당 8스레드 배치로 128바이트 코얼레스드 워프 로드를 구성해 루프 내부 셔플을 제거했습니다.
- *(미해결 1건)* `mid_chain` 커널은 여전히 `device not covered (82 SMs, 101376 B optin smem; need 16, 101376): the unfused kernels run` 경고가 남아 있어 추가 개선 여지가 있습니다.

### ② 설정 레벨 (`basalt_config.json` — Strata와 동일 스왑/스킵 정렬)
- `resident-budget-gib`: `32 → 34`
- `pool-workers`: `10` 명시, `prefill-cpu-share`: `0.50`
- `adapt-every`: `1 → 4`, `adapt-swaps`: `64 → 96`, `adapt-decay`: `0.85 → 0.70`
- `route-tail-skip`: `7` 추가 (Strata의 `STRATA_ROUTE_TAIL_SKIP=7`과 동일 조건)

[[demo]]

---

## 2. Basalt 최적화 전 vs 후 성능 변화

동일한 여유 RAM(`~53 GiB`) 환경에서 측정한 직전 빌드 대비 변화입니다.

| 시나리오 (`temperature=0`) | 최적화 전 Basalt | 최적화 후 Basalt (`R1` / `R3`) | 변화 |
| :--- | :---: | :---: | :---: |
| **단문 한국어 (384 tok)** | `81.7 ~ 92.7 tok/s` | **`92.5 ~ 100.8 tok/s`** | **+10 ~ 13%** |
| **단문 코드 (512 tok)** | `101.6 ~ 103.2 tok/s` | **`124.2 ~ 134.8 tok/s`** | **+22 ~ 31%** |
| **추론 ON (`enable_thinking=True`)** | `95.9 tok/s` | **`124.1 tok/s`** | **+29.4%** |
| **비전 `1024²` (콜드 / 웜 인코더)** | `82.6 ~ 87.5 tok/s` (`TTFT 2.03~2.08s`) | **`92.1 ~ 112.9 tok/s`** (`TTFT 1.93~2.12s`) | **+11 ~ 29%** |
| **비전 `3072²` (`4,149` tok)** | `88.1 ~ 124.3 tok/s` (`TTFT 4.90~4.98s`) | **`123.5 ~ 134.6 tok/s`** (`TTFT 4.13~4.24s`) | TTFT **-16%**, 디코드 **+8~40%** |
| **32K 장문 디코드** | `82.4 tok/s` | **`97.4 tok/s`** | **+18.2%** |
| **64K 장문 (PP / Dec)** | `2,532~2,577` / `82.0~96.3 tok/s` | **`2,550~2,604` / `100.2~100.5 tok/s`** | 안정적 `100+ tok/s` |
| **115K 장문 (PP / Dec)** | `2,572` / `78.6 tok/s` | **`2,642` / `93.8 tok/s`** | **+19.3% (Dec)** |
| **115K 재사용 후속 턴** | `TTFT 0.35s` / `63.7 tok/s` | **`TTFT 0.25s` / `84.1 tok/s`** | **+32.0% (Dec)** |

---

## 3. Basalt(최적화 후) vs Strata(풀 아레나) 정면 비교

### ① 단문 · 추론 · 비전 (`R1·R3` vs `R2·R4`)

| 테스트 항목 | Basalt 0.6.2 (최적화 후) | Strata 0.1.66 (풀 아레나) | 우위 |
| :--- | :---: | :---: | :---: |
| **단문 한국어 (384 tok)** | `92.5 ~ 100.8 tok/s` *(TTFT `0.38~0.60s`)* | **`97.0 ~ 108.7 tok/s`** *(TTFT `0.57~0.70s`)* | 디코드 Strata 소폭 / **TTFT Basalt** |
| **단문 코드 (512 tok)** | **`124.2 ~ 134.8 tok/s`** *(TTFT `0.39~0.40s`)* | `107.6 ~ 121.4 tok/s` *(TTFT `0.60~0.63s`)* | **Basalt (+11~15%)** |
| **추론 ON (`enable_thinking=True`)** | **`124.1 tok/s`** (`617` tok, TTFT `0.58s`) | `106.2 tok/s` (`539` tok, TTFT `0.86s`) | **Basalt (+16.9%)** |
| **비전 `1024²` (콜드 / 웜)** | `TTFT 1.93~2.12s` (`1.42s`) · **`92.1~112.9 tok/s`** | `TTFT 2.00~2.02s` (`1.71s`) · `82.1~105.4 tok/s` | **Basalt 소폭 우위** |
| **비전 `3072²` (콜드 / 웜)** | `4,148~4,149` tok · `TTFT 4.13~4.24s` (`2.94s`)<br>PP `1,421~1,498` · Dec **`123.5~134.6 tok/s`** | `1,075~1,076` tok 축소 · **`TTFT 2.04~2.06s`** (`1.68s`)<br>PP `641~650` · Dec `99.4~129.2 tok/s` | Basalt: **4배 해상도+디코드**,<br>Strata: **저토큰 빠른 TTFT** |

> **참고 (조기 종료 사례):** `Basalt R1`의 `short_code_2`는 `118.6 tok/s`로 순항했으나 `route-tail-skip=7` 적용 상태에서 모델이 63토큰 만에 `stop`으로 짧게 마무리했습니다(`short_code_1`은 512토큰 풀 생성 `124.2`, `R3`는 `134.8 tok/s`).

### ② 장문 컨텍스트 순수 프리필 (`cache_n = 0`) & Needle 3/3

| 컨텍스트 길이 (Needle 깊이) | Basalt 0.6.2 (최적화 후) | Strata 0.1.66 (풀 아레나) | 우위 |
| :--- | :---: | :---: | :---: |
| **32K** (`32,050` tok, 25%) | PP `2,028.4 tok/s` (`15.88s`)<br>Dec **`97.4 tok/s`** (`28.95 ms/st`) · Needle ✓ | PP **`2,428.0 tok/s`** (`13.24s`)<br>Dec `85.1 tok/s` (`27.23 ms/st`) · Needle ✓ | PP Strata / Dec **Basalt (+14.5%)** |
| **64K** (`63,978` tok, 55%) | PP **`2,550 ~ 2,604 tok/s`** (`24.66~25.18s`)<br>Dec **`100.2 ~ 100.5 tok/s`** (`24.2~24.6 ms/st`) · Needle ✓ | PP `2,402 ~ 2,422 tok/s` (`26.47~26.68s`)<br>Dec `90.2 ~ 111.4 tok/s` (`25.3 ms/st`) · Needle ✓ | PP **Basalt (+6~7%)** / Dec **동률** |
| **115K** (`114,891` tok, 80%) | PP **`2,641.5 tok/s`** (`43.58s`)<br>Dec `93.8 tok/s` (**`23.01 ms/step`**, 151 tok) · Needle ✓ | PP `2,391.2 tok/s` (`48.11s`)<br>Dec **`110.0 tok/s`** (`24.99 ms/step`, 220 tok) · Needle ✓ | PP **Basalt (+10.5%, -4.5초)**,<br>스텝 시간 **Basalt 우위** (총 tok/s는 Strata 드래프트 수락 우위) |
| **115K 재사용 후속 턴** | `cached 115,041` · **TTFT `0.251s`**<br>Dec `84.1 tok/s` (**`19.64 ms/step`**) | `cached 115,107` · TTFT `0.290s`<br>Dec `84.2 tok/s` (`25.30 ms/step`) | **동률** (TTFT·스텝 시간 Basalt 소폭 앞섬) |

- **스텝당 연산 속도(`ms/step`) 역전:** `115K` 구간에서 Basalt는 **`23.01 ms/step`**(재사용 턴 **`19.64 ms/step`**)까지 내려와 Strata(`24.99 / 25.30 ms/step`)보다 실제 1스텝 처리 시간이 더 빨라졌습니다. (`115K`에서 Strata가 `110.0 tok/s`로 높게 찍힌 것은 해당 턴의 드래프트 수락 개수 `140/181` vs Basalt `81/111` 차이 영향입니다.)
- **32K 프리필 메모:** `64K`(`2,604 tok/s`)와 `115K`(`2,642 tok/s`)의 청크 진행률은 `2,682~2,768 tok/s`를 찍었지만, `32K`(`32,050` tok) 단일 구간은 이번 `R1`에서 `2,028.4 tok/s`(`15.8초`)로 측정되었습니다.

---

## 4. 자원 점유 및 실사용 판정

| 항목 | Basalt 0.6.2 (최적화 후) | Strata 0.1.66 (풀 아레나) |
| :--- | :--- | :--- |
| **기동 시간** | HTTP `1.5~2.6초` + 첫 요청 적재 `22.2~24.1초` | 기동 선적재 `24.4~26.4초` |
| **가중치 적재** | `51.3 GiB` (`cuda0=20.5 GiB`, `ram=30.8 GiB`, `kv=0.8 GiB`) | `46.84 GiB` 풀 아레나 (`43 GiB` 45슬라이스 핀) + `14.02 GiB` VRAM |
| **기동 후 물리 여유 RAM** | **`11.92 ~ 12.09 GiB` 여유** | **`1.75 ~ 1.77 GiB` 여유** (`61.8 GiB` 점유) |
| **VRAM 실측 피크** | `23,786 ~ 23,834 MiB` | `22,877 ~ 22,886 MiB` |
| **GPU 전력 / 온도** | 평균 `231.6~233.2 W` (최대 `244.9 W`) / `70.0~71.4 °C` (최대 `74 °C`) | 평균 `238.7~240.1 W` (최대 `245.3 W`) / `70.6~71.5 °C` (최대 `73 °C`) |

### 최종 결론
이번 `sm_86` 커널(`dense_tc` + `hc8_gr`)과 설정 튜닝으로 **전세가 확실히 뒤집혔습니다.**
- 이제 **Basalt**는 코드(`124~135 tok/s`), Thinking(`124 tok/s`), `64K~115K` 프리필(`2,604~2,642 tok/s`), `115K` 스텝당 시간(`23.0 ms/step`), 고해상도 비전(`4,149 tok`)에서 Strata 풀 아레나와 대등하거나 오히려 앞서면서도, **시스템 물리 RAM을 약 `12 GiB`나 남겨 둡니다.**
- 반면 Strata는 풀 아레나 유지를 위해 기동 시 RAM 여유가 `1.8 GiB` 미만까지 줄어 다른 앱을 조금만 열어도 `mmap` 폴백 위험이 따릅니다.
- 따라서 RTX 3090 + 64GB RAM 환경의 메인 추론 엔진은 **최적화된 `Basalt 0.6.2`로 전환**하는 편이 속도와 시스템 안정성 양쪽에서 가장 유리하며, 남아 있는 `mid_chain`(`82 SMs`) 커널 조건까지 보완하면 한 차례 더 여유가 생길 전망입니다.
