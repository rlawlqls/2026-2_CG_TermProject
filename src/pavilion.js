'use strict';

// ============================================================================
// 호수 위 정자 섬 (담당: A)
// - OSM에서 호수 안에 있는 원형 포장 polygon(way/1367280855)을 "섬 기단"으로 본다.
// - 그 안의 건물(연지정)을 물 위가 아닌 기단 위에 올리고, 수상 다리 끝을 기단에 잇는다.
// - 구성: 돌 축대 + 포장 상판 + 원형 목재 난간(다리 입구는 비움)
//         + 정자(돌 기단, 붉은 벽, 문살 판, 기둥, 단청 띠, 처마가 들린 모임지붕)
// ============================================================================

const PAVILION_SETTINGS = {
  // 다리 상판 윗면(bridge.js deckTop)보다 살짝 높여 겹치는 면의 z-fighting 방지.
  // 다리와 같은 높이여야 입구가 턱 없이 이어진다. (bridge.js 가 먼저 로드됨)
  platformTop: BRIDGE_SETTINGS.deckTop + 0.02,
  rockTop: 0.24,         // 바깥 돌 축대 윗면
  rockWidth: 0.6,        // 상판 바깥으로 나온 돌 축대 폭
  bottom: -0.15,         // 수면(0.02) 아래까지 내려 물과 자연스럽게 만나도록 함
  segments: 40,
  railInset: 0.3,
  // 원형 난간 모양·기둥 간격·높이는 다리 난간(bridge.js BRIDGE_SETTINGS)을 그대로 쓴다.
  bridgeHalfWidth: BRIDGE_SETTINGS.railOffset,  // 다리 입구 통로 반폭 = 다리 난간 간격
  plinthScale: 1.3,
  plinthHeight: 0.32,
  wallHeight: 2.3,
};

function pavilionHash(index) {
  const value = Math.sin(index * 12.9898 + 4.1414) * 43758.5453;
  return value - Math.floor(value);
}

function createPavilionBuilder() {
  return { positions: [], normals: [], uvs: [], indices: [] };
}

function finishPavilionMesh(builder) {
  return {
    positions: new Float32Array(builder.positions),
    normals: new Float32Array(builder.normals),
    uvs: new Float32Array(builder.uvs),
    indices: new Uint16Array(builder.indices),
  };
}

function pushPavilionQuad(builder, corners, normal, uv = [0, 0, 1, 0, 1, 1, 0, 1]) {
  const base = builder.positions.length / 3;
  corners.forEach((corner) => {
    builder.positions.push(...corner);
    builder.normals.push(...normal);
  });
  builder.uvs.push(...uv);
  builder.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

// 기본 Cube를 modelMatrix로 변환해 하나의 Mesh에 합친다(draw call 절약).
function appendPavilionCube(builder, cube, modelMatrix) {
  const offset = builder.positions.length / 3;
  for (let i = 0; i < cube.positions.length; i += 3) {
    builder.positions.push(...transformPoint(modelMatrix, [
      cube.positions[i], cube.positions[i + 1], cube.positions[i + 2],
    ]));
    builder.normals.push(...normalize(transformDirection(modelMatrix, [
      cube.normals[i], cube.normals[i + 1], cube.normals[i + 2],
    ])));
  }
  builder.uvs.push(...cube.uvs);
  cube.indices.forEach((index) => builder.indices.push(offset + index));
}

// start→end 를 잇는 가로 막대. local Z 축을 선분 방향으로 맞춘다.
function appendPavilionBar(builder, cube, start, end, y, halfWidth, halfHeight) {
  const dx = end[0] - start[0];
  const dz = end[1] - start[1];
  const length = Math.hypot(dx, dz);
  if (length < 1e-4) return;
  appendPavilionCube(builder, cube, multiplyAll(
    translation((start[0] + end[0]) * 0.5, y, (start[1] + end[1]) * 0.5),
    rotationY(Math.atan2(dx, dz)),
    scaling(halfWidth, halfHeight, length * 0.5 + 0.03)
  ));
}

function openRing(coordinates) {
  const ring = coordinates.map(([x, z]) => [x, z]);
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] === last[0] && first[1] === last[1]) ring.pop();
  return ring;
}

