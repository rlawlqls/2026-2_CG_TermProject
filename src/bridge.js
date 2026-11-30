'use strict';

// 여러 OSM 수상 경로의 상판과 난간을 각각 하나의 Mesh로 합친다.
// 경로 수가 늘어도 draw call은 상판 1회 + 난간 1회로 유지된다.
function appendBridgeCube(target, cube, modelMatrix) {
  const vertexOffset = target.positions.length / 3;
  for (let index = 0; index < cube.positions.length; index += 3) {
    target.positions.push(...transformPoint(modelMatrix, [
      cube.positions[index],
      cube.positions[index + 1],
      cube.positions[index + 2],
    ]));
    target.normals.push(...normalize(transformDirection(modelMatrix, [
      cube.normals[index],
      cube.normals[index + 1],
      cube.normals[index + 2],
    ])));
  }
  target.uvs.push(...cube.uvs);
  cube.indices.forEach((index) => target.indices.push(vertexOffset + index));
}

function toBridgeMeshData(target) {
  return {
    positions: new Float32Array(target.positions),
    normals: new Float32Array(target.normals),
    uvs: new Float32Array(target.uvs),
    indices: new Uint16Array(target.indices),
  };
}

function bridgeJointKey(x, z) {
  return `${x.toFixed(3)},${z.toFixed(3)}`;
}

function appendHorizontalBridgeBar(target, cube, start, end, y, halfWidth, halfHeight) {
  const dx = end[0] - start[0];
  const dz = end[1] - start[1];
  const length = Math.hypot(dx, dz);
  if (length < 1e-4) return;
  appendBridgeCube(
    target,
    cube,
    multiplyAll(
      translation((start[0] + end[0]) * 0.5, y, (start[1] + end[1]) * 0.5),
      rotationY(Math.atan2(dx, dz)),
      scaling(halfWidth, halfHeight, length * 0.5 + 0.04)
    )
  );
}

