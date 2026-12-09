# 덕진공원 3D 드론 탐사 시뮬레이터

> 2026학년도 2학기 컴퓨터그래픽스 Term Project · JBNU CS&AI

전주 덕진공원의 실제 지도 데이터(OpenStreetMap)를 바탕으로 공원을 3D로 만들고, 드론을 조작해 둘러보는 프로그램이다.
실제 거리를 70%로 줄이되 호수·건물·다리·산책로의 상대 위치와 비율은 유지했다.
전체·추적·1인칭 시점을 오가며 낮과 밤, 눈 내림, 드론 탐조등을 켜고 끌 수 있다.

- WebGL 1 + GLSL ES 1.00, JavaScript, HTML/CSS
- Three.js 같은 3D 엔진은 쓰지 않고 `gl.*` 호출로 직접 렌더링
- HW1·HW2 코드를 바탕으로 작성 (아래 [외부 자료 및 재사용 코드](#외부-자료-및-재사용-코드) 참고)

## 팀 구성

| 팀원 | 담당 분야 | 주요 구현 내용 | 자유 기능 |
|---|---|---|---|
| A | 덕진공원 모델링 및 환경 구성 | 실제 지도 기반 지형·호수·산책로·건축물 모델링, 환경 텍스처 적용, 가로등·연꽃·벤치 배치 | 눈 내림 (`F`) |
| B | 드론 모델링 및 비행 제어, 드론 탐조등, Shadow Mapping | 드론 계층 모델링, 키보드 이동·회전·상승·하강, 고도에 따른 카메라 각도, 프로펠러 회전과 호버링, 태양광·탐조등 그림자, 수면 물결 및 반사 | 드론 탐조등 (`L`) |
| C | 공통 렌더링, 조명, 카메라, 다리 디자인 및 조명 | Phong 렌더러, 낮·밤 및 시간대별 조명, 전체·추적·1인칭 시점과 줌, 다리 상판·난간 디자인과 조명, 가로등·다리 조명의 수면 반사 | 정오·자정 전환 (`N`) |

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

## 개발 환경

| 구분 | 사용 기술 | 용도 |
|---|---|---|
| 언어 | JavaScript, GLSL ES 1.00, HTML, CSS | 프로그램, 셰이더, 화면 구성 |
| 그래픽스 API | WebGL 1 (`WEBGL_depth_texture` 확장) | 3차원 장면 렌더링, 그림자용 깊이 텍스처 |
| 라이브러리 | gl-matrix 3.4.3 | 법선 행렬, 역행렬, 직교 투영 계산 |
| 지도 데이터 | OpenStreetMap, Node.js | 공원 지도 추출 및 좌표 변환 |
| 개발 및 실행 | Visual Studio Code, Live Server | 코드 작성, 로컬 서버 실행 |
| 검증 | Python, Microsoft Edge | 그림자와 물체 접지 검사 |

`WEBGL_depth_texture`를 지원하지 않는 환경에서는 그림자 없이 실행된다.

## 필수 조건 구현

| 필수 조건 | 구현 내용 | 구현 위치 |
|---|---|---|
| 1. 객체 구성 | 지도 데이터로 지면·호수·산책로·건물을 만들고, 기본 도형으로 드론·나무·가로등·벤치를 구성. 연화정 도서관·연지정·수상 다리·연잎과 연꽃 | `geometry.js`, `map.js` |
| 2. 계층적 변환 | 드론 Root → Body, Arm → Motor → Rotor, Spotlight. `M_child = M_parent × M_local` | `drone.js`, `matrix.js` |
| 3. 키보드 입력 | 기체 기준 전후좌우 이동, 회전, 상승·하강. 가속·감속, 기체 기울기, 호버링 | `input.js`, `drone.js` |
| 4. 이미지 텍스처 | 잔디·보도·외벽·창문 이미지에 REPEAT + Mipmap 적용. 산책로 UV는 월드 좌표 기준 | `renderer.js`, `map.js` |
| 5. 라이팅 | Phong Lighting(Ambient + Diffuse + Specular), 재질별 반사 계수와 광택 지수, Normal Matrix(Model 3×3 역전치) | `shaders.js`, `lighting.js` |
| 6. 시점 전환 | 전체 / 드론 추적 / 드론 1인칭 시점, 줌 | `camera.js` |
| 7. 그 외 기능 | 눈 내림(A), 드론 탐조등(B), 정오·자정 전환(C) | `snow.js`, `spotlight.js`, `lighting.js` |

## 자유 기능

### 눈 내림 (A, `F` 키)

- `GL_POINTS`와 눈 전용 셰이더로 그리고, 입자 위치는 동적 Buffer(`DYNAMIC_DRAW` + `bufferSubData`)로 매 프레임 갱신한다.
- 맵 전체에 1200개, 카메라 주변 상자 안에 2000개를 둔다. 카메라 주변 입자는 셰이더에서 카메라 기준으로 `mod` 되풀이해 어디로 이동해도 가까이에 눈이 보인다.
- 맵 전체 입자는 공원 외곽선 안쪽에만 내린다. 눈송이 밝기는 시간대별 조명에 맞추고, 밤에는 밤하늘보다 밝게 하며 가로등·다리 조명의 빛을 받게 했다.

### 드론 탐조등 (B, `L` 키)

- 드론 하부에 달린 탐조등으로, 드론 계층 행렬을 따르므로 기체가 움직이거나 기울면 빛의 위치와 방향도 함께 바뀐다.
- Inner 8° ~ Outer 30° 사이를 smoothstep으로 줄여 빛 경계를 부드럽게 하고, 광원에서 멀수록 어두워진다.
- 탐조등 시점의 Shadow Map(1024×1024)으로 가려진 곳에는 빛이 닿지 않게 한다.
- 공기 중에 보이는 빛기둥은 시선과 원뿔이 겹치는 구간을 20개 지점으로 나눠 산란광을 더하는 레이 마칭으로 그린다. 시선이 물체에 막히면 그 앞까지만 계산한다.
  - `L += 강도 · σ · 밀도 · T · Δt`, `T *= exp(-σ · 밀도 · Δt)`
  - 밀도 = 외곽 감쇠 × 거리 감쇠 `1 / (1 + 10·f^1.5)` × 끝부분 fade-out × 그림자 (f = 거리 / 범위)

### 정오·자정 전환 (C, `N` 키)

- `N` 키를 누르면 정오(12시)와 자정(0시)이 다음 프레임에 바로 바뀐다. 주광원(해·달)의 방향·색·세기, Ambient, 하늘, 가로등 발광이 함께 바뀐다.
- 확장: 시각 슬라이더와 ▶ 버튼으로 일출·노을 같은 중간 시각도 볼 수 있다.
  - 자정·새벽·일출·오전·정오·노을 등 주요 시각의 하늘색과 조명 값을 정해 두고 그 사이는 보간
  - 태양 각도 `θ = (h - 6) / 12 × π`. 6시에 동쪽에서 떠서 12시에 가장 높고 18시에 서쪽으로 진다. 밤에는 해의 반대편에 있는 달이 약한 광원
  - 하늘 셰이더: View-Projection 역행렬로 픽셀마다 바라보는 방향을 구해 하늘색과 해·달·별을 그림
  - 반구 Ambient(위는 하늘빛, 아래는 땅 반사광)와 감마 보정
  - 가로등 38개를 점광원으로 추가하고(감쇠 `1 / (1 + (d/7)²)`, 범위 24), 가로등 아래에 빛기둥을 그림

## 추가 그래픽스 기술

| 기술 | 내용 | 파일 |
|---|---|---|
| Shadow Mapping | 태양광은 직교 투영 4096×4096, 탐조등은 원근 투영 1024×1024 섀도 맵. PCF와 비교 결과 보간으로 경계를 부드럽게 하고, `dFdx`·`dFdy`로 구한 실제 면 기울기로 깊이 비교를 보정 | `sunShadow.js`, `spotlight.js`, `shaders.js` |
| Normal Mapping | 여러 방향의 파형으로 물결을 움직이고, 노멀 맵을 서로 다른 배율·방향으로 두 번 샘플링해 미세한 질감을 더함 | `water.js` |
| Environment Mapping | 하늘을 큐브맵으로 구성하고 물결 법선으로 구한 반사 방향으로 샘플링. 프레넬 효과(Schlick 근사)로 비스듬히 볼수록 반사가 강함. 큐브맵의 하늘색은 시간대에 따라 바뀜 | `water.js` |
| 다리 조명 | 다리·정자의 등을 점광원으로 계산. 카메라에 가까운 48개만 점광원으로 쓰고 먼 곳은 빛 판으로 표현 | `bridge.js`, `shaders.js` |
| 조명의 수면 반사 | 수면에서 반사된 광선이 등불 높이에 닿는 위치를 구해 정적 조명 지도에서 밝기를 읽음. 카메라 위치와 관계없이 모든 등이 반사됨 | `staticLights.js`, `water.js` |
| 렌더링 최적화 | 같은 재질의 호숫가 자연석 메시를 묶어 그리기 호출을 줄임. 환경 큐브맵과 전체 시점 구도는 조건이 같으면 이전 결과를 재사용 | `shoreline.js`, `water.js`, `camera.js` |

## 폴더 구조

HW1(`lib/`)과 HW2(`common/`, 기능별 파일) 구조를 따른다.

```text
index.html                # 진입점, 스크립트 로드 순서
lib/
  gl-matrix-min.js        # HW1에서 사용한 행렬 라이브러리
common/                   # 모든 기능이 함께 쓰는 코드
  style.css               # 화면 스타일 (HW2 기반)
  matrix.js               # 행렬 함수 (HW2 matrix.js 확장)
  geometry.js             # Cube / Sphere / Cylinder / Plane Mesh 생성 (HW1 정육면체, HW2 구 확장)
  shaders.js              # Phong·하늘·깊이 셰이더
  renderer.js             # 셰이더·버퍼·텍스처·Mesh 그리기 (HW2 app.js 정리)
  input.js                # 키보드 입력
  main.js                 # 초기화, 프레임 루프
src/                      # 기능별 코드
  map.js                  # 지도 데이터로 지면·산책로·건물·나무·가로등 생성
  surfaces.js             # 잔디·포장면 높이 조회
  island.js               # 섬 외곽선과 지층 단면
  water.js                # 호수 수면 (물결, 노멀 맵, 환경 반사)
  shoreline.js            # 호수 바닥 경사면, 호숫가 자연석
  bridge.js               # 수상 다리, 다리 조명
  pavilion.js             # 연지정 등 호수 안 정자 섬
  library.js              # 연화정 도서관
  lotus.js                # 연잎·연꽃
  bench.js                # 벤치
  staticLights.js         # 수면 반사용 정적 조명 지도
  lampBeam.js             # 가로등 빛기둥
  sunShadow.js            # 태양광 그림자
  drone.js                # 드론 계층 모델링·이동
  spotlight.js            # 드론 탐조등, 빛기둥
  snow.js                 # 눈 내림
  camera.js               # 시점 전환, 줌
  lighting.js             # 시각별 조명, 가로등 점광원
assets/
  map/                    # OpenStreetMap에서 추출한 지도 데이터 (원본 GeoJSON, 로컬 좌표 변환 JSON)
  textures/               # 잔디·보도·외벽·창문 텍스처
scripts/
  prepare-map-data.mjs    # 지도의 위도·경도를 프로젝트 좌표로 변환 (Node.js)
```

## 좌표계와 공통 규칙

- 좌표계: X = 동쪽, Y = 위쪽, Z = 남쪽(북쪽은 -Z). 1 world unit = 축소 후 1m
- 행렬: column-major `Float32Array(16)`, `P × V × M × position`
- 지도 좌표는 공원 중심을 원점으로 옮긴 뒤 0.7배를 한 번만 적용 (`scripts/prepare-map-data.mjs`)
- 스크립트는 `<script>` 태그로 순서대로 로드하며 모듈 번들러는 쓰지 않음

## 외부 자료 및 재사용 코드

외부 3D 모델은 사용하지 않았으며, 모든 모델은 코드로 직접 생성했다.

| 자료 | 출처 | 활용 범위 |
|---|---|---|
| 지도 데이터 | © OpenStreetMap contributors (https://www.openstreetmap.org/copyright) | 공원 경계, 호수, 산책로, 건물의 위치 (`assets/map/README.md`) |
| gl-matrix 3.4.3 | https://glmatrix.net (MIT License), HW1에서 사용 | 법선 행렬(`mat3.normalFromMat4`), 역행렬(`mat4.invert`), 직교 투영(`mat4.ortho`) |
| HW1, HW2 코드 | 컴퓨터그래픽스 과제 | 아래 표 참고 |
| 텍스처 이미지 4장 | OpenAI 이미지 생성 도구로 제작 | 잔디, 산책로, 건물 외벽, 창문 (`assets/textures/README.md`) |

| 과제 코드 | 프로젝트 파일 | 확장한 내용 |
|---|---|---|
| HW1 정육면체, HW2 구 | `geometry.js` | 면별 법선과 UV를 추가하고 원기둥, 평면을 새로 구성 |
| HW1 gl-matrix | `lib/gl-matrix-min.js` | 변경 없이 사용 |
| HW2 matrix.js | `matrix.js` | X축·Z축 회전, 축별 크기 변환, 법선 행렬 추가 |
| HW2 app.js | `renderer.js`, `main.js` | 여러 물체를 그릴 수 있는 공통 렌더러와 프레임 루프로 정리 |
| HW2 task2 | `shaders.js` | Ambient와 Diffuse에 Specular를 더해 Phong 조명으로 확장 |
