# 2026학년도 2학기 컴퓨터그래픽스 Term Project

> Term Project · Computer Graphics 2026 · JBNU CS&AI
> 제출 마감: 2026년 12월 18일 23:59:59

## 덕진공원 Low-poly 3D 드론 탐사 시뮬레이터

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

## 폴더 구조

HW1(`lib/`)과 HW2(`common/`, `tasks/`, `textures/`) 구조를 따릅니다.

```text
index.html              # 진입점 (HW2 index.html 대응)
lib/
  gl-matrix-min.js      # HW1 lib 그대로 (Normal Matrix 계산에 사용)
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
수면 전용 vertex shader가 사인파와 편미분 법선을 계산하고, fragment shader가
물결 이미지·RGB normal map·Phong 반짝임·Fresnel 큐브맵 반사를 합성합니다.
256×256 반복 텍스처 두 장은 여러 방향·주파수의 약한 사인파로 한 번 생성합니다.
UV는 고정하고 서로 다른 방향·크기로 겹쳐 반복 무늬를 줄입니다.
정점 높이와 법선은 공통 `waterWave()` 및 동일한 `uTime`으로 움직입니다. 64×64 큐브맵 여섯 면은
현재 하늘색·태양/달 방향·수목 실루엣을 근사하며, 시각에 따른 변화가 있을 때 갱신합니다.
건물이나 다리의 실시간 반사는 계산하지 않습니다.

조절은 `WATER_SETTINGS`에서 합니다. 변경 후 페이지를 새로고침하세요.

| 설정 | 기본값 | 의미 |
|---|---:|---|
| `amplitude` | 0.012 | 네 방향 파형의 진폭 계수. 0.01~0.03 권장 |
| `speed` | 1.625 | 높이·법선 공통 파형 속도. 기존 0.65의 2.5배. UV는 이동하지 않음 |
| `opacity` | 0.44 | 수직 시선의 불투명도. 비스듬히 보면 Fresnel로 불투명도 증가 |
| `reflection` | 0.65 | 시선 각도별 환경 반사 강도 |
| `specular` / `shininess` | 1.6 / 110 | 넓은 반짝임과 작은 하이라이트의 강도 / 집중도 |
| `normalStrength` | 0.3 | 고정 노멀맵의 미세 굴곡 강도 |
| `textureScale` | 0.09 | world unit당 텍스처 반복 수 |
| `subdivisions` | 3 | 세분화 횟수. 실제 호수에서 4,905 정점·8,704 삼각형 |
| `shallowColor` / `deepColor` | 청록 / 청색 RGB | 수면 색상 범위 |
| `SHORELINE_SETTINGS.shallowBedColor` / `deepBedColor` | 밝은 청록 / 짙은 청색 | 얕은 경사면·깊은 바닥 색상 |
| `lampStrength` / `maxLamps` | 2.4 / 8 | 야간 가로등 반사 강도 / 최대 점광원 수(상한 8) |

가로등은 현재 카메라에서 가까운 최대 8개를 점광원으로 근사합니다.
밤에는 주위 빛과 하늘 반사가 어두워지고, 이 점광원 및 드론 탐조등의 Phong 반짝임이 드러납니다.

수면은 불투명 맵·드론 다음, 탐조등 빛 기둥·눈 이전에 그립니다.
Depth Test는 유지하고 수면의 Depth Write는 끄며, draw 이후 program·텍스처·블렌딩 상태를 복원합니다.

## 수변 경계

`src/shoreline.js`는 호수 내부의 평평한 잔디를 제거하고 외곽에서 안쪽으로 내려가는
실제 경사면·바닥 Mesh를 만듭니다. 지면은 외곽선의 X좌표로 나눈 구간에서 호수 밖만 채워
기존 호수의 모양을 유지합니다. 경사면은 수면과 같은 세분화 메시와 경계 거리값을 쓰며,
육지 높이에서 수면 아래 최대 깊이까지 smoothstep 곡선으로 내려갑니다.
얕은 청록색에서 깊은 청색으로 바닥·수면 색을 보간하고, 육지 쪽 흙·자갈 띠는 잔디로 투명하게 이어집니다.
큰 돌은 물가에 걸쳐 배치하되 산책로·다리 중심선·건물 근처를 피합니다.
같은 low-poly 돌 Mesh를 크기·회전·기울기·간격을 바꾸어 재사용한 뒤 병합하며,
돌·갈대 등 소품 전체는 세 재질로 나누어 draw call 3회로 그립니다.

- `SHORELINE_SETTINGS.width`: 육지 쪽 띠 너비(기본 1.6 world unit, 구간별 소폭 변화)
- `wetColor`, `dryColor`, `opacity`: 젖은 흙·자갈 색상과 띠 불투명도
- `slopeWidth`: 경사면 폭(기본 6 world unit). 수면의 얕은 구간 폭도 이 설정을 공유
- `maxDepth`: 수면 기준 최대 깊이(기본 1.3 world unit)
- `landY`: 기존 잔디 높이(기본 -0.08). 지형 접합 기준이므로 임의 변경 시 다른 시설 높이도 검토 필요
- `shallowBedColor`, `deepBedColor`: 얕은 경사면·깊은 바닥 색상
- `rockMinRadius`, `rockMaxRadius`: 큰 돌 반경 범위(0.45~0.85)
- `rockSpacing`: 평균 돌 배치 간격(3.5). 개수 상한을 넘으면 간격을 자동 확대
- `maxRocks`, `rockColor`: 큰 돌 개수 상한(220)과 색상
- `decorationDensity`, `maxDecorations`: 돌·갈대 배치 밀도와 개수 상한
- `WATER_SETTINGS.shoreWidth`: `SHORELINE_SETTINGS.slopeWidth`를 읽는 getter
- `shoreColor`, `shoreOpacity`: 가장자리 물 색상과 불투명도(기본 0.13)
- `shoreRippleStrength`: 물가 잔물결 강도(기본 0.004). 물거품은 생성하지 않음

수면 색·불투명도는 외곽선과의 거리로 보간합니다. 잔물결 높이와 법선은 같은
`waterSurface()` 함수를 쓰며 UV는 고정합니다. 수변 띠와 경사면은 불투명 시설물 뒤,
수면 앞에 Depth Test를 유지하여 그립니다. 경사면은 불투명 지형으로 깊이를 기록하고,
흙 띠·수면은 Depth Write를 끕니다. draw 이후 program·깊이·블렌딩 상태를 복원합니다.
설정 변경 후 페이지를 새로고침하세요.
