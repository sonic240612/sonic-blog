---
title: Basalt vs Strata — Qwen3.8-Flash-Next IQ3_S 교차 벤치마크 후기
date: 2026-12-04
tags: [llm, gpu, inference, benchmark]
summary: RTX 3090 24GB(sm_86)·여유 RAM 53.3 GiB 환경에서 Strata 풀 아레나(0.1.66)와 Basalt 0.6.2(로컬 sm_86 포팅)를 4회 번갈아 실측 비교한 결과. 디코드 속도는 풀 아레나·TailSkip이 켜진 Strata(97~120 tok/s)가, 장문 프리필(2,577 tok/s)·메모리 여유(14.7 GiB 잔여)·고해상도 비전은 Basalt가 앞섰다.
demo: demo-compare.html
demo_height: 460
demo_title: Basalt vs Strata — Qwen3.8-Flash-Next IQ3_S 교차 벤치마크 탐색기
---

> **측정일:** 2026-12-04 (여유 RAM `53.3 GiB` 확보 후 4사이클 교차 재측정: Strata R1·R3 ↔ Basalt R2·R4)  
> **하드웨어:** NVIDIA GeForce RTX 3090 24 GB (`sm_86`, 82 SMs) / 63.59 GiB RAM + Pagefile 32 GiB / Windows 11  
> **비교 대상:**  
> - **Strata 0.1.66** (`run-iq3s-tailscale.bat` · `strata-iq3_s.json`, `Qwen3.8-Flash-Next-GSQ-RCO-IQ3_S`)  
> - **Basalt 0.6.2** (`run-basalt.bat` · 로컬 `sm_86` 포팅 빌드, `basalt_config.json`, `Qwen3.8-Flash-Next-IQ3_S.basalt`)  
> **공통 제약:** `max-context 131,072`, `kv int8`, `kv-resident 32,768`, `vram-reserve-mib 1,024`, 비전 활성, `enable_thinking=False` 중심 실측 (`Thinking ON` 별도 1종 포함)

---

## 1. 테스트 배경과 RAM 정리 전후의 극적인 변화

커뮤니티 사례(`rtx3080 20gb basalt로 엔진업`)의 평가 항목을 참고해 두 엔진을 번갈아 테스트하는 과정에서, **기동 시 가용 RAM과 백그라운드 시스템 부하**가 결과를 완전히 갈랐습니다.

- **1차 측정(가용 RAM `48.8 GiB`):** Strata는 `46.84 GiB` 풀 아레나 기준에 약 `3.5 GiB` 모자라 `mmap` 경로로 진입(스왑 라운드 `74~100 ms`)하며 디코드가 `54~68 tok/s`에 머물렀고, 백그라운드 부하 영향으로 Basalt도 `52~69 tok/s` · 프리필 `1,633~1,705 tok/s`를 기록했습니다.
- **2차 재측정(RAM 정리 후 가용 **`53.25~53.40 GiB`**):** Strata가 **`46.84 GiB` 풀 아레나(`arena, copy-in only`)** 에 정상 진입해 스왑 라운드가 **`23.5~27.0 ms`** 로 줄어들며 디코드가 **`97~120 tok/s`** 로 도약했고, Basalt 역시 백그라운드 경합이 사라지며 **`82~103 tok/s`** · 장문 프리필 **`2,577 tok/s`** 로 동반 상승했습니다.

아래 수치는 모두 RAM 정리 후 **`Strata(R1)` → `Basalt(R2)` → `Strata(R3)` → `Basalt(R4)`** 순서로 동일 코퍼스(`32K/64K/115K`)와 동일 솔트 초기화(`cache_n = 0`)를 적용해 재측정한 결과입니다. (`run-iq3s-tailscale.bat` 실행 시 브라우저 자동 팝업 `--open`만 제외했습니다.)

[[demo]]

---

## 2. 설정 및 메모리 배치 비교

| 항목 | Strata 0.1.66 (`strata-iq3_s.json`) | Basalt 0.6.2 (`basalt_config.json`) |
| :--- | :--- | :--- |
| **패키징 / 모델** | GGUF 2분할 + Pack + MTP(`837 MiB`) + `strata-vision` | 단일 `.basalt` (`87.6 GB`) |
| **기동 / 준비 시간** | 선적재 **`24.3초`** (R1: `24.34s`, R3: `24.34s`) | HTTP 준비 `2.55~2.58초` + 첫 요청 지연 로딩 **`22.2~22.4초`** |
| **메모리 배치 (로그 기준)** | **풀 아레나 `46.84 GiB`** (`43 GiB` 45슬라이스 핀 고정) + **`7,392` VRAM 슬롯(`14.02 GiB`)**<br>*(참고: Large Pages 1314 거절로 4 KB 페이지 동작)* | 총 **`51.3 GiB`** (`cuda0=20.5 GiB`, `ram=30.8 GiB`, `kv=0.8 GiB`, `draft=0.1 GiB`)<br>`resident-budget-gib: 32` |
| **기동 후 물리 여유 RAM** | **`2.12 ~ 2.26 GiB`** (`61.33~61.47 GiB` 사용) | **`14.66 ~ 14.72 GiB`** (`48.87~48.93 GiB` 사용) |
| **VRAM 실측 피크** | `22,821 ~ 22,849 MiB` | `23,773 ~ 23,781 MiB` |
| **라우팅 / 스왑 정책** | **`STRATA_ROUTE_TAIL_SKIP=7`** (손실 허용 스킵), `adapt 4/96`, `--adapt-async 1`, `--pcie-frac 0.35` | **비손실 라우팅** (`route-tail-skip` 미사용), `adapt 1/64` |
| **비전 토큰 예산** | `max_tokens: 1024`, `elastic: false` (고해상도 이미지 축소 캡) | `vision: "dynamic"` (고해상도 타일링 그대로 입력) |