function ringCentroid(ring) {
  return ring.reduce(
    (sum, [x, z]) => [sum[0] + x / ring.length, sum[1] + z / ring.length],
    [0, 0]
  );
}

// 호수 안에 중심이 있는 포장 polygon = 섬, 그 섬 반경 안에 있는 건물 = 정자.
// bridgePolylines 의 끝점 중 섬 가장자리에 닿는 점을 다리 입구로 기록한다.
function findLakePavilions(data, lakeRing, bridgePolylines) {
  return data.paths
    .filter((feature) => feature.geometryType === 'Polygon' && feature.coordinates[0])
    .map((feature) => {
      const ring = openRing(feature.coordinates[0]);
      const center = ringCentroid(ring);
      if (ring.length < 6 || !isPointInsidePolygon(center, lakeRing)) return null;
      const radius = ring.reduce((sum, [x, z]) =>
        sum + Math.hypot(x - center[0], z - center[1]), 0) / ring.length;

      const building = data.buildings.find((candidate) => {
        if (candidate.geometryType !== 'Polygon') return false;
        const [bx, bz] = ringCentroid(openRing(candidate.coordinates[0]));
        return Math.hypot(bx - center[0], bz - center[1]) < radius * 0.6;
      }) || null;

      const entrances = [];
      bridgePolylines.forEach((points) => {
        [[points[0], points[1]], [points[points.length - 1], points[points.length - 2]]].forEach(([[x, z], inner]) => {
          const distance = Math.hypot(x - center[0], z - center[1]);
          if (Math.abs(distance - radius) < 1.0) {
            // inner: 다리 쪽 이웃 점 → 다리가 섬으로 들어오는 방향을 알 수 있다
            entrances.push({ point: [x, z], inner, angle: Math.atan2(z - center[1], x - center[0]) });
          }
        });
      });

      return { island: feature, building, center, radius, entrances };
    })
    .filter(Boolean);
}

// 섬 상판(포장 원판) + 정자 돌 기단. 둘 다 포장 텍스처를 쓰므로 한 Mesh로 묶는다.
function createIslandTopMeshData(site) {
  const s = PAVILION_SETTINGS;
  const builder = createPavilionBuilder();
  const [cx, cz] = site.center;
  const uvScale = 1 / 3;

  const centerIndex = 0;
  builder.positions.push(cx, s.platformTop, cz);
  builder.normals.push(0, 1, 0);
  builder.uvs.push(cx * uvScale, cz * uvScale);
  for (let i = 0; i <= s.segments; i++) {
    const angle = (i / s.segments) * Math.PI * 2;
    const x = cx + Math.cos(angle) * site.radius;
    const z = cz + Math.sin(angle) * site.radius;
    builder.positions.push(x, s.platformTop, z);
    builder.normals.push(0, 1, 0);
    builder.uvs.push(x * uvScale, z * uvScale);
    if (i > 0) builder.indices.push(centerIndex, i, i + 1);
  }

  if (site.building) {
    const footprint = scalePavilionFootprint(site.building, s.plinthScale);
    const top = s.platformTop + s.plinthHeight;
    appendPrism(builder, footprint, s.platformTop, top, uvScale);
  }
  return finishPavilionMesh(builder);
}

