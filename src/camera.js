'use strict';

// ============================================================================
// 카메라 / 시점 전환 (담당: C)
// getCamera(mode, drone, bounds, aspect, dt, islandOutline) → { eye, view, projection }
//   mode: 'overview' (전체 시점) | 'follow' (드론 추적) | 'firstPerson' (드론 1인칭)
//   dt: 초 단위. 없으면 보간 없이 바로 드론 뒤로 맞춤
//   islandOutline(선택): 섬 외곽선 [[x, z], ...]. 전체 시점 구도를 섬 모양에 맞출 때 사용
// 줌: updateCameraZoom(keys, mode, dt) 를 매 프레임 호출, resetCameraZoom() 으로 초기화
// ============================================================================

const CAMERA_NEAR = 0.5;
const CAMERA_FAR = 1000;
// 시야각(세로) 45° → 화면 위 끝은 시선보다 22.5° 위
// 시선이 22.5° 넘게 아래를 보면 하늘(해·달·별)이 화면에 안 들어옴
const CAMERA_FOV_Y = Math.PI / 4;

// 전체 시점: 내려다보는 각도(pitch)만 정하고, 위치는 섬이 화면 중앙에 오게 계산 (getOverviewLayout)
// 32° 이면 화면 위 끝도 지평선 아래라 하늘은 안 보임
const OVERVIEW_CAMERA = Object.freeze({
  pitchDeg: 32,       // 시선이 수평보다 32° 아래
  widthRatio: 0.85,   // 섬이 화면 가로의 85%를 차지하는 거리
  maxHeightRatio: 0.92, // 세로가 92%를 넘으면 세로 기준으로 멀어짐
});
const FOLLOW_CAMERA = Object.freeze({
  distance: 12,
  height: 3.5,            // 카메라 높이 (드론 기준)
  lookAbove: 2.0,         // 드론보다 2.0 위를 바라봄 (시선 약 7° 아래)

  orbitResponse: 3.5,      // 드론이 회전 중일 때 따라가는 속도
  returnResponse: 7,      // 회전을 멈춘 뒤 드론 뒤로 돌아오는 속도
  stoppedYawSpeed: 0.03,  // 이 값(rad/s) 이하면 멈춘 것으로 봄
  snapAngle: 0.002,       // 이 각도(rad) 안이면 목표 각도로 맞춤
});

// 1인칭 시점: 드론 코 앞에 달린 카메라 (드론 local 좌표, 전방 -Z)
// 짐벌처럼 위치와 yaw 만 따라가고, 이동 중 pitch·roll 기울기와 호버링 흔들림은 무시
const FIRST_PERSON_CAMERA = Object.freeze({
  offset: [0, 0, -1.0],   // 드론 코(-0.88)보다 조금 앞
  tiltDownDeg: 5,         // 시선을 수평보다 5° 아래로
  near: 0.1,              // 물체에 가까이 붙어도 잘리지 않게 작게
});

// 추적·1인칭 시점: 드론이 높이 올라갈수록 더 아래를 내려다봄
//   목표 각도 = maxExtraDeg × smoothstep(startAltitude, fullAltitude, 드론 고도)
//   현재 각도 += (목표 - 현재) × (1 - e^(-response·dt))   ← 프레임 속도와 무관한 보간
//   추적 시점: 바라보는 점(드론 위)을 중심으로 같은 거리에서 카메라를 위쪽 궤도로 올림
//             (제자리에서 숙이면 드론이 화면 위로 벗어나기 때문)
//   1인칭 시점: 카메라 위치는 그대로, 아래로 기울이는 각도에만 더함
const ALTITUDE_PITCH = Object.freeze({
  maxExtraDeg: 30,   // 최대 고도에서 추가로 숙이는 각도
  response: 2.5,     // 각도 변화 속도 (1/response 초에 남은 차이의 약 63%)
  startAltitude: typeof DRONE_MIN_ALTITUDE === 'number' ? DRONE_MIN_ALTITUDE : 3,   // 이 고도 이하: 추가 각도 0
  fullAltitude: typeof DRONE_MAX_ALTITUDE === 'number' ? DRONE_MAX_ALTITUDE : 80,   // 이 고도 이상: 최대
});

const followState = {
  yaw: null,
};

const pitchState = {
  extraDeg: null,   // null 이면 다음 프레임에 목표 각도로 바로
};

