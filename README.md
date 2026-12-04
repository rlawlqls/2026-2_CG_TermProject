# 2026학년도 2학기 컴퓨터그래픽스 Term Project

> Term Project · Computer Graphics 2026 · JBNU CS&AI
> 제출 마감: 2026년 12월 18일 23:59:59

## 덕진공원 3D 드론 탐사 시뮬레이터

3인 팀 프로젝트. WebGL 1 + GLSL, Three.js 미사용.
상세 계획: [deokjin_park_project_plan.md](deokjin_park_project_plan.md)

## 실행 방법

텍스처 이미지를 불러오므로 `index.html`을 파일로 직접 열지 말고 HTTP 서버로 실행합니다.

**VS Code Live Server (권장, 저장하면 자동 새로고침)**

1. VS Code 확장 `Live Server`(ritwickdey.LiveServer) 설치 (폴더를 열면 추천 확장으로 표시됨)
2. VS Code에서 이 폴더를 열고 `index.html` 우클릭 → **Open with Live Server**
   (또는 하단 상태 표시줄의 **Go Live**)
3. 브라우저에서 `http://127.0.0.1:5500/index.html` 이 열림

**Python (Live Server가 없을 때)**

```bash
python -m http.server 8000
```

브라우저에서 `http://localhost:8000` 접속 (자동 새로고침 없음, 수정 후 F5).

## 조작 키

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

화면 아래 **시각 슬라이더**로 0~24시 중 원하는 시각을 고를 수 있고, **▶ 버튼**으로 시간이 저절로 흐르게 할 수 있습니다(하루 48초, 다시 누르면 멈춤). 슬라이더를 움직이거나 `N` 키를 누르면 자동 흐름은 멈춥니다.

### 시점별 시선 각도 (`src/camera.js`)

| 시점 | 시선 각도 |
|---|---|
| 1 전체 | `OVERVIEW_CAMERA.pitchDeg`(32°)로 내려다보고, 카메라 위치는 `getOverviewLayout()`이 실제 섬 외곽선(절벽 포함)에 맞춰 계산합니다. 섬이 화면 가로 폭의 `widthRatio`(85%)를 차지하는 거리를 찾고(세로가 `maxHeightRatio` 92%를 넘으면 세로 기준), 원근으로 가까운 쪽이 크게 보이는 만큼 바라보는 점을 옮겨 섬이 화면 정중앙에 오게 합니다. 기본 화면(1000×600)에서 거리는 약 273입니다. 줌은 섬 중앙을 향하며, 하늘은 보이지 않습니다. |
| 2 추적 | 최저 고도에서 기존 약 7°. 고도가 높아질수록 바라보는 점(드론 위 2.0)을 중심으로 같은 거리를 유지한 채 카메라가 위쪽 궤도로 올라가 최대 37°까지 내려다봅니다. 드론은 계속 화면 안에 있습니다. |
| 3 1인칭 | 최저 고도에서 기존 5°. 카메라 위치는 그대로 두고 최대 35°까지 아래로 기울입니다. |

추적·1인칭의 추가 각도는 `ALTITUDE_PITCH`에서 조절합니다. 목표 각도 = `maxExtraDeg` × smoothstep(`startAltitude`, `fullAltitude`, 고도)이고,
현재 각도는 매 프레임 `1 − e^(−response·dt)` 비율로 목표를 따라가므로 상승·하강 모두 부드럽게 바뀝니다.

| 설정 (`ALTITUDE_PITCH`) | 기본값 | 의미 |
|---|---:|---|
| `maxExtraDeg` | 30 | 최대 고도에서 기존보다 더 숙이는 각도 |
| `response` | 2.5 | 각도 변화 속도. 남은 차이의 약 63%를 1/response 초에 따라잡음 |
| `startAltitude` / `fullAltitude` | 3 / 80 | 추가 각도가 0°인 고도 / 최대가 되는 고도 (드론 최저·최고 고도) |

### 탐조등 빛기둥 (`src/spotlight.js`)

L 키로 켜는 드론 탐조등은 지면·물체·수면을 비추는 실제 조명과, 공기 중에 빛이 흩어져 보이는 빛기둥으로 이루어집니다.
두 부분은 같은 `getSpotlight()` 값(위치·방향·범위 45·각도)을 씁니다.

