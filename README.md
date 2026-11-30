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
  island.js             # C: 맵 아래 두께(흙 단면)
  snow.js               # A: 눈 내림 (자유 기능)
  drone.js              # B: 드론 계층 모델링·이동
  bridge.js             # B: 임시 연못을 가로지르는 다리 모델
  spotlight.js          # B: 탐조등 (자유 기능)
  camera.js             # C: 전체/추적/1인칭 시점, 줌
  lighting.js           # C: 조명·정오/자정 (자유 기능)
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
