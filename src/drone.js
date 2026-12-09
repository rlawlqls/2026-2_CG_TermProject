'use strict';

// ============================================================================
// 드론 모델링 / 이동 (담당: B)
// 주요 함수: initDrone(renderer)
//            updateDrone(drone, keys, dt, bounds, cameraMode = 'overview')
//            drawDrone(renderer, drone)
// DroneState: position [x,y,z], velocity [x,y,z], yaw (라디안),
//             yawVelocity (rad/s), pitch/roll (라디안),
//             hoverOffset (모델 표시용), rotorAngle/rotorSpeed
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
// 1인칭 시점(3번)에서 쓰는 최대 속도 (이동, 상승·하강, 회전)
const DRONE_FIRST_PERSON_SPEEDS = Object.freeze({move:10.5,climb:7,turn:1.12});
// 초당 반응 강도. 값이 클수록 목표 속도에 빨리 도달한다.
const DRONE_ACCEL_RESPONSE = 6;
const DRONE_DECEL_RESPONSE = 9; // 상승·하강 키를 놓았을 때
const DRONE_INERTIA_RESPONSE = 9; // 수평 이동 키를 놓았을 때. 낮을수록 더 멀리 미끄러짐
const DRONE_TURN_ACCEL_RESPONSE = 7;
const DRONE_TURN_DECEL_RESPONSE = 10;
const DRONE_MAX_PITCH = 12 * Math.PI / 180;
const DRONE_MAX_ROLL = 10 * Math.PI / 180;
const DRONE_TILT_RESPONSE = 7;
const DRONE_MIN_ALTITUDE = 3;
const DRONE_MAX_ALTITUDE = 80;
const DRONE_EDGE_MARGIN = 2;
const DRONE_HOVER_AMPLITUDE = 0.12;
const DRONE_HOVER_PERIOD = 1.8; // 한 주기(초)
const DRONE_HOVER_BLEND_RESPONSE = 5;
const DRONE_HOVER_FADE_START = 0.05; // 최대 속도 대비 비율
const DRONE_HOVER_FADE_END = 0.35;
const DRONE_ROTOR_BASE_SPEED = 20; // rad/s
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

// 속도를 목표 속도로 지수 보간하고(v = target + (v0 - target)·e^(-k·dt)), dt 동안의 이동 거리를 적분한다.
// 입력이 같으면 dt를 여러 프레임으로 나누어도 결과가 같다.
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

// 위치·yaw는 비행 경로를 정하고, pitch·roll·hoverOffset은 모델 자세에만 적용된다.
// 모든 부품과 탐조등이 이 Root 변환을 공유한다.
function getDroneRootMatrix(drone) {
  return multiplyAll(
    translation(drone.position[0], drone.position[1] + (drone.hoverOffset || 0), drone.position[2]),
    rotationY(drone.yaw),
    rotationX(drone.pitch || 0), rotationZ(drone.roll || 0));
}

// 램프 축은 local -Y 이고, 렌즈 모델과 탐조등 광원이 같은 변환을 쓴다.
function getDroneLampMatrix(drone) {
  return multiplyAll(getDroneRootMatrix(drone), translation(0, -0.4, -0.8),
    rotationX(Math.atan2(1, 0.6)));
}

function updateDrone(drone, keys, dt, bounds, cameraMode='overview') {
  if (!Number.isFinite(dt) || dt <= 0) return;
  const moveSpeed=cameraMode==='firstPerson'?DRONE_FIRST_PERSON_SPEEDS.move:DRONE_MOVE_SPEED;
  const climbSpeed=cameraMode==='firstPerson'?DRONE_FIRST_PERSON_SPEEDS.climb:DRONE_CLIMB_SPEED;
  const turnSpeed=cameraMode==='firstPerson'?DRONE_FIRST_PERSON_SPEEDS.turn:DRONE_TURN_SPEED;

  // 속도·자세 값이 비어 있는 DroneState가 들어와도 0부터 안전하게 시작한다.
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
    // 맵의 한 축이 아주 좁아도 여백을 줄여 중앙 위치는 항상 허용되게 한다.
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

  // 월드 속도를 드론의 전방(-Z)·오른쪽(+X) 성분으로 바꿔 기울기(pitch·roll)를 정한다.
  // 실제 이동 방향은 위에서 yaw와 velocity만으로 계산하므로 기울기의 영향을 받지 않는다.
  const forwardSpeed = -Math.sin(drone.yaw) * drone.velocity[0] - Math.cos(drone.yaw) * drone.velocity[2];
  const rightSpeed = Math.cos(drone.yaw) * drone.velocity[0] - Math.sin(drone.yaw) * drone.velocity[2];
  const pitchTarget = -DRONE_MAX_PITCH * clampDroneCoordinate(forwardSpeed / moveSpeed, -1, 1);
  const rollTarget = -DRONE_MAX_ROLL * clampDroneCoordinate(rightSpeed / moveSpeed, -1, 1);
  const tiltFactor = 1 - Math.exp(-DRONE_TILT_RESPONSE * dt);
  drone.pitch += (pitchTarget - drone.pitch) * tiltFactor;
  drone.roll += (rollTarget - drone.roll) * tiltFactor;
  if (pitchTarget === 0 && Math.abs(drone.pitch) < 0.0001) drone.pitch = 0;
  if (rollTarget === 0 && Math.abs(drone.roll) < 0.0001) drone.roll = 0;

  // 실제 위치는 그대로 두고, 모델의 Y 변환에만 사인파 오프셋을 더한다.
  // 이동·상승·하강·회전 중에는 속도에 따라 smoothstep으로 호버링을 줄인다.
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
  // 기수: local -Z 쪽 표시 (이동 방향·추적 카메라 방향과 같음)
  renderer.drawMesh(cube, multiplyAll(root, translation(0, 0.08, -0.82), scaling(0.36, 0.12, 0.12)), dark);

  ROTOR_OFFSETS.forEach(([x, z], index) => {
    const angle = Math.atan2(-z, x);
    const halfLength = Math.hypot(x, z) / 2;
    const arm = multiplyAll(root, translation(x / 2, 0, z / 2), rotationY(angle));
    renderer.drawMesh(cube, multiply(arm, scaling(halfLength + 0.08, 0.09, 0.11)), dark);

    const motor = multiply(arm, translation(halfLength, 0.18, 0));
    renderer.drawMesh(cylinder, multiply(motor, scaling(0.24, 0.18, 0.24)), shell);

    // 날개 두 개는 arm·motor 변환을 물려받은 뒤 로컬 Y축으로 회전한다 (이웃한 로터끼리 반대 방향).
    const rotor = multiplyAll(motor, translation(0, 0.24, 0), rotationY(drone.rotorAngle * (index % 2 ? -1 : 1)));
    renderer.drawMesh(cube, multiply(rotor, scaling(0.82, 0.025, 0.09)), blade);
    renderer.drawMesh(cube, multiply(rotor, scaling(0.09, 0.025, 0.82)), blade);
    renderer.drawMesh(sphere, multiply(rotor, scaling(0.15, 0.07, 0.15)), dark);
  });

  // 왼쪽 빨강, 오른쪽 초록. 위상을 반 주기 어긋나게 해 번갈아 점멸한다.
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