---

## 3. 실측 성능 비교 (`Strata R1·R3` vs `Basalt R2·R4`)

### ① 단문 · 추론 · 비전 실측 (`temperature=0`)

| 테스트 항목 | Strata 0.1.66 (풀 아레나) | Basalt 0.6.2 (비손실 `sm_86`) | 비교 요약 |
| :--- | :---: | :---: | :--- |
| **단문 한국어 (384 tok)** | **`97.1 ~ 110.1 tok/s`** *(R3: `97.5`)*<br>TTFT `0.59~0.70초` · PP `142~174` | `81.7 ~ 92.7 tok/s` *(R4: `85.1`)*<br>TTFT `0.50~0.66초` · PP `166~228` | 디코드 **Strata +17%**, TTFT/PP **Basalt 우위** |
| **단문 코드 (512 tok)** | **`108.5 ~ 119.9 tok/s`** *(R3: `110.8`)*<br>TTFT `0.62~0.65초` · 수락 `76~78%` | `101.6 ~ 103.2 tok/s` *(R4: `102.8`)*<br>TTFT `0.46~0.54초` · 수락 `76~81%` | 디코드 **Strata +10%**, TTFT **Basalt ~0.13초 빠름** |
| **추론 ON (`enable_thinking=True`)** | **`104.4 tok/s`** (`542` tok, TTFT `0.89초`)<br>수락 `82.0%` · 정답 일치 | `95.9 tok/s` (`596` tok, TTFT `0.62초`)<br>수락 `79.4%` · 정답 일치 | 디코드 **Strata +8.9%**, TTFT **Basalt 0.26초 빠름** |
| **비전 `1024²` (콜드 / 인코더 웜)** | `1,066~1,068` tok · PP `633~640`<br>TTFT **`2.01~2.03초`** *(웜 `1.71초`)* · Dec `69~108` | `1,067~1,068` tok · PP `605~752`<br>TTFT **`2.03~2.08초`** *(웜 `1.51초`)* · Dec `83~88` | `1024²`은 **완전 호각** (OCR·도형 모두 정확) |
| **비전 `3072²` (콜드 / 인코더 웜)** | **`1,077~1,078` tok 축소** · PP `642~649`<br>TTFT **`2.05~2.07초`** *(웜 `1.71초`)* · Dec **`94~132`** | **`4,148~4,150` tok 원본** · PP `1,311~1,430`<br>TTFT **`4.90~4.98초`** *(웜 `3.09초`)* · Dec `88~124` | Strata는 축소 고속 응답,<br>Basalt는 **4배 토큰 고해상도 유지** |

### ② 장문 컨텍스트 순수 프리필 (`cache_n = 0`) & Needle-in-a-Haystack

| 컨텍스트 길이 (Needle 깊이) | Strata 0.1.66 (R1 / R3) | Basalt 0.6.2 (R2 / R4) | 비교 요약 |
| :--- | :---: | :---: | :--- |
| **32K** (`32,049` tok, 25%) | PP **`2,422.3 tok/s`** · TTFT `13.26초`<br>Dec **`92.0 tok/s`** (`31.1 ms/st`) · Needle ✓ | PP `2,400.1 tok/s` · TTFT `13.43초`<br>Dec `82.4 tok/s` (`35.6 ms/st`) · Needle ✓ | 32K PP **동률**, Dec Strata 우위 |
| **64K** (`63,978` tok, 55%) | PP `2,388.1 ~ 2,405.3 tok/s` · TTFT `26.65~26.86초`<br>Dec **`89.1 ~ 113.2 tok/s`** · Needle ✓ | PP **`2,532.0 ~ 2,576.6 tok/s`** · TTFT **`24.92~25.35초`**<br>Dec `82.0 ~ 96.3 tok/s` · Needle ✓ | 64K PP **Basalt +6.6%** (`~1.6초` 단축) |
| **115K** (`114,891` tok, 80%) | PP `2,386.7 tok/s` · TTFT `48.23초`<br>Dec **`115.0 tok/s`** (`25.9 ms/st`) · Needle ✓ | PP **`2,572.1 tok/s`** · TTFT **`44.74초`**<br>Dec `78.6 tok/s` (`29.8 ms/st`) · Needle ✓ | 115K PP **Basalt +7.8%** (`3.5초` 단축),<br>Dec **Strata +46%** |
| **115K 재사용 후속 턴** | `cached 115,109` · **TTFT `0.28초`**<br>Dec **`90.2 tok/s`** | `cached 115,110` · **TTFT `0.35초`**<br>Dec `63.7 tok/s` | 양쪽 모두 **0.35초 이하 즉시 응답** |

