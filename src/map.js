'use strict';

// ============================================================================
// 덕진공원 지면·호수 (담당: A)
// - assets/map/deokjin-map-local.json의 bounds와 덕진호수 polygon 사용
// - 이번 단계에서는 산책로·건물·나무·가로등을 그리지 않음
// ============================================================================

const DEOKJIN_MAP_DATA_URL = 'assets/map/deokjin-map-local.json';
const INITIAL_MAP_BOUNDS = {
  minX: -204.426,
  maxX: 172.636,
  minZ: -136.851,
  maxZ: 142.956,
};

function polygonSignedArea(points) {
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const [x0, z0] = points[i];
    const [x1, z1] = points[(i + 1) % points.length];
    area += x0 * z1 - x1 * z0;
  }
  return area * 0.5;
}

function pointInTriangle(point, a, b, c) {
  const cross = (p0, p1, p2) =>
    (p1[0] - p0[0]) * (p2[1] - p0[1])
    - (p1[1] - p0[1]) * (p2[0] - p0[0]);
  const ab = cross(a, b, point);
  const bc = cross(b, c, point);
  const ca = cross(c, a, point);
  const hasNegative = ab < -1e-6 || bc < -1e-6 || ca < -1e-6;
  const hasPositive = ab > 1e-6 || bc > 1e-6 || ca > 1e-6;
  return !(hasNegative && hasPositive);
}

// Simple polygon ear clipping. Input is [x, z] without a repeated closing point.
function triangulatePolygon(points) {
  const remaining = points.map((_, index) => index);
  if (polygonSignedArea(points) < 0) remaining.reverse();

  const indices = [];
  let attemptsWithoutClip = 0;
  while (remaining.length > 3) {
    let clipped = false;
    for (let i = 0; i < remaining.length; i++) {
      const previous = remaining[(i + remaining.length - 1) % remaining.length];
      const current = remaining[i];
      const next = remaining[(i + 1) % remaining.length];
      const a = points[previous];
      const b = points[current];
      const c = points[next];
      const turn = (b[0] - a[0]) * (c[1] - b[1])
        - (b[1] - a[1]) * (c[0] - b[0]);
      if (turn <= 1e-6) continue;

      const containsPoint = remaining.some((candidate) =>
        candidate !== previous
        && candidate !== current
        && candidate !== next
        && pointInTriangle(points[candidate], a, b, c));
      if (containsPoint) continue;

      // XZ 평면에서 +Y를 바라보는 CCW가 되도록 순서를 뒤집는다.
      indices.push(previous, next, current);
      remaining.splice(i, 1);
      clipped = true;
      attemptsWithoutClip = 0;
      break;
    }

    if (!clipped && ++attemptsWithoutClip > points.length) {
      throw new Error('덕진호수 외곽선을 삼각형으로 분할하지 못했습니다.');
    }
  }

  indices.push(remaining[0], remaining[2], remaining[1]);
  return indices;
}

function createLakeMeshData(rawRing) {
  const ring = rawRing.map(([x, z]) => [x, z]);
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] === last[0] && first[1] === last[1]) ring.pop();
  if (ring.length < 3) throw new Error('덕진호수 polygon의 정점이 부족합니다.');

  const positions = [];
  const normals = [];
  const uvs = [];
  const minX = Math.min(...ring.map(([x]) => x));
  const maxX = Math.max(...ring.map(([x]) => x));
  const minZ = Math.min(...ring.map(([, z]) => z));
  const maxZ = Math.max(...ring.map(([, z]) => z));

  ring.forEach(([x, z]) => {
    positions.push(x, 0, z);
    normals.push(0, 1, 0);
    uvs.push((x - minX) / (maxX - minX), (z - minZ) / (maxZ - minZ));
  });

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint16Array(triangulatePolygon(ring)),
  };
}

// 산책로 폭은 모두 같게 한다. (C: 사용자 요청)
// 예전에는 OSM highway 종류별로 service 4.0 / pedestrian 3.5 / footway 2.4 / path 2.0 이었는데,
// 공원 안에서는 같은 산책로가 종류만 다르게 태그된 경우가 많아 이어지는 길의 폭이 갑자기 바뀌어 보였다.
// 전체 길이의 약 90%를 차지하는 footway 폭(2.4)으로 통일한다. (가로등은 중심선에서 1.7 떨어져 길 밖에 섬)
const PATH_WIDTH = 2.4;

function getPathWidth() {
  return PATH_WIDTH;
}

function isPointInsidePolygon([x, z], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i];
    const [xj, zj] = ring[j];
    const crosses = ((zi > z) !== (zj > z))
      && x < (xj - xi) * (z - zi) / (zj - zi) + xi;
    if (crosses) inside = !inside;
  }
  return inside;
}

