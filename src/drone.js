'use strict';

// ============================================================================
// 드론 모델링 / 이동 (담당: B)
// 계약: initDrone(renderer) → drone
//       updateDrone(drone, keys, dt, bounds, cameraMode = 'overview')
//       drawDrone(renderer, drone)
// DroneState: position [x,y,z], velocity [x,y,z], yaw (radians),
//             yawVelocity (radians/second), pitch/roll (radians),
//             hoverOffset (visual only), rotorAngle/rotorSpeed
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
const DRONE_MOVE_SPEED = 12;
const DRONE_CLIMB_SPEED = 8;
const DRONE_TURN_SPEED = 1.28;
// 원래 최대 속도(15, 10, 1.6) 대비 30% 감소. 시점 1·2는 기존 20% 감소를 유지합니다.
const DRONE_FIRST_PERSON_SPEEDS = Object.freeze({move:10.5,climb:7,turn:1.12});
// 초당 반응 강도. 값이 클수록 목표 속도에 빨리 도달합니다.
const DRONE_ACCEL_RESPONSE = 6;
const DRONE_DECEL_RESPONSE = 9; // 상승·하강 키를 놓았을 때
const DRONE_INERTIA_RESPONSE = 9; // 수평 이동 키를 놓았을 때. 낮출수록 더 멀리 미끄러집니다.
const DRONE_TURN_ACCEL_RESPONSE = 7;
const DRONE_TURN_DECEL_RESPONSE = 10;
const DRONE_MAX_PITCH = 12 * Math.PI / 180;
const DRONE_MAX_ROLL = 10 * Math.PI / 180;
const DRONE_TILT_RESPONSE = 7;
const DRONE_MIN_ALTITUDE = 3;
const DRONE_MAX_ALTITUDE = 80;
const DRONE_EDGE_MARGIN = 2;
const DRONE_HOVER_AMPLITUDE = 0.12;
const DRONE_HOVER_PERIOD = 1.8; // seconds per cycle
const DRONE_HOVER_BLEND_RESPONSE = 5;
const DRONE_HOVER_FADE_START = 0.05; // fraction of maximum movement speed
const DRONE_HOVER_FADE_END = 0.35;
const DRONE_ROTOR_BASE_SPEED = 20; // radians/second
const DRONE_ROTOR_ASCEND_SPEED = 28;
const DRONE_ROTOR_DESCEND_SPEED = 14;
const DRONE_ROTOR_RESPONSE = 6;
const DRONE_LED_BLINK_PERIOD = 1.2;
const DRONE_LED_DUTY_CYCLE = 0.35;
const DRONE_LED_BRIGHTNESS = 1.6;
const ROTOR_OFFSETS = [[-1.6, -1.6], [1.6, -1.6], [-1.6, 1.6], [1.6, 1.6]];