// options.openEnds: [[x, z], ...] — 섬 기단 등에 닿아 난간으로 막지 않을 막다른 끝점.
function createBridgeMeshData(polylines, options = {}) {
  const openEndKeys = new Set((options.openEnds || []).map(([x, z]) => bridgeJointKey(x, z)));
  const cube = createCube();
  const deck = { positions: [], normals: [], uvs: [], indices: [] };
  const rails = { positions: [], normals: [], uvs: [], indices: [] };
  const joints = new Map();
  const jointDegrees = new Map();

  // 먼저 각 좌표에 연결된 선분 수를 세어 끝점·코너·교차점을 구분한다.
  polylines.forEach((points) => {
    for (let i = 0; i < points.length - 1; i++) {
      const [x0, z0] = points[i];
      const [x1, z1] = points[i + 1];
      if (Math.hypot(x1 - x0, z1 - z0) < 1e-5) continue;
      [bridgeJointKey(x0, z0), bridgeJointKey(x1, z1)].forEach((key) => {
        jointDegrees.set(key, (jointDegrees.get(key) || 0) + 1);
      });
    }
  });

  const addJoint = (x, z, railEnds) => {
    const key = bridgeJointKey(x, z);
    if (!joints.has(key)) joints.set(key, { x, z, railEnds: [] });
    joints.get(key).railEnds.push(railEnds);
  };

  polylines.forEach((points) => {
    for (let i = 0; i < points.length - 1; i++) {
      const [x0, z0] = points[i];
      const [x1, z1] = points[i + 1];
      const dx = x1 - x0;
      const dz = z1 - z0;
      const length = Math.hypot(dx, dz);
      if (length < 1e-5) continue;

      const centerX = (x0 + x1) * 0.5;
      const centerZ = (z0 + z1) * 0.5;
      const yaw = Math.atan2(dx, dz);
      const segmentRoot = multiply(translation(centerX, 0, centerZ), rotationY(yaw));
      const model = (localX, y, localZ, sx, sy, sz) => multiplyAll(
        segmentRoot,
        translation(localX, y, localZ),
        scaling(sx, sy, sz)
      );

      // createCube()의 한 변은 2이므로 scale 값은 실제 크기의 절반이다.
      appendBridgeCube(deck, cube, model(0, 0.38, 0, 1.45, 0.14, length * 0.5 + 0.08));

      const sideOffset = (side) => [dz / length * side, -dx / length * side];
      const startRailEnds = [-1.22, 1.22].map((side) => {
        const [offsetX, offsetZ] = sideOffset(side);
        return [x0 + offsetX, z0 + offsetZ];
      });
      const endRailEnds = [-1.22, 1.22].map((side) => {
        const [offsetX, offsetZ] = sideOffset(side);
        return [x1 + offsetX, z1 + offsetZ];
      });
      addJoint(x0, z0, startRailEnds);
      addJoint(x1, z1, endRailEnds);

      const startDegree = jointDegrees.get(bridgeJointKey(x0, z0)) || 1;
      const endDegree = jointDegrees.get(bridgeJointKey(x1, z1)) || 1;
      const startTrim = startDegree >= 3 ? Math.min(1.7, length * 0.25) : 0;
      const endTrim = endDegree >= 3 ? Math.min(1.7, length * 0.25) : 0;
      const railStart = -length * 0.5 + startTrim;
      const railEnd = length * 0.5 - endTrim;
      const railLength = Math.max(0, railEnd - railStart);
      const railCenter = (railStart + railEnd) * 0.5;

      [-1.22, 1.22].forEach((side) => {
        if (railLength > 1e-4) {
          appendBridgeCube(
            rails,
            cube,
            model(side, 1.15, railCenter, 0.065, 0.065, railLength * 0.5 + 0.04)
          );
        }
        const postPositions = [railStart];
        if (railLength > 12) postPositions.push(railCenter);
        if (railLength > 0.15) postPositions.push(railEnd);
        postPositions.forEach((localZ) => {
          appendBridgeCube(
            rails,
            cube,
            model(side, 0.78, localZ, 0.075, 0.5, 0.075)
          );
        });
      });
    }
  });

  joints.forEach((joint) => {
    // 회전된 상판 직사각형 사이의 삼각형 틈을 작은 연결 상판으로 덮는다.
    appendBridgeCube(
      deck,
      cube,
      multiply(translation(joint.x, 0.39, joint.z), scaling(1.48, 0.14, 1.48))
    );

    // 실제 막다른 끝은 가로 난간으로 닫는다.
    if (joint.railEnds.length === 1) {
      if (openEndKeys.has(bridgeJointKey(joint.x, joint.z))) return;
      appendHorizontalBridgeBar(
        rails,
        cube,
        joint.railEnds[0][0],
        joint.railEnds[0][1],
        1.15,
        0.065,
        0.065
      );
      return;
    }

    // 세 방향 이상이 만나는 중간 교차점은 난간을 안쪽으로 물려 통행 공간을 열어둔다.
    if (joint.railEnds.length >= 3) return;

    // 두 선분이 만나는 일반 코너에서는 양쪽 난간 끝을 가장 짧은 조합으로 연결한다.
    const [first, second] = joint.railEnds;
    const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const straightPairing = distance(first[0], second[0]) + distance(first[1], second[1]);
    const crossedPairing = distance(first[0], second[1]) + distance(first[1], second[0]);
    const pairs = straightPairing <= crossedPairing
      ? [[first[0], second[0]], [first[1], second[1]]]
      : [[first[0], second[1]], [first[1], second[0]]];
    pairs.forEach(([start, end]) => {
      appendHorizontalBridgeBar(rails, cube, start, end, 1.15, 0.065, 0.065);
    });
  });

  return {
    deck: toBridgeMeshData(deck),
    rails: toBridgeMeshData(rails),
  };
}

function drawBridge(renderer, meshes) {
  if (meshes.deck) {
    renderer.drawMesh(
      meshes.deck,
      identity(),
      { baseColor: [0.52, 0.34, 0.2], specular: 0.12 }
    );
  }
  if (meshes.rails) {
    renderer.drawMesh(
      meshes.rails,
      identity(),
      { baseColor: [0.36, 0.25, 0.16], specular: 0.1 }
    );
  }
}

window.createBridgeMeshData = createBridgeMeshData;
window.drawBridge = drawBridge;