- **조명 경계:** Inner Cone 8° ~ Outer Cone 30° 사이를 smoothstep으로 감쇠해 지면의 빛 웅덩이 테두리가 부드럽습니다.
- **Shadow Map:** 탐조등 위치에서 탐조등 방향으로 불투명 물체의 깊이를 1024×1024 깊이 텍스처에 그립니다(드론 자신 제외).
  지면·물체(`common/shaders.js`)와 수면(`src/water.js`)의 탐조등 조명은 2×2 PCF로, 빛기둥은 샘플마다 한 번 이 텍스처를 조회해
  가려진 곳에는 빛과 산란광을 더하지 않습니다. 조회 코드는 `SPOT_SHADOW_GLSL` 하나를 세 셰이더가 함께 씁니다.
- **Scene Depth:** 카메라 시점의 불투명 물체 깊이를 캔버스 절반 해상도로 그려, 빛기둥이 카메라에서 본 물체 깊이까지만 산란광을 더합니다.
  두 깊이 텍스처 모두 `renderer.createDepthTarget` / `renderer.renderDepth`(깊이 전용 셰이더 + Framebuffer, `WEBGL_depth_texture`)로 만들며,
  탐조등이 켜져 있을 때만 그립니다. 깊이 텍스처를 지원하지 않으면 그림자 없이, 시작점 깊이(`EXT_frag_depth`)로 가림을 처리합니다.
- **Volumetric 빛기둥:** 경계 원뿔의 뒷면 픽셀마다 시선 광선과 원뿔의 교차 구간을 수식으로 구해 지면 높이·Scene Depth에서 자른 뒤,
  20개 샘플로 광선 진행(ray marching)합니다. 샘플 밀도 = 외곽 감쇠 `1 − smoothstep(0.65, 1.0, 반지름 비율)`
  × 거리 감쇠 `1 / (1 + 10·f^1.5)` × 끝부분 fade-out `1 − smoothstep(0.8, 1.0, f)` (f = 거리 / 범위) × 그림자이고,
  `L += 강도 · σ · 밀도 · T · Δt`, 투과율 `T *= exp(−σ · 밀도 · Δt)`로 누적합니다. 픽셀마다 시작 위치를 흔들어 줄무늬를 없앱니다.
- **혼합:** 가산 혼합(ONE, ONE)으로 화면에 빛을 더하며, 더하는 밝기는 최대 0.15로 제한합니다.

| 설정 (`SPOTLIGHT_BEAM`) | 기본값 | 의미 |
|---|---:|---|
| `scatteringDensity` | 0.02 | σ: 산란·소멸 계수 (최초 Volumetric 구현 0.05의 40%) |
| `scatteringStrength` | 0.6 | 산란광 밝기 배율 (최초 1.0의 60%) |
| `maxContribution` | 0.15 | 가산 혼합으로 더하는 최대 밝기 |
| `edgeFade` | 0.65~1.0 | 외곽 감쇠가 시작·끝나는 반지름 비율 |
| `distanceExponent` | 1.5 | 거리 감쇠 지수 |
| `endFade` | 0.8~1.0 | 끝부분 fade-out 구간 (전체 길이 비율) |
| `samples` | 20 | Ray Marching 샘플 수 |
| `shadowMapSize` | 1024 | 탐조등 Shadow Map 해상도 |
| `shadowBias` | 0.15 | 빛기둥 샘플의 그림자 비교 여유 |
| `sceneDepthScale` | 0.5 | Scene Depth 해상도 배율 (캔버스 기준) |
| `groundY` / `groundSoftness` | 0 / 0.8 | 빛기둥이 끝나는 지면 높이 / 그 위에서 옅어지는 높이 (수면은 깊이 패스에 없음) |
| `nearFade` | 0.3~2.5 | 카메라 바로 앞 산란을 줄이는 거리 (1인칭에서 화면이 하얗게 차지 않게) |
| `farFade` | 80~300, 30% | 먼 거리에서 세기를 줄이는 구간과 최소 비율 (가로등 빛기둥과 같은 기준) |

## 폴더 구조

HW1(`lib/`)과 HW2(`common/`, `tasks/`, `textures/`) 구조를 따릅니다.