function createTreePlacements(data, lakeRing) {
  const parkRing = data.parkBoundary[0].coordinates[0];
  const center = parkRing.reduce(
    (sum, [x, z]) => [sum[0] + x / parkRing.length, sum[1] + z / parkRing.length],
    [0, 0]
  );
  const buildingPoints = data.buildings.flatMap((feature) => feature.coordinates[0]);
  const pathPoints = data.paths.flatMap((feature) =>
    feature.geometryType === 'Polygon' ? feature.coordinates.flat() : feature.coordinates
  );
  const placements = [];
  const isFarEnoughFrom = (point, points, minimum) => points.every(([x, z]) =>
    Math.hypot(point[0] - x, point[1] - z) >= minimum);
  const addCandidate = ([x, z], inwardRatio) => {
    const point = [
      x + (center[0] - x) * inwardRatio,
      z + (center[1] - z) * inwardRatio,
    ];
    if (!isPointInsidePolygon(point, parkRing)) return;
    if (isPointInsidePolygon(point, lakeRing)) return;
    if (!isFarEnoughFrom(point, buildingPoints, 7.0)) return;
    if (!isFarEnoughFrom(point, pathPoints, 2.8)) return;
    if (!isFarEnoughFrom(point, placements, 7.5)) return;
    placements.push(point);
  };

  // 공원 외곽 두 줄을 서로 다른 간격으로 샘플링한다.
  for (let i = 0; i < parkRing.length - 1; i += 2) addCandidate(parkRing[i], 0.07);
  for (let i = 1; i < parkRing.length - 1; i += 4) addCandidate(parkRing[i], 0.16);
  return placements;
}

function createLampPlacements(data, lakeRing, treePlacements) {
  const parkRing = data.parkBoundary[0].coordinates[0];
  const buildingPoints = data.buildings.flatMap((feature) => feature.coordinates[0]);
  const placements = [];
  const isFarEnoughFrom = (point, points, minimum) => points.every(([x, z]) =>
    Math.hypot(point[0] - x, point[1] - z) >= minimum);
  const tryAdd = (point) => {
    if (!isPointInsidePolygon(point, parkRing)) return;
    if (isPointInsidePolygon(point, lakeRing)) return;
    if (!isFarEnoughFrom(point, buildingPoints, 5.0)) return;
    if (!isFarEnoughFrom(point, treePlacements, 3.5)) return;
    if (!isFarEnoughFrom(point, placements, 20.0)) return;
    placements.push(point);
  };

  data.paths.forEach((feature, featureIndex) => {
    const polylines = feature.geometryType === 'Polygon'
      ? feature.coordinates
      : [feature.coordinates];
    polylines.forEach((points) => {
      let walked = 0;
      for (let i = 0; i < points.length - 1; i++) {
        const [x0, z0] = points[i];
        const [x1, z1] = points[i + 1];
        const dx = x1 - x0;
        const dz = z1 - z0;
        const length = Math.hypot(dx, dz);
        if (length < 1e-5) continue;

        const spacing = 28;
        let nextDistance = spacing - (walked % spacing);
        while (nextDistance < length) {
          const t = nextDistance / length;
          const side = (featureIndex + i + placements.length) % 2 === 0 ? 1 : -1;
          const offset = 1.7 * side;
          tryAdd([
            x0 + dx * t - dz / length * offset,
            z0 + dz * t + dx / length * offset,
          ]);
          nextDistance += spacing;
        }
        walked += length;
      }
    });
  });
  return placements;
}

// OSM의 중심선 좌표를 좌우로 넓혀 폭이 있는 띠 형태 Mesh로 만든다.
// 선분마다 사각형을 만들고, 꺾이는 점·다른 길과 만나는 점에는 길 폭과 같은 원판을 깔아 이음매를 메운다.
//   - 선분 사각형만 쓰면 꺾인 곳 바깥쪽에 쐐기 모양 틈이 생기고, 다른 길에 닿는 끝은 네모나게 잘려
//     상대 길 폭을 다 덮지 못한다. 원판(반지름 = 길 폭의 절반)은 어느 방향으로 꺾여도 틈을 메운다.
//   - 텍스처 좌표를 선분 방향 기준이 아니라 world 좌표(x, z)로 주어, 사각형·원판이 겹치는 곳도
//     같은 위치에 같은 무늬가 나와 이음선이 보이지 않는다.
//   - 막다른 끝(다른 길과 만나지 않는 끝, 섬 가장자리에서 잘린 끝)에는 원판을 깔지 않는다.
// (C: 사용자 요청으로 길 이음매 정리)
const PATH_TEXTURE_SIZE = 3;   // 텍스처 한 장이 덮는 world 크기
const PATH_JOINT_SEGMENTS = 12;