// ---- 줌 (+ / - 키) ----
// 시점마다 zoomScale(1 = 기본, 작을수록 확대)을 따로 저장. 화면 배율 = 1 / zoomScale
// 전체·추적 시점: 카메라를 target 쪽으로 당김 (dolly, View 행렬 변경)
//   eye = target + (eye - target) × zoomScale
// 1인칭 시점: 시야각(FOV)을 좁힘 (망원 렌즈, Projection 행렬 변경)
//   tan(FOV/2) = tan(45°/2) × zoomScale
const CAMERA_ZOOM = Object.freeze({
  inKeys: ['Equal', 'NumpadAdd'],          // = (+) 키
  outKeys: ['Minus', 'NumpadSubtract'],    // - 키
  speed: Math.LN2,                         // 1초 누르면 배율 2배
  limits: {
    overview: { min: 0.2, max: 1.0 },      // 최대 5배 가까이
    follow: { min: 0.6, max: 1.5 },        // 너무 가까우면 드론이 화면 아래로 잘림
    firstPerson: { min: 0.25, max: 1.0 },  // 최대 4배 (시야각 45° → 약 11.8°)
  },
});

const zoomState = {
  overview: 1,
  follow: 1,
  firstPerson: 1,
};

function zoomKey(mode) {
  return mode in zoomState ? mode : 'overview';
}

function resetCameraZoom() {
  Object.keys(zoomState).forEach((key) => { zoomState[key] = 1; });
}

// 키를 누르는 동안 매 프레임 호출. 곱셈으로 바꿔서 거리와 상관없이 같은 속도로 느껴지게
function updateCameraZoom(keys, mode, dt) {
  const key = zoomKey(mode);
  const zoomIn = CAMERA_ZOOM.inKeys.some((code) => keys.has(code));
  const zoomOut = CAMERA_ZOOM.outKeys.some((code) => keys.has(code));
  const direction = Number(zoomOut) - Number(zoomIn);   // 줌인 -1, 줌아웃 +1
  if (direction === 0) return;

  const { min, max } = CAMERA_ZOOM.limits[key];
  const scaled = zoomState[key] * Math.exp(direction * CAMERA_ZOOM.speed * dt);
  zoomState[key] = Math.min(max, Math.max(min, scaled));
}

// HUD 표시용 배율 (예: 2.5 → "x2.5")
function getCameraZoom(mode) {
  return 1 / zoomState[zoomKey(mode)];
}

function resetCameraSmoothing() {
  followState.yaw = null;
  pitchState.extraDeg = null;
}

function smoothingFactor(response, dt) {
  return 1 - Math.exp(-response * Math.max(0, Number.isFinite(dt) ? dt : 0));
}

function cameraSmoothstep(edge0, edge1, x) {
  const t = Math.min(Math.max((x - edge0) / (edge1 - edge0), 0), 1);
  return t * t * (3 - 2 * t);
}

// 드론 고도에 따른 추가 하향 각도(라디안)
// 추적·1인칭이 같은 값을 써서 시점을 바꿔도 각도가 튀지 않음
function updateAltitudePitch(drone, dt) {
  const s = ALTITUDE_PITCH;
  const target = s.maxExtraDeg * cameraSmoothstep(s.startAltitude, s.fullAltitude, drone.position[1]);
  if (pitchState.extraDeg === null || !Number.isFinite(dt)) {
    pitchState.extraDeg = target;
  } else {
    pitchState.extraDeg += (target - pitchState.extraDeg) * smoothingFactor(s.response, dt);
  }
  return pitchState.extraDeg * Math.PI / 180;
}

// 드론 local 좌표계에 붙은 카메라 (드론 계층 구조에 카메라 노드를 하나 더 단 것과 같음)
//   M_gimbal = T(드론 위치) × R_y(yaw)          ← pitch·roll·호버링은 넣지 않음 (짐벌)
//   eye      = M_gimbal × (offset, 1)           ← w=1: 점이라 이동까지 적용
//   forward  = M_gimbal × (0, -sin t, -cos t, 0) ← w=0: 방향이라 회전만 적용 (t = 아래로 기울인 각)
function getFirstPersonCamera(drone, aspect, dt) {
  followState.yaw = null;   // 추적 시점으로 돌아가면 드론 뒤로 바로
  const gimbal = multiply(
    translation(drone.position[0], drone.position[1], drone.position[2]),
    rotationY(drone.yaw)
  );
  // 기본 5° + 고도에 따른 추가 각도
  const tilt = FIRST_PERSON_CAMERA.tiltDownDeg * Math.PI / 180 + updateAltitudePitch(drone, dt);
  const eye = transformPoint(gimbal, FIRST_PERSON_CAMERA.offset);
  const forward = transformDirection(gimbal, [0, -Math.sin(tilt), -Math.cos(tilt)]);
  const target = eye.map((value, i) => value + forward[i]);

  // 화면 크기는 tan(FOV/2) 에 비례 → tan 값을 zoomScale 배 하면 1/zoomScale 배 확대
  const fovY = 2 * Math.atan(Math.tan(CAMERA_FOV_Y / 2) * zoomState.firstPerson);

  return {
    eye,
    view: lookAt(eye, target, [0, 1, 0]),
    projection: perspective(fovY, aspect, FIRST_PERSON_CAMERA.near, CAMERA_FAR),
  };
}