```text
index.html              # 진입점 (HW2 index.html 대응)
lib/
  gl-matrix-min.js      # HW1 lib 그대로 (gl-matrix 3.4.3, MIT). Normal Matrix·역행렬·태양 그림자 직교 투영 계산에 사용
common/                 # 공통 코드 (HW2 common/ 대응) — 수정 시 팀원과 협의
  style.css             # HW2 style.css 기반
  matrix.js             # HW2 matrix.js + rotationX/Z, 비균일 scaling, normalMatrix 등
  geometry.js           # B: Cube(HW1) / Sphere(HW2 Task1) / Plane / Cylinder
  shaders.js            # C: Phong shader (HW2 Task2 확장)
  renderer.js           # C: HW2 app.js 의 shader·buffer·texture 코드 정리
  input.js              # B: 키보드 입력 (이벤트 등록은 이 파일에서만)
  main.js               # C: 초기화·프레임 루프 (HW2 app.js animate 대응)
src/                    # 담당자별 기능 코드 (HW2 tasks/ 대응)
  map.js                # A: 맵 생성·배치
  island.js             # C: 땅 모양(공원 경계 기반 섬 외곽선)·맵 아래 두께(흙 단면)
  snow.js               # A: 눈 내림 (자유 기능)
  drone.js              # B: 드론 계층 모델링·이동
  bridge.js             # B: 임시 연못을 가로지르는 다리 모델
  spotlight.js          # B: 탐조등 (자유 기능)
  camera.js             # C: 전체/추적/1인칭 시점, 줌
  lighting.js           # C: 조명·정오/자정 (자유 기능), 가로등 점광원
  lampBeam.js           # C: 가로등 빛 기둥 (윗부분이 잘린 원뿔, 지면 쪽으로 투명)
assets/
  textures/             # 텍스처 이미지 (HW2 textures/ 대응)
  map/                  # 로컬 좌표 변환 완료 지도 데이터
  models/               # 외부 모델 (최대 1개, 출처 기록)
```

스크립트는 HW2처럼 `<script>` 태그로 순서대로 로드하며, 각 파일은 `window.함수명`으로 공개합니다.
새 파일을 추가하면 `index.html`의 `<script>` 목록에도 추가하세요.

## 공통 규칙

- 행렬: column-major `Float32Array(16)`, `P × V × M × position`, 계층은 `M_child = M_parent × M_local`
- 좌표계: X=동쪽, Y=위쪽, Z=남쪽(북쪽 -Z), 1 world unit = 축소 후 1m
- 기본 도형: 원점 중심, 반지름/반변 1 → 크기는 `scaling()`으로 조절
- MeshData: `{ positions, normals, uvs, indices(Uint16Array) }`
- Material: `{ baseColor, texture, ambient, diffuse, specular, shininess, emissive }`
- 텍스처 Y축 반전은 `renderer.js` 로더에서만 적용. REPEAT 텍스처는 2의 거듭제곱 크기
- 각 파일의 `TODO(A/B/C)` 주석이 담당자 작업 위치입니다.

## 잔잔한 수면

`src/water.js`는 기존 덕진호수 polygon 내부만 세분화합니다. 호수 바닥 위에
Alpha Blending으로 수면을 그리며, 물가에서는 정점 변위를 0으로 줄입니다.
수면 전용 vertex shader가 사인파로 정점 높이를 움직이고, fragment shader가 같은 파형의 편미분과
fragment 전용 세부 잔물결로 매 픽셀 동적 법선을 계산한 뒤 RGB normal map·Phong 반짝임·Fresnel 큐브맵 반사를 합성합니다.
물결의 움직임은 UV 애니메이션 없이 이 동적 법선이 만듭니다. 햇빛·달빛·가로등·탐조등 반사와 하늘 반사가
모두 이 법선을 쓰므로 물결을 따라 함께 일렁입니다.

- 큰 파형 `waterWave()`: 네 방향 평면파(파장 약 5.6~11.4 unit, 주기 1.8~4.1초). 파수 벡터를 한 곳에서 정의해
  위상과 편미분에 같이 쓰므로 `waveFrequency`를 바꿔도 법선이 어긋나지 않습니다.
- 세부 잔물결 `detailRipple()`: 바람 방향 ±70° 안의 서로 다른 파장(1.1~3.6 unit) 평면파 7개.
  짧은 파일수록 빠르게 움직이고(심해파 분산), 느린 큰 무늬로 세기를 바꾸며, 반대 방향 쌍이나 한 점 중심 파를 쓰지 않아
  원형·격자 무늬가 생기지 않습니다. 멀리서는 `detailFadeStart~End` 사이에서 줄여 깜빡임을 막습니다.