function createPathMeshData(pathFeatures) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const pushVertex = (x, z) => {
    positions.push(x, 0, z);
    normals.push(0, 1, 0);
    uvs.push(x / PATH_TEXTURE_SIZE, z / PATH_TEXTURE_SIZE);
  };

  // 모든 길의 꼭짓점이 몇 번 쓰였는지 센다. OSM 에서 길끼리 만나는 곳은 같은 좌표(node)를 공유한다.
  const pointKey = ([x, z]) => `${x.toFixed(2)},${z.toFixed(2)}`;
  const polylinesOf = (feature) => (feature.geometryType === 'Polygon'
    ? feature.coordinates
    : [feature.coordinates]);
  const useCount = new Map();
  pathFeatures.forEach((feature) => {
    polylinesOf(feature).forEach((points) => {
      points.forEach((p) => useCount.set(pointKey(p), (useCount.get(pointKey(p)) || 0) + 1));
    });
  });

  const addJoint = ([cx, cz], radius) => {
    const center = positions.length / 3;
    pushVertex(cx, cz);
    for (let k = 0; k < PATH_JOINT_SEGMENTS; k++) {
      const a = k / PATH_JOINT_SEGMENTS * Math.PI * 2;
      pushVertex(cx + Math.cos(a) * radius, cz + Math.sin(a) * radius);
      indices.push(center, center + 1 + ((k + 1) % PATH_JOINT_SEGMENTS), center + 1 + k);
    }
  };

  const addSegment = ([x0, z0], [x1, z1], halfWidth) => {
    const dx = x1 - x0;
    const dz = z1 - z0;
    const length = Math.hypot(dx, dz);
    if (length < 1e-5) return;
    const offsetX = -dz / length * halfWidth;
    const offsetZ = dx / length * halfWidth;
    const base = positions.length / 3;
    pushVertex(x0 + offsetX, z0 + offsetZ);
    pushVertex(x0 - offsetX, z0 - offsetZ);
    pushVertex(x1 - offsetX, z1 - offsetZ);
    pushVertex(x1 + offsetX, z1 + offsetZ);
    indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
  };

  // 공유 좌표 없이 다른 길 옆에서 끝나는 길(지도 데이터상 살짝 떨어진 T자 교차) 이어 주기용:
  // 끝점에서 가장 가까운 "다른 길" 위의 점
  const allPolylines = pathFeatures.flatMap((feature) =>
    polylinesOf(feature).map((points) => ({ points, halfWidth: getPathWidth(feature) * 0.5 })));
  const nearestOnOtherPaths = (p, own) => {
    let best = null;
    allPolylines.forEach((line) => {
      if (line.points === own) return;
      for (let j = 0; j < line.points.length - 1; j++) {
        const [ax, az] = line.points[j];
        const [bx, bz] = line.points[j + 1];
        const dx = bx - ax;
        const dz = bz - az;
        const t = Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - az) * dz) / (dx * dx + dz * dz || 1)));
        const q = [ax + dx * t, az + dz * t];
        const distance = Math.hypot(p[0] - q[0], p[1] - q[1]);
        if (!best || distance < best.distance) best = { point: q, distance, halfWidth: line.halfWidth };
      }
    });
    return best;
  };

  allPolylines.forEach(({ points, halfWidth }) => {
    for (let i = 0; i < points.length - 1; i++) addSegment(points[i], points[i + 1], halfWidth);

    points.forEach((p, i) => {
      const isEnd = i === 0 || i === points.length - 1;
      // 이음매 원판: 중간 꼭짓점(꺾이는 곳)과, 다른 길과 공유하는 끝점
      if (!isEnd || useCount.get(pointKey(p)) > 1) {
        addJoint(p, halfWidth);
        return;
      }
      // 공유 좌표는 없지만 다른 길 바로 옆(두 길 폭 안)에서 끝나면 짧은 띠로 그 길까지 잇는다
      const near = nearestOnOtherPaths(p, points);
      if (near && near.distance > 1e-3 && near.distance < halfWidth + near.halfWidth + 0.5) {
        addSegment(p, near.point, halfWidth);
        addJoint(p, halfWidth);
        addJoint(near.point, halfWidth);
      }
    });
  });

  if (!indices.length) throw new Error('산책로 Mesh를 생성할 좌표가 없습니다.');
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint16Array(indices),
  };
}

