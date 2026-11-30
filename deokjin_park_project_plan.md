# 덕진공원 기반 Low-poly 3D 드론 탐사 시뮬레이터

> 컴퓨터 그래픽스 Term Project | 3인 팀 | 7일 집중 개발 계획(목표)

## 1. 프로젝트 개요

실제 전주 덕진공원의 지형과 시설 배치를 기반으로 Low-poly 스타일의 3D 탐사 환경을 구현한다. 실제 공간의 선형 크기를 약 70%로 축소하되 연못, 건물, 다리, 산책로 사이의 상대적인 비율을 유지한다. 사용자는 가상의 드론을 조작하여 공원을 탐사하고, 전체 시점, 드론 추적 시점, 드론 1인칭 시점을 전환하며 낮·밤, 눈 내림, 탐조등 효과를 체험할 수 있다.

- 목표: 실제 장소의 특징을 살린 맵과 수업에서 배운 그래픽스 개념의 정확한 적용
- 개발 환경: WebGL, JavaScript, GLSL, HTML/CSS, VS Code
- 모델링 스타일: Low-poly 오픈월드형 맵(디오라마 형태 아님)
- 개발 인원: 3명 / 목표 기간: 7일(숙련도와 지도 데이터 품질에 따라 연장 가능)
- 핵심 방침: HW1·HW2 코드 재활용, Three.js 사용 금지, 외부 다운로드 모델 최대 1개

## 2. 구현 범위

| 구성 | 구현 방식 | 우선순위 |
|---|---|---|
| 지면 | 평평한 Mesh, 반복 잔디 텍스처 | 필수 |
| 연못 | 실제 외곽선 단순화, 삼각형 Mesh, 물 색상 및 Specular | 필수 |
| 산책로 및 도로 | 지도 선형 좌표 기반 띠 형태 Mesh, 보도 텍스처 | 필수 |
| 연화정 도서관 등 대표 건축물 | Cube, 기둥, 단순화한 지붕 조합, 외벽·창문 텍스처 | 필수 |
| 다리 | 기본 도형으로 상판·난간 구성 | 필수 |
| 나무 | 저분할 Sphere + Cylinder, 동일 Mesh 반복 사용 | 필수 |
| 가로등 | Cylinder + Sphere, 야간 발광 표현 | 필수 |
| 드론 | 몸체, 지지대, 프로펠러 4개, 탐조등 | 필수 |
| 벤치·추가 건물 | 기본 도형 재사용 | 여유 시 |

지도에서 공원 전체의 경계와 주요 연못·산책로를 먼저 확보한다. 세부 시설은 대표 구역 위주로 배치하고 나머지는 간단한 녹지로 처리한다. 실제 공원 전체의 정밀 재현을 목표로 하지 않는다. 높낮이 지형, 실시간 그림자, 물 반사·굴절, 눈 적설 물리, 비행 물리 엔진, 건물 내부, 정밀 충돌은 제외한다.

## 3. 프로젝트 필수 조건 대응

과제 지시서 `TermProject_Requirements(KOR).pdf` 4~8페이지 기준.

| 필수 조건 | 프로젝트 적용 | 담당 |
|---|---|---|
| 1. N개 이상의 객체 구성(N=3) | 드론·나무·건축물 등 기본 도형 기반 객체 3종 이상 직접 모델링 | A, B |
| 2. 계층적 변환 활용 | 드론 몸체 → 지지대 → 프로펠러, 탐조등 | B |
| 3. 키보드 입력에 반응하는 동작 | 드론 전후좌우 이동, 상승·하강, 회전 | B |
| 4. 이미지 텍스처링 | 잔디, 산책로, 외벽·창문 이미지, UV 및 Filtering | A, C |
| 5. 라이팅 | Phong Lighting Model, 재질별 Ambient/Diffuse/Specular | C |
| 6. 시점 전환 또는 카메라 이동 | 전체 시점, 드론 추적 시점, 드론 1인칭 시점 | C |
| 7. 그 외 기능 N개 | A: 눈 내림 / B: 탐조등 / C: 낮·밤 전환 | 각자 |

