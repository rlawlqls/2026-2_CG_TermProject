'use strict';

// ============================================================================
// 카메라 / 시점 전환 (담당: C)
// 계약: getCamera(mode, drone, bounds, aspect, dt, islandOutline) → { eye, view, projection }
//   islandOutline(선택): 섬 외곽선 [[x, z], ...]. 있으면 전체 시점 구도를 실제 섬 모양에 맞춥니다.
//   mode: 'overview' (전체 시점) | 'follow' (드론 추적 시점) | 'firstPerson' (드론 1인칭 시점)
// dt는 초 단위. 생략하면 기존 호출 방식처럼 즉시 드론 후방으로 맞춥니다.
// 줌: updateCameraZoom(keys, mode, dt) 를 매 프레임 호출, resetCameraZoom() 으로 초기화.
// ============================================================================

const CAMERA_NEAR = 0.5;
const CAMERA_FAR = 1000;
// 시야각(세로) 45°: 화면 위 끝은 시선보다 22.5° 위입니다.
// 시선이 22.5° 넘게 아래를 향하면 지평선 위 하늘(해·달·별)이 화면에 들어오지 않습니다.
const CAMERA_FOV_Y = Math.PI / 4;

// 전체 시점: 내려다보는 각도(pitch)만 정하면 위치는 섬이 화면 중앙에 오도록 자동 계산됩니다
// (getOverviewLayout). 32°는 화면 위 끝(9.5° 아래)도 지평선 아래라 하늘은 보이지 않습니다.
const OVERVIEW_CAMERA = Object.freeze({
  pitchDeg: 32,       // 시선이 수평보다 32° 아래 (이전 22°보다 10° 아래)
  widthRatio: 0.85,   // 섬이 화면 가로 폭의 85%를 차지하도록 거리 결정
  maxHeightRatio: 0.92, // 섬(남쪽 절벽 포함)이 화면 세로의 92%를 넘으면 세로에 맞춰 멀어짐
});
const FOLLOW_CAMERA = Object.freeze({
  distance: 12,
  height: 3.5,            // 카메라를 드론보다 3.5 위에 두고
  lookAbove: 2.0,         // 드론보다 2.0 위를 바라봄 → 시선이 약 7° 아래, 화면 위쪽 약 15°가 하늘

  orbitResponse: 3.5,      // 드론이 회전 중일 때의 초당 추적 강도
  returnResponse: 7,      // 회전을 멈춘 뒤 후방 위치로 복귀하는 강도
  stoppedYawSpeed: 0.03,  // rad/s 이하면 복귀 속도를 사용
  snapAngle: 0.002,       // rad 이내면 목표 각도로 정확히 맞춤
});

// 1인칭 시점: 드론 코 앞에 달린 카메라 (드론 local 좌표, 전방이 -Z)
// 짐벌 방식 — 드론의 위치와 yaw(좌우 회전)만 따라가고, 이동할 때 생기는 pitch·roll 기울기와
// 호버링 흔들림은 무시해서 화면이 수평으로 안정적입니다.
const FIRST_PERSON_CAMERA = Object.freeze({
  offset: [0, 0, -1.0],   // 코(-0.88)보다 조금 앞
  tiltDownDeg: 5,         // 시선을 수평보다 5° 아래로 → 화면 위쪽 약 17.5°가 하늘
  near: 0.1,              // 건물·땅에 가까이 붙어도 잘리지 않게 near 를 줄임
});

// 추적·1인칭 시점의 고도별 하향 각도.
//   목표 각도 = maxExtraDeg × smoothstep(startAltitude, fullAltitude, 드론 고도)
//   현재 각도 += (목표 − 현재) × (1 − e^(−response·dt))   ← 프레임 속도와 무관한 시간 기반 보간
// 최저 고도에서는 0°(기존 각도 그대로), 최대 고도에서는 기존보다 maxExtraDeg 만큼 아래를 봅니다.
// 드론이 내려오면 목표 각도가 줄어 같은 보간으로 원래 각도로 돌아옵니다.
//   추적 시점: 시선을 제자리에서 숙이면 드론이 화면 위로 벗어나므로, 바라보는 점(드론 위)을 중심으로
//             같은 거리를 유지한 채 카메라를 위쪽 궤도로 올려 내려다봅니다. 드론은 계속 화면 안에 있습니다.
//   1인칭 시점: 카메라 위치(드론 코 앞)는 그대로 두고 아래로 기울이는 각도에 더합니다.
const ALTITUDE_PITCH = Object.freeze({
  maxExtraDeg: 30,   // 최대 고도에서 기존보다 더 숙이는 각도
  response: 2.5,     // 각도 변화 속도. 남은 차이의 약 63%를 1/response 초(0.4초)에 따라잡음
  startAltitude: typeof DRONE_MIN_ALTITUDE === 'number' ? DRONE_MIN_ALTITUDE : 3,   // 이 고도 이하: 기존 각도
  fullAltitude: typeof DRONE_MAX_ALTITUDE === 'number' ? DRONE_MAX_ALTITUDE : 80,   // 이 고도 이상: 최대 하향
});

