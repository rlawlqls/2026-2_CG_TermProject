'use strict';

// ============================================================================
// 수상 다리 (상판 + 난간)
// OSM 수상 경로들을 하나의 그래프로 묶어 처리한다.
//   - 꺾이는 곳: 양쪽 테두리를 miter 로 이어 상판과 난간이 끊김 없이 같은 선을 따라간다.
//   - 세 갈래 이상 교차점: 각 갈래를 조금 잘라내고, 갈래 사이를 상판 다각형과 난간으로 막는다.
//     → 통로는 갈래 방향으로만 열리고, 갈래 사이 구멍은 없다.
//   - 끝점: 육지·섬·대지에 닿으면 열어 두고, 물 위에서 끝나는 진짜 막다른 끝만 난간으로 막는다.
// 상판과 난간은 각각 하나의 Mesh 로 합쳐 draw call 2회로 그린다.
// ============================================================================

const BRIDGE_SETTINGS = {
  halfWidth: 1.45,     // 상판 반폭
  railOffset: 1.3,     // 난간 중심선 (상판 테두리 바로 안쪽)
  deckTop: 0.52,
  deckBottom: 0.24,
  railY: 1.15,
  railMidY: 0.8,
  postSpacing: 3.0,
  miterLimit: 2.4,
};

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
      scaling(halfWidth, halfHeight, length * 0.5 + 0.03)
    )
  );
}

function appendBridgePost(target, cube, [x, z]) {
  const s = BRIDGE_SETTINGS;
  const half = (s.railY + 0.1 - s.deckTop) * 0.5;
  appendBridgeCube(target, cube, multiply(
    translation(x, s.deckTop + half, z),
    scaling(0.075, half, 0.075)
  ));
}

