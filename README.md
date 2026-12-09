# 덕진공원 3D 드론 탐사 시뮬레이터

> 2026학년도 2학기 컴퓨터그래픽스 Term Project · JBNU CS&AI

전주 덕진공원의 실제 지도 데이터(OpenStreetMap)를 바탕으로 공원을 3D로 만들고, 드론을 조작해 둘러보는 프로그램이다.
실제 거리를 70%로 줄이되 호수·건물·다리·산책로의 상대 위치와 비율은 유지했다.
전체·추적·1인칭 시점을 오가며 낮과 밤, 눈 내림, 드론 탐조등을 켜고 끌 수 있다.

- WebGL 1 + GLSL ES 1.00, JavaScript, HTML/CSS
- Three.js 같은 3D 엔진은 쓰지 않고 `gl.*` 호출로 직접 렌더링
- HW1·HW2 코드를 바탕으로 작성 (아래 [외부 자료 및 재사용 코드](#외부-자료-및-재사용-코드) 참고)

## 팀 구성

| 팀원 | 담당 | 자유 기능 |
|---|---|---|
| A | 지도 데이터 기반 맵·환경 (지면, 산책로, 건물, 연화정 도서관, 정자 섬) | 눈 내림 (`F`) |
| B | 기본 도형 Mesh, 드론 계층 모델링·조작, 키보드 입력 | 드론 탐조등 (`L`) |
| C | 공통 렌더러·셰이더, 조명, 카메라, 메인 루프 통합 | 정오·자정 전환 (`N`) |

## 실행 방법

지도 데이터와 텍스처를 `fetch`로 불러오므로 `index.html`을 파일로 바로 열지 말고 로컬 HTTP 서버로 실행한다.

**VS Code Live Server**

1. VS Code 확장 `Live Server`(ritwickdey.LiveServer) 설치
2. 이 폴더를 열고 `index.html` 우클릭 → **Open with Live Server**
3. 브라우저에서 `http://127.0.0.1:5500/index.html` 접속

**Python**

```bash
python -m http.server 8000
```

브라우저에서 `http://localhost:8000` 접속. 코드를 고친 뒤에는 Ctrl+F5로 캐시 없이 새로고침한다.

## 조작 키

| 키 | 동작 |
|---|---|
| W / S | 전진 / 후진 |
| A / D | 왼쪽 / 오른쪽 평행 이동 |
| Q / E | 좌회전 / 우회전 |
| Space / Shift | 상승 / 하강 |
| 1 / 2 / 3 | 전체 시점 / 드론 추적 시점 / 드론 1인칭 시점 |
| + / - | 줌인 / 줌아웃 (누르고 있는 동안) |
| N | 정오 / 자정 전환 |
| F | 눈 내림 ON / OFF |
| L | 탐조등 ON / OFF |
| R | 드론 위치·방향, 줌 초기화 |

화면 아래 시각 슬라이더로 0~24시 중 원하는 시각을 고를 수 있고, ▶ 버튼을 누르면 시간이 저절로 흐른다(하루 48초).

## 필수 조건 구현

| 조건 | 구현 내용 | 주요 파일 |
|---|---|---|
| 1. 객체 3개 이상 | 드론, 나무, 가로등, 건물·한옥 지붕, 정자, 연화정 도서관, 수상 다리, 벤치, 연잎·연꽃 등을 기본 도형과 직접 만든 Mesh로 구성 | `map.js`, `drone.js`, `pavilion.js`, `library.js`, `bridge.js`, `bench.js`, `lotus.js` |
| 2. 계층적 변환 | 드론 Root → Body, Arm → Motor → Rotor, Spotlight. `M_child = M_parent × M_local` | `drone.js` |
| 3. 키보드 입력 | 전후좌우 이동, 회전, 상승·하강. 목표 속도로 지수 보간해 관성 표현, 프로펠러 회전 | `drone.js`, `input.js` |
| 4. 이미지 텍스처 | 잔디·산책로·외벽·창문 이미지에 REPEAT + Mipmap 적용. 섬 단면·다리 상판은 canvas로 그린 텍스처 사용 | `renderer.js`, `map.js`, `island.js`, `bridge.js` |
| 5. 라이팅 | Phong Lighting(Ambient + Diffuse + Specular), 재질별 계수, Normal Matrix(Model 3×3 역전치) | `shaders.js`, `renderer.js`, `lighting.js` |
| 6. 시점 전환 | 전체 / 드론 추적 / 드론 1인칭 시점, 줌 | `camera.js` |
| 7. 그 외 기능 | 눈 내림(A), 드론 탐조등(B), 정오·자정 전환(C) | `snow.js`, `spotlight.js`, `lighting.js` |

## 자유 기능

### 눈 내림 (A, `F` 키)

- `GL_POINTS`와 눈 전용 셰이더로 그리고, 입자 위치는 동적 Buffer(`DYNAMIC_DRAW` + `bufferSubData`)로 매 프레임 갱신한다.
- 맵 전체에 1200개, 카메라 주변 상자 안에 2000개를 둔다. 카메라 주변 입자는 셰이더에서 카메라 기준으로 `mod` 되풀이해 어디로 이동해도 가까이에 눈이 보인다.
- 맵 전체 입자는 섬 안쪽에만 내리며, 밤에는 가로등·다리 등 근처의 눈이 거리 감쇠에 따라 빛을 받아 밝아진다.

### 드론 탐조등 (B, `L` 키)

- 드론 계층 행렬로 탐조등의 world 위치·방향을 구하고, Inner 8° ~ Outer 30° 사이를 smoothstep으로 줄여 빛 경계를 부드럽게 한다.
- 탐조등 시점의 Shadow Map(1024×1024)으로 가려진 곳에는 빛이 닿지 않게 한다.
- 공기 중에 보이는 빛기둥은 시선과 원뿔이 겹치는 구간을 20번 나눠 따라가며(ray marching) 산란광을 더한다.
  - `L += 강도 · σ · 밀도 · T · Δt`, `T *= exp(-σ · 밀도 · Δt)`
  - 밀도 = 외곽 감쇠 × 거리 감쇠 `1 / (1 + 10·f^1.5)` × 끝부분 fade-out × 그림자 (f = 거리 / 범위)

### 정오·자정 전환 (C, `N` 키)

- `N` 키를 누르면 정오(12시)와 자정(0시)이 다음 프레임에 바로 바뀐다. 주광원(해·달)의 방향·색·세기, Ambient, 하늘, 가로등 발광이 함께 바뀐다.
- 확장: 시각 슬라이더와 ▶ 버튼으로 일출·노을 같은 중간 시각도 볼 수 있다.
  - 자정·새벽·일출·정오·노을 등 몇 개 시각의 값을 키프레임으로 두고 smoothstep으로 보간
  - 태양 각도 `θ = (h - 6) / 12 × π`, 궤도는 전주 위도(약 36°)만큼 남쪽으로 기울임. 달은 해의 반대편

## 그 밖의 렌더링 기법

| 기법 | 내용 | 파일 |
|---|---|---|
| 하늘 | 화면 전체를 덮는 삼각형 하나에 픽셀별 시선 방향으로 그라데이션·해·달·별 계산 | `shaders.js`, `renderer.js` |
| 반구 Ambient · 감마 보정 | 위를 향한 면은 하늘빛, 아래는 땅 반사광. 조명은 선형 공간에서 계산 후 sRGB로 변환 | `shaders.js`, `lighting.js` |
| 가로등 점광원 | 감쇠 `1 / (1 + (d/r)²)` × 끝부분 smoothstep. 해가 지면 켜짐. 윗부분이 잘린 원뿔로 빛 기둥 표현 | `lighting.js`, `shaders.js`, `lampBeam.js` |
| 다리 난간 조명 | 등갓 발광, 카메라에서 가까운 등만 점광원으로 계산, 바닥에 비치는 빛은 반투명 빛 판(가산 혼합)으로 표현 | `bridge.js` |
| 태양 그림자 | 직교 투영 Shadow Map(4096×4096), 3×3 PCF, 면 기울기에 따른 bias | `sunShadow.js`, `shaders.js` |
| 수면 | 사인파 정점 변위와 편미분으로 구한 법선, Fresnel(Schlick 근사) 하늘 반사, 수심에 따른 불투명도, 가로등·등갓 반사 | `water.js`, `staticLights.js` |
| 호숫가 | 물가에서 안쪽으로 내려가는 호수 바닥 경사면, 외곽을 따라 놓은 자연석 | `shoreline.js` |
| 떠 있는 섬 | 공원 경계를 둥글게 다듬은 외곽선 아래에 지층 단면을 둘러 섬처럼 표현 | `island.js` |
| 카메라 | 전체 시점은 섬 외곽선이 화면 중앙에 오도록 위치 계산, 추적·1인칭은 고도가 높을수록 더 아래를 봄 | `camera.js` |

## 폴더 구조

HW1(`lib/`)과 HW2(`common/`, 기능별 파일) 구조를 따른다.

```text
index.html                # 진입점, 스크립트 로드 순서
lib/
  gl-matrix-min.js        # HW1에서 사용한 행렬 라이브러리
common/                   # 공통 코드
  style.css               # 화면 스타일 (HW2 기반)
  matrix.js               # 행렬 함수 (HW2 matrix.js 확장)
  geometry.js             # Cube / Sphere / Cylinder / Plane Mesh 생성
  shaders.js              # Phong·하늘·깊이 셰이더
  renderer.js             # 셰이더·버퍼·텍스처·Mesh 그리기 (HW2 app.js 정리)
  input.js                # 키보드 입력
  main.js                 # 초기화, 프레임 루프
src/                      # 기능별 코드
  map.js                  # 지도 데이터로 지면·산책로·건물·나무·가로등 생성
  surfaces.js             # 잔디·포장면 높이 조회
  island.js               # 섬 외곽선과 지층 단면
  water.js                # 호수 수면
  shoreline.js            # 호수 바닥 경사면, 호숫가 자연석
  bridge.js               # 수상 다리, 난간 조명
  pavilion.js             # 호수 안 정자 섬
  library.js              # 연화정 도서관
  lotus.js                # 연잎·연꽃
  bench.js                # 벤치
  staticLights.js         # 수면에 비친 가로등·등갓 계산용 발광 지도
  lampBeam.js             # 가로등 빛 기둥
  sunShadow.js            # 태양 그림자
  drone.js                # 드론 계층 모델링·이동
  spotlight.js            # 드론 탐조등, 빛기둥
  snow.js                 # 눈 내림
  camera.js               # 시점 전환, 줌
  lighting.js             # 시각별 조명, 가로등 점광원
assets/
  map/                    # 지도 데이터 (OSM 원본 GeoJSON, 로컬 좌표 변환 JSON)
  textures/               # 잔디·산책로·외벽·창문 텍스처
scripts/
  prepare-map-data.mjs    # OSM 데이터 다운로드·좌표 변환 스크립트
```

## 좌표계와 공통 규칙

- 좌표계: X = 동쪽, Y = 위쪽, Z = 남쪽(북쪽은 -Z). 1 world unit = 축소 후 1m
- 행렬: column-major `Float32Array(16)`, `P × V × M × position`
- 지도 좌표는 공원 중심을 원점으로 옮긴 뒤 0.7배를 한 번만 적용 (`scripts/prepare-map-data.mjs`)
- 스크립트는 `<script>` 태그로 순서대로 로드하며 모듈 번들러는 쓰지 않음

## 외부 자료 및 재사용 코드

| 항목 | 출처 | 사용 범위 |
|---|---|---|
| `lib/gl-matrix-min.js` | gl-matrix 3.4.3 (MIT License), HW1에서 사용 | Normal Matrix(`mat3.normalFromMat4`), 역행렬(`mat4.invert`), 태양 그림자 직교 투영(`mat4.ortho`) |
| HW2 코드 | 수업 과제 HW2 | `renderer.js`, `shaders.js`, `matrix.js`, `main.js`, `style.css`의 기본 구조 |
| 지도 데이터 | © OpenStreetMap contributors (ODbL), https://www.openstreetmap.org/copyright | 공원 경계, 호수, 산책로, 건물 외곽선 (`assets/map/README.md`) |
| 텍스처 이미지 | AI 이미지 생성 도구로 생성 후 1024×1024로 축소 | 잔디·산책로·외벽·창문 (`assets/textures/README.md`) |
| 3D 모델 | 없음 | 모든 모델은 코드로 직접 생성 |
