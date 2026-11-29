'use strict';

// ============================================================================
// 드론 모델링 / 이동 (담당: B)
// 계약: initDrone(renderer) → drone
//       updateDrone(drone, keys, dt, bounds)
//       drawDrone(renderer, drone)
// DroneState: position [x,y,z], yaw (radians), rotorAngle (radians)
//
// 계층 구조 (M_child = M_parent × M_local):
//   Drone Root (위치, yaw)
//   ├── Body
//   ├── Arm FL → Rotor FL
//   ├── Arm FR → Rotor FR
//   ├── Arm RL → Rotor RL
//   ├── Arm RR → Rotor RR
//   └── Spotlight (광원 위치 및 방향)
// ============================================================================

const DRONE_START = { position: [0, 12, 30], yaw: 0 };

function initDrone(renderer) {
  return {
    position: [...DRONE_START.position],
    yaw: DRONE_START.yaw,
    rotorAngle: 0,
    meshes: {
      cube: renderer.createMesh(createCube()),
      cylinder: renderer.createMesh(createCylinder(16)),
    },
  };
}

function resetDrone(drone) {
  drone.position = [...DRONE_START.position];
  drone.yaw = DRONE_START.yaw;
}

// 드론 Root 의 Model Matrix (자식 부품과 탐조등이 공유)
function getDroneRootMatrix(drone) {
  return multiply(translation(...drone.position), rotationY(drone.yaw));
}

function updateDrone(drone, keys, dt, bounds) {
  // 프로펠러는 항상 회전 (dt 비례)
  drone.rotorAngle += dt * 20;

  // TODO(B): 키 입력에 따른 이동·회전·상승·하강 (dt 비례)
  //   W/S 전진·후진, A/D 평행 이동, Q/E 회전, Space/Shift 상승·하강
  //   진행 방향 forward = [-sin(yaw), 0, -cos(yaw)], right = [cos(yaw), 0, -sin(yaw)]
  //   keys.has('KeyW') 처럼 확인합니다.
  // TODO(B): bounds 와 고도(3~80) 범위 제한
}

function drawDrone(renderer, drone) {
  const root = getDroneRootMatrix(drone);
  const { cube } = drone.meshes;

  // Body (임시: 몸체만 그림)
  renderer.drawMesh(
    cube,
    multiply(root, scaling(1.2, 0.3, 1.2)),
    { baseColor: [0.75, 0.75, 0.8], specular: 0.8, shininess: 48 }
  );

  // TODO(B): Arm 4개 → Rotor 4개 계층 구성
  //   const armMatrix = multiply(root, M_arm_local);
  //   const rotorMatrix = multiply(armMatrix, multiply(translation(...), rotationY(drone.rotorAngle)));
}

window.initDrone = initDrone;
window.resetDrone = resetDrone;
window.updateDrone = updateDrone;
window.drawDrone = drawDrone;
window.getDroneRootMatrix = getDroneRootMatrix;