function clampDroneCoordinate(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

// 목표 속도로 지수 보간하고, 해당 dt 동안의 이동 거리를 적분합니다.
// 고정 입력에서는 dt를 여러 프레임으로 나누어도 같은 결과가 나옵니다.
function advanceDroneVelocity(current, target, response, dt) {
  const decay = Math.exp(-response * dt);
  const next = target + (current - target) * decay;
  return {
    velocity: target === 0 && Math.abs(next) < 0.001 ? 0 : next,
    distance: target * dt + (current - target) * (1 - decay) / response,
  };
}

function initDrone(renderer) {
  return {
    position: [...DRONE_START.position],
    velocity: [0, 0, 0],
    yaw: DRONE_START.yaw,
    yawVelocity: 0,
    pitch: 0,
    roll: 0,
    hoverTime: 0,
    hoverBlend: 1,
    hoverOffset: 0,
    rotorAngle: 0,
    rotorSpeed: DRONE_ROTOR_BASE_SPEED,
    lightTime: 0,
    meshes: {
      cube: renderer.createMesh(createCube()),
      cylinder: renderer.createMesh(createCylinder(16)),
      sphere: renderer.createMesh(createSphere(12, 16)),
    },
  };
}

function resetDrone(drone) {
  drone.position = [...DRONE_START.position];
  drone.yaw = DRONE_START.yaw;
  drone.velocity = [0, 0, 0];
  drone.yawVelocity = 0;
  drone.pitch = 0;
  drone.roll = 0;
  drone.hoverTime = 0;
  drone.hoverBlend = 1;
  drone.hoverOffset = 0;
  drone.rotorAngle = 0;
  drone.rotorSpeed = DRONE_ROTOR_BASE_SPEED;
  drone.lightTime = 0;
}

// 위치·yaw는 비행 경로를 정하고 pitch·roll·hoverOffset은 모델 자세에만 적용됩니다.
// 모든 부품과 탐조등이 이 Root 변환을 공유합니다.
function getDroneRootMatrix(drone) {
  return multiplyAll(
    translation(drone.position[0], drone.position[1] + (drone.hoverOffset || 0), drone.position[2]),
    rotationY(drone.yaw),
    rotationX(drone.pitch || 0), rotationZ(drone.roll || 0));
}

// Lamp axis is local -Y; both the visible lens and the light use this transform.
function getDroneLampMatrix(drone) {
  return multiplyAll(getDroneRootMatrix(drone), translation(0, -0.4, -0.8),
    rotationX(Math.atan2(1, 0.6)));
}

function updateDrone(drone, keys, dt, bounds, cameraMode='overview') {
  if (!Number.isFinite(dt) || dt <= 0) return;
  const moveSpeed=cameraMode==='firstPerson'?DRONE_FIRST_PERSON_SPEEDS.move:DRONE_MOVE_SPEED;
  const climbSpeed=cameraMode==='firstPerson'?DRONE_FIRST_PERSON_SPEEDS.climb:DRONE_CLIMB_SPEED;
  const turnSpeed=cameraMode==='firstPerson'?DRONE_FIRST_PERSON_SPEEDS.turn:DRONE_TURN_SPEED;

  // 기존 DroneState를 넘겨받아도 속도 상태를 안전하게 시작합니다.
  if (!drone.velocity) drone.velocity = [0, 0, 0];
  if (!Number.isFinite(drone.yawVelocity)) drone.yawVelocity = 0;
  if (!Number.isFinite(drone.pitch)) drone.pitch = 0;
  if (!Number.isFinite(drone.roll)) drone.roll = 0;
  if (!Number.isFinite(drone.hoverTime)) drone.hoverTime = 0;
  if (!Number.isFinite(drone.hoverBlend)) drone.hoverBlend = 1;
  if (!Number.isFinite(drone.hoverOffset)) drone.hoverOffset = 0;
  if (!Number.isFinite(drone.rotorSpeed)) drone.rotorSpeed = DRONE_ROTOR_BASE_SPEED;
  if (!Number.isFinite(drone.lightTime)) drone.lightTime = 0;
  drone.lightTime = (drone.lightTime + dt) % DRONE_LED_BLINK_PERIOD;

  const turn = Number(keys.has('KeyQ')) - Number(keys.has('KeyE'));
  const turnStep = advanceDroneVelocity(
    drone.yawVelocity, turn * turnSpeed,
    turn ? DRONE_TURN_ACCEL_RESPONSE : DRONE_TURN_DECEL_RESPONSE, dt
  );
  drone.yawVelocity = turnStep.velocity;
  const yawAtMidpoint = drone.yaw + turnStep.distance / 2;
  drone.yaw = (drone.yaw + turnStep.distance) % (Math.PI * 2);

  const forward = Number(keys.has('KeyW')) - Number(keys.has('KeyS'));
  const right = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
  const length = Math.hypot(forward, right) || 1;
  const sin = Math.sin(yawAtMidpoint);
  const cos = Math.cos(yawAtMidpoint);
  const targetX = (-sin * forward + cos * right) / length * moveSpeed;
  const targetZ = (-cos * forward - sin * right) / length * moveSpeed;
  const moveResponse = forward || right ? DRONE_ACCEL_RESPONSE : DRONE_INERTIA_RESPONSE;
  const moveX = advanceDroneVelocity(drone.velocity[0], targetX, moveResponse, dt);
  const moveZ = advanceDroneVelocity(drone.velocity[2], targetZ, moveResponse, dt);
  drone.velocity[0] = moveX.velocity;
  drone.velocity[2] = moveZ.velocity;
  drone.position[0] += moveX.distance;
  drone.position[2] += moveZ.distance;

  const descend = keys.has('ShiftLeft') || keys.has('ShiftRight');
  const climb = Number(keys.has('Space')) - Number(descend);
  const rotorTarget = climb > 0 ? DRONE_ROTOR_ASCEND_SPEED :
    climb < 0 ? DRONE_ROTOR_DESCEND_SPEED : DRONE_ROTOR_BASE_SPEED;
  const rotorStep = advanceDroneVelocity(drone.rotorSpeed, rotorTarget, DRONE_ROTOR_RESPONSE, dt);
  drone.rotorSpeed = rotorStep.velocity;
  drone.rotorAngle = (drone.rotorAngle + rotorStep.distance) % (Math.PI * 2);
  const moveY = advanceDroneVelocity(
    drone.velocity[1], climb * climbSpeed,
    climb ? DRONE_ACCEL_RESPONSE : DRONE_DECEL_RESPONSE, dt
  );
  drone.velocity[1] = moveY.velocity;
  const desiredY = drone.position[1] + moveY.distance;
  drone.position[1] = clampDroneCoordinate(
    desiredY,
    DRONE_MIN_ALTITUDE, DRONE_MAX_ALTITUDE
  );
  if (drone.position[1] !== desiredY) drone.velocity[1] = 0;

  if (bounds) {
    // A map with an extremely narrow axis still has one valid center position.
    const centerX = (bounds.minX + bounds.maxX) / 2;
    const centerZ = (bounds.minZ + bounds.maxZ) / 2;
    const marginX = Math.min(DRONE_EDGE_MARGIN, (bounds.maxX - bounds.minX) / 2);
    const marginZ = Math.min(DRONE_EDGE_MARGIN, (bounds.maxZ - bounds.minZ) / 2);
    const desiredX = drone.position[0];
    const desiredZ = drone.position[2];
    drone.position[0] = clampDroneCoordinate(desiredX, centerX - (bounds.maxX - bounds.minX) / 2 + marginX, centerX + (bounds.maxX - bounds.minX) / 2 - marginX);
    drone.position[2] = clampDroneCoordinate(desiredZ, centerZ - (bounds.maxZ - bounds.minZ) / 2 + marginZ, centerZ + (bounds.maxZ - bounds.minZ) / 2 - marginZ);
    if (drone.position[0] !== desiredX) drone.velocity[0] = 0;
    if (drone.position[2] !== desiredZ) drone.velocity[2] = 0;
  }

  // 월드 속도를 드론의 전방(-Z)·오른쪽(+X) 성분으로 바꿔 자세를 정합니다.
  // 실제 이동 방향은 위에서 yaw와 velocity만으로 계산하므로 기울기의 영향을 받지 않습니다.
  const forwardSpeed = -Math.sin(drone.yaw) * drone.velocity[0] - Math.cos(drone.yaw) * drone.velocity[2];
  const rightSpeed = Math.cos(drone.yaw) * drone.velocity[0] - Math.sin(drone.yaw) * drone.velocity[2];
  const pitchTarget = -DRONE_MAX_PITCH * clampDroneCoordinate(forwardSpeed / moveSpeed, -1, 1);
  const rollTarget = -DRONE_MAX_ROLL * clampDroneCoordinate(rightSpeed / moveSpeed, -1, 1);
  const tiltFactor = 1 - Math.exp(-DRONE_TILT_RESPONSE * dt);
  drone.pitch += (pitchTarget - drone.pitch) * tiltFactor;
  drone.roll += (rollTarget - drone.roll) * tiltFactor;
  if (pitchTarget === 0 && Math.abs(drone.pitch) < 0.0001) drone.pitch = 0;
  if (rollTarget === 0 && Math.abs(drone.roll) < 0.0001) drone.roll = 0;

  // 실제 위치는 건드리지 않고, 모델의 Y 변환에만 사인파 오프셋을 더합니다.
  // 관성 이동 및 상승·하강 중에는 속도에 비례해 호버링을 줄입니다.
  const motion = Math.max(
    Math.hypot(drone.velocity[0], drone.velocity[2]) / moveSpeed,
    Math.abs(drone.velocity[1]) / climbSpeed,
    Math.abs(drone.yawVelocity) / turnSpeed
  );
  const fade = clampDroneCoordinate(
    (motion - DRONE_HOVER_FADE_START) / (DRONE_HOVER_FADE_END - DRONE_HOVER_FADE_START), 0, 1
  );
  const hoverTarget = 1 - fade * fade * (3 - 2 * fade);
  drone.hoverBlend += (hoverTarget - drone.hoverBlend) * (1 - Math.exp(-DRONE_HOVER_BLEND_RESPONSE * dt));
  drone.hoverTime = (drone.hoverTime + dt) % DRONE_HOVER_PERIOD;
  drone.hoverOffset = DRONE_HOVER_AMPLITUDE * drone.hoverBlend *
    Math.sin(2 * Math.PI * drone.hoverTime / DRONE_HOVER_PERIOD);
}

function drawDrone(renderer, drone) {
  const root = getDroneRootMatrix(drone);
  const { cube, cylinder, sphere } = drone.meshes;
  const shell = { baseColor: [0.76, 0.8, 0.86], specular: 0.7, shininess: 48 };
  const dark = { baseColor: [0.12, 0.16, 0.2], specular: 0.35, shininess: 24 };
  const blade = { baseColor: [0.18, 0.23, 0.29], specular: 0.25 };

  renderer.drawMesh(cube, multiply(root, scaling(1.1, 0.24, 0.8)), shell);
  renderer.drawMesh(sphere, multiplyAll(root, translation(0, 0.2, 0), scaling(0.75, 0.34, 0.55)), shell);
  // The nose marks local -Z, matching the movement and follow camera direction.
  renderer.drawMesh(cube, multiplyAll(root, translation(0, 0.08, -0.82), scaling(0.36, 0.12, 0.12)), dark);

  ROTOR_OFFSETS.forEach(([x, z], index) => {
    const angle = Math.atan2(-z, x);
    const halfLength = Math.hypot(x, z) / 2;
    const arm = multiplyAll(root, translation(x / 2, 0, z / 2), rotationY(angle));
    renderer.drawMesh(cube, multiply(arm, scaling(halfLength + 0.08, 0.09, 0.11)), dark);

    const motor = multiply(arm, translation(halfLength, 0.18, 0));
    renderer.drawMesh(cylinder, multiply(motor, scaling(0.24, 0.18, 0.24)), shell);

    // The two blades inherit the arm and motor transforms, then spin locally.
    const rotor = multiplyAll(motor, translation(0, 0.24, 0), rotationY(drone.rotorAngle * (index % 2 ? -1 : 1)));
    renderer.drawMesh(cube, multiply(rotor, scaling(0.82, 0.025, 0.09)), blade);
    renderer.drawMesh(cube, multiply(rotor, scaling(0.09, 0.025, 0.82)), blade);
    renderer.drawMesh(sphere, multiply(rotor, scaling(0.15, 0.07, 0.15)), dark);
  });

  // 왼쪽 빨강 / 오른쪽 초록. 위상 차를 두어 번갈아 점멸합니다.
  const blinkPhase = drone.lightTime / DRONE_LED_BLINK_PERIOD;
  [[-1.6, [1, 0.04, 0.02], blinkPhase],
   [1.6, [0.04, 1, 0.06], (blinkPhase + 0.5) % 1]].forEach(([x, color, phase]) => {
    const on = phase < DRONE_LED_DUTY_CYCLE;
    renderer.drawMesh(
      sphere,
      multiplyAll(root, translation(x, 0.55, -1.6), scaling(0.14)),
      {
        baseColor: color.map((value) => value * (on ? 0.65 : 0.12)),
        ambient: 0.8,
        diffuse: 0.2,
        emissive: color.map((value) => value * (on ? DRONE_LED_BRIGHTNESS : 0)),
      }
    );
  });

  const lamp = getDroneLampMatrix(drone);
  renderer.drawMesh(cylinder, multiply(lamp, scaling(0.17, 0.22, 0.17)), dark);
  renderer.drawMesh(sphere, multiplyAll(lamp, translation(0, -0.23, 0), scaling(0.13, 0.07, 0.13)),
    { baseColor: [1, 0.78, 0.52], emissive: [0.34, 0.22, 0.1] });
}

window.initDrone = initDrone;
window.resetDrone = resetDrone;
window.updateDrone = updateDrone;
window.drawDrone = drawDrone;
window.getDroneRootMatrix = getDroneRootMatrix;
window.getDroneLampMatrix = getDroneLampMatrix;