// 세로면(상판 옆면·끝면) 사각형. a→b 가 바닥선, normal 은 바깥쪽.
function appendBridgeWall(target, a, b, normal) {
  const s = BRIDGE_SETTINGS;
  const base = target.positions.length / 3;
  target.positions.push(
    a[0], s.deckBottom, a[1],
    b[0], s.deckBottom, b[1],
    b[0], s.deckTop, b[1],
    a[0], s.deckTop, a[1]
  );
  for (let i = 0; i < 4; i++) target.normals.push(normal[0], 0, normal[1]);
  target.uvs.push(0, 0, 1, 0, 1, 0.2, 0, 0.2);
  target.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

function appendBridgeTop(target, points, uvs) {
  const s = BRIDGE_SETTINGS;
  const base = target.positions.length / 3;
  points.forEach(([x, z], i) => {
    target.positions.push(x, s.deckTop, z);
    target.normals.push(0, 1, 0);
    target.uvs.push(...uvs[i]);
  });
  for (let i = 1; i < points.length - 1; i++) target.indices.push(base, base + i, base + i + 1);
}

const bridgeLeftNormal = ([dx, dz]) => [-dz, dx];
const bridgeOffset = (p, n, d) => [p[0] + n[0] * d, p[1] + n[1] * d];

// 점열의 각 점에서 왼쪽(진행 방향 기준 +90°) miter 벡터. closed 면 처음과 끝도 miter.
function bridgeMiters(points, closed) {
  const count = points.length;
  const segmentDir = (i) => {
    const a = points[i];
    const b = points[(i + 1) % count];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
  };
  return points.map((_, i) => {
    const hasPrev = closed || i > 0;
    const hasNext = closed || i < count - 1;
    const nPrev = hasPrev ? bridgeLeftNormal(segmentDir((i - 1 + count) % count)) : null;
    const nNext = hasNext ? bridgeLeftNormal(segmentDir(i)) : null;
    if (!nPrev) return nNext;
    if (!nNext) return nPrev;
    const sum = [nPrev[0] + nNext[0], nPrev[1] + nNext[1]];
    const length = Math.hypot(sum[0], sum[1]);
    if (length < 1e-6) return nNext;
    const unit = [sum[0] / length, sum[1] / length];
    const scale = Math.min(BRIDGE_SETTINGS.miterLimit, 1 / Math.max(1e-3, unit[0] * nNext[0] + unit[1] * nNext[1]));
    return [unit[0] * scale, unit[1] * scale];
  });
}

// 좌표들을 그래프로 만들고, 끝점(차수 1)·교차점(차수 3 이상) 사이를 하나의 사슬로 묶는다.
function buildBridgeGraph(polylines) {
  const nodes = new Map();
  const node = ([x, z]) => {
    const key = bridgeJointKey(x, z);
    if (!nodes.has(key)) nodes.set(key, { key, p: [x, z], links: new Set() });
    return nodes.get(key);
  };
  polylines.forEach((points) => {
    for (let i = 0; i < points.length - 1; i++) {
      const a = node(points[i]);
      const b = node(points[i + 1]);
      if (a === b) continue;
      a.links.add(b.key);
      b.links.add(a.key);
    }
  });

  const used = new Set();
  const edgeKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const chains = [];
  const walk = (start, next) => {
    const keys = [start];
    let previous = start;
    let current = next;
    used.add(edgeKey(previous, current));
    while (nodes.get(current).links.size === 2 && current !== start) {
      keys.push(current);
      const following = [...nodes.get(current).links].find((k) => k !== previous);
      if (used.has(edgeKey(current, following))) { current = following; break; }
      used.add(edgeKey(current, following));
      previous = current;
      current = following;
    }
    keys.push(current);
    return keys;
  };
  nodes.forEach((n) => {
    if (n.links.size === 2) return;
    n.links.forEach((other) => {
      if (!used.has(edgeKey(n.key, other))) chains.push({ keys: walk(n.key, other), closed: false });
    });
  });
  // 남은 간선은 순환 고리
  nodes.forEach((n) => {
    n.links.forEach((other) => {
      if (used.has(edgeKey(n.key, other))) return;
      const keys = walk(n.key, other);
      if (keys[keys.length - 1] === keys[0]) keys.pop();
      chains.push({ keys, closed: true });
    });
  });
  return { nodes, chains };
}

// options.openEnds: [[x, z], ...] 막지 않을 끝점 (섬·대지 입구)
// options.landNodes: [[x, z], ...] 육지 산책로 좌표 — 여기 닿는 끝은 육지로 이어지므로 연다.
// options.lakeRing: 호수 외곽 — 호수 밖에서 끝나는 끝점도 육지로 보고 연다.
function createBridgeMeshData(polylines, options = {}) {
  const s = BRIDGE_SETTINGS;
  const cube = createCube();
  const deck = { positions: [], normals: [], uvs: [], indices: [] };
  const rails = { positions: [], normals: [], uvs: [], indices: [] };
  const openKeys = new Set([...(options.openEnds || []), ...(options.landNodes || [])]
    .map(([x, z]) => bridgeJointKey(x, z)));
  const isOpenEnd = (n) => openKeys.has(n.key)
    || (options.lakeRing && !isPointInsidePolygon(n.p, options.lakeRing));

  const { nodes, chains } = buildBridgeGraph(polylines);

  // 교차점마다 갈래를 잘라낼 거리: 이웃 갈래 사이 각이 좁을수록 길게
  const junctions = new Map();
  nodes.forEach((n) => {
    if (n.links.size < 3) return;
    const arms = [...n.links].map((k) => {
      const q = nodes.get(k).p;
      const length = Math.hypot(q[0] - n.p[0], q[1] - n.p[1]);
      return { angle: Math.atan2(q[1] - n.p[1], q[0] - n.p[0]), length };
    }).sort((a, b) => a.angle - b.angle);
    let minGap = Math.PI * 2;
    arms.forEach((arm, i) => {
      const next = arms[(i + 1) % arms.length];
      const gap = (next.angle - arm.angle + Math.PI * 2) % (Math.PI * 2) || Math.PI * 2;
      minGap = Math.min(minGap, gap);
    });
    const shortest = Math.min(...arms.map((arm) => arm.length));
    const trim = Math.min(
      shortest * 0.45,
      Math.max(s.halfWidth * 0.8, s.halfWidth / Math.tan(Math.max(0.2, minGap) / 2) + 0.15)
    );
    junctions.set(n.key, { node: n, trim, ends: [] });
  });

  chains.forEach(({ keys, closed }) => {
    const points = keys.map((k) => nodes.get(k).p.slice());
    if (points.length < 2) return;
    const startJunction = !closed && junctions.get(keys[0]);
    const endJunction = !closed && junctions.get(keys[keys.length - 1]);
    const pullToward = (from, to, distance) => {
      const length = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
      return [from[0] + (to[0] - from[0]) / length * distance, from[1] + (to[1] - from[1]) / length * distance];
    };
    if (startJunction) points[0] = pullToward(points[0], points[1], startJunction.trim);
    if (endJunction) {
      const last = points.length - 1;
      points[last] = pullToward(points[last], points[last - 1], endJunction.trim);
    }

    const miters = bridgeMiters(points, closed);
    const deckLeft = points.map((p, i) => bridgeOffset(p, miters[i], s.halfWidth));
    const deckRight = points.map((p, i) => bridgeOffset(p, miters[i], -s.halfWidth));
    const railLeft = points.map((p, i) => bridgeOffset(p, miters[i], s.railOffset));
    const railRight = points.map((p, i) => bridgeOffset(p, miters[i], -s.railOffset));

    const segmentCount = closed ? points.length : points.length - 1;
    let walked = 0;
    for (let i = 0; i < segmentCount; i++) {
      const j = (i + 1) % points.length;
      const length = Math.hypot(points[j][0] - points[i][0], points[j][1] - points[i][1]);
      const v0 = walked / 6;
      const v1 = (walked + length) / 6;
      walked += length;
      appendBridgeTop(deck, [deckLeft[i], deckRight[i], deckRight[j], deckLeft[j]],
        [[0, v0], [1, v0], [1, v1], [0, v1]]);
      const n = bridgeLeftNormal([(points[j][0] - points[i][0]) / (length || 1), (points[j][1] - points[i][1]) / (length || 1)]);
      appendBridgeWall(deck, deckLeft[i], deckLeft[j], n);
      appendBridgeWall(deck, deckRight[j], deckRight[i], [-n[0], -n[1]]);

      [railLeft, railRight].forEach((line) => {
        appendHorizontalBridgeBar(rails, cube, line[i], line[j], s.railY, 0.065, 0.065);
        appendHorizontalBridgeBar(rails, cube, line[i], line[j], s.railMidY, 0.04, 0.04);
        appendBridgePost(rails, cube, line[i]);
        const extra = Math.floor(length / s.postSpacing);
        for (let k = 1; k <= extra; k++) {
          const t = k / (extra + 1);
          appendBridgePost(rails, cube, [
            line[i][0] + (line[j][0] - line[i][0]) * t,
            line[i][1] + (line[j][1] - line[i][1]) * t,
          ]);
        }
      });
    }
    if (closed) return;
    const last = points.length - 1;
    [railLeft[last], railRight[last]].forEach((p) => appendBridgePost(rails, cube, p));

    // 사슬 양 끝 처리
    const finishEnd = (index, keyIndex, junction, towardInside) => {
      const endNode = nodes.get(keys[keyIndex]);
      if (junction) {
        // 갈래 방향(교차점에서 바깥쪽) 기준 왼쪽/오른쪽으로 저장
        const atStart = index === 0;
        junction.ends.push({
          angle: Math.atan2(points[index][1] - endNode.p[1], points[index][0] - endNode.p[0]),
          deckLeft: atStart ? deckLeft[index] : deckRight[index],
          deckRight: atStart ? deckRight[index] : deckLeft[index],
          railLeft: atStart ? railLeft[index] : railRight[index],
          railRight: atStart ? railRight[index] : railLeft[index],
        });
        return;
      }
      const capNormal = [points[index][0] - points[towardInside][0], points[index][1] - points[towardInside][1]];
      const capLength = Math.hypot(...capNormal) || 1;
      appendBridgeWall(deck, deckLeft[index], deckRight[index], [capNormal[0] / capLength, capNormal[1] / capLength]);
      if (isOpenEnd(endNode)) return;
      appendHorizontalBridgeBar(rails, cube, railLeft[index], railRight[index], s.railY, 0.065, 0.065);
      appendHorizontalBridgeBar(rails, cube, railLeft[index], railRight[index], s.railMidY, 0.04, 0.04);
    };
    finishEnd(0, 0, startJunction, 1);
    finishEnd(last, keys.length - 1, endJunction, last - 1);
  });

  // 교차점: 갈래 끝을 각도순으로 이어 상판 다각형을 만들고, 갈래 사이 변에 난간을 세운다.
  junctions.forEach(({ node, ends }) => {
    if (ends.length < 2) return;
    ends.sort((a, b) => a.angle - b.angle);
    const ring = [];
    ends.forEach((end) => ring.push(end.deckRight, end.deckLeft));
    const fan = [node.p, ...ring, ring[0]];
    appendBridgeTop(deck, fan, fan.map(([x, z]) => [x / 6, z / 6]));
    ends.forEach((end, i) => {
      const next = ends[(i + 1) % ends.length];
      const edge = [next.deckRight[0] - end.deckLeft[0], next.deckRight[1] - end.deckLeft[1]];
      const length = Math.hypot(...edge) || 1;
      appendBridgeWall(deck, end.deckLeft, next.deckRight, [edge[1] / length, -edge[0] / length]);
      appendHorizontalBridgeBar(rails, cube, end.railLeft, next.railRight, s.railY, 0.065, 0.065);
      appendHorizontalBridgeBar(rails, cube, end.railLeft, next.railRight, s.railMidY, 0.04, 0.04);
      appendBridgePost(rails, cube, end.railLeft);
      appendBridgePost(rails, cube, next.railRight);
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