// 물 위 다리 끝과 육지 산책로가 몇 m 떨어져 있는 OSM 구간을 짧은 상판으로 이어 준다.
// 도서관·정자 입구처럼 별도 대지에 연결된 끝점(protectedEnds)은 건드리지 않는다.
function connectBridgeEndsToLandPaths(bridgePolylines, landPathFeatures, protectedEnds = [], maxDistance = 8) {
  const pointKey = ([x, z]) => `${x.toFixed(3)},${z.toFixed(3)}`;
  const degrees = new Map();
  bridgePolylines.forEach((points) => {
    for (let i = 0; i < points.length - 1; i++) {
      [points[i], points[i + 1]].forEach((point) => {
        const key = pointKey(point);
        degrees.set(key, (degrees.get(key) || 0) + 1);
      });
    }
  });
  const protectedKeys = new Set(protectedEnds.map(pointKey));
  const landLines = landPathFeatures.flatMap((feature) =>
    feature.geometryType === 'Polygon' ? feature.coordinates : [feature.coordinates]
  );

  const nearestLandPoint = (point) => {
    let best = null;
    landLines.forEach((line) => {
      for (let i = 0; i < line.length - 1; i++) {
        const [x0, z0] = line[i];
        const [x1, z1] = line[i + 1];
        const dx = x1 - x0;
        const dz = z1 - z0;
        const lengthSquared = dx * dx + dz * dz;
        const t = lengthSquared > 0
          ? Math.max(0, Math.min(1, ((point[0] - x0) * dx + (point[1] - z0) * dz) / lengthSquared))
          : 0;
        const candidate = [x0 + dx * t, z0 + dz * t];
        const distance = Math.hypot(candidate[0] - point[0], candidate[1] - point[1]);
        if (!best || distance < best.distance) best = { point: candidate, distance };
      }
    });
    return best;
  };

  const connectedEnds = [];
  const polylines = bridgePolylines.map((source) => {
    const points = source.map((point) => [...point]);
    const extendEnd = (index, insert) => {
      const endpoint = points[index];
      const key = pointKey(endpoint);
      if (degrees.get(key) !== 1 || protectedKeys.has(key)) return;
      const nearest = nearestLandPoint(endpoint);
      if (!nearest || nearest.distance <= 0.05 || nearest.distance > maxDistance) return;
      insert(nearest.point);
      connectedEnds.push(nearest.point);
    };
    extendEnd(0, (point) => points.unshift(point));
    extendEnd(points.length - 1, (point) => points.push(point));
    return points;
  });
  return { polylines, connectedEnds };
}

// 선분 중점이 호수 안에 있으면 일반 산책로가 아니라 3D 다리로 처리한다.
function isPathOverWater(feature, lakePolygon) {
  if (feature.geometryType !== 'LineString') return false;
  for (let i = 0; i < feature.coordinates.length - 1; i++) {
    const [x0, z0] = feature.coordinates[i];
    const [x1, z1] = feature.coordinates[i + 1];
    if (isPointInsidePolygon([(x0 + x1) * 0.5, (z0 + z1) * 0.5], lakePolygon)) {
      return true;
    }
  }
  return false;
}

function getBuildingHeight(feature) {
  if (feature.name === '전주시민예술회관') return 6.0;
  if (feature.name === '연화정 도서관') return 4.5;
  if (feature.name === '덕진공원 관리사무소') return 4.0;
  if (feature.name === '연지정') return 3.2;
  if (feature.building === 'roof') return 2.8;
  return 3.5;
}

function getBuildingMaterial(feature) {
  if (feature.name === '연화정 도서관' || feature.name === '연지정') {
    return { baseColor: [0.78, 0.58, 0.36], specular: 0.12, shininess: 12 };
  }
  if (feature.name === '전주시민예술회관') {
    return { baseColor: [0.72, 0.68, 0.61], specular: 0.16, shininess: 16 };
  }
  return { baseColor: [0.82, 0.76, 0.64], specular: 0.1, shininess: 10 };
}

function isRepresentativeHanok(feature) {
  return feature.name === '연화정 도서관' || feature.name === '연지정';
}

function isLibraryGate(feature) {
  return feature.building === 'roof' && feature.geometryType === 'Polygon';
}

function createLibraryGatePlacement(feature) {
  const ring = feature.coordinates[0].slice(0, -1);
  const center = ring.reduce(
    (sum, [x, z]) => [sum[0] + x / ring.length, sum[1] + z / ring.length],
    [0, 0]
  );
  let longestEdge = [1, 0];
  let longestLength = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x0, z0] = ring[i];
    const [x1, z1] = ring[(i + 1) % ring.length];
    const edge = [x1 - x0, z1 - z0];
    const length = Math.hypot(...edge);
    if (length > longestLength) {
      longestLength = length;
      longestEdge = edge;
    }
  }
  // 가장 긴 지붕 변을 문의 가로축(local X)으로 사용한다.
  return {
    x: center[0],
    z: center[1],
    yaw: Math.atan2(-longestEdge[1], longestEdge[0]),
  };
}