- **Needle 3/3 (100%):** 두 엔진 모두 `32K`(`Kestrel-48291-Vortex`), `64K`(`Falcon-73915-Helios`), `115K`(`Osprey-91426-Zenith`) 및 비전 `FINE_KEY: 8831`을 오류 없이 판독했습니다.

---

## 4. 왜 이런 차이가 났을까? (아키텍처·로그 분석)

1. **디코드 속도 (`Strata` 97~120 tok/s vs `Basalt` 79~103 tok/s)**
   - **Strata**는 풀 아레나(`46.84 GiB`)에서 비동기 스왑 라운드가 `23.5~27.0 ms`로 떨어졌고, **`STRATA_ROUTE_TAIL_SKIP=7`**(미스 하위 랭크 전문가 스킵) + `--adapt-every 4` + `--pcie-frac 0.35` 조합이 맞물리며 115K 구간까지 `25.9~31.1 ms/step`을 유지했습니다.
   - **Basalt**는 **비손실 라우팅(`route-tail-skip` 미사용)** 과 `adapt-every 1`로 동작하며, 로컬 `sm_86`(RTX 3090, 82 SMs) 포팅 빌드 로그상 아래 두 커널이 폴백 경로를 타고 있습니다:
     - `mid_chain: device not covered (82 SMs, 101376 B optin smem; need 16, 101376): the unfused kernels run`
     - `fallback: GDN qkv + z without dense_tc_pair (types 12/13/14/23)`
   - 즉, Basalt는 **정확도 손실 옵션 없이** + **`mid_chain`/`dense_tc_pair` 언퓨즈드 상태**에서도 `82~103 tok/s`를 내고 있어 커널 포팅 보완 시 추가 상승 여지가 큽니다.
2. **장문 프리필 (`Basalt` 2,572~2,577 tok/s vs `Strata` 2,387~2,405 tok/s)**
   - `64K` 이상 구간에서는 Basalt의 프리필 파이프라인이 일관되게 `+7~8%` 빨라, `115K` 순수 신규 입력 기준 첫 토큰 대기가 `48.2초 → 44.7초`로 단축됩니다.
3. **64GB RAM 시스템 여유분 (`Basalt` 14.7 GiB 여유 vs `Strata` 2.1~2.3 GiB 여유)**
   - 가장 현실적인 운용 차이입니다. Strata 풀 아레나는 가용 RAM이 `47 GiB` 미만으로 내려가면 즉시 `mmap` 폴백(`54~68 tok/s`대)으로 추락하고, 풀 아레나로 올려도 시스템 여유 RAM이 **`2.1~2.3 GiB`** 만 남습니다.
   - 반면 Basalt는 `30.8 GiB` RAM + `20.5 GiB` VRAM 구성으로 **항상 `14.7 GiB` 안팎의 물리 RAM 여유**를 남기면서 SSD 스필 없이 안정적으로 동작합니다.
4. **전력·발열 및 안정성**
   - 두 엔진 모두 R1~R4 전 구간 OOM·크래시 `0건`이었으며, GPU 평균 전력 `230.7~239.7 W` (최대 `245.9 W`), 평균 온도 `70.9~71.9 °C` (최대 `73~74 °C`)로 완전히 동일 수준이었습니다.

---

## 5. 결론: 상황별 추천 선택

- **최고 디코드 속도 · 장문 생성 체감 → `Strata 0.1.66` (단, 기동 전 RAM 50 GiB+ 비우기 필수)**
  - 다른 무거운 앱을 닫고 풀 아레나로 올릴 수 있다면, 단문·장문 디코드 `97~120 tok/s`와 `24.3초` 기동으로 체감 응답성이 가장 빠릅니다.
- **멀티태스킹 안정성 · 장문 프리필 · 고해상도 비전 · 비손실 라우팅 → `Basalt 0.6.2 (sm_86)`**
  - IDE·브라우저를 띄운 채로도 **`14.7 GiB` RAM 여유**가 남아 성능 급락 위험이 없고, `64K~115K` 프리필(`2,577 tok/s`)과 `3072²` 고해상도 비전(`4,149 tok`) 처리에 강점이 있습니다.
  - 또한 `mid_chain`의 SM 조건(`82 SMs`)과 `dense_tc_pair` 폴백을 `sm_86`에 맞게 이어서 손보면 디코드 격차도 상당 부분 좁힐 수 있습니다.
