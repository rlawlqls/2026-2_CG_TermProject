'use strict';

// ============================================================================
// 덕진호수 연잎·연꽃
// - 이미지 텍스처 대신 저폴리 메시로 연잎의 갈라진 홈, 잎맥, 분홍 꽃잎을 만든다.
// - 군집은 결정적 난수로 배치해 새로고침해도 같은 위치를 유지한다.
// ============================================================================

const LOTUS_WATER_Y = 0.13;

function lotusRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function lotusPointInPolygon([x, z], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i];
    const [xj, zj] = ring[j];
    const crosses = (zi > z) !== (zj > z)
      && x < (xj - xi) * (z - zi) / ((zj - zi) || 1e-9) + xi;
    if (crosses) inside = !inside;
  }
  return inside;
}

function lotusDistanceToSegment(point, a, b) {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const lengthSquared = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1,
    ((point[0] - a[0]) * dx + (point[1] - a[1]) * dz) / lengthSquared));
  return Math.hypot(point[0] - a[0] - dx * t, point[1] - a[1] - dz * t);
}

function lotusDistanceToRing(point, ring) {
  return Math.min(...ring.map((a, index) =>
    lotusDistanceToSegment(point, a, ring[(index + 1) % ring.length])));
}

function createLotusLeafMeshData(segments = 26) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const notchHalfAngle = 0.3;
  const halfThickness = 0.035;
  const boundary = [];
  for (let i = 0; i <= segments; i++) {
    const angle = notchHalfAngle + (Math.PI * 2 - notchHalfAngle * 2) * i / segments;
    const radius = 1 + Math.sin(angle * 5 + 0.7) * 0.025;
    boundary.push([Math.cos(angle) * radius, Math.sin(angle) * radius]);
  }

  // 윗면과 아랫면을 따로 만들고 가장자리를 옆면으로 이어 종이처럼 보이지 않게 한다.
  positions.push(0, halfThickness, 0);
  normals.push(0, 1, 0);
  uvs.push(0.5, 0.5);
  boundary.forEach(([x, z]) => {
    positions.push(x, halfThickness, z);
    normals.push(0, 1, 0);
    uvs.push(x * 0.5 + 0.5, z * 0.5 + 0.5);
  });
  for (let i = 0; i < boundary.length - 1; i++) indices.push(0, i + 2, i + 1);

  const bottomCenter = positions.length / 3;
  positions.push(0, -halfThickness, 0);
  normals.push(0, -1, 0);
  uvs.push(0.5, 0.5);
  const bottomStart = positions.length / 3;
  boundary.forEach(([x, z]) => {
    positions.push(x, -halfThickness, z);
    normals.push(0, -1, 0);
    uvs.push(x * 0.5 + 0.5, z * 0.5 + 0.5);
  });
  for (let i = 0; i < boundary.length - 1; i++) {
    indices.push(bottomCenter, bottomStart + i, bottomStart + i + 1);
  }

  const outline = [[0, 0], ...boundary];
  outline.forEach((a, index) => {
    const b = outline[(index + 1) % outline.length];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = Math.hypot(dx, dz) || 1;
    const normal = [dz / length, 0, -dx / length];
    const base = positions.length / 3;
    positions.push(
      a[0], halfThickness, a[1],
      b[0], halfThickness, b[1],
      b[0], -halfThickness, b[1],
      a[0], -halfThickness, a[1]
    );
    for (let i = 0; i < 4; i++) normals.push(...normal);
    uvs.push(0, 1, 1, 1, 1, 0, 0, 0);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  });
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint16Array(indices),
  };
}

function createLotusVeinMeshData() {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const angles = [0.72, 1.65, 2.58, 3.52, 4.46, 5.38];
  angles.forEach((angle) => {
    const length = 0.76;
    const width = 0.014;
    const px = -Math.sin(angle) * width;
    const pz = Math.cos(angle) * width;
    const ex = Math.cos(angle) * length;
    const ez = Math.sin(angle) * length;
    const base = positions.length / 3;
    positions.push(px, 0.042, pz, -px, 0.042, -pz, ex - px, 0.042, ez - pz, ex + px, 0.042, ez + pz);
    for (let i = 0; i < 4; i++) normals.push(0, 1, 0);
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  });
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint16Array(indices),
  };
}