// OSM 건물 외곽선을 위로 돌출하여 지붕 상판과 외벽을 만든다.
// 세부 지붕·기둥·창문은 이후 단계에서 대표 건물에만 추가한다.
function createBuildingMeshData(feature) {
  if (feature.geometryType !== 'Polygon' || !feature.coordinates[0]) {
    throw new Error(`지원하지 않는 건물 geometry: ${feature.id}`);
  }

  const ring = feature.coordinates[0].map(([x, z]) => [x, z]);
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] === last[0] && first[1] === last[1]) ring.pop();
  if (ring.length < 3) throw new Error(`건물 polygon 정점 부족: ${feature.id}`);

  const height = getBuildingHeight(feature);
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const minX = Math.min(...ring.map(([x]) => x));
  const maxX = Math.max(...ring.map(([x]) => x));
  const minZ = Math.min(...ring.map(([, z]) => z));
  const maxZ = Math.max(...ring.map(([, z]) => z));

  // 지붕 상판은 건물 polygon 자체를 삼각분할한다.
  ring.forEach(([x, z]) => {
    positions.push(x, height, z);
    normals.push(0, 1, 0);
    uvs.push((x - minX) / (maxX - minX || 1), (z - minZ) / (maxZ - minZ || 1));
  });
  indices.push(...triangulatePolygon(ring));

  const area = polygonSignedArea(ring);
  for (let i = 0; i < ring.length; i++) {
    const [x0, z0] = ring[i];
    const [x1, z1] = ring[(i + 1) % ring.length];
    const dx = x1 - x0;
    const dz = z1 - z0;
    const length = Math.hypot(dx, dz);
    if (length < 1e-5) continue;

    const direction = area >= 0 ? 1 : -1;
    const normalX = direction * dz / length;
    const normalZ = direction * -dx / length;
    const base = positions.length / 3;
    positions.push(
      x0, 0.05, z0,
      x1, 0.05, z1,
      x1, height, z1,
      x0, height, z0
    );
    for (let vertex = 0; vertex < 4; vertex++) normals.push(normalX, 0, normalZ);
    uvs.push(0, 0, length / 4, 0, length / 4, height / 4, 0, height / 4);

    if (area >= 0) {
      indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
    } else {
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint16Array(indices),
  };
}

// 건물 벽보다 살짝 앞에 반복 창문 띠를 배치해 외벽 텍스처와 분리한다.
function createWindowBandMeshData(feature) {
  const ring = feature.coordinates[0].map(([x, z]) => [x, z]);
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] === last[0] && first[1] === last[1]) ring.pop();

  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const area = polygonSignedArea(ring);
  const bottom = 0.8;
  const top = Math.min(getBuildingHeight(feature) - 0.45, 2.45);

  for (let i = 0; i < ring.length; i++) {
    const [x0, z0] = ring[i];
    const [x1, z1] = ring[(i + 1) % ring.length];
    const dx = x1 - x0;
    const dz = z1 - z0;
    const length = Math.hypot(dx, dz);
    if (length < 1.2 || top <= bottom) continue;

    const direction = area >= 0 ? 1 : -1;
    const normalX = direction * dz / length;
    const normalZ = direction * -dx / length;
    const offset = 0.035;
    const base = positions.length / 3;
    positions.push(
      x0 + normalX * offset, bottom, z0 + normalZ * offset,
      x1 + normalX * offset, bottom, z1 + normalZ * offset,
      x1 + normalX * offset, top, z1 + normalZ * offset,
      x0 + normalX * offset, top, z0 + normalZ * offset
    );
    for (let vertex = 0; vertex < 4; vertex++) normals.push(normalX, 0, normalZ);
    uvs.push(0, 0, length / 2.4, 0, length / 2.4, 1, 0, 1);

    if (area >= 0) {
      indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
    } else {
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint16Array(indices),
  };
}

// 대표 한옥의 외곽선을 재사용해 처마가 넓고 가운데가 솟은 낮은 경사 지붕을 만든다.
function createHanokRoofMeshData(feature) {
  const ring = feature.coordinates[0].map(([x, z]) => [x, z]);
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] === last[0] && first[1] === last[1]) ring.pop();
  if (ring.length < 3) throw new Error(`한옥 지붕 polygon 정점 부족: ${feature.id}`);

  const center = ring.reduce(
    (sum, [x, z]) => [sum[0] + x / ring.length, sum[1] + z / ring.length],
    [0, 0]
  );
  const scaleRing = (scale) => ring.map(([x, z]) => [
    center[0] + (x - center[0]) * scale,
    center[1] + (z - center[1]) * scale,
  ]);
  const lowerRing = scaleRing(1.14);
  const upperRing = scaleRing(0.72);
  const lowerY = getBuildingHeight(feature) + 0.08;
  const upperY = lowerY + 1.25;
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i < ring.length; i++) {
    const [x0, z0] = lowerRing[i];
    const [x1, z1] = lowerRing[(i + 1) % ring.length];
    const [tx0, tz0] = upperRing[i];
    const [tx1, tz1] = upperRing[(i + 1) % ring.length];
    const edge = [x1 - x0, 0, z1 - z0];
    const slope = [tx1 - x0, upperY - lowerY, tz1 - z0];
    let normal = cross(edge, slope);
    if (normal[1] < 0) normal = normal.map((value) => -value);
    normal = normalize(normal);
    const base = positions.length / 3;
    positions.push(
      x0, lowerY, z0,
      x1, lowerY, z1,
      tx1, upperY, tz1,
      tx0, upperY, tz0
    );
    for (let vertex = 0; vertex < 4; vertex++) normals.push(...normal);
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  const topBase = positions.length / 3;
  upperRing.forEach(([x, z]) => {
    positions.push(x, upperY, z);
    normals.push(0, 1, 0);
    uvs.push((x - center[0]) / 20 + 0.5, (z - center[1]) / 20 + 0.5);
  });
  triangulatePolygon(upperRing).forEach((index) => indices.push(topBase + index));

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint16Array(indices),
  };
}

