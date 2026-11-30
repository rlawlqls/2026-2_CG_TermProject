'use strict';

// ============================================================================
// 카메라 / 시점 전환 (담당: C)
// 계약: getCamera(mode, drone, bounds, aspect, dt) → { eye, view, projection }
//   mode: 'overview' (전체 시점) | 'follow' (드론 추적 시점)
// dt는 초 단위. 생략하면 기존 호출 방식처럼 즉시 드론 후방으로 맞춥니다.
// ============================================================================

const CAMERA_NEAR = 0.5;
const CAMERA_FAR = 1000;
// 시야각(세로) 45°: 화면 위 끝은 시선보다 22.5° 위입니다.
// 시선이 22.5° 넘게 아래를 향하면 지평선 위 하늘(해·달·별)이 화면에 들어오지 않습니다.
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
    // 드론 자체가 아니라 드론보다 조금 위를 바라봅니다. 드론은 화면 아래쪽에, 하늘은 위쪽에 보입니다.
    target = [
      drone.position[0],
      drone.position[1] + FOLLOW_CAMERA.lookAbove,
      drone.position[2],
    ];
  } else {
    resetCameraSmoothing();
    // 맵 남쪽 바깥 높은 곳에서 맵 중심을 비스듬히 바라보는 고정 카메라.
    // 맵 크기에 비례해 위치를 정하므로 실제 지도로 맵이 커져도 같은 구도가 됩니다.
    // 크기 200 기준: 높이 70, 중심에서 남쪽으로 190 → 시선이 약 16° 아래,
    // 화면 아래쪽은 맵 전체, 위쪽 약 7°는 하늘입니다.
    const centerX = (bounds.minX + bounds.maxX) / 2;
    const centerZ = (bounds.minZ + bounds.maxZ) / 2;
    const size = Math.max(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ);
    eye = [centerX, size * 0.35, centerZ + size * 0.95];
    target = [centerX, size * 0.05, centerZ - size * 0.1];
  }

  return {
    eye,
    view: lookAt(eye, target, [0, 1, 0]),
    projection,
  };
}

window.getCamera = getCamera;
window.resetCameraSmoothing = resetCameraSmoothing;