기본 조명은 항상 구현하고 낮·밤 전환 및 탐조등은 별도의 조작 가능한 기능으로 구분한다. 드론의 기본 이동과 눈 입자 애니메이션도 별도로 구현한다. 자유 기능의 최종 인정 여부는 평가자 판단에 따르므로 기능별 담당자·코드·동작을 명확히 기록한다.

## 4. 팀원 역할 분배

### 팀원 A — 실제 지도 기반 맵 및 환경 제작

- OpenStreetMap/Overpass Turbo로 지도 데이터 확보, 필요 시 QGIS로 좌표 변환
- 연못·산책로 Mesh 및 지면 생성, 대표 건축물·다리·나무·가로등 배치
- 잔디·보도·외벽·창문 텍스처 준비 및 UV 지정
- **개인 자유 기능: 눈 내림 ON/OFF** (입자 생성·이동·재배치)
- 산출물: `map.js`, `snow.js`, `assets/map/`, 지도 출처 기록
- 맵의 복잡한 건축물은 최소화하고 B에게 대표 건축물 1개 제작을 분담할 수 있음

### 팀원 B — 객체 모델링 및 드론 조작

- 기본 도형 Mesh 생성 모듈(Cube, Sphere, Cylinder, Plane) 제작 및 A와 공유
- 드론 몸체·지지대·프로펠러 모델링, 부모·자식 변환 구성
- 키보드 이동·회전·상승·하강, 프로펠러 회전, 비행 범위 제한
- 대표 건축물 또는 다리 모델링 지원(맵 작업 부담 분산)
- **개인 자유 기능: 탐조등 ON/OFF** (위치·방향·조사각·거리 계산, C와 shader 연동)
- 산출물: `geometry.js`, `drone.js`, `spotlight.js`, `input.js`

### 팀원 C — 공통 렌더러·조명·카메라 및 통합

- HW2 기반 WebGL 초기화, GPU Buffer, shader, texture loader, draw 함수 제공
- Phong Lighting 및 재질별 Uniform, Normal Matrix, 깊이 테스트 구현
- 전체 시점, 드론 추적 시점, 드론 1인칭 시점, Perspective Projection 구현
- **개인 자유 기능: 정오·자정 즉시 전환** (광원 강도·색상, 배경색, 가로등 발광)
- 메인 루프 및 UI 통합, 성능 측정, A/B 코드 리뷰
- 산출물: `renderer.js`, `shaders.js`, `camera.js`, `lighting.js`, `island.js`, `main.js`, `index.html`, `style.css`

모든 팀원은 각자 맡은 코드의 원리·결과 화면·AI 활용 내역을 작성한다. C는 통합 담당이지만 테스트와 보고서 작성은 공동 책임이다.

## 5. 기술 구현 계획

### 5.1 지도 데이터 및 좌표계

1. 지도에서 덕진공원 대상 범위와 기준 중심점을 확정한다.
2. 건물 polygon, 연못 polygon, 산책로 polyline을 추출하여 GeoJSON으로 저장한다.
3. QGIS 또는 자체 변환 코드로 위도·경도를 로컬 미터 좌표로 변환한다. WGS84 경위도 값 자체에 0.7을 곱하지 않는다.
4. 중심점을 원점으로 빼고 전체 선형 좌표·시설 크기에 0.7을 적용한다. 면적은 실제의 49%가 된다.
5. 좌표 누락 구간은 지도 참고 후 단순화하여 수동 입력하고 추정값임을 기록한다.
6. 연못의 오목한 외곽선은 ear clipping 등으로 삼각형 분할하고, 산책로는 선분 양쪽으로 너비를 부여해 띠 Mesh를 생성한다. 복잡한 구멍/교차 구간은 분할하거나 단순화한다.

공통 좌표계: 오른손 좌표계, X=동쪽, Y=위쪽, Z=남쪽. 북쪽은 -Z. 1 world unit = 축소 후 1m. 실제 거리의 70%가 world unit으로 표현된다. 데이터 축소는 전처리 단계에서 한 번만 적용한다.