function initMap(renderer) {
  const map = {
    bounds: { ...INITIAL_MAP_BOUNDS },
    meshes: {
      ground: renderer.createMesh(createPlane(32)),
      lake: null,
      paths: null,
      buildings: [],
      windows: [],
      hanokRoofs: [],
      gateRoofs: [],
      gateCube: renderer.createMesh(createCube()),
      treeTrunk: renderer.createMesh(createCylinder(10)),
      treeCrown: renderer.createMesh(createSphere(8, 10)),
      bridgeDeck: null,
      bridgeRails: null,
    },
    textures: {
      grass: renderer.createCheckerTexture('#668f43', '#759f4e'),
      path: renderer.createCheckerTexture('#b9aa8b', '#a99b80'),
      wall: renderer.createCheckerTexture('#d2c09f', '#c6b18d'),
      window: renderer.createCheckerTexture('#24364d', '#b89e78'),
    },
    dataLoaded: false,
    loadError: null,
    trees: [],
    lamps: [],
    libraryGates: [],
    pavilions: [],
    library: null,
  };

  renderer.loadTexture('assets/textures/grass-lowpoly.png', { repeat: true })
    .then((texture) => { map.textures.grass = texture; })
    .catch((error) => console.warn(error.message));
  renderer.loadTexture('assets/textures/path-lowpoly.png', { repeat: true })
    .then((texture) => { map.textures.path = texture; })
    .catch((error) => console.warn(error.message));
  renderer.loadTexture('assets/textures/wall-lowpoly.png', { repeat: true })
    .then((texture) => { map.textures.wall = texture; })
    .catch((error) => console.warn(error.message));
  renderer.loadTexture('assets/textures/window-lowpoly.png', { repeat: true })
    .then((texture) => { map.textures.window = texture; })
    .catch((error) => console.warn(error.message));

  fetch(DEOKJIN_MAP_DATA_URL)
    .then((response) => {
      if (!response.ok) throw new Error(`지도 데이터 로딩 실패: HTTP ${response.status}`);
      return response.json();
    })
    .then((data) => {
      const lake = data.water.find((feature) => feature.id === 'relation/6955387')
        || data.water[0];
      if (!lake || lake.geometryType !== 'Polygon') {
        throw new Error('덕진호수 polygon을 지도 데이터에서 찾지 못했습니다.');
      }
      map.bounds = { ...data.metadata.bounds };
      const lakeData = createLakeMeshData(lake.coordinates[0]);
      const surfaceData = createWaterMeshData(lakeData);
      map.water = initWater(renderer, lakeData, surfaceData);
      // 가로등 위치를 먼저 정해 호숫가 자연석이 가로등 기둥과 겹치지 않게 한다.
      map.trees = createTreePlacements(data, lake.coordinates[0]);
      map.lamps = createLampPlacements(data, lake.coordinates[0], map.trees);
      map.shoreline = initShoreline(renderer, lake.coordinates[0], data, surfaceData,
        { avoidPoints: map.lamps });
      // 땅 모양 (C, island.js): 공원 경계를 조금 넓혀 둥글린 섬 모양. 잔디도 이 모양으로 자른다.
      map.islandOutline = createIslandOutline(data.parkBoundary[0].coordinates[0]);
      map.meshes.ground = renderer.createMesh(
        createLandMeshData(map.islandOutline, lake.coordinates[0], map.bounds)
      );
      map.groundUsesWorldCoordinates = true;
      const bridgePaths = data.paths.filter((feature) =>
        isPathOverWater(feature, lake.coordinates[0])
      );
      const rawBridgePolylines = bridgePaths.map((feature) => feature.coordinates);
      // 연화정 도서관: 건물·안마당·출입문을 돌 대지 위에 올리고, 대지 위 다리 구간은 잘라낸다.
      const libraryResult = initLibrary(renderer, data, rawBridgePolylines);
      map.library = libraryResult.library;
      const bridgePolylines = libraryResult.polylines;
      // 호수 안 원형 포장 polygon은 섬 기단으로, 그 위 건물은 정자로 따로 만든다.
      map.pavilions = initLakePavilions(renderer, data, lake.coordinates[0], bridgePolylines);
      const pavilionSites = map.pavilions.map((item) => item.site);
      const skippedPathIds = new Set([
        ...bridgePaths.map((feature) => feature.id),
        ...pavilionSites.map((site) => site.island.id),
      ]);
      const pavilionBuildingIds = new Set(
        pavilionSites.filter((site) => site.building).map((site) => site.building.id)
      );
      if (map.library) pavilionBuildingIds.add(map.library.info.building.id);
      const landPaths = data.paths.filter((feature) => !skippedPathIds.has(feature.id));
      // 섬 밖 도로로 이어지는 산책로는 섬 가장자리에서 끊는다 (C, island.js)
      const clippedLandPaths = clipPathsToOutline(landPaths, map.islandOutline);
      map.meshes.paths = renderer.createMesh(
        createPathMeshData(clippedLandPaths)
      );
      // 섬 가장자리에 닿는 다리 끝은 가로 난간으로 막지 않고 통로로 연다.
      const openBridgeEnds = pavilionSites.flatMap((site) =>
        site.entrances.map((entrance) => entrance.point)
      ).concat(libraryResult.openEnds);
      const connectedBridge = connectBridgeEndsToLandPaths(
        bridgePolylines,
        clippedLandPaths,
        openBridgeEnds
      );
      const bridgeMeshData = createBridgeMeshData(connectedBridge.polylines, {
        openEnds: [...openBridgeEnds, ...connectedBridge.connectedEnds],
        // 육지 산책로와 만나거나 호수 밖에서 끝나는 다리 끝은 막지 않는다.
        landNodes: landPaths.flatMap((feature) =>
          feature.geometryType === 'Polygon' ? feature.coordinates.flat() : feature.coordinates),
        lakeRing: lake.coordinates[0],
      });
      map.meshes.bridgeDeck = renderer.createMesh(bridgeMeshData.deck);
      map.meshes.bridgeRails = renderer.createMesh(bridgeMeshData.rails);
      const regularBuildings = data.buildings
        .filter((feature) => !pavilionBuildingIds.has(feature.id));
      map.meshes.buildings = regularBuildings
        .filter((feature) => feature.geometryType === 'Polygon' && !isLibraryGate(feature))
        .map((feature) => ({
          feature,
          mesh: renderer.createMesh(createBuildingMeshData(feature)),
          material: getBuildingMaterial(feature),
        }));
      map.meshes.windows = regularBuildings
        .filter((feature) => feature.geometryType === 'Polygon' && feature.building !== 'roof')
        .map((feature) => renderer.createMesh(createWindowBandMeshData(feature)));
      map.meshes.hanokRoofs = regularBuildings
        .filter(isRepresentativeHanok)
        .map((feature) => ({
          feature,
          mesh: renderer.createMesh(createHanokRoofMeshData(feature)),
        }));
      const gateFeatures = data.buildings.filter(isLibraryGate);
      map.meshes.gateRoofs = gateFeatures.map((feature) =>
        renderer.createMesh(createHanokRoofMeshData(feature))
      );
      map.libraryGates = gateFeatures.map(createLibraryGatePlacement);
      map.dataLoaded = true;
    })
    .catch((error) => {
      map.loadError = error;
      console.error(error);
    });

  return map;
}