// 섬 옆면: 상판 아래 축대 벽 + 바깥으로 불규칙하게 튀어나온 낮은 돌 단.
function createIslandRockMeshData(site) {
  const s = PAVILION_SETTINGS;
  const builder = createPavilionBuilder();
  const [cx, cz] = site.center;
  const outerRadius = (i) => {
    const k = i % s.segments;
    return site.radius + s.rockWidth * (0.55 + 0.9 * pavilionHash(k));
  };
  const rockHeight = (i) => s.rockTop + 0.1 * (pavilionHash((i % s.segments) + 97) - 0.5);

  for (let i = 0; i < s.segments; i++) {
    const a0 = (i / s.segments) * Math.PI * 2;
    const a1 = ((i + 1) / s.segments) * Math.PI * 2;
    const c0 = [Math.cos(a0), Math.sin(a0)];
    const c1 = [Math.cos(a1), Math.sin(a1)];
    const mid = [(c0[0] + c1[0]) * 0.5, (c0[1] + c1[1]) * 0.5];
    const p = (dir, r, y) => [cx + dir[0] * r, y, cz + dir[1] * r];
    const r = site.radius;
    const o0 = outerRadius(i);
    const o1 = outerRadius(i + 1);
    const h0 = rockHeight(i);
    const h1 = rockHeight(i + 1);

    // 상판 가장자리 축대 벽(바깥 법선)
    pushPavilionQuad(builder,
      [p(c0, r, h0), p(c1, r, h1), p(c1, r, s.platformTop), p(c0, r, s.platformTop)],
      [mid[0], 0, mid[1]],
      [0, 0, 0.5, 0, 0.5, 0.2, 0, 0.2]);
    // 돌 단 윗면
    pushPavilionQuad(builder,
      [p(c0, r, h0), p(c0, o0, h0 - 0.05), p(c1, o1, h1 - 0.05), p(c1, r, h1)],
      normalize([mid[0] * 0.15, 1, mid[1] * 0.15]),
      [0, 0, 0.2, 0, 0.2, 0.5, 0, 0.5]);
    // 돌 단 바깥 벽(물속까지)
    pushPavilionQuad(builder,
      [p(c0, o0, s.bottom), p(c1, o1, s.bottom), p(c1, o1, h1 - 0.05), p(c0, o0, h0 - 0.05)],
      [mid[0], 0, mid[1]],
      [0, 0, 0.5, 0, 0.5, 0.2, 0, 0.2]);
  }
  return finishPavilionMesh(builder);
}

// 다리 입구마다 난간 원에서 비울 각도 구간 [low, high].
// 다리 양쪽 난간 선(다리 중심선에서 ±railOffset)이 난간 원과 처음 만나는 점의 각도로 정한다.
// → 다리 난간이 곧게 들어와 섬 난간의 끝 기둥에서 그대로 이어진다(비스듬히 들어오는 다리도).
// 난간 선이 원과 만나지 않으면 예전처럼 입구 각도 ± asin(반폭 / 반지름).
function islandEntranceGap(site, entrance, railRadius) {
  const s = PAVILION_SETTINGS;
  const [cx, cz] = site.center;
  const fallback = Math.asin(Math.min(0.95, s.bridgeHalfWidth / railRadius));
  const relative = (angle) => {
    let d = angle - entrance.angle;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return d;
  };
  const [ex, ez] = entrance.point;
  const [ix, iz] = entrance.inner;
  const length = Math.hypot(ex - ix, ez - iz) || 1;
  const u = [(ex - ix) / length, (ez - iz) / length];   // 섬 안쪽으로 향하는 다리 방향
  const n = [-u[1], u[0]];
  const hits = [1, -1].map((side) => {
    // P(t) = E + n·(±railOffset) + u·t,  |P(t) − C| = R 의 작은 근 (밖에서 들어올 때 처음 만나는 점)
    const w = [ex + n[0] * side * s.bridgeHalfWidth - cx, ez + n[1] * side * s.bridgeHalfWidth - cz];
    const b = w[0] * u[0] + w[1] * u[1];
    const disc = b * b - (w[0] * w[0] + w[1] * w[1] - railRadius * railRadius);
    if (disc < 0) return null;
    const t = -b - Math.sqrt(disc);
    return relative(Math.atan2(w[1] + u[1] * t, w[0] + u[0] * t));
  });
  if (hits.some((hit) => hit === null)) {
    return [entrance.angle - fallback, entrance.angle + fallback];
  }
  return [entrance.angle + Math.min(...hits), entrance.angle + Math.max(...hits)];
}