### 5.2 모델링 및 텍스처

- Cube, Sphere, Cylinder, Plane의 positions, normals, UV, indices를 직접 생성한다.
- 동일한 나무/가로등 Mesh를 여러 Model Matrix로 재사용한다.
- 건물 외벽과 창문은 반복 이미지로 표현하여 개별 창문 모델링을 줄인다.
- WebGL 1 기준 반복 매핑과 Mipmap을 함께 사용할 텍스처는 512×512 또는 1024×1024 등 2의 거듭제곱 크기로 준비한다. `REPEAT`, `LINEAR`, `LINEAR_MIPMAP_LINEAR` 등을 사용한다.
- Blender는 필요한 건축물의 자체 제작 보조 도구로만 선택 사용한다. 외부 다운로드 모델은 최대 1개이며, Blender 제작물 및 지도 기반 Mesh의 허용 범위는 필요 시 교수님께 확인한다. 기본 계획은 외부 모델 없이도 작동하도록 구성한다.

### 5.3 드론 및 계층적 변환

```text
Drone Root (위치, yaw)
├── Body
├── Arm FL → Rotor FL
├── Arm FR → Rotor FR
├── Arm RL → Rotor RL
├── Arm RR → Rotor RR
└── Spotlight (광원 위치 및 방향)
```

`M_child = M_parent × M_local` 관계를 적용한다. 드론 이동은 진행 방향과 오른쪽 방향 벡터를 이용하고, 프레임 시간 dt에 비례하여 이동 및 프로펠러 회전을 계산한다. 시작 고도 12, 허용 고도 3~80 world unit(초기 제안). 맵 경계와 최소 고도만 제한하며 건물 정밀 충돌은 제외한다.

### 5.4 카메라

- 전체 시점: 맵 중심을 향하는 높은 위치의 고정 카메라.
- 드론 추적 시점: 드론 뒤쪽 위에서 드론을 바라보며 위치와 방향에 따라 갱신.
- `lookAt(eye, target, up)`과 Perspective Matrix를 이용한다. near/far는 맵 크기에 맞춰 설정(초기 예: 0.5/1000, 실제 테스트 후 조정).
- 드론 1인칭 시점: 드론 코 앞에 달린 카메라. 드론의 위치와 yaw만 따라가는 짐벌 방식이라 이동 중 기울기(pitch·roll)에도 화면이 수평을 유지한다. 1인칭에서는 드론 모델을 그리지 않는다. 드론 내부 시점은 제외한다.
- 줌(`+`/`-`): 전체·추적 시점은 카메라를 target 쪽으로 당기고(View 행렬), 1인칭 시점은 시야각을 좁힌다(Projection 행렬).

### 5.5 Phong Lighting 및 낮·밤 전환 (C)

기본 Phong Lighting: Ambient + Diffuse + Specular. World space에서 법선, 광원 방향, 카메라 방향을 일관되게 계산한다. 비균일 Scaling에는 Model Matrix의 3×3 역전치 행렬을 이용하여 법선을 변환한다.

| 속성 | 정오 | 자정 |
|---|---|---|
| Ambient 강도 | 0.35 | 0.12 |
| 태양광 Diffuse 강도 | 1.0 | 0.0 |
| 태양광 Specular 강도 | 0.7 | 0.0 |
| 달빛 Diffuse / Specular | 0.0 / 0.0 | 0.08 / 0.03 |
| 배경(하늘) | 하늘색 그라데이션 + 해 | 어두운 남색 + 달·별 |
| 가로등 | 꺼짐 | 발광(Emissive) |
| 탐조등·눈 | 독립적으로 사용자 제어 | 독립적으로 사용자 제어 |

**메인 기능:** `N` 키로 정오(12시)와 자정(0시)을 전환한다. 보간 없이 다음 프레임부터 Uniform과 하늘·clearColor를 갱신한다. 가로등은 기본 발광만 필수로 하고 실제 주변 조명 계산은 선택 사항이다. 밝기 값은 시각 테스트 후 조정한다.