function drawMap(renderer, map) {
  const bounds = map.bounds;
  const centerX = (bounds.minX + bounds.maxX) * 0.5;
  const centerZ = (bounds.minZ + bounds.maxZ) * 0.5;
  const halfWidth = (bounds.maxX - bounds.minX) * 0.5;
  const halfDepth = (bounds.maxZ - bounds.minZ) * 0.5;

  renderer.drawMesh(
    map.meshes.ground,
    map.groundUsesWorldCoordinates ? identity() :
      multiply(translation(centerX, -0.08, centerZ), scaling(halfWidth, 1, halfDepth)),
    { texture: map.textures.grass, specular: 0.04 }
  );

  drawShoreDecorations(renderer, map);

  if (map.meshes.paths) {
    renderer.drawMesh(
      map.meshes.paths,
      translation(0, 0.04, 0),
      {
        baseColor: [0.68, 0.60, 0.47],
        texture: map.textures.path,
        ambient: 0.9,
        diffuse: 0.85,
        specular: 0.08,
        shininess: 8,
      }
    );
  }

  if (map.meshes.bridgeDeck && map.meshes.bridgeRails) {
    drawBridge(renderer, {
      deck: map.meshes.bridgeDeck,
      rails: map.meshes.bridgeRails,
    });
  }

  drawLakePavilions(renderer, map.pavilions, map.textures);
  drawLibrary(renderer, map.library, map.textures);

  map.meshes.buildings.forEach((building) => {
    renderer.drawMesh(
      building.mesh,
      identity(),
      { ...building.material, texture: map.textures.wall }
    );
  });

  map.meshes.windows.forEach((windowMesh) => {
    renderer.drawMesh(
      windowMesh,
      identity(),
      {
        baseColor: [1, 1, 1],
        texture: map.textures.window,
        ambient: 0.72,
        diffuse: 0.62,
        specular: 0.58,
        shininess: 48,
      }
    );
  });

  map.libraryGates.forEach((gate) => {
    // 출입문은 호수 위 도서관 대지 위에 서므로 대지 상판 높이만큼 올린다.
    const root = multiply(translation(gate.x, PAVILION_SETTINGS.platformTop, gate.z), rotationY(gate.yaw));
    const gateModel = (x, y, z, sx, sy, sz) => multiplyAll(
      root,
      translation(x, y, z),
      scaling(sx, sy, sz)
    );
    const timber = {
      baseColor: [0.42, 0.25, 0.11],
      ambient: 0.8,
      diffuse: 0.85,
      specular: 0.12,
      shininess: 14,
    };
    // 가운데 통행 공간을 비우고 양쪽 목재 기둥과 상부 들보만 배치한다.
    [-0.98, 0.98].forEach((x) => {
      renderer.drawMesh(
        map.meshes.gateCube,
        gateModel(x, 1.42, 0, 0.2, 1.42, 0.25),
        timber
      );
    });
    renderer.drawMesh(
      map.meshes.gateCube,
      gateModel(0, 2.68, 0, 1.28, 0.16, 0.28),
      timber
    );
  });

  map.meshes.hanokRoofs.forEach((roof) => {
    renderer.drawMesh(
      roof.mesh,
      identity(),
      {
        baseColor: [0.16, 0.19, 0.18],
        ambient: 0.8,
        diffuse: 0.78,
        specular: 0.28,
        shininess: 24,
      }
    );
  });

  map.meshes.gateRoofs.forEach((roof) => {
    renderer.drawMesh(
      roof,
      translation(0, PAVILION_SETTINGS.platformTop, 0),
      {
        baseColor: [0.13, 0.16, 0.15],
        ambient: 0.82,
        diffuse: 0.76,
        specular: 0.3,
        shininess: 26,
      }
    );
  });

  map.trees.forEach(([x, z], index) => {
    const trunkHeight = 2.6 + (index % 3) * 0.22;
    const crownRadius = 1.55 + (index % 4) * 0.1;
    renderer.drawMesh(
      map.meshes.treeTrunk,
      multiply(translation(x, trunkHeight * 0.5, z), scaling(0.25, trunkHeight * 0.5, 0.25)),
      { baseColor: [0.36, 0.22, 0.12], specular: 0.04 }
    );
    renderer.drawMesh(
      map.meshes.treeCrown,
      multiply(
        translation(x, trunkHeight + crownRadius * 0.72, z),
        scaling(crownRadius, crownRadius * 1.08, crownRadius)
      ),
      {
        baseColor: index % 2 === 0 ? [0.22, 0.52, 0.22] : [0.18, 0.45, 0.2],
        specular: 0.05,
      }
    );
  });

  const lighting = renderer.getLighting();
  const lampGlow = lighting ? lighting.lampEmissive : 0;
  map.lamps.forEach(([x, z]) => {
    // 넓은 받침대와 굵은 기둥으로 멀리서도 가로등 실루엣이 보이게 한다.
    renderer.drawMesh(
      map.meshes.treeTrunk,
      multiply(translation(x, 0.18, z), scaling(0.28, 0.18, 0.28)),
      { baseColor: [0.12, 0.14, 0.14], specular: 0.45, shininess: 32 }
    );
    renderer.drawMesh(
      map.meshes.treeTrunk,
      multiply(translation(x, 2.08, z), scaling(0.14, 1.92, 0.14)),
      { baseColor: [0.18, 0.2, 0.19], specular: 0.4, shininess: 28 }
    );
    // 발광 유리구 위에 넓은 금속 등갓을 얹어 전구가 아닌 공원 가로등으로 보이게 한다.
    renderer.drawMesh(
      map.meshes.treeCrown,
      multiply(translation(x, 4.22, z), scaling(0.34, 0.3, 0.34)),
      {
        baseColor: [1.0, 0.82, 0.48],
        emissive: [lampGlow, lampGlow * 0.72, lampGlow * 0.3],
        specular: 0.5,
        shininess: 36,
      }
    );
    renderer.drawMesh(
      map.meshes.treeCrown,
      multiply(translation(x, 4.5, z), scaling(0.48, 0.12, 0.48)),
      { baseColor: [0.12, 0.14, 0.14], specular: 0.5, shininess: 32 }
    );
  });
}

window.initMap = initMap;
window.drawMap = drawMap;