// 원형 난간. 다리가 닿는 방향은 다리 폭만큼 비워 통로를 만든다.
// 다리와 같은 수변 데크식 난간(기둥+등갓, 가로대 2줄, 나무 손잡이, 세로살)을 bridge.js 함수로 만든다.
// 반환: { frame, handrail, lantern, roof } 재질별 Mesh 데이터 조각 목록
function createIslandRailMeshData(site) {
  const s = PAVILION_SETTINGS;
  // spill: 등갓 아래 바닥 빛. 안쪽 끝에서 0으로 사라지는 텍스처(bridge.js 'spill')를 써서 섬 가운데 쪽에 경계가 안 생긴다.
  const parts = { ...createBridgeRailParts(), spill: createBridgeBuilder() };
  const [cx, cz] = site.center;
  const railRadius = site.radius - s.railInset;
  const pointAt = (angle) => [cx + Math.cos(angle) * railRadius, cz + Math.sin(angle) * railRadius];
  const tangentAt = (angle) => [-Math.sin(angle), Math.cos(angle)];   // 기둥 면을 원의 접선에 맞춤

  const arcs = [];
  const gaps = site.entrances
    .slice()
    .sort((a, b) => a.angle - b.angle)
    .map((entrance) => islandEntranceGap(site, entrance, railRadius));
  if (gaps.length === 0) {
    arcs.push([0, Math.PI * 2, true]);
  } else {
    gaps.forEach(([, high], index) => {
      const nextLow = index + 1 < gaps.length ? gaps[index + 1][0] : gaps[0][0] + Math.PI * 2;
      if (nextLow - high > 0.05) arcs.push([high, nextLow, false]);
    });
  }
  // 입구 양옆 끝 기둥: 다리 난간 끝 기둥을 멀리서도(snapRadius) 이 자리로 끌어와 난간을 잇는다.
  const entranceEnds = arcs.filter(([, , closed]) => !closed)
    .flatMap(([start, end]) => [pointAt(start), pointAt(end)]);

  arcs.forEach(([start, end, closed]) => {
    const arcLength = (end - start) * railRadius;
    const spans = Math.max(1, Math.ceil(arcLength / BRIDGE_SETTINGS.postSpacing));
    const angles = [];
    for (let i = 0; i <= spans; i++) {
      if (closed && i === spans) break;
      angles.push(start + (end - start) * (i / spans));
    }
    const posts = angles.map(pointAt);
    angles.forEach((angle, i) => appendBridgePost(parts, posts[i], s.platformTop, tangentAt(angle)));
    const count = closed ? posts.length : posts.length - 1;
    for (let i = 0; i < count; i++) {
      appendBridgeRailSpan(parts, posts[i], posts[(i + 1) % posts.length], s.platformTop, s.platformTop);
    }
    // 발밑 조명: 다리와 같이 기둥 2개마다, 섬 중심 쪽을 향해 (입구 양옆 끝 기둥은 뺌)
    angles.forEach((angle, i) => {
      const isArcEnd = !closed && (i === 0 || i === angles.length - 1);
      if (isArcEnd || i % BRIDGE_SETTINGS.footEvery !== 1) return;
      appendBridgeFootLight(parts, posts[i], [-Math.cos(angle), -Math.sin(angle)], tangentAt(angle), s.platformTop);
    });
    // 등갓 빛 웅덩이: 난간에서 섬 안쪽으로 다리와 같은 폭, 바깥은 섬 가장자리 바로 안쪽까지
    const ringAt = (radius) => angles.map((angle) => [cx + Math.cos(angle) * radius, cz + Math.sin(angle) * radius]);
    const poolWidth = BRIDGE_SETTINGS.poolOuter - BRIDGE_SETTINGS.poolInner;
    appendBridgeGlowStrip(parts.spill, ringAt(railRadius - poolWidth + s.railInset), ringAt(site.radius - 0.03),
      angles.map(() => s.platformTop), closed);
  });
  // 다리 난간 끝 기둥이 이 기둥들 옆에 또 서지 않도록 위치를 site 에 남겨 둔다 (map.js → createBridgeMeshData fixedPosts)
  // 입구 양옆 끝 기둥은 snapRadius 를 주어 다리 난간 끝이 조금 떨어져 있어도 이 기둥으로 이어지게 한다.
  const isEntranceEnd = (p) => entranceEnds.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-6);
  site.railPosts = parts.posts.map(({ p, y }) => (isEntranceEnd(p) ? { p, y, snapRadius: 1.6 } : { p, y }));
  return finishBridgeParts(parts);
}