**가로등 주변 조명(구현 완료):** 가로등마다 유리구 위치(높이 4.1)에 호박색(앰버) 점광원(Point Light)을 두어 Phong Diffuse·Specular를 더한다. 감쇠는 `1 / (1 + (d/7)²)`에 가장자리 감쇠 `1 − smoothstep(24 × 0.3, 24, d)`를 곱해 빛 웅덩이 테두리가 주변 어둠에 녹아들게 한다. 범위 24가 가로등 간격(20~28)보다 커서 옆 등의 빛과 겹쳐 산책로를 따라 빛이 이어진다. 세기는 `lampEmissive`에 비례해 유리구 발광과 함께 켜지고 꺼지며, 낮에는 점광원 계산을 건너뛴다. 셰이더 배열은 최대 64개이며 넘으면 카메라에서 가까운 등만 보낸다. 그림자는 계산하지 않는다.

**가로등 빛 기둥(구현 완료, `src/lampBeam.js`):** 가로등마다 윗부분이 잘린 원뿔(윗단 반지름 0.42·높이 4.45, 지면 반지름 3.0)의 옆면을 가산 혼합으로 그린다. 좁은 윗단 안에 유리구가 들어간다. 투명도는 `(1 − v)²`(v: 윗단 0 → 지면 1)로 지면에 가까울수록 0이 되고, 옆 테두리는 `smoothstep(0.1, 1, |N·V|)²`로 넓게 흐려져 면이 아닌 빛의 부피처럼 보인다. 카메라 거리 80~300에서 세기를 30%까지 줄여 전체 시점에서는 은은하게 보인다. 38개를 Mesh 하나로 합쳐 한 번에 그리며, 세기는 `lampEmissive`에 비례한다.

**확장 기능(구현 완료):** 화면의 시각 슬라이더로 0~24시 중 임의 시각을 고를 수 있다. ▶ 버튼을 누르면 시간이 저절로 흐른다(하루 48초). 일출·정오·노을·자정 등 몇 개 시각의 키프레임 값을 smoothstep으로 보간하고, 해는 위도 36°만큼 남쪽으로 기운 궤도를 따라 이동한다. 그 밖에 반구 Ambient(위는 하늘빛, 아래는 땅 반사광)와 감마 보정을 적용한다. `N` 키를 누르면 자동 흐름이 멈추고 정오나 자정으로 바로 이동한다.

### 5.6 눈 내림 효과 (A)

- `F` 키로 눈 ON/OFF. 낮과 밤에 모두 작동한다.
- 카메라 주변 제한된 공간에 흰색 입자 약 300~800개를 배치한다(초기 설정).
- 매 프레임 중력 방향으로 이동시키고 하단에 도착하면 상단에서 재생성한다.
- `GL_POINTS`와 별도 간단한 shader를 사용해 하나의 동적 Buffer로 렌더링한다. 지면과 건물에 가려지는 깊이 테스트 유지.
- 눈 적설, 입자 충돌, 물리적 바람은 구현하지 않는다.

### 5.7 드론 탐조등 (B, C 연동)

- `L` 키로 탐조등 ON/OFF.
- 드론 Root의 Model Matrix로 광원 위치를 변환하고, 방향 벡터는 회전 성분으로 변환한다.
- 드론 전방 아래쪽을 비추는 Spotlight를 구현한다. Fragment에서 광원 방향과 광원→표면 방향의 내적을 사용해 조사 범위를 계산한다.
- 예시: 내부 반각 20°, 외부 반각 30°, 거리 35 world unit. 거리 감쇠와 `smoothstep`으로 경계를 부드럽게 처리한다.
- 기존 태양광 Phong 결과에 별도의 Diffuse/Specular 기여를 더한다. 광원 표면 발광도 함께 표현한다. 가시적인 빛 기둥 및 그림자는 제외한다.

## 6. 키보드 조작 규격