const followState = {
  yaw: null,
};

const pitchState = {
  extraDeg: null,   // null 이면 다음 프레임에 목표 각도로 바로 맞춤
};

// ---- 줌 (+ / - 키) ----
// 시점마다 zoomScale(1 = 기본, 작을수록 확대)을 따로 저장합니다. 화면 배율은 1 / zoomScale.
// 전체·추적 시점: 카메라를 target 쪽으로 당김 (dolly) → View 행렬이 바뀜
//   eye = target + (원래 eye − target) × zoomScale
//   (시야각을 좁히면 시선이 아래를 향한 이 시점들에서는 화면 위쪽 하늘이 잘려서 쓰지 않음)
// 1인칭 시점: 시야각(FOV)을 좁힘 (망원 렌즈) → Projection 행렬이 바뀜
//   tan(FOV/2) = tan(45°/2) × zoomScale
//   (카메라를 앞으로 당기면 드론보다 앞에 떠 있게 되어 1인칭이 아니게 됨)
const CAMERA_ZOOM = Object.freeze({
  inKeys: ['Equal', 'NumpadAdd'],          // = (+) 키
  outKeys: ['Minus', 'NumpadSubtract'],    // - 키
  speed: Math.LN2,                         // 1초 누르면 배율 2배 (또는 ½배)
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

// 키를 누르고 있는 동안 매 프레임 호출. 곱셈(지수)으로 바꿔서 어느 거리에서나 체감 속도가 같습니다.
function updateCameraZoom(keys, mode, dt) {
  const key = zoomKey(mode);
  const zoomIn = CAMERA_ZOOM.inKeys.some((code) => keys.has(code));
  const zoomOut = CAMERA_ZOOM.outKeys.some((code) => keys.has(code));
  const direction = Number(zoomOut) - Number(zoomIn);   // 줌인이면 거리 감소(-1)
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

// 드론 고도에 따른 추가 하향 각도(라디안). 추적·1인칭 시점이 같은 값을 이어서 쓰므로
// 두 시점을 오가도 각도가 튀지 않습니다.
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

// 드론 local 좌표계에 붙은 카메라. 드론 계층 구조(Root → Body, Arm …)에 카메라 노드를 하나 더 붙인 것과 같습니다.
//   M_gimbal = T(드론 위치) × R_y(yaw)          ← pitch·roll·호버링은 넣지 않음 (짐벌)
//   eye      = M_gimbal × (offset, 1)           ← w=1: 점이라 이동까지 적용
//   forward  = M_gimbal × (0, -sin t, -cos t, 0) ← w=0: 방향이라 회전만 적용 (t = 아래로 기울인 각)
function getFirstPersonCamera(drone, aspect, dt) {
  followState.yaw = null;   // 추적 시점으로 돌아갈 때 드론 뒤로 바로 맞춤 (고도 각도는 이어서 사용)
  const gimbal = multiply(
    translation(drone.position[0], drone.position[1], drone.position[2]),
    rotationY(drone.yaw)
  );
  // 기본 5° + 고도에 따른 추가 하향 각도 (최대 35°)
  const tilt = FIRST_PERSON_CAMERA.tiltDownDeg * Math.PI / 180 + updateAltitudePitch(drone, dt);
  const eye = transformPoint(gimbal, FIRST_PERSON_CAMERA.offset);
  const forward = transformDirection(gimbal, [0, -Math.sin(tilt), -Math.cos(tilt)]);
  const target = eye.map((value, i) => value + forward[i]);

  // FOV 줌: 화면 크기는 tan(FOV/2)에 비례하므로 tan 값을 zoomScale 배 하면 정확히 1/zoomScale 배 확대
  const fovY = 2 * Math.atan(Math.tan(CAMERA_FOV_Y / 2) * zoomState.firstPerson);

  return {
    eye,
    view: lookAt(eye, target, [0, 1, 0]),
    projection: perspective(fovY, aspect, FIRST_PERSON_CAMERA.near, CAMERA_FAR),
  };
}

// ---- 전체 시점 구도 ----
// 카메라는 남쪽(+Z) 위에서 pitch 각도로 북쪽을 내려다봅니다. 화면에 맞출 점은 섬 외곽선(지면)과
// 그 아래 절벽 끝(지면에서 rimDepth 아래)입니다. 외곽선이 아직 없으면(지도 로딩 전) 맵 범위 사각형을 씁니다.
//   1) 바라보는 점(target): 원근 때문에 가까운 쪽이 크게 보이므로, 화면에 투영한 섬의 위·아래 끝과
//      좌·우 끝이 각각 화면 중앙에서 같은 거리가 되도록 target 을 남북·동서로 옮깁니다 (이분 탐색).
//   2) 카메라 거리 D: 섬의 화면 가로 폭이 widthRatio(85%)가 되는 거리. 이때 세로가 maxHeightRatio 를
//      넘으면 세로에 맞춰 더 멀어집니다 (이분 탐색).
//   eye = target + D × (0, sin pitch, cos pitch). 줌은 이 target(섬 중앙)을 향해 다가갑니다.
// 같은 섬·화면 비율이면 결과가 같으므로 캐시합니다.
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
  // 화면에 맞출 지면 점: 섬 외곽선의 볼록 껍질(convex hull) 또는 맵 범위 네 모서리.
  // 원근 투영은 직선을 직선으로 보내므로 화면의 위·아래·좌·우 끝은 항상 볼록 껍질 꼭짓점에서 나옵니다.
  // 외곽선 전체(수백 개) 대신 껍질 꼭짓점만 써서 계산량을 크게 줄입니다.
  const ground = outline
    ? convexHull2D(outline)
    : [[bounds.minX, bounds.minZ], [bounds.maxX, bounds.minZ], [bounds.minX, bounds.maxZ], [bounds.maxX, bounds.maxZ]];
  const points = [
    ...ground.map(([x, z]) => [x, 0, z]),
    ...ground.map(([x, z]) => [x, -island.rimDepth, z]),   // 절벽 아래 끝 (남쪽 부분이 화면 아래 끝을 정함)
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
  // tooHigh(값)이 참이 되는 경계값을 [lo, hi] 에서 찾습니다.
  const bisect = (lo, hi, tooHigh) => {
    for (let i = 0; i < 24; i++) {   // 구간 폭이 2^24 분의 1로 줄어 0.001 unit 이하 정밀도
      const mid = (lo + hi) / 2;
      if (tooHigh(mid)) hi = mid; else lo = mid;
    }
    return (lo + hi) / 2;
  };
  // 거리 D 에서 위·아래, 좌·우가 대칭이 되는 target. (target 이 남쪽으로 가면 섬이 화면 위로,
  // 동쪽으로 가면 화면 왼쪽으로 이동) 두 방향은 거의 독립이라 번갈아 두 번 맞추면 충분합니다.
  const centered = (distance) => {
    let offsetX = 0;
    let offsetZ = 0;
    for (let pass = 0; pass < 2; pass++) {
      offsetZ = bisect(-span, span, (z) => { const f = frame(distance, offsetX, z); return f.top + f.bottom > 0; });
      offsetX = bisect(-span, span, (x) => { const f = frame(distance, x, offsetZ); return f.right + f.left < 0; });
    }
    return frame(distance, offsetX, offsetZ);
  };
  // 거리가 멀수록 작게 보입니다. 가로 폭이 widthRatio 이하이고 세로가 maxHeightRatio 이하인 가장 가까운 거리.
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
      // atan2(sin, cos)는 ±π 사이의 최단 각도 차이를 반환합니다.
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

    // 드론 자체가 아니라 드론보다 조금 위를 바라봅니다. 드론은 화면 아래쪽에, 하늘은 위쪽에 보입니다.
    target = [
      drone.position[0],
      drone.position[1] + FOLLOW_CAMERA.lookAbove,
      drone.position[2],
    ];
    // 바라보는 점을 중심으로 한 궤도. 기본 위치(뒤 distance, 위 height)의 거리·올려본 각(약 7°)을 구한 뒤,
    // 고도에 따른 추가 각도만큼 궤도 위쪽으로 올립니다. 추가 각도가 0이면 기존 위치와 같습니다.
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

  // 줌(dolly): target 에서 eye 까지의 벡터 길이만 zoomScale 배로 바꿉니다.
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
