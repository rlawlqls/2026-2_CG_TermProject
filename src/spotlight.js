'use strict';

// ============================================================================
// 드론 탐조등 데이터 (담당: B, shader 연동: C) — 개인 자유 기능 (B)
// 계약: getSpotlight(drone, enabled) → world position/direction, 각도, 강도
// shader 쪽 계산은 common/shaders.js 에 구현되어 있습니다.
// ============================================================================

const DRONE_BEAM_OPACITY = 0.12;
const DRONE_BEAM_SEGMENTS = 24;
const DRONE_SPOTLIGHT_RANGE = 45;

function getSpotlight(drone, enabled) {
  const lamp = getDroneLampMatrix(drone);
  return {
    enabled: Boolean(enabled),
    // 렌즈 중심과 광원/빛 기둥의 시작점을 일치시킵니다.
    position: transformPoint(lamp, [0, -0.23, 0]),
    direction: normalize(transformDirection(lamp, [0, -1, 0])),
    innerAngle: 20 * Math.PI / 180,
    outerAngle: 30 * Math.PI / 180,
    range: DRONE_SPOTLIGHT_RANGE,
    color: [1.0, 0.72, 0.4],
  };
}

function createSpotlightBeamMesh() {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  for (let i = 0; i < DRONE_BEAM_SEGMENTS; i++) {
    const a = 2 * Math.PI * i / DRONE_BEAM_SEGMENTS;
    const b = 2 * Math.PI * (i + 1) / DRONE_BEAM_SEGMENTS;
    const base = positions.length / 3;
    // 단위 원뿔: 꼭짓점 y=0, 끝면 y=-1. UV의 v가 거리에 따른 감쇠에 쓰입니다.
    positions.push(0, 0, 0, Math.cos(b), -1, Math.sin(b), Math.cos(a), -1, Math.sin(a));
    normals.push(0, 1, 0, Math.cos(b), 1, Math.sin(b), Math.cos(a), 1, Math.sin(a));
    uvs.push(0.5, 0, 1, 1, 0, 1);
    indices.push(base, base + 1, base + 2);
  }
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint16Array(indices),
  };
}

function drawSpotlightBeam(renderer, drone, spotlight) {
  if (!spotlight.enabled) return;
  if (!drone.beamMesh) drone.beamMesh = renderer.createMesh(createSpotlightBeamMesh());

  // local -Y를 광원 방향에 정렬해 위치·방향·범위를 광원 데이터와 공유합니다.
  const up = spotlight.direction.map((value) => -value);
  const helper = Math.abs(up[1]) < 0.95 ? [0, 1, 0] : [0, 0, 1];
  const x = normalize(cross(helper, up));
  const z = cross(x, up);
  const p = spotlight.position;
  const basis = new Float32Array([
    x[0], x[1], x[2], 0,
    up[0], up[1], up[2], 0,
    z[0], z[1], z[2], 0,
    p[0], p[1], p[2], 1,
  ]);
  const radius = Math.tan(spotlight.outerAngle) * spotlight.range;
  renderer.drawMesh(
    drone.beamMesh,
    multiply(basis, scaling(radius, spotlight.range, radius)),
    { beam: true, opacity: DRONE_BEAM_OPACITY, emissive: spotlight.color }
  );
}

window.getSpotlight = getSpotlight;
window.drawSpotlightBeam = drawSpotlightBeam;