| 키 | 동작 |
|---|---|
| W / S | 전진 / 후진 |
| A / D | 왼쪽 / 오른쪽 평행 이동 |
| Q / E | 좌회전 / 우회전 |
| Space / Shift | 상승 / 하강 |
| 1 / 2 / 3 | 전체 시점 / 드론 추적 시점 / 드론 1인칭 시점 |
| + / - | 줌인 / 줌아웃 (누르고 있는 동안, R로 초기화) |
| N | 정오 / 자정 전환 |
| F | 눈 내림 ON/OFF |
| L | 탐조등 ON/OFF |
| R | 드론 위치 및 방향 초기화 |
| (화면) 시각 슬라이더 / ▶ | 임의 시각 선택 / 시간 자동 흐름 재생·멈춤 |

이동 키는 keydown/keyup 상태를 저장하고 프레임별 갱신한다. 토글 키는 `event.repeat`를 무시한다. 입력 이벤트 등록은 `input.js` 한 곳에서만 수행한다.

## 7. 공통 코드 구조 및 인터페이스

```text
deokjin-drone/
├── index.html
├── style.css
├── README.md
├── src/
│   ├── main.js          # C: 초기화 및 프레임 루프
│   ├── renderer.js      # C: GPU buffer, draw, texture
│   ├── shaders.js       # C: GLSL
│   ├── matrix.js        # HW 코드 기반 공통 행렬 연산
│   ├── geometry.js      # B: 기본 Mesh
│   ├── map.js           # A: 맵 생성 및 배치
│   ├── island.js        # C: 땅 모양(공원 경계 기반 섬 외곽선)·맵 아래 두께(흙 단면)
│   ├── drone.js         # B: 드론 모델링/이동
│   ├── input.js         # B: 입력
│   ├── camera.js        # C: 시점, 줌
│   ├── lighting.js      # C: 조명 및 낮/밤
│   ├── spotlight.js     # B: 탐조등 데이터
│   └── snow.js          # A: 눈 입자
├── assets/
│   ├── map/             # 로컬 좌표 변환 완료 데이터
│   ├── textures/
│   └── models/          # 사용 시 출처 기록
└── docs/
    ├── sources.md
    ├── ai_usage.md
    └── project_plan.md
```

첫날 아래 인터페이스를 합의하고 이후 임의 변경하지 않는다. 다음은 구현 계약이며 완성된 코드는 아니다.

| 제공자 | 함수/데이터 | 계약 |
|---|---|---|
| B | `createCube()`, `createSphere()`, `createCylinder()`, `createPlane()` | MeshData 반환 |
| C | `renderer.createMesh(meshData)` | GPU Mesh 핸들 반환 |
| C | `renderer.loadTexture(url)` | Promise로 Texture 핸들 반환 |
| C | `renderer.drawMesh(mesh, modelMatrix, material)` | 공통 Phong shader로 객체 렌더링 |
| A | `initMap(renderer)`, `drawMap(renderer, map)` | 맵 생성 및 렌더링, bounds 공유 |
| B | `initDrone(renderer)`, `updateDrone(drone, keys, dt, bounds)`, `drawDrone(renderer, drone)` | 드론 상태 갱신 및 렌더링 |
| B | `getSpotlight(drone, enabled)` | world position/direction, 각도 및 강도 반환 |
| C | `getCamera(mode, drone, bounds)` | eye, view, projection 반환 |
| C | `getLighting(isNight)`, `getLightingAt(hours)` | 조명 및 하늘·배경색 반환 (`getLighting`은 0시/12시로 `getLightingAt` 호출) |
| A | `initSnow(gl)`, `updateSnow(snow, dt, eye)`, `drawSnow(gl, snow, view, projection)` | 입자 초기화·갱신·렌더링 |

