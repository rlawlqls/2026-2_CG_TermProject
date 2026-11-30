'use strict';

// ============================================================================
// 카메라 / 시점 전환 (담당: C)
// 계약: getCamera(mode, drone, bounds, aspect, dt) → { eye, view, projection }
//   mode: 'overview' (전체 시점) | 'follow' (드론 추적 시점)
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

const followState = {
  yaw: null,
};

// ---- 줌 (+ / - 키) ----
// 줌 = 카메라를 바라보는 점(target) 쪽으로 당기거나 미는 것 (dolly).
//   eye = target + (원래 eye − target) × distanceScale
// 시선 방향은 그대로이고 거리만 바뀌므로 View 행렬만 달라집니다.
// (시야각을 좁히는 방식은 Projection 행렬이 바뀌며, 화면 위쪽 하늘이 잘려 나가서 쓰지 않음)
// distanceScale 1 = 기본 거리, 작을수록 가까움. 화면에 보이는 배율은 1 / distanceScale.
const CAMERA_ZOOM = Object.freeze({
  inKeys: ['Equal', 'NumpadAdd'],          // = (+) 키
  outKeys: ['Minus', 'NumpadSubtract'],    // - 키
  speed: Math.LN2,                         // 1초 누르면 거리 ½배 (또는 2배)
  limits: {
    overview: { min: 0.2, max: 1.0 },      // 최대 5배 가까이
    follow: { min: 0.6, max: 1.5 },        // 너무 가까우면 드론이 화면 아래로 잘림
  },
});

const zoomState = {
  overview: 1,
  follow: 1,
};

function resetCameraZoom() {
  zoomState.overview = 1;
  zoomState.follow = 1;
}

// 키를 누르고 있는 동안 매 프레임 호출. 곱셈(지수)으로 바꿔서 어느 거리에서나 체감 속도가 같습니다.
function updateCameraZoom(keys, mode, dt) {
  const key = mode === 'follow' ? 'follow' : 'overview';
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
  return 1 / zoomState[mode === 'follow' ? 'follow' : 'overview'];
}

function resetCameraSmoothing() {
  followState.yaw = null;
}

function smoothingFactor(response, dt) {
  return 1 - Math.exp(-response * Math.max(0, Number.isFinite(dt) ? dt : 0));
}

function getCamera(mode, drone, bounds, aspect, dt) {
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
    //   2) 카메라 남쪽 거리: 화면 아래 끝 광선(pitch + 시야각/2)이 맵 남쪽 끝에 닿도록 계산
    //      → pitch 를 바꿔도 맵 앞쪽이 잘리거나 빈 공간이 생기지 않음
    //   3) target = 화면 중심 광선(pitch)이 땅(y=0)에 닿는 점. 줌은 이 점을 향해 다가감
    // pitch 가 클수록 더 아래를 봅니다. 22.5° 이상이면 화면 위 끝도 지평선 아래라
    // 하늘(해·달·별)이 보이지 않습니다.
    const centerX = (bounds.minX + bounds.maxX) / 2;
    const centerZ = (bounds.minZ + bounds.maxZ) / 2;
    const size = Math.max(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ);

    const pitch = OVERVIEW_CAMERA.pitchDeg * Math.PI / 180;
    const height = size * OVERVIEW_CAMERA.heightRatio;
    const bottomRay = pitch + CAMERA_FOV_Y / 2;
    const southEdge = centerZ + size / 2;
    const eyeZ = southEdge + height / Math.tan(bottomRay);

    eye = [centerX, height, eyeZ];
    target = [centerX, 0, eyeZ - height / Math.tan(pitch)];
  }

  // 줌: target 에서 eye 까지의 벡터 길이만 distanceScale 배로 바꿉니다.
  const distanceScale = zoomState[mode === 'follow' ? 'follow' : 'overview'];
  eye = eye.map((value, i) => target[i] + (value - target[i]) * distanceScale);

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
