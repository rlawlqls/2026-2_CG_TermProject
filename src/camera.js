'use strict';

// ============================================================================
// 카메라 / 시점 전환 (담당: C)
// 계약: getCamera(mode, drone, bounds, aspect, dt) → { eye, view, projection }
//   mode: 'overview' (전체 시점) | 'follow' (드론 추적 시점)
// dt는 초 단위. 생략하면 기존 호출 방식처럼 즉시 드론 후방으로 맞춥니다.
// ============================================================================

const CAMERA_NEAR = 0.5;
const CAMERA_FAR = 1000;
const FOLLOW_CAMERA = Object.freeze({
  distance: 12,
  height: 5,
  orbitResponse: 3.5,      // 드론이 회전 중일 때의 초당 추적 강도
  returnResponse: 7,      // 회전을 멈춘 뒤 후방 위치로 복귀하는 강도
  stoppedYawSpeed: 0.03,  // rad/s 이하면 복귀 속도를 사용
  snapAngle: 0.002,       // rad 이내면 목표 각도로 정확히 맞춤
});

const followState = {
  yaw: null,
};

function resetCameraSmoothing() {
  followState.yaw = null;
}

function smoothingFactor(response, dt) {
  return 1 - Math.exp(-response * Math.max(0, Number.isFinite(dt) ? dt : 0));
}

function getCamera(mode, drone, bounds, aspect, dt) {
  const projection = perspective(Math.PI / 4, aspect, CAMERA_NEAR, CAMERA_FAR);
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
    target = drone.position;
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