- 합성 기울기는 `maxSlope`로 제한해 과도한 굴곡을 막습니다. 고정 normal map(`normalStrength`)은 미세 질감만 더합니다.

256×256 반복 텍스처 두 장은 여러 방향·주파수의 약한 사인파로 한 번 생성하며, UV는 고정합니다. 64×64 큐브맵 여섯 면은
현재 하늘색·태양/달 방향·수목 실루엣을 근사하며, 시각에 따른 변화가 있을 때 갱신합니다.
건물이나 다리의 실시간 반사는 계산하지 않습니다.

조절은 `WATER_SETTINGS`에서 합니다. 변경 후 페이지를 새로고침하세요.

| 설정 | 기본값 | 의미 |
|---|---:|---|
| `amplitude` | 0.08 | 큰 파형 진폭(정점 높이 약 ±0.085 unit, 기울기 최대 약 2.6°) |
| `speed` | 2.5 | 모든 파형의 시간 배율. UV는 이동하지 않음 |
| `waveFrequency` | 2.5 | 큰 파형 공간 주파수 배율 |
| `detailStrength` | 0.07 | fragment 세부 잔물결 기울기 세기 |
| `detailFadeStart` / `detailFadeEnd` | 25 / 140 | 세부 잔물결을 줄이기 시작·끝내는 카메라 거리 |
| `maxSlope` | 0.22 | 합성 수면 기울기 상한(약 12°) |
| `shoreRippleStrength` | 0.02 | 물가 6 unit 안쪽의 짧은 잔물결 세기 |
| `opacity` | 0.44 | 수직 시선의 불투명도. 비스듬히 보면 Fresnel로 불투명도 증가 |
| `dayReflection` / `nightReflection` | 0.65 / 0.42 | 낮·밤 환경(하늘) 반사 강도. 해 높이 -0.1~0.3 사이에서 보간 |
| `sunSpecular` / `sunShininess` | 1.8 / 110 | 햇빛 반사 강도 / 집중도. 색은 해 원반 색(정오 흰색 → 일출·노을 주황) |
| `moonSpecular` / `moonShininess` / `moonColor` | 0.7 / 220 / 푸른 흰색 | 달빛 반사 강도 / 집중도 / 색 |
| `spotSpecular` / `spotShininess` | 1.6 / 110 | 드론 탐조등 반사 강도 / 집중도 |
| `normalStrength` | 0.08 | 고정 노멀맵의 미세 질감 강도(동적 법선보다 약하게) |
| `textureScale` | 0.09 | world unit당 텍스처 반복 수 |
| `subdivisions` | 3 | 세분화 횟수. 실제 호수에서 4,905 정점·8,704 삼각형 |
| `color` | 짙은 청색 RGB | 호수 전체 수면 색. 가장자리·중심부 모두 같은 색 |
| `depthOpacityStart` / `depthOpacityEnd` | 0.04 / 0.92 | 불투명도 보간에 쓰는 정규화 수심(0~1) `smoothstep` 구간 |
| `deepOpacity` | 0.62 | 중심부 불투명도. 가장자리 `opacity`에서 위 구간으로 증가 |
| `SHORELINE_SETTINGS.bedColor` | 짙은 청색 | 호수 바닥(경사면 포함) 색상 |
| `lampStrength` / `lampSpecular` / `lampShininess` | 2.4 / 1.6 / 70 | 가로등이 수면을 밝히는 빛 / 수면에 비친 등불 반사 강도 / 집중도 |
| `lampHeight` / `maxLamps` | 4.22 / 8 | 반사 계산용 등불 높이(유리구 중심) / 최대 점광원 수(상한 8) |

주광원 반사는 `getWaterReflection(lighting)`이 시각에 맞춰 정합니다. 해가 떠 있으면 해 원반 색, 지면 달빛 색을 쓰며
두 세기는 지평선(해 높이 0)에서 함께 0이 되어 해→달 전환이 튀지 않습니다.
가로등은 현재 카메라에서 가까운 최대 8개를 점광원으로 근사하고, 가로등 색(`getLampLights().color`)으로 반사합니다.
수면을 밝히는 빛은 거리 제곱으로 빨리 줄고, 수면에 비친 등불 상은 천천히 줄어 멀리서도 보입니다.

