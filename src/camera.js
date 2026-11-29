'use strict';

// ============================================================================
// 카메라 / 시점 전환 (담당: C)
// 계약: getCamera(mode, drone, bounds, aspect, dt) → { eye, view, projection }
//   mode: 'overview' (전체 시점) | 'follow' (드론 추적 시점)
// dt는 초 단위. 생략하면 기존 호출 방식처럼 즉시 드론 위치로 맞춥니다.
// ============================================================================

const CAMERA_NEAR = 0.5;
const CAMERA_FAR = 1000;
const FOLLOW_CAMERA = Object.freeze({
  distance: 12,
  height: 5,
  positionResponse: 5, // 카메라 위치의 초당 추적 강도. 높일수록 빠르게 따라갑니다.
  targetResponse: 10,  // 바라보는 지점은 더 빨리 따라가 드론을 화면 중앙 부근에 둡니다.
  yawResponse: 3.5,    // 회전의 초당 추적 강도.
});

const followState = {
  position: null,
  target: null,
  yaw: 0,
};

function resetCameraSmoothing() {
  followState.position = null;
  followState.target = null;
  followState.yaw = 0;
}

function smoothingFactor(response, dt) {
  return 1 - Math.exp(-response * Math.max(0, Number.isFinite(dt) ? dt : 0));
}

function smoothVector(current, destination, factor) {
  for (let i = 0; i < 3; i++) {
    current[i] += (destination[i] - current[i]) * factor;
  }
}

function getCamera(mode, drone, bounds, aspect, dt) {
  const projection = perspective(Math.PI / 4, aspect, CAMERA_NEAR, CAMERA_FAR);
  let eye;
  let target;

  if (mode === 'follow') {
    if (!followState.position || dt === undefined) {
      followState.position = [...drone.position];
      followState.target = [...drone.position];
      followState.yaw = drone.yaw;
    } else {
      smoothVector(followState.position, drone.position,
        smoothingFactor(FOLLOW_CAMERA.positionResponse, dt));
      smoothVector(followState.target, drone.position,
        smoothingFactor(FOLLOW_CAMERA.targetResponse, dt));

      // atan2(sin, cos)는 ±π 사이의 최단 각도 차이를 반환합니다.
      const yawDifference = Math.atan2(
        Math.sin(drone.yaw - followState.yaw),
        Math.cos(drone.yaw - followState.yaw)
      );
      followState.yaw += yawDifference * smoothingFactor(FOLLOW_CAMERA.yawResponse, dt);
    }

    const back = [Math.sin(followState.yaw), 0, Math.cos(followState.yaw)];
    eye = [
      followState.position[0] + back[0] * FOLLOW_CAMERA.distance,
      followState.position[1] + FOLLOW_CAMERA.height,
      followState.position[2] + back[2] * FOLLOW_CAMERA.distance,
    ];
    target = followState.target;
  } else {
    resetCameraSmoothing();
    // 맵 중심을 향하는 높은 위치의 고정 카메라
    const centerX = (bounds.minX + bounds.maxX) / 2;
    const centerZ = (bounds.minZ + bounds.maxZ) / 2;
    eye = [centerX, 120, centerZ + 140];
    target = [centerX, 0, centerZ];
  }

  return {
    eye,
    view: lookAt(eye, target, [0, 1, 0]),
    projection,
  };
}

window.getCamera = getCamera;
window.resetCameraSmoothing = resetCameraSmoothing;