function createLotusBuilder() {
  return { positions: [], normals: [], uvs: [], indices: [] };
}

function appendLotusMesh(builder, mesh, model) {
  const offset = builder.positions.length / 3;
  for (let i = 0; i < mesh.positions.length; i += 3) {
    builder.positions.push(...transformPoint(model, [mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2]]));
    builder.normals.push(...normalize(transformDirection(model, [mesh.normals[i], mesh.normals[i + 1], mesh.normals[i + 2]])));
  }
  builder.uvs.push(...mesh.uvs);
  mesh.indices.forEach((index) => builder.indices.push(offset + index));
}

function finishLotusMesh(builder) {
  return {
    positions: new Float32Array(builder.positions),
    normals: new Float32Array(builder.normals),
    uvs: new Float32Array(builder.uvs),
    indices: new Uint16Array(builder.indices),
  };
}

function createLotusFlowerMeshes() {
  const sphere = createSphere(5, 8);
  const outer = createLotusBuilder();
  const inner = createLotusBuilder();
  const center = createLotusBuilder();
  for (let i = 0; i < 9; i++) {
    const angle = i * Math.PI * 2 / 9;
    appendLotusMesh(outer, sphere, multiplyAll(
      rotationY(angle),
      translation(0, 0.18, 0.32),
      rotationX(-0.34),
      scaling(0.27, 0.075, 0.52)
    ));
  }
  for (let i = 0; i < 7; i++) {
    const angle = i * Math.PI * 2 / 7 + 0.28;
    appendLotusMesh(inner, sphere, multiplyAll(
      rotationY(angle),
      translation(0, 0.27, 0.16),
      rotationX(-0.58),
      scaling(0.2, 0.085, 0.38)
    ));
  }
  appendLotusMesh(center, sphere, multiply(translation(0, 0.34, 0), scaling(0.13, 0.1, 0.13)));
  return { outer: finishLotusMesh(outer), inner: finishLotusMesh(inner), center: finishLotusMesh(center) };
}