수면은 불투명 맵·드론 다음, 탐조등 빛 기둥·눈 이전에 그립니다.
Depth Test는 유지하고 수면의 Depth Write는 끄며, draw 이후 program·텍스처·블렌딩 상태를 복원합니다.

## 수변 경계

`src/shoreline.js`는 호수 내부의 평평한 잔디를 제거하고 외곽에서 안쪽으로 내려가는
실제 경사면·바닥 Mesh를 만들고, 외곽선을 따라 큰 자연석을 빈틈없이 이어 놓습니다.
지면은 외곽선의 X좌표로 나눈 구간에서 호수 밖만 채워 기존 호수의 모양을 유지합니다.

**경사면·수심.** `water.js`의 `lakeDepthProfile(거리)`가 외곽선 거리 → 정규화 수심(0~1)을 계산합니다.
`slopeWidth` 안에서 `shelfDepthRatio`까지 smoothstep 경사면으로 내려간 뒤, `deepWidth`까지
완만하게 최대 깊이로 이어지는 두 구간 곡선입니다. 경사면 Mesh는 수면과 같은 세분화 메시를 이 곡선만큼
내리고, 법선은 곡선의 미분으로 계산합니다. 같은 수심 값이 수면 정점의 `aTexCoord.x`로 전달되어
fragment shader가 `smoothstep(depthOpacityStart, depthOpacityEnd, 수심)`으로 불투명도만 보간합니다.
수면·바닥 색은 수심과 관계없이 각각 `color`, `bedColor` 하나로 통일되어 있습니다.
(수면 텍스처 UV는 vertex shader에서 world XZ × `textureScale`로 계산합니다.)

**자연석.** 정이십면체(20면)의 정점 반경을 흔들고 윗면·밑면을 평면으로 깎은 각진 돌 4종을 만들어
flat shading으로 재사용합니다(둥근 바위·넓적한 판석·높은 돌·기운 쐐기돌). 외곽선을 둘레 거리로 걸으며
다음 돌까지의 거리를 두 돌의 접선 방향 반경 합 × `rockSpacing`(1 미만)으로 잡아 살짝 겹치게 하고,
각 돌을 수면 쪽(`rockWaterShift`)~잔디 쪽(`rockLandShift`)으로 조금만 이동해 밑면이 항상 물가 경계선 양쪽에 걸치게 합니다.
수면 쪽 돌은 그 위치의 호수 바닥 높이에 맞춰 묻혀 일부가 물에 잠깁니다. 크기·높이·회전(긴 축은 외곽선 방향)·기울기는 돌마다
결정적 난수로 바꾸고, 이웃 두 돌 사이에는 작은 받침돌을 얹어 V자 틈을 메웁니다.
산책로·수상 다리·섬 기단·건물·가로등과 겹치면 수면 쪽으로 밀어내지 않고 외곽선 위에서 크기를 줄여 다시 시도하고,
그래도 겹치면 그 구간은 비웁니다(다리·산책로 입구). 돌은 색조 3종으로 나누어 병합해
draw call 3회로 그립니다. 실제 호수에서 약 1,200개(약 2.4만 삼각형)이며, 외곽선의 약 98%를 덮습니다.