```js
// MeshData: 모든 팀원이 공유하는 데이터 형식
{
  positions: Float32Array, // xyz
  normals: Float32Array,   // xyz, 정점별
  uvs: Float32Array,       // uv, 정점별
  indices: Uint16Array    // 삼각형, Mesh당 65536개 정점 이내
}
// Material: baseColor, texture(없으면 null), ambient, diffuse,
// specular, shininess, emissive
// DroneState: position: [x,y,z], yaw: radians, rotorAngle: radians
// AppState: cameraMode, isNight, snowEnabled, spotlightEnabled
```

행렬은 HW 기반 column-major 규격과 `P × V × M × position` 순서로 통일한다. 기본 도형은 중심·크기·회전축을 첫날 문서화한다. 텍스처의 Y축 반전은 로더 한 곳에서만 적용하며 UV와 중복 반전하지 않는다.

프레임 순서: 입력 처리 → dt 계산 → 드론 갱신 → 카메라·조명·탐조등 계산 → clear → 맵·드론 렌더링 → 눈 렌더링(ON일 때) → HUD 갱신. 별도 렌더링 shader 사용 후 다음 프레임에 기본 shader 상태를 다시 설정한다.

## 8. 개발 도구

| 도구 | 사용 목적 |
|---|---|
| [OpenStreetMap](https://www.openstreetmap.org/) | 실제 지도 및 시설 배치 참고 |
| [Overpass Turbo](https://overpass-turbo.eu/) | 지도 벡터 데이터 추출 |
| [QGIS](https://qgis.org/) | 지도 좌표 변환·거리 측정(선택) |
| [Blender](https://www.blender.org/) | 복잡한 건축물 직접 모델링 보조(선택) |
| [Poly Haven](https://polyhaven.com/textures), [ambientCG](https://ambientcg.com/) | 텍스처 확보, 개별 자산 라이선스 기록 |
| VS Code + WebGL + GLSL | 최종 렌더링·기능 구현 |
| GitHub | 코드 공유 및 이슈·PR 관리 |

외부 자료는 출처·라이선스·활용 범위를 기록한다. OSM 데이터 사용 시 `© OpenStreetMap contributors` 표시 및 [저작권 안내](https://www.openstreetmap.org/copyright)를 확인한다. 지도는 사전 저장한 로컬 데이터로 실행하도록 하여 시연 중 외부 API 의존을 피한다.

## 9. 7일 개발 일정

| 일정 | 팀원 A | 팀원 B | 팀원 C | 공동 완료 기준 |
|---|---|---|---|---|
| Day 1 | 지도 범위·데이터 확보 | 기본 도형 Mesh | HW2 기반 렌더러, 인터페이스 | 공통 규격 확정, Cube 렌더링 |
| Day 2 | 지면·연못·산책로 | 드론 모델링·계층 | Texture·Phong shader | 맵 초안에 드론 표시 |
| Day 3 | 건축물·나무·가로등 배치 | 드론 조작·대표 시설 지원 | 카메라 2종·통합 | 드론 이동·카메라 정상 동작 |
| Day 4 | UV 및 맵 텍스처, 눈 | 탐조등 계산 | 낮·밤, Spotlight shader | 필수 7조건 초안 통합 |
| Day 5 | 눈 및 배치 개선 | 탐조등 테스트 | 조명·재질·HUD 개선 | 자유 기능 3개 독립 동작 |
| Day 6 | 맵 성능·오류 검사 | 이동·계층 검증 | 통합 테스트·성능 조정 | 기능 동결, 주요 버그 수정 |
| Day 7 | 지도/눈 보고서 | 드론/탐조등 보고서 | 렌더러/낮밤 보고서 | 공동 보고서·영상·ZIP 검증 |

7일은 목표이며 확정 소요 시간은 아니다. Day 2에 지도 파싱이 지연되면 연못 외곽선을 수동 단순화하고 산책로를 주요 구간으로 제한한다. Day 4까지 필수 기능이 통합되지 않으면 추가 건물·나무 수·장식·선택 기능을 줄인다. 눈·낮밤·탐조등과 기본 필수 조건은 유지한다.

## 10. GitHub 협업 규칙 - 무시

- `main`: 항상 실행 가능한 버전. 직접 push 대신 PR 사용.
- `feat/map`, `feat/drone`, `feat/renderer`에서 기본 기능 개발. 필요 시 `feat/snow`, `feat/spotlight`, `feat/day-night` 분리.
- 매일 작은 단위로 commit/push하고, PR은 다른 팀원 1명이 실행 확인 후 merge.
- 공통 파일(`main.js`, `matrix.js`, 공통 인터페이스)은 담당자와 협의 후 수정.
- 이슈에 담당자, 완료 조건, 의존성, 결과 화면을 기록한다. 예: `맵 연못 Mesh 생성 / A / 삼각형 뒤집힘 없음`.
- 실행: 프로젝트 폴더에서 `python -m http.server 8000` 후 `http://localhost:8000` 접속(또는 VS Code Live Server). 로컬 파일 직접 열기 대신 HTTP 사용.

## 11. 최종 테스트 체크리스트

- [ ] 기본 도형으로 만든 서로 다른 객체 3종 이상이 장면에 존재한다.
- [ ] 드론 이동·회전 시 모든 부품이 함께 움직이고 프로펠러는 독립 회전한다.
- [ ] 키 입력이 프레임 속도에 관계없이 정상 동작하며 비행 범위를 제한한다.
- [ ] 실제 맵 배치와 0.7 축소 비율이 일관된다.
- [ ] 외벽·창문·잔디·도로 이미지 텍스처 및 UV/Filtering이 정상 작동한다.
- [ ] Phong Lighting의 Ambient/Diffuse/Specular 및 재질 차이가 확인된다.
- [ ] 전체/추적/1인칭 카메라 전환 시 화면 깨짐이 없다.
- [ ] N 키로 정오·자정이 즉시 전환된다.
- [ ] F 키로 눈이 시작·중단되며 낮/밤과 독립적으로 동작한다.
- [ ] L 키로 탐조등이 켜지고 드론 방향에 따라 조사 영역이 이동한다.
- [ ] 기능을 동시에 사용해도 오류가 없으며 일반 노트북에서 원활한지 측정한다(목표 30 FPS 이상, 미달 시 객체·입자 수 축소).
- [ ] 브라우저 콘솔 오류가 없고 새 환경에서 README만으로 실행된다.
- [ ] 외부 모델 제한 및 자료 출처, AI 활용 기록이 충족된다.

## 12. 보고서 및 제출 계획

과제 지시서 2, 10~13페이지 기준: 코드 50점 + 정성 평가 10점 + 보고서 40점, 팀 가산점 5점(총 105점). 제출 마감은 2026년 12월 18일 23:59:59이다.

| 제출물 | 파일명 |
|---|---|
| 실행 가능한 프로젝트 ZIP(소스·리소스·README 포함) | `CG_Project_[팀이름].zip` |
| 보고서 PDF | `CG_project_[팀이름]_report.pdf` |
| 시연 동영상 MP4 | `CG_project_[팀이름]_demo.mp4` |

보고서에는 프로젝트 소개 및 조작법, 팀원별 동의된 기여, AI 도구·활용 목적/범위·검증/수정 내용, 필수 7조건의 구현 위치·원리·결과 화면, 개인별 자유 기능, 외부 자료 출처 및 활용 범위를 작성한다.

시연 영상은 30초~1분 이내로 구성한다. 예시: 0~8초 주제·전체 맵 소개 → 8~22초 드론 조작·계층·시점 → 22~35초 텍스처·재질·낮밤 → 35~50초 눈·탐조등 → 50~58초 전체 결과 및 팀원별 자유 기능 표시.

## 13. 개발 우선순위 요약

**실제 배치 기반 맵 + 드론 이동 + 필수 그래픽스 개념 + 자유 기능 3개**를 먼저 완성한다. 시각적 디테일은 기본 기능 검증 이후 개선한다. 지도 데이터, 외부 모델 및 텍스처의 사용 범위는 정확히 기록하고, 팀원 모두 자신이 구현한 코드의 동작 원리를 설명할 수 있도록 한다.