// ---- 전체 시점 구도 ----
// 카메라는 남쪽(+Z) 위에서 북쪽을 내려다봄. 섬 외곽선과 그 아래 절벽 끝이 화면에 들어오게 맞춘다.
// (외곽선이 없으면 맵 범위 사각형 사용)
//   1) target: 원근 때문에 가까운 쪽이 크게 보이므로, 화면에서 섬의 위·아래, 좌·우 끝이
//      중앙에서 같은 거리가 되도록 target 을 옮김 (이분 탐색)
//   2) 거리 D: 섬 가로 폭이 화면의 widthRatio 가 되는 거리. 세로가 maxHeightRatio 를 넘으면 더 멀리 (이분 탐색)
//   eye = target + D × (0, sin pitch, cos pitch)
// 섬·화면 비율이 같으면 결과도 같아서 캐시
let overviewLayoutCache = { key: '', outline: null, layout: null };

// 2D 볼록 껍질 (Andrew monotone chain). points: [[x, z], ...] → 껍질 꼭짓점
function convexHull2D(points) {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross2 = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list) => {
    const hull = [];
    list.forEach((p) => {
      while (hull.length >= 2 && cross2(hull[hull.length - 2], hull[hull.length - 1], p) <= 0) hull.pop();
      hull.push(p);
    });
    hull.pop();
    return hull;
  };
  return [...half(sorted), ...half([...sorted].reverse())];
}

function getOverviewLayout(bounds, aspect, islandOutline) {
  const outline = islandOutline && islandOutline.length >= 3 ? islandOutline : null;
  const key = [bounds.minX, bounds.maxX, bounds.minZ, bounds.maxZ, aspect, OVERVIEW_CAMERA.pitchDeg,
    OVERVIEW_CAMERA.widthRatio, OVERVIEW_CAMERA.maxHeightRatio].join(',');
  if (overviewLayoutCache.key === key && overviewLayoutCache.outline === outline) {
    return overviewLayoutCache.layout;
  }

  const island = getIslandExtent(bounds);
  const pitch = OVERVIEW_CAMERA.pitchDeg * Math.PI / 180;
  const tanY = Math.tan(CAMERA_FOV_Y / 2);
  const tanX = tanY * aspect;
  // 화면에 맞출 점: 섬 외곽선의 볼록 껍질(convex hull) 또는 맵 범위 네 모서리
  // 원근 투영은 직선을 직선으로 보내므로 화면의 끝점은 항상 볼록 껍질 꼭짓점 중에 있다.
  // → 외곽선 점 수백 개 대신 껍질 꼭짓점만 검사
  const ground = outline
    ? convexHull2D(outline)
    : [[bounds.minX, bounds.minZ], [bounds.maxX, bounds.minZ], [bounds.minX, bounds.maxZ], [bounds.maxX, bounds.maxZ]];
  const points = [
    ...ground.map(([x, z]) => [x, 0, z]),
    ...ground.map(([x, z]) => [x, -island.rimDepth, z]),   // 절벽 아래 끝
  ];
  const groundX = ground.map((p) => p[0]);
  const groundZ = ground.map((p) => p[1]);
  const midX = (Math.min(...groundX) + Math.max(...groundX)) / 2;
  const midZ = (Math.min(...groundZ) + Math.max(...groundZ)) / 2;
  const span = Math.max(Math.max(...groundX) - Math.min(...groundX), Math.max(...groundZ) - Math.min(...groundZ));

  // 카메라 좌표계: 오른쪽 = +X, 시선 f = (0, -sin p, -cos p), 위 u = (0, cos p, -sin p)
  const frame = (distance, offsetX, offsetZ) => {
    const target = [midX + offsetX, 0, midZ + offsetZ];
    const eye = [target[0], distance * Math.sin(pitch), target[2] + distance * Math.cos(pitch)];
    let top = -Infinity, bottom = Infinity, right = -Infinity, left = Infinity;
    points.forEach(([x, y, z]) => {
      const dx = x - eye[0], dy = y - eye[1], dz = z - eye[2];
      const depth = -dy * Math.sin(pitch) - dz * Math.cos(pitch);
      const ndcX = dx / (depth * tanX);
      const ndcY = (dy * Math.cos(pitch) - dz * Math.sin(pitch)) / (depth * tanY);
      top = Math.max(top, ndcY);
      bottom = Math.min(bottom, ndcY);
      right = Math.max(right, ndcX);
      left = Math.min(left, ndcX);
    });
    return { eye, target, top, bottom, right, left };
  };
  // [lo, hi] 에서 tooHigh(값)이 참이 되는 경계값 찾기
  const bisect = (lo, hi, tooHigh) => {
    for (let i = 0; i < 24; i++) {   // 24번이면 충분히 정밀함
      const mid = (lo + hi) / 2;
      if (tooHigh(mid)) hi = mid; else lo = mid;
    }
    return (lo + hi) / 2;
  };
  // 거리 D 에서 위·아래, 좌·우가 대칭이 되는 target
  // 남북·동서 방향은 거의 독립이라 번갈아 두 번 맞추면 충분
  const centered = (distance) => {
    let offsetX = 0;
    let offsetZ = 0;
    for (let pass = 0; pass < 2; pass++) {
      offsetZ = bisect(-span, span, (z) => { const f = frame(distance, offsetX, z); return f.top + f.bottom > 0; });
      offsetX = bisect(-span, span, (x) => { const f = frame(distance, x, offsetZ); return f.right + f.left < 0; });
    }
    return frame(distance, offsetX, offsetZ);
  };
  // 가로 폭 ≤ widthRatio, 세로 ≤ maxHeightRatio 를 만족하는 가장 가까운 거리
  const distance = bisect(1, 20 * span, (d) => {
    const f = centered(d);
    return (f.right - f.left) / 2 <= OVERVIEW_CAMERA.widthRatio
      && (f.top - f.bottom) / 2 <= OVERVIEW_CAMERA.maxHeightRatio;
  });
  const { eye, target } = centered(distance);
  overviewLayoutCache = { key, outline, layout: { eye, target } };
  return overviewLayoutCache.layout;
}