| 설정 (`SHORELINE_SETTINGS`) | 기본값 | 의미 |
|---|---:|---|
| `slopeWidth` | 6 | 외곽선에서 얕은 턱까지 경사면 폭. 수면 잔물결 감쇠 폭도 공유 |
| `shelfDepthRatio` | 0.55 | 경사면 끝 깊이 = `maxDepth` × 비율 |
| `deepWidth` | 30 | 외곽선에서 최대 깊이에 도달하는 거리 |
| `maxDepth` | 1.6 | 수면 기준 최대 깊이 |
| `bedColor` | 짙은 청색 | 호수 바닥 색(수심과 무관하게 동일) |
| `rockVariants` | 4 | 사용할 기본 돌 Mesh 종류 수(1~4) |
| `rockMinRadius` / `rockMaxRadius` | 0.8 / 1.3 | 경계석 반경 범위 |
| `rockMinHeight` / `rockMaxHeight` | 0.55 / 0.9 | 반경 대비 높이 비율 범위 |
| `rockSpacing` | 0.6 | 이웃 돌 간격 배율. 1 미만이면 겹쳐 빈틈이 없음 |
| `rockWaterShift` / `rockLandShift` | 0.15 / 0.25 | 수면·잔디 쪽 최대 이동 거리(반경 배율) |
| `rockSinkDepth` | 0.22 | 지면·바닥 아래로 묻히는 깊이(돌 높이 배율) |
| `rockFillerChance` / `rockFillerScale` | 0.6 / 0.55 | 받침돌 확률 / 크기 배율 |
| `rockClearance` | 0.15 | 산책로·다리·건물·가로등과의 최소 여유 거리 |
| `maxRocks` | 3000 | 경계석 총 개수 상한. 넘으면 남은 둘레에 돌이 놓이지 않으므로 간격·크기와 함께 조절 |
| `rockColors` | 회색 3종 | 돌 색조(색조마다 Mesh 1개) |
| `width`, `wetColor`, `dryColor`, `opacity` | 1.0 등 | 경계석 밑에 대부분 가려지는 젖은 흙·자갈 띠 |
| `landY` | -0.08 | 기존 잔디 높이. 지형 접합 기준이므로 변경 시 다른 시설 높이도 검토 |

수면 쪽 설정(`WATER_SETTINGS`)의 `shoreOpacity`(0.13)는 외곽선 바로 앞 물의 불투명도(색은 따로 섞지 않음),
`shoreRippleStrength`(0.02)는 물가 잔물결 강도입니다. 잔물결 높이와 법선은 같은 `waterSurface()`
함수를 씁니다. 경사면은 불투명 지형으로 깊이를 기록하고, 흙 띠·수면은 Depth Test를 유지한 채
Depth Write를 끕니다. draw 이후 program·깊이·블렌딩 상태를 복원합니다.
설정 변경 후 페이지를 새로고침하세요.

## 태양광 그림자

`src/sunShadow.js`는 기존 시간대별 `sky.sunDirection`, `sunHeight`, `diffuse`를 사용합니다.
공원 전체와 드론 고도 범위를 Orthographic Projection으로 감싸는 4096×4096 깊이 텍스처를
생성하며, `renderer.renderDepth()`와 불투명 메시를 탐조등 깊이 패스와 공유합니다.
태양 Shadow Map은 texture unit 7, 탐조등 Shadow Map은 unit 3으로 독립 관리합니다.
정적 조명 반사 지도는 unit 4~6을 사용합니다.
카메라가 바뀌어도 같은 범위·같은 메시로 그리므로 화면/거리별 빛 판 LOD가 그림자에 영향을 주지 않습니다.
1인칭에서도 드론은 태양 그림자를 만듭니다.
연잎·연꽃·줄기·꽃잎은 `drawLotus()`를 태양/탐조등 Shadow Pass와 Scene Depth에도 호출해
서로와 수면에 그림자를 만듭니다. 모든 패스에서 같은 프레임의 `waterTime`을 사용합니다.
그림자 수신은 기존 공통 Phong Shader를 사용하며, 연꽃의 배치·색상·흔들림과 PCF/Bias 설정은 유지합니다.
검증: `python tests/run_sun_shadow.py --hardware --lotus-check`.
`tests/lotus-shadow-results.json`에는 낮·밤/시점별 Mesh·Model Matrix 일치와 연잎·꽃잎·수면의 픽셀 차광 검사를 기록합니다.

지면·건물·수면·호숫가의 태양광 Diffuse/Specular만 그림자 가시성을 곱합니다.
Ambient, Emissive, 달빛, 탐조등, 가로등 및 하늘/환경 반사는 그대로 계산합니다.
태양이 낮아지면 고도와 Diffuse에 비례해 대비가 줄며, 해가 지면 태양 Shadow Pass는 생략합니다.

`SUN_SHADOW_SETTINGS`에서 조절합니다.

