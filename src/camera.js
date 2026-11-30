'use strict';

// ============================================================================
// 카메라 / 시점 전환 (담당: C)
// 계약: getCamera(mode, drone, bounds, aspect, dt) → { eye, view, projection }
//   mode: 'overview' (전체 시점) | 'follow' (드론 추적 시점) | 'firstPerson' (드론 1인칭 시점)
// dt는 초 단위. 생략하면 기존 호출 방식처럼 즉시 드론 후방으로 맞춥니다.
// 줌: updateCameraZoom(keys, mode, dt) 를 매 프레임 호출, resetCameraZoom() 으로 초기화.
// ============================================================================

const CAMERA_NEAR = 0.5;
const CAMERA_FAR = 1000;
// 시야각(세로) 45°: 화면 위 끝은 시선보다 22.5° 위입니다.
// 시선이 22.5° 넘게 아래를 향하면 지평선 위 하늘(해·달·별)이 화면에 들어오지 않습니다.
const CAMERA_FOV_Y = Math.PI / 4;

// 전체 시점: 내려다보는 각도(pitch)만 바꾸면 나머지 위치는 자동 계산됩니다.
const OVERVIEW_CAMERA = Object.freeze({
  pitchDeg: 22,       // 시선이 수평보다 22° 아래 (이전 구도는 약 16°)
  heightRatio: 0.35,  // 카메라 높이 = 맵 크기 × 0.35 (크기 200 → 70)
  fitMargin: 0.9,     // 섬 전체 폭이 화면 가로의 90% 안에 들어오게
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

const followState = {
  yaw: null,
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
}

function smoothingFactor(response, dt) {
  return 1 - Math.exp(-response * Math.max(0, Number.isFinite(dt) ? dt : 0));
}

// 드론 local 좌표계에 붙은 카메라. 드론 계층 구조(Root → Body, Arm …)에 카메라 노드를 하나 더 붙인 것과 같습니다.
//   M_gimbal = T(드론 위치) × R_y(yaw)          ← pitch·roll·호버링은 넣지 않음 (짐벌)
//   eye      = M_gimbal × (offset, 1)           ← w=1: 점이라 이동까지 적용
//   forward  = M_gimbal × (0, -sin t, -cos t, 0) ← w=0: 방향이라 회전만 적용 (t = 아래로 기울인 각)
function getFirstPersonCamera(drone, aspect) {
  resetCameraSmoothing();   // 추적 시점으로 돌아갈 때 드론 뒤로 바로 맞춤
  const gimbal = multiply(
    translation(drone.position[0], drone.position[1], drone.position[2]),
    rotationY(drone.yaw)
  );
  const tilt = FIRST_PERSON_CAMERA.tiltDownDeg * Math.PI / 180;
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

function getCamera(mode, drone, bounds, aspect, dt) {
  if (mode === 'firstPerson') return getFirstPersonCamera(drone, aspect);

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

    // 드론의 현재 위치가 궤도 중심입니다. 각도만 지연되므로 거리·높이는 일정합니다.
    const back = [Math.sin(followState.yaw), 0, Math.cos(followState.yaw)];
    eye = [
      drone.position[0] + back[0] * FOLLOW_CAMERA.distance,
      drone.position[1] + FOLLOW_CAMERA.height,
      drone.position[2] + back[2] * FOLLOW_CAMERA.distance,
    ];
    // 드론 자체가 아니라 드론보다 조금 위를 바라봅니다. 드론은 화면 아래쪽에, 하늘은 위쪽에 보입니다.
    target = [
      drone.position[0],
      drone.position[1] + FOLLOW_CAMERA.lookAbove,
      drone.position[2],
    ];
  } else {
    resetCameraSmoothing();
    // 맵 남쪽 바깥 높은 곳에서 맵을 비스듬히 내려다보는 고정 카메라.
    // 맵 크기에 비례해 위치를 정하므로 실제 지도로 맵이 커져도 같은 구도가 됩니다.
    //   1) 높이 = size × heightRatio
    //   2) 카메라 남쪽 거리: 아래 두 조건을 모두 만족하는 거리 중 큰 값
    //      a) 화면 아래 끝 광선(pitch + 시야각/2)이 섬 남쪽 절벽의 아래 끝(지면에서 rimDepth 아래)에 닿음
    //         → 섬 두께가 화면 아래쪽에 보임
    //      b) 섬 남쪽 끝의 좌우 두 점(x = ±halfWidth)이 가로 시야각 안에 들어옴
    //         → 섬 전체 폭이 화면에 들어와 좌우로 하늘이 보임 (떠 있는 느낌)
    //   3) target = 화면 중심 광선(pitch)이 땅(y=0)에 닿는 점. 줌은 이 점을 향해 다가감
    // pitch 가 클수록 더 아래를 봅니다. 22.5° 이상이면 화면 위 끝도 지평선 아래라
    // 하늘(해·달·별)이 보이지 않습니다.
    // 맵 크기·두께는 island.js 의 getIslandExtent 에서 받습니다 (rimDepth = 땅 두께).
    const island = getIslandExtent(bounds);
    const centerX = island.centerX;
    const size = Math.max(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ);
    const halfWidth = island.halfWidth;
    const southEdge = island.centerZ + island.halfDepth;

    const pitch = OVERVIEW_CAMERA.pitchDeg * Math.PI / 180;
    const height = size * OVERVIEW_CAMERA.heightRatio;
    const bottomRay = pitch + CAMERA_FOV_Y / 2;
    const rimDepth = island.rimDepth;
    const showRimZ = southEdge + (height + rimDepth) / Math.tan(bottomRay);

    // b) 점 P 의 화면 가로 위치는 (가로 오프셋) / (시선 방향 깊이). 깊이 = 높이·sin(pitch) + 남쪽 거리·cos(pitch)
    //    가로 오프셋 halfWidth 가 깊이 × tan(가로 시야각/2) × fitMargin 안에 들어오게 거리를 구함
    const tanHalfFovX = Math.tan(CAMERA_FOV_Y / 2) * aspect;
    const neededDepth = halfWidth / (tanHalfFovX * OVERVIEW_CAMERA.fitMargin);
    const fitWidthZ = southEdge + (neededDepth - height * Math.sin(pitch)) / Math.cos(pitch);

    const eyeZ = Math.max(showRimZ, fitWidthZ);

    eye = [centerX, height, eyeZ];
    target = [centerX, 0, eyeZ - height / Math.tan(pitch)];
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