function scalePavilionFootprint(building, scale) {
  const ring = openRing(building.coordinates[0]);
  const center = ringCentroid(ring);
  return ring.map(([x, z]) => [
    center[0] + (x - center[0]) * scale,
    center[1] + (z - center[1]) * scale,
  ]);
}

function outwardEdgeNormal(a, b, center) {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const length = Math.hypot(dx, dz);
  let nx = dz / length;
  let nz = -dx / length;
  const mx = (a[0] + b[0]) * 0.5 - center[0];
  const mz = (a[1] + b[1]) * 0.5 - center[1];
  if (nx * mx + nz * mz < 0) { nx = -nx; nz = -nz; }
  return [nx, nz, length];
}

// footprint 를 bottom~top 으로 세운 각기둥(윗면 포함).
function appendPrism(builder, footprint, bottom, top, uvScale) {
  const topBase = builder.positions.length / 3;
  footprint.forEach(([x, z]) => {
    builder.positions.push(x, top, z);
    builder.normals.push(0, 1, 0);
    builder.uvs.push(x * uvScale, z * uvScale);
  });
  triangulatePolygon(footprint).forEach((index) => builder.indices.push(topBase + index));

  // 면적 부호로 바깥 법선을 정해 오목(ㄱ자) 외곽에서도 옆면 조명이 맞도록 함
  const sign = polygonSignedArea(footprint) >= 0 ? 1 : -1;
  footprint.forEach((a, i) => {
    const b = footprint[(i + 1) % footprint.length];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length < 1e-6) return;
    const nx = sign * (b[1] - a[1]) / length;
    const nz = sign * -(b[0] - a[0]) / length;
    pushPavilionQuad(builder,
      [[a[0], bottom, a[1]], [b[0], bottom, b[1]], [b[0], top, b[1]], [a[0], top, a[1]]],
      [nx, 0, nz],
      [0, 0, length * uvScale, 0, length * uvScale, (top - bottom) * uvScale, 0, (top - bottom) * uvScale]);
  });
}

// 정자 본체: 붉은 벽, 문살 판, 기둥, 단청 띠, 지붕을 재질별 Mesh로 만든다.
function createPavilionMeshData(site) {
  const s = PAVILION_SETTINGS;
  const footprint = openRing(site.building.coordinates[0]);
  const center = ringCentroid(footprint);
  const baseY = s.platformTop + s.plinthHeight;
  const wallTop = baseY + s.wallHeight;
  const cube = createCube();

  const walls = createPavilionBuilder();
  const doors = createPavilionBuilder();
  const timber = createPavilionBuilder();
  const beams = createPavilionBuilder();

  footprint.forEach((a, i) => {
    const b = footprint[(i + 1) % footprint.length];
    const [nx, nz, length] = outwardEdgeNormal(a, b, center);
    const dir = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
    pushPavilionQuad(walls,
      [[a[0], baseY, a[1]], [b[0], baseY, b[1]], [b[0], wallTop, b[1]], [a[0], wallTop, a[1]]],
      [nx, 0, nz]);

    // 벽면마다 문 2짝: 벽보다 조금 바깥에 밝은 창호지 판을 두고, 문살은 얇은 막대로 표현.
    const gap = 0.24;
    const doorWidth = (length - gap * 3) / 2;
    const doorBottom = baseY + 0.22;
    const doorTop = wallTop - 0.42;
    const out = 0.03;
    for (let d = 0; d < 2; d++) {
      const t0 = gap + d * (doorWidth + gap);
      const t1 = t0 + doorWidth;
      const at = (t, y, extra = 0) => [
        a[0] + dir[0] * t + nx * (out + extra), y, a[1] + dir[1] * t + nz * (out + extra),
      ];
      pushPavilionQuad(doors,
        [at(t0, doorBottom), at(t1, doorBottom), at(t1, doorTop), at(t0, doorTop)],
        [nx, 0, nz]);
      // 세로 문살 2개 + 가로 문살 2개
      [1 / 3, 2 / 3].forEach((f) => {
        const t = t0 + doorWidth * f;
        const p = at(t, 0, 0.02);
        appendPavilionCube(timber, cube, multiplyAll(
          translation(p[0], (doorBottom + doorTop) * 0.5, p[2]),
          rotationY(Math.atan2(dir[0], dir[1])),
          scaling(0.025, (doorTop - doorBottom) * 0.5, 0.02)
        ));
      });
      [0.35, 0.68].forEach((f) => {
        const y = doorBottom + (doorTop - doorBottom) * f;
        const p0 = at(t0, 0, 0.02);
        const p1 = at(t1, 0, 0.02);
        appendPavilionBar(timber, cube, [p0[0], p0[2]], [p1[0], p1[2]], y, 0.02, 0.025);
      });
    }

    // 벽 윗부분을 두르는 단청(녹청색) 띠
    const beamOut = 0.06;
    appendPavilionBar(beams, cube,
      [a[0] + nx * beamOut, a[1] + nz * beamOut],
      [b[0] + nx * beamOut, b[1] + nz * beamOut],
      wallTop - 0.16, 0.1, 0.16);
  });

  // 모서리 기둥
  footprint.forEach(([x, z]) => {
    appendPavilionCube(timber, cube, multiply(
      translation(x, (baseY + wallTop) * 0.5, z),
      scaling(0.17, s.wallHeight * 0.5, 0.17)
    ));
  });

  return {
    walls: finishPavilionMesh(walls),
    doors: finishPavilionMesh(doors),
    timber: finishPavilionMesh(timber),
    beams: finishPavilionMesh(beams),
    roof: createPavilionRoofMeshData(footprint, center, wallTop),
  };
}