| 설정 | 기본값 | 의미 |
|---|---:|---|
| `size` | 4096 | 깊이 텍스처 한 변 크기 |
| `pcfRadius` | 0.5 | 3×3 PCF 샘플의 바깥 오프셋(texel, 0~1) |
| `bias` | 0.001 | 정규화 깊이 비교 여유 |
| `slopeBias` | 0.003 | 표면이 빛을 비스듬히 받을 때 추가할 여유 |
| `contactBiasTexels` | 0.05 | 접지 그림자를 유지하기 위한 texel 기준 Bias 상한 |
| `fadeHeight` | 0.16 | 그림자 대비가 충분히 강해지는 태양 방향의 Y값 |
| `minY` / `maxY` | -10 / 82 | 섬 바닥·최대 고도 드론을 포함하는 높이 범위 |
| `padding` | 1 | XY 투영 범위 여유 |
| `depthPadding` | 0.5 | Near/Far 깊이 여유 |

PCF는 3×3 필터의 깊이 비교 결과를 bilinear 보간합니다. 중복 조회를 합친 4×4 texel
가중합(16회 조회)으로 계산하여 texel 경계에서 밝기가 계단처럼 바뀌는 현상을 완화합니다.
태양 패스는 Polygon Offset `(0,0)`, Face Culling OFF를 명시하고 렌더링 후 이전 상태로 복원합니다.
카메라와 무관하게 원본 맵 범위와 확장된 섬 외곽을 포함하고, light-space texel 중심을 정렬합니다.
깊이 텍스처는 NEAREST를 유지하며 깊이값 자체는 보간하지 않습니다.
직교 투영은 깊이 텍스처의 `[0,1]` 값과 직접 비교하므로
`bias + slopeBias × (1 − N·L)`도 **정규화 깊이 단위**입니다. 탐조등의 원근 깊이 선형화와
world unit bias를 재사용하지 않습니다. 큰 공원 범위에서 작은 돌의 접촉 그림자가 사라지지 않도록
각 PCF tap의 수신 평면 깊이를 실제 투영 좌표의 `dFdx`/`dFdy`로 계산해 비교합니다.
수면의 normal map·잔물결 법선과 바닥의 보간 법선은 조명에만 사용하며, 실제 삼각형의 깊이 기울기로
오인하지 않습니다. `OES_standard_derivatives`가 없는 환경에서는 기존 접선 기반 계산으로 대체합니다.
필터 반경만큼 큰 Bias를 주지 않고 실제 적용값을 `contactBiasTexels × 월드 texel 크기 / 깊이 범위 / 입사각`으로
제한해 물체와 그림자가 떨어지는 현상을 줄입니다.
깊이 텍스처 확장이 없는 환경에서는 그림자만 비활성화됩니다.

검증: `python tests/run_sun_shadow.py --hardware` (Windows Edge + 이미 설치된 Python websocket-client 사용).
`--hardware` 없이 실행하면 SwiftShader 소프트웨어 렌더링입니다. `--probe-only`는 픽셀 검증만 실행합니다.
Ambient/Emissive 유지, 수면 차광, PCF 경계, 일출/일몰 방향·길이, 야간 pass 생략,
시점별 동일한 caster 수, 탐조등·눈 동시 실행을 확인합니다.
성능은 6개 시각 × 3개 시점에서 2프레임 예열 후 native requestAnimationFrame 8프레임을 측정하고
`gl.finish()`로 GPU 완료를 기다립니다. `fps`는 프레임 스케줄을 포함하고 `renderThroughput`은
대기 시간을 제외한 렌더 처리량입니다. 헤드리스 브라우저 측정값은 일반 창의 FPS와 다를 수 있습니다.
결과는 `tests/sun-shadow-hardware-results.json` 또는 `tests/sun-shadow-results.json`에 기록합니다.

수면 빗금 진단은 `python tests/run_sun_shadow.py --hardware --water-diagnosis`로 재현합니다.
수면을 가리지 않는 바닥만 두고 태양 그림자, 정점 변위, normal map, 세부 잔물결 순으로 각각
비활성화해 비교합니다. 수면에는 geometry LOD가 없으며 낮에는 다리 빛 판 LOD도 영향을 주지 않습니다.
실제 호수 바닥만 caster/receiver로 그린 비교도 포함합니다. 결과는 `tests/water-shadow-diagnosis.json`입니다.
기존 법선 기반 보정은 실제 면과 다른 기울기를 PCF에 적용하여 수면·바닥에 가짜 그림자를 만들었습니다.
화면 미분 기반 보정은 물결·반사 설정이나 contact Bias를 바꾸지 않고 이 불일치를 제거합니다.