function createLotusPlacements(lakeRing, data) {
  const random = lotusRandom(20261204);
  const focusRandom = lotusRandom(20261205);
  const heightRandom = lotusRandom(20261206);
  const minX = Math.min(...lakeRing.map((point) => point[0]));
  const maxX = Math.max(...lakeRing.map((point) => point[0]));
  const minZ = Math.min(...lakeRing.map((point) => point[1]));
  const maxZ = Math.max(...lakeRing.map((point) => point[1]));
  const pathLines = data.paths.flatMap((feature) =>
    feature.geometryType === 'Polygon' ? feature.coordinates : [feature.coordinates]);
  const buildingPoints = data.buildings.flatMap((feature) =>
    feature.geometryType === 'Polygon' ? feature.coordinates[0] : []);
  const isSafe = (point, margin = 3.2) => {
    if (!lotusPointInPolygon(point, lakeRing) || lotusDistanceToRing(point, lakeRing) < margin) return false;
    if (pathLines.some((line) => line.some((a, index) => index + 1 < line.length
      && lotusDistanceToSegment(point, a, line[index + 1]) < 4.2))) return false;
    return !buildingPoints.some((buildingPoint) => Math.hypot(point[0] - buildingPoint[0], point[1] - buildingPoint[1]) < 7);
  };

  const clusters = [];
  for (let attempt = 0; attempt < 1800 && clusters.length < 11; attempt++) {
    const point = [minX + random() * (maxX - minX), minZ + random() * (maxZ - minZ)];
    if (!isSafe(point, 8)) continue;
    if (clusters.some((other) => Math.hypot(point[0] - other[0], point[1] - other[1]) < 16)) continue;
    clusters.push(point);
  }
  for (let attempt = 0; attempt < 2400 && clusters.length < 13; attempt++) {
    const point = [minX + random() * (maxX - minX), minZ + random() * (maxZ - minZ)];
    if (!isSafe(point, 17)) continue;
    if (clusters.some((other) => Math.hypot(point[0] - other[0], point[1] - other[1]) < 25)) continue;
    clusters.push(point);
  }
  const hugeClusterEnd = clusters.length;
  const focusTarget = [
    minX + (maxX - minX) * 0.5,
    minZ + (maxZ - minZ) * 0.62,
  ];
  let focusCenter = null;
  let focusScore = Infinity;
  for (let attempt = 0; attempt < 900; attempt++) {
    const point = [
      focusTarget[0] + (focusRandom() - 0.5) * (maxX - minX) * 0.38,
      focusTarget[1] + (focusRandom() - 0.5) * (maxZ - minZ) * 0.32,
    ];
    if (!isSafe(point, 12)) continue;
    if (clusters.some((other) => Math.hypot(point[0] - other[0], point[1] - other[1]) < 15)) continue;
    const score = Math.hypot(point[0] - focusTarget[0], point[1] - focusTarget[1]);
    if (score < focusScore) {
      focusCenter = point;
      focusScore = score;
    }
  }
  const focusClusterIndex = clusters.length;
  if (focusCenter) clusters.push(focusCenter);

  const leaves = [];
  const flowers = [];
  clusters.forEach((center, clusterIndex) => {
    const isFocusCluster = clusterIndex === focusClusterIndex;
    const isHugeCluster = clusterIndex >= 11 && clusterIndex < hugeClusterEnd;
    const isLargeCluster = !isHugeCluster && !isFocusCluster && clusterIndex % 3 === 0;
    const count = isFocusCluster
      ? 30 + Math.floor(random() * 6)
      : isHugeCluster
      ? 30 + Math.floor(random() * 7)
      : isLargeCluster
        ? 11 + Math.floor(random() * 4)
        : 5 + Math.floor(random() * 4);
    const spread = isFocusCluster ? 9 : isHugeCluster ? 16 : isLargeCluster ? 9.5 : 7.5;
    for (let i = 0; i < count; i++) {
      const angle = random() * Math.PI * 2;
      const distance = Math.sqrt(random()) * spread;
      const point = [center[0] + Math.cos(angle) * distance, center[1] + Math.sin(angle) * distance];
      if (!isSafe(point)) continue;
      const heightRoll = heightRandom();
      const stemHeight = heightRoll < 0.2
        ? 0
        : 0.04 + Math.pow(heightRandom(), 1.15) * 0.66;
      const tiltRange = 0.045 + Math.min(stemHeight / 0.7, 1) * 0.08;
      const leaf = {
        x: point[0], z: point[1],
        size: (1 + random()) * (isHugeCluster ? 1.35 : isFocusCluster ? 1.12 : isLargeCluster ? 1.06 : 1),
        stemHeight,
        rotation: random() * Math.PI * 2,
        tiltX: (random() - 0.5) * tiltRange,
        tiltZ: (random() - 0.5) * tiltRange,
        phase: random() * Math.PI * 2,
        color: Math.floor(random() * 3),
      };
      leaves.push(leaf);
      const flowerChance = isHugeCluster ? 0.12 : isFocusCluster ? 0.14 : isLargeCluster ? 0.16 : 0.26;
      if ((i === 1 && clusterIndex % 2 === 0) || random() < flowerChance) {
        const flowerX = point[0] + (random() - 0.5) * 0.8;
        const flowerZ = point[1] + (random() - 0.5) * 0.8;
        const flowerHeightRoll = random();
        const isFloating = flowerHeightRoll < 0.25;
        flowers.push({
          x: flowerX,
          z: flowerZ,
          height: isFloating ? 0.03 : 0.95 + ((flowerHeightRoll - 0.25) / 0.75) * 0.3,
          isFloating,
          size: 0.82 + random() * 0.4,
          rotation: random() * Math.PI * 2,
          phase: leaf.phase,
        });
      }
    }
  });
  flowers.forEach((flower, index) => {
    flower.variant = index % 3 === 1 ? 'white' : 'pink';
  });
  return { leaves, flowers };
}