// 모임지붕: 처마 → 중간 → 꼭대기 세 단의 고리를 이어, 모서리(추녀)를 들어 올린다.
// 고리마다 꼭짓점과 변 중점을 두어 변 가운데가 처지고 끝이 들린 곡선처럼 보이게 한다.
function createPavilionRoofMeshData(footprint, center, wallTop) {
  const builder = createPavilionBuilder();
  const cube = createCube();
  const makeRing = (scale, y, cornerLift) => {
    const ring = [];
    footprint.forEach((a, i) => {
      const b = footprint[(i + 1) % footprint.length];
      const mid = [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5];
      [[a, cornerLift], [mid, 0]].forEach(([p, lift]) => {
        ring.push([
          center[0] + (p[0] - center[0]) * scale,
          y + lift,
          center[1] + (p[1] - center[1]) * scale,
        ]);
      });
    });
    return ring;
  };
  const rings = [
    makeRing(1.75, wallTop + 0.05, 0.32),
    makeRing(1.2, wallTop + 0.62, 0.12),
    makeRing(0.32, wallTop + 1.5, 0.0),
  ];
  const apex = [center[0], wallTop + 1.62, center[1]];

  for (let r = 0; r < rings.length - 1; r++) {
    const lower = rings[r];
    const upper = rings[r + 1];
    for (let i = 0; i < lower.length; i++) {
      const j = (i + 1) % lower.length;
      const p0 = lower[i];
      const p1 = lower[j];
      const p2 = upper[j];
      const p3 = upper[i];
      let normal = normalize(cross(
        [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]],
        [p3[0] - p0[0], p3[1] - p0[1], p3[2] - p0[2]]
      ));
      if (normal[1] < 0) normal = normal.map((v) => -v);
      pushPavilionQuad(builder, [p0, p1, p2, p3], normal);
    }
  }
  const top = rings[rings.length - 1];
  for (let i = 0; i < top.length; i++) {
    const p0 = top[i];
    const p1 = top[(i + 1) % top.length];
    let normal = normalize(cross(
      [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]],
      [apex[0] - p0[0], apex[1] - p0[1], apex[2] - p0[2]]
    ));
    if (normal[1] < 0) normal = normal.map((v) => -v);
    const base = builder.positions.length / 3;
    builder.positions.push(...p0, ...p1, ...apex);
    for (let k = 0; k < 3; k++) builder.normals.push(...normal);
    builder.uvs.push(0, 0, 1, 0, 0.5, 1);
    builder.indices.push(base, base + 1, base + 2);
  }

  // 윗면만 들고, 아랫선은 벽 상단과 겹치게 내려 지붕이 떠 보이지 않게 한다.
  // 윗면과 밑면 사이는 아래의 처마 앞면으로 막아 하나의 지붕으로 연결한다.
  const eave = rings[0];
  const underY = wallTop - 0.07;
  const underside = eave.map(([x, , z]) => [x, underY, z]);
  const underBase = builder.positions.length / 3;
  underside.forEach(([x, y, z]) => {
    builder.positions.push(x, y, z);
    builder.normals.push(0, -1, 0);
    builder.uvs.push(0, 0);
  });
  triangulatePolygon(eave.map(([x, , z]) => [x, z]))
    .forEach((index) => builder.indices.push(underBase + index));

  // 처마 테두리까지 막아 윗면과 밑면 사이로 하늘이 비치지 않게 한다.
  eave.forEach((top0, index) => {
    const next = (index + 1) % eave.length;
    const top1 = eave[next];
    const bottom0 = underside[index];
    const bottom1 = underside[next];
    const normal = normalize(cross(
      [top1[0] - top0[0], top1[1] - top0[1], top1[2] - top0[2]],
      [bottom0[0] - top0[0], bottom0[1] - top0[1], bottom0[2] - top0[2]]
    ));
    pushPavilionQuad(builder, [top0, top1, bottom1, bottom0], normal);
  });

  // 꼭대기 절병통(장식)
  appendPavilionCube(builder, cube, multiply(
    translation(apex[0], apex[1] + 0.2, apex[2]),
    scaling(0.16, 0.22, 0.16)
  ));
  return finishPavilionMesh(builder);
}