접지 검증: `python tests/run_sun_shadow.py --hardware --contact-diagnosis`.
2048/4096, PCF OFF, radius 0.5, Polygon Offset `(0,0)`, Back Face Culling, 실제 접촉 높이를 비교합니다.
결과는 `tests/sun-contact-diagnosis.json`, 변경 전 실제 모델 감사 결과는 `tests/sun-contact-before.json`입니다.
원래 나무 기둥과 가로등 받침대는 밑면 Y=0, 잔디는 Y=-0.08로 8cm 떨어져 있었습니다.
`src/map.js`는 기둥/받침대 밑면만 `SHORELINE_SETTINGS.landY`까지 연장하며 상단·수관·광원은 유지합니다.
일출의 PCF OFF 비교에서도 떠 있는 기둥은 그림자 간격이 남으며, 지면에 맞춘 모델에서는 간격이 0입니다.
전체 불투명 caster 정점이 일출·오전·정오·오후·일몰의 최적화된 frustum에 포함되는지도 검사합니다.
수면 검증은 정상적인 굴곡 지형의 자기 차폐와 Acne를 혼동하지 않도록 동일 메시를 평평하게 만든 대조군도 사용합니다.

## 정적 객체 접지

공통 높이는 `src/surfaces.js`의 `SURFACE_HEIGHTS`에서 관리합니다. 잔디는 `grass=-0.08`,
포장은 `grass+pathOffset`(`pathOffset=0.002`)입니다. `ISLAND.topY`와 `SHORELINE_SETTINGS.landY`도
같은 잔디 상수를 참조합니다. `map.surfaceHeightAt(x,z)`는 실제 산책로·정자/도서관 기단의 삼각형을
XZ 평면에서 찾고 barycentric 보간으로 가장 높은 설치 면 높이를 반환합니다. 해당 면이 없으면 잔디 높이입니다.
수면/수중 경사면은 지상 설치 면에 포함하지 않습니다. 공간 셀 인덱스와 벤치 받침발 높이는 로딩 시 계산합니다.

일반 건물은 기존 벽 하단 `0.05`만 설치 면까지 연장합니다. 지붕·창문 높이는 유지합니다.
벤치는 네 받침발의 설치 위치를 각각 조회하고 `centerY-halfHeight`가 설치 면에 닿도록 조립합니다.
산책로는 실제 정점 높이를 `-0.078`로 만들고 별도의 모델 높이 이동을 제거했습니다.
색상 패스의 포장 재질에만 Polygon Offset `(-1,-1)`을 적용하고 즉시 복원합니다.
그림자 패스에는 이 재질 오프셋을 적용하지 않으며, 같은 실제 Mesh/Model Matrix를 사용합니다.
태양/탐조등 Shadow Mapping, PCF, Receiver Plane Depth Bias, LOD 및 조명 설정은 변경하지 않습니다.

| 대상 | 수정 전 설치 면과의 간격 | 수정 후 |
|---|---:|---:|
| 일반 건물 6개 | 0.13 | 0 |
| 벤치 13개 최저점 | 약 0.1331 | 0 |
| 벤치 받침발 52개 | 0.155 | 0 |
| 산책로 | 0.12 | 0.002 (깊이 충돌 방지용) |
| 나무 28개 / 가로등 받침대 38개 | 0 | 유지 |
| 수상 정자 벽·난간 / 도서관·담장·출입문 | 각 기단과 0 | 유지 |

수상 기단 상판은 `0.94`, 정자 벽 밑면은 주춧돌 상단 `1.26`, 도서관 벽 밑면은 주춧돌 상단 `1.34`입니다.
다리·접근 경사로·수면·수변 자연석·수중 기단은 의도된 기존 높이를 유지합니다.
현재 소스에는 독립 안내판 객체가 없습니다.

검증: `python tests/run_sun_shadow.py --hardware --grounding-audit`.
`tests/grounding-before.json`과 `tests/grounding-after.json`에 실제 변환된 Mesh의 측정 결과를 기록합니다.
건물 밑면 정점·벤치 받침발별 접촉, 정상 패스/Shadow Pass의 540개 Mesh·Model Matrix 일치,
카메라 거리 50/300/600에서 산책로 깊이 처리 및 Polygon Offset 상태 복원을 검사합니다.