function getCamera(mode, drone, bounds, aspect, dt, islandOutline) {
  if (mode === 'firstPerson') return getFirstPersonCamera(drone, aspect, dt);

  const projection = perspective(CAMERA_FOV_Y, aspect, CAMERA_NEAR, CAMERA_FAR);
  let eye;
  let target;

  if (mode === 'follow') {
    if (followState.yaw === null || dt === undefined) {
      followState.yaw = drone.yaw;
    } else {
      // atan2(sin, cos) → -π~π 사이 최단 각도 차이
      const yawDifference = Math.atan2(
        Math.sin(drone.yaw - followState.yaw),
        Math.cos(drone.yaw - followState.yaw)
      );
      const turning = Math.abs(drone.yawVelocity || 0) > FOLLOW_CAMERA.stoppedYawSpeed;
      const response = turning ? FOLLOW_CAMERA.orbitResponse : FOLLOW_CAMERA.returnResponse;
      followState.yaw += yawDifference * smoothingFactor(response, dt);

      const remaining = Math.atan2(
        Math.sin(drone.yaw - followState.yaw),
        Math.cos(drone.yaw - followState.yaw)
      );
      if (Math.abs(remaining) <= FOLLOW_CAMERA.snapAngle) followState.yaw = drone.yaw;
    }

    // 드론보다 조금 위를 바라봄 (드론은 화면 아래쪽, 하늘은 위쪽)
    target = [
      drone.position[0],
      drone.position[1] + FOLLOW_CAMERA.lookAbove,
      drone.position[2],
    ];
    // 바라보는 점을 중심으로 한 궤도. 기본 위치(뒤 distance, 위 height)에서
    // 고도에 따른 추가 각도만큼 위로 올림
    const back = [Math.sin(followState.yaw), 0, Math.cos(followState.yaw)];
    const rise = FOLLOW_CAMERA.height - FOLLOW_CAMERA.lookAbove;
    const radius = Math.hypot(FOLLOW_CAMERA.distance, rise);
    const elevation = Math.min(Math.atan2(rise, FOLLOW_CAMERA.distance) + updateAltitudePitch(drone, dt),
      85 * Math.PI / 180);
    eye = [
      target[0] + back[0] * radius * Math.cos(elevation),
      target[1] + radius * Math.sin(elevation),
      target[2] + back[2] * radius * Math.cos(elevation),
    ];
  } else {
    resetCameraSmoothing();
    ({ eye, target } = getOverviewLayout(bounds, aspect, islandOutline));
  }

  // 줌(dolly): target→eye 벡터 길이만 zoomScale 배
  const zoomScale = zoomState[zoomKey(mode)];
  eye = eye.map((value, i) => target[i] + (value - target[i]) * zoomScale);

  return {
    eye,
    view: lookAt(eye, target, [0, 1, 0]),
    projection,
  };
}

window.getCamera = getCamera;
window.resetCameraSmoothing = resetCameraSmoothing;
window.updateCameraZoom = updateCameraZoom;
window.resetCameraZoom = resetCameraZoom;
window.getCameraZoom = getCameraZoom;