function initLotus(renderer, lakeRing, data) {
  const placements = createLotusPlacements(lakeRing, data);
  const flower = createLotusFlowerMeshes();
  return {
    ...placements,
    meshes: {
      leaf: renderer.createMesh(createLotusLeafMeshData()),
      veins: renderer.createMesh(createLotusVeinMeshData()),
      stem: renderer.createMesh(createCylinder(8)),
      outerPetals: renderer.createMesh(flower.outer),
      innerPetals: renderer.createMesh(flower.inner),
      center: renderer.createMesh(flower.center),
    },
  };
}

function drawLotus(renderer, lotus, time) {
  if (!lotus) return;
  const leafColors = [[0.12, 0.38, 0.12], [0.22, 0.52, 0.14], [0.1, 0.32, 0.18]];
  lotus.leaves.forEach((leaf) => {
    const waterY = LOTUS_WATER_Y + Math.sin(time * 0.72 + leaf.phase) * 0.014;
    const y = waterY + leaf.stemHeight;
    if (leaf.stemHeight > 0) {
      renderer.drawMesh(lotus.meshes.stem,
        multiply(
          translation(leaf.x, waterY + leaf.stemHeight * 0.5, leaf.z),
          scaling(0.062, leaf.stemHeight * 0.5, 0.062)
        ),
        { baseColor: [0.1, 0.32, 0.11], ambient: 0.8, diffuse: 0.72, specular: 0.04, shininess: 5 });
    }
    const model = multiplyAll(
      translation(leaf.x, y, leaf.z),
      rotationY(leaf.rotation),
      rotationX(leaf.tiltX),
      rotationZ(leaf.tiltZ),
      scaling(leaf.size, 1, leaf.size)
    );
    renderer.drawMesh(lotus.meshes.leaf, model, {
      baseColor: leafColors[leaf.color], ambient: 0.82, diffuse: 0.78, specular: 0.08, shininess: 7,
    });
    renderer.drawMesh(lotus.meshes.veins, model, {
      baseColor: [0.07, 0.25, 0.08], ambient: 0.8, diffuse: 0.7, specular: 0.03, shininess: 4,
    });
  });

  lotus.flowers.forEach((flower) => {
    const baseY = LOTUS_WATER_Y + Math.sin(time * 0.72 + flower.phase) * 0.014;
    if (!flower.isFloating) {
      renderer.drawMesh(lotus.meshes.stem,
        multiply(translation(flower.x, baseY + flower.height * 0.5, flower.z), scaling(0.052, flower.height * 0.5, 0.052)),
        { baseColor: [0.12, 0.36, 0.14], ambient: 0.8, diffuse: 0.72, specular: 0.04, shininess: 5 });
    }
    const flowerModel = multiplyAll(
      translation(flower.x, baseY + flower.height, flower.z),
      rotationY(flower.rotation),
      scaling(flower.size)
    );
    const isWhite = flower.variant === 'white';
    renderer.drawMesh(lotus.meshes.outerPetals, flowerModel, {
      baseColor: isWhite ? [0.95, 0.94, 0.88] : [0.95, 0.34, 0.52],
      ambient: 0.88, diffuse: 0.72, specular: 0.18, shininess: 16,
    });
    renderer.drawMesh(lotus.meshes.innerPetals, flowerModel, {
      baseColor: isWhite ? [1.0, 0.99, 0.95] : [1.0, 0.65, 0.73],
      ambient: 0.9, diffuse: 0.7, specular: 0.2, shininess: 18,
    });
    renderer.drawMesh(lotus.meshes.center, flowerModel, {
      baseColor: [1.0, 0.72, 0.12], ambient: 0.9, diffuse: 0.75, specular: 0.12, shininess: 10,
    });
  });
}

window.initLotus = initLotus;
window.drawLotus = drawLotus;