function initLakePavilions(renderer, data, lakeRing, bridgePolylines) {
  return findLakePavilions(data, lakeRing, bridgePolylines).map((site) => {
    const surfaceData=createIslandTopMeshData(site);
    const result = {
      site,
      top: renderer.createMesh(surfaceData),
      surfaceData,
      rock: renderer.createMesh(createIslandRockMeshData(site)),
      rails: uploadBridgeParts(renderer, createIslandRailMeshData(site)),
      pavilion: null,
    };
    if (site.building) {
      const parts = createPavilionMeshData(site);
      result.pavilion = Object.fromEntries(
        Object.entries(parts).map(([key, meshData]) => [key, renderer.createMesh(meshData)])
      );
    }
    return result;
  });
}

function drawLakePavilions(renderer, pavilions, textures) {
  const model = identity();
  pavilions.forEach((item) => {
    renderer.drawMesh(item.top, model, {
      baseColor: [0.86, 0.84, 0.8],
      texture: textures.path,
      ambient: 0.9,
      diffuse: 0.85,
      specular: 0.08,
      shininess: 8,
    });
    renderer.drawMesh(item.rock, model, {
      baseColor: [0.5, 0.49, 0.46],
      specular: 0.06,
      shininess: 8,
    });
    drawBridgeParts(renderer, item.rails);   // 다리 난간과 같은 재질

    if (!item.pavilion) return;
    renderer.drawMesh(item.pavilion.walls, model, {
      baseColor: [0.6, 0.15, 0.11], specular: 0.1, shininess: 12,
    });
    renderer.drawMesh(item.pavilion.doors, model, {
      baseColor: [0.9, 0.86, 0.74], specular: 0.05,
    });
    renderer.drawMesh(item.pavilion.timber, model, {
      baseColor: [0.38, 0.12, 0.08], specular: 0.12, shininess: 14,
    });
    renderer.drawMesh(item.pavilion.beams, model, {
      baseColor: [0.2, 0.42, 0.36], specular: 0.12, shininess: 14,
    });
    renderer.drawMesh(item.pavilion.roof, model, {
      baseColor: [0.15, 0.17, 0.17], ambient: 0.8, diffuse: 0.78, specular: 0.28, shininess: 24,
    });
  });
}

window.initLakePavilions = initLakePavilions;
window.drawLakePavilions = drawLakePavilions;
