'use strict';

// ============================================================================
// 카메라 / 시점 전환 (담당: C)
// 계약: getCamera(mode, drone, bounds, aspect) → { eye, view, projection }
//   mode: 'overview' (전체 시점) | 'follow' (드론 추적 시점)
// HW2 app.js 의 cameraMode + lookAt + perspective 구조를 그대로 사용합니다.
// ============================================================================

const CAMERA_NEAR = 0.5;
const CAMERA_FAR = 1000;

function getCamera(mode, drone, bounds, aspect) {
  const projection = perspective(Math.PI / 4, aspect, CAMERA_NEAR, CAMERA_FAR);
  let eye;
  let target;

  if (mode === 'follow') {
    // 드론 뒤쪽 위에서 드론을 바라봄 (드론 yaw 기준)
    // TODO(C): 거리·높이 조정, 부드러운 추적(보간) 등
    const back = [Math.sin(drone.yaw), 0, Math.cos(drone.yaw)];
    eye = [
      drone.position[0] + back[0] * 12,
      drone.position[1] + 5,
      drone.position[2] + back[2] * 12,
    ];
    target = drone.position;
  } else {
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
