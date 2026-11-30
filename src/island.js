'use strict';

// ============================================================================
// 땅 모양(섬 외곽선)과 맵 두께(땅 단면) (담당: C)
// 계약: createIslandOutline(parkRing)                → outline ([x, z] 배열, 닫는 점 없음)
//       createLandMeshData(outline, lakeRing, bounds) → 잔디 윗면 MeshData (호수 자리는 비움)
//       clipPathsToOutline(pathFeatures, outline)    → 섬 밖으로 나간 산책로를 가장자리에서 자른 목록
//       createIslandMask(outline, cellSize)          → (x, z) => 섬 안쪽인지 (눈 입자용)
//       initIsland(renderer) → island
//       drawIsland(renderer, island, map)            ← map.islandOutline (없으면 map.bounds 직사각형)
//       getIslandExtent(bounds) → { centerX, centerZ, halfWidth, halfDepth, rimDepth }
//
// 땅 모양: 직사각형 대신 공원 경계(가장 바깥 산책로를 따라가는 선, map JSON 의 parkBoundary)를
// 바깥으로 조금 넓히고 모서리를 둥글려서, 안내도처럼 공원이 섬 모양으로 떠 있게 합니다.
//   1) 바깥으로 넓히기: 각 꼭짓점을 바깥 법선 방향으로 margin 만큼 밀어냄 (가장 바깥 산책로가 가장자리에 붙지 않게)
//   2) 둥글리기: Chaikin 곡선 — 변마다 1/4, 3/4 지점의 두 점으로 바꾸면 모서리가 깎여 부드러워짐.
//      몇 번 반복하면 꺾인 다각형이 매끈한 곡선에 가까워집니다.
//
// 윗면(잔디)은 A 의 map.js 가 createLandMeshData 로 만들어 그리고, 이 파일은 그 아래 두께를 그립니다.
//
//   ╭──────────────────────────╮  ← 잔디 윗면 (y = topY), 외곽선 모양
//   │▒▒ 잔디 뿌리 ▒▒▒▒▒▒▒▒▒▒▒▒▒│
//   │░░ 어두운 갈색 흙 ░░▓░░░░░│  ← 옆면: 외곽선을 따라 내린 벽 (두께 약 9.5)
//   │▓▓ 연한 갈색 흙 ▓░▓▓▓▓▓▓▓▓│     두 흙층은 경계가 물결치고 서로 조금씩 섞임
//   │·• 자갈 ·•·•·•·•·•·•·•·•··│
//   ╰──────────────────────────╯  ← 바닥면 (아래를 향한 면, 자갈)
//
// 옆면 텍스처 좌표: u = 외곽선을 따라간 거리 / 반복 간격, v = 1 − (윗면에서 내려간 깊이 / 두께)
// → 어느 곳이든 같은 깊이에 같은 지층이 오고, 둘레를 따라 무늬가 이어집니다.
// ============================================================================

const ISLAND = Object.freeze({
  topY: -0.08,          // A 의 지면 높이와 같음
  thicknessRatio: 0.034, // 두께 = 짧은 변 × 0.034 (280 → 약 9.5). 예전 어두운 흙층(약 6)에 잔디 뿌리·자갈만 더한 정도
  textureRepeat: 64,    // 옆면 텍스처 한 장이 덮는 벽 길이
  margin: 8,            // 공원 경계 바깥으로 넓힐 거리 (가장 바깥 산책로 밖 잔디 여백)
  smoothPasses: 3,      // Chaikin 둥글리기 반복 횟수 (64점 → 512점)
});

function islandHash(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function getIslandExtent(bounds) {
  const hw = (bounds.maxX - bounds.minX) / 2;
  const hd = (bounds.maxZ - bounds.minZ) / 2;
  const shortSide = 2 * Math.min(hw, hd);
  return {
    centerX: (bounds.minX + bounds.maxX) / 2,
    centerZ: (bounds.minZ + bounds.maxZ) / 2,
    halfWidth: hw,
    halfDepth: hd,
    rimDepth: shortSide * ISLAND.thicknessRatio,   // 카메라 구도용 (판 두께)
  };
}

// 땅 단면 텍스처 (256 × 64, 위 = 지면 쪽). 지층 경계를 가로 방향 사인파로 흔들어
// 자를 대고 그은 줄이 아니라 자연스러운 흙 층처럼 보이게 합니다.
// 가로 주기가 256px 의 약수인 사인파만 써서 텍스처를 반복해도 이음매가 없습니다.
function createSoilCanvas() {
  const width = 256;
  const height = 64;
  const layers = [   // [이 층이 끝나는 깊이 비율, 색, 경계 흔들림 진폭(비율)]
    [0.12, [86, 120, 52], 0.02],     // 잔디 뿌리
    [0.42, [104, 76, 50], 0.07],     // 어두운 갈색 흙
    [0.76, [140, 104, 68], 0.05],    // 연한 갈색 흙
    [1.01, [120, 108, 94], 0],       // 자갈층
  ];
  const DARK_SOIL = 1;
  const GRAVEL = 3;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(width, height);
  for (let x = 0; x < width; x++) {
    const a = (x / width) * Math.PI * 2;
    for (let y = 0; y < height; y++) {
      const depth = y / (height - 1);
      // 층마다 위상이 다른 물결 경계
      let k = 0;
      while (k < layers.length - 1) {
        const [end, , amp] = layers[k];
        const wave = amp * (Math.sin(a * 2 + k * 1.7) * 0.6 + Math.sin(a * 5 + k * 2.9) * 0.4);
        // 어두운 흙 ↔ 연한 흙 경계에는 6×4px 칸마다 무작위로 경계를 위아래로 밀어
        // 두 흙이 덩어리째 서로 파고든 것처럼 섞이게 합니다.
        const mix = k === DARK_SOIL ? (islandHash(Math.floor(x / 6) + 40, Math.floor(y / 4)) - 0.5) * 0.14 : 0;
        if (depth < end + wave + mix) break;
        k++;
      }
      // 작은 얼룩: 4px 블록마다 명도를 조금씩 흔듦
      const grain = 0.9 + islandHash(Math.floor(x / 4), Math.floor(y / 3) + k * 17) * 0.2;
      let color = layers[k][1];
      // 자갈층: 2×2px 칸마다 일부를 밝은 돌·어두운 돌로 바꿔 자갈 알갱이처럼 보이게 함
      if (k === GRAVEL) {
        const pebble = islandHash(Math.floor(x / 2) + 500, Math.floor(y / 2) + 300);
        if (pebble > 0.72) color = [162, 154, 142];
        else if (pebble < 0.14) color = [86, 80, 74];
      }
      const i = (y * width + x) * 4;
      color.forEach((c, ch) => { image.data[i + ch] = Math.min(255, Math.round(c * grain)); });
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

// ---- 외곽선 -------------------------------------------------------------------
// 닫는 점(첫 점과 같은 마지막 점)을 뺀 복사본
function islandOpenRing(ring) {
  const points = ring.map(([x, z]) => [x, z]);
  const first = points[0];
  const last = points[points.length - 1];
  if (points.length > 1 && first[0] === last[0] && first[1] === last[1]) points.pop();
  return points;
}

// 신발끈 공식. x-z 평면에서 양수면 반시계 방향(+x 오른쪽, +z 위로 그렸을 때)
function islandRingArea(ring) {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x0, z0] = ring[i];
    const [x1, z1] = ring[(i + 1) % ring.length];
    sum += x0 * z1 - x1 * z0;
  }
  return sum / 2;
}

function islandInsideRing([x, z], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i];
    const [xj, zj] = ring[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

// 1) 바깥으로 넓히기
// 변 a→b 의 바깥 법선: 반시계 다각형이면 오른쪽 법선 (dz, −dx) 가 바깥을 향함 (시계 방향이면 반대).
// 꼭짓점은 양옆 두 변의 법선 평균 방향으로 밀되, 두 변과의 거리가 margin 이 되도록
// 1 / cos(반각) 만큼 더 밉니다 (마이터). 뾰족한 곳에서 너무 멀리 튀지 않게 2배로 제한합니다.
function islandOffsetRing(ring, distance) {
  const sign = islandRingArea(ring) > 0 ? 1 : -1;
  const edgeNormals = ring.map(([x0, z0], i) => {
    const [x1, z1] = ring[(i + 1) % ring.length];
    const length = Math.hypot(x1 - x0, z1 - z0) || 1;
    return [sign * (z1 - z0) / length, -sign * (x1 - x0) / length];
  });
  return ring.map(([x, z], i) => {
    const before = edgeNormals[(i - 1 + ring.length) % ring.length];
    const after = edgeNormals[i];
    let nx = before[0] + after[0];
    let nz = before[1] + after[1];
    const length = Math.hypot(nx, nz) || 1;
    nx /= length;
    nz /= length;
    const cosHalf = Math.max(0.5, nx * after[0] + nz * after[1]);
    return [x + nx * distance / cosHalf, z + nz * distance / cosHalf];
  });
}

// 2) Chaikin 둥글리기: 변 p→q 마다 p 쪽 1/4 지점과 q 쪽 1/4 지점 두 점을 남깁니다.
function islandChaikin(ring) {
  const result = [];
  ring.forEach(([x0, z0], i) => {
    const [x1, z1] = ring[(i + 1) % ring.length];
    result.push([x0 * 0.75 + x1 * 0.25, z0 * 0.75 + z1 * 0.25]);
    result.push([x0 * 0.25 + x1 * 0.75, z0 * 0.25 + z1 * 0.75]);
  });
  return result;
}

function createIslandOutline(parkRing) {
  let outline = islandOffsetRing(islandOpenRing(parkRing), ISLAND.margin);
  for (let i = 0; i < ISLAND.smoothPasses; i++) outline = islandChaikin(outline);
  return outline;
}

// ---- 다각형 채우기 (세로 띠 분할) ---------------------------------------------------
// 모든 꼭짓점의 x 좌표로 세로 띠를 나누면, 띠 하나 안에서는 각 변이 직선 한 개로 지나갑니다.
// 띠 가운데에서 변들을 z 순서로 정렬하면 (1,2번), (3,4번) … 변 사이가 다각형 안쪽입니다(짝홀 규칙).
// 그 구간마다 사다리꼴 하나를 만듭니다. 외곽선과 호수 고리를 함께 넣으면 호수 자리는 자동으로 비고,
// 오목한 모양에서도 바깥을 덮는 삼각형이 생기지 않습니다. (A 의 직사각형 지면 분할과 같은 방식)
function islandFillStrips(rings, y, normalY, uvOf, data) {
  const xs = [...new Set(rings.flatMap((ring) => ring.map((p) => p[0])))].sort((a, b) => a - b);
  const zAt = ([a, b], x) => a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]);
  for (let k = 1; k < xs.length; k++) {
    const left = xs[k - 1];
    const right = xs[k];
    if (right - left < 1e-6) continue;
    const mid = (left + right) / 2;
    const edges = [];
    rings.forEach((ring) => {
      ring.forEach((a, i) => {
        const b = ring[(i + 1) % ring.length];
        if (mid > Math.min(a[0], b[0]) && mid < Math.max(a[0], b[0])) edges.push([a, b]);
      });
    });
    edges.sort((e0, e1) => zAt(e0, mid) - zAt(e1, mid));
    for (let j = 0; j + 1 < edges.length; j += 2) {
      const lo = edges[j];
      const hi = edges[j + 1];
      const corners = [
        [left, zAt(lo, left)], [right, zAt(lo, right)],
        [right, zAt(hi, right)], [left, zAt(hi, left)],
      ];
      const base = data.positions.length / 3;
      corners.forEach(([x, z]) => {
        data.positions.push(x, y, z);
        data.normals.push(0, normalY, 0);
        data.uvs.push(...uvOf(x, z));
      });
      // 윗면은 기존 지면과 같은 감김 순서, 바닥면(아래를 향함)은 반대 순서
      if (normalY > 0) data.indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
      else data.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
}

function islandToMeshData(data) {
  return {
    positions: new Float32Array(data.positions),
    normals: new Float32Array(data.normals),
    uvs: new Float32Array(data.uvs),
    indices: new Uint16Array(data.indices),
  };
}

// 잔디 윗면: 외곽선 안쪽 − 호수. UV 는 기존 직사각형 지면과 같게 (맵 전체에 32번 반복)
function createLandMeshData(outline, lakeRing, bounds) {
  const data = { positions: [], normals: [], uvs: [], indices: [] };
  const width = bounds.maxX - bounds.minX;
  const depth = bounds.maxZ - bounds.minZ;
  islandFillStrips([outline, islandOpenRing(lakeRing)], ISLAND.topY, 1,
    (x, z) => [(x - bounds.minX) / width * 32, (bounds.maxZ - z) / depth * 32], data);
  return islandToMeshData(data);
}

// ---- 산책로 자르기 ---------------------------------------------------------------
// 선분 a→b 가 외곽선과 만나는 점 중 a 에 가장 가까운 점
function islandOutlineCrossing(a, b, outline) {
  let bestT = 1;
  outline.forEach((p, i) => {
    const q = outline[(i + 1) % outline.length];
    const rx = b[0] - a[0];
    const rz = b[1] - a[1];
    const sx = q[0] - p[0];
    const sz = q[1] - p[1];
    const denom = rx * sz - rz * sx;
    if (Math.abs(denom) < 1e-9) return;
    const t = ((p[0] - a[0]) * sz - (p[1] - a[1]) * sx) / denom;
    const u = ((p[0] - a[0]) * rz - (p[1] - a[1]) * rx) / denom;
    if (t >= 0 && t <= bestT && u >= 0 && u <= 1) bestT = t;
  });
  return [a[0] + (b[0] - a[0]) * bestT, a[1] + (b[1] - a[1]) * bestT];
}

// 외곽선 밖으로 나간 산책로(공원 밖 도로로 이어지는 길)는 섬 가장자리에서 끊습니다.
// 전부 안에 있는 산책로는 그대로 두고, 밖으로 나가는 것만 안쪽 구간들(LineString)로 나눕니다.
function clipPathsToOutline(pathFeatures, outline) {
  const result = [];
  pathFeatures.forEach((feature) => {
    const polylines = feature.geometryType === 'Polygon' ? feature.coordinates : [feature.coordinates];
    const allInside = polylines.every((points) => points.every((p) => islandInsideRing(p, outline)));
    if (allInside) {
      result.push(feature);
      return;
    }
    polylines.forEach((points) => {
      let run = [];
      points.forEach((p, i) => {
        const inside = islandInsideRing(p, outline);
        if (i === 0) {
          if (inside) run.push(p);
          return;
        }
        const prev = points[i - 1];
        const prevInside = islandInsideRing(prev, outline);
        if (prevInside && inside) {
          run.push(p);
        } else if (prevInside && !inside) {
          run.push(islandOutlineCrossing(prev, p, outline));   // 가장자리에서 끊음
          if (run.length >= 2) result.push({ ...feature, geometryType: 'LineString', coordinates: run });
          run = [];
        } else if (!prevInside && inside) {
          run = [islandOutlineCrossing(p, prev, outline), p];  // 가장자리에서 다시 시작
        }
      });
      if (run.length >= 2) result.push({ ...feature, geometryType: 'LineString', coordinates: run });
    });
  });
  return result;
}

// ---- 섬 안쪽 판정 (눈 입자 등) ----------------------------------------------------
// 매 프레임 입자 1200개마다 외곽선 504개 변과 비교하면 계산이 많으므로,
// 처음 한 번 섬을 cellSize 크기의 격자로 나눠 "안쪽 칸"을 표시해 두고 칸 번호로 바로 찾습니다.
// 격자 만들기도 줄(z) 단위로: 줄 가운데를 가로지르는 외곽선 교점들의 x 를 정렬하면
// (1,2번), (3,4번) … 교점 사이가 섬 안쪽입니다 (윗면 채우기와 같은 짝홀 규칙).
// 반환: (x, z) → 섬 안쪽이면 true
function createIslandMask(outline, cellSize = 2) {
  const xs = outline.map((p) => p[0]);
  const zs = outline.map((p) => p[1]);
  const minX = Math.min(...xs);
  const minZ = Math.min(...zs);
  const cols = Math.ceil((Math.max(...xs) - minX) / cellSize);
  const rows = Math.ceil((Math.max(...zs) - minZ) / cellSize);
  const cells = new Uint8Array(cols * rows);

  for (let r = 0; r < rows; r++) {
    const z = minZ + (r + 0.5) * cellSize;
    const crossings = [];
    outline.forEach(([x0, z0], i) => {
      const [x1, z1] = outline[(i + 1) % outline.length];
      if ((z0 > z) !== (z1 > z)) crossings.push(x0 + (x1 - x0) * (z - z0) / (z1 - z0));
    });
    crossings.sort((a, b) => a - b);
    for (let j = 0; j + 1 < crossings.length; j += 2) {
      // 칸 가운데가 [교점 j, 교점 j+1] 안에 있는 칸만 표시
      const c0 = Math.max(0, Math.ceil((crossings[j] - minX) / cellSize - 0.5));
      const c1 = Math.min(cols - 1, Math.floor((crossings[j + 1] - minX) / cellSize - 0.5));
      for (let c = c0; c <= c1; c++) cells[r * cols + c] = 1;
    }
  }

  return (x, z) => {
    const c = Math.floor((x - minX) / cellSize);
    const r = Math.floor((z - minZ) / cellSize);
    return c >= 0 && c < cols && r >= 0 && r < rows && cells[r * cols + c] === 1;
  };
}

// ---- 두께 (옆면 + 바닥면) ----------------------------------------------------------
// 외곽선 꼭짓점마다 위·아래 두 점을 두고 띠로 잇습니다. 법선은 꼭짓점의 바깥 방향(양옆 변 평균)이라
// 둥근 외곽선을 따라 빛이 매끄럽게 바뀝니다. 텍스처 이음매를 위해 첫 점을 끝에 한 번 더 넣습니다.
function createSlabMeshData(outline, thickness) {
  const data = { positions: [], normals: [], uvs: [], indices: [] };
  const top = ISLAND.topY;
  const bottom = top - thickness;
  const repeat = ISLAND.textureRepeat;
  // 텍스처 맨 위·맨 아래 줄은 반복(REPEAT) 시 반대쪽과 섞일 수 있어 살짝 안쪽까지만 사용
  const vTop = 0.99;
  const vBottom = 0.01;
  const sign = islandRingArea(outline) > 0 ? 1 : -1;
  const count = outline.length;

  let along = 0;
  for (let i = 0; i <= count; i++) {
    const [x, z] = outline[i % count];
    const [xPrev, zPrev] = outline[(i - 1 + count) % count];
    const [xNext, zNext] = outline[(i + 1) % count];
    if (i > 0) along += Math.hypot(x - xPrev, z - zPrev);
    const n = normalize([sign * (zNext - zPrev), 0, -sign * (xNext - xPrev)]);
    const u = along / repeat;
    data.positions.push(x, top, z, x, bottom, z);
    data.normals.push(...n, ...n);
    data.uvs.push(u, vTop, u, vBottom);
    if (i > 0) {
      const b = i * 2;
      data.indices.push(b - 2, b, b + 1, b - 2, b + 1, b - 1);
    }
  }

  // 바닥면: 바위 줄(맨 아래)만 쓰고 u 는 x 로 반복
  islandFillStrips([outline], bottom, -1, (x) => [x / repeat, vBottom + 0.02], data);
  return islandToMeshData(data);
}

// 지도 JSON 이 로드되기 전에는 bounds 직사각형을 외곽선으로 씁니다.
function islandBoundsOutline(bounds) {
  return [
    [bounds.minX, bounds.maxZ], [bounds.maxX, bounds.maxZ],
    [bounds.maxX, bounds.minZ], [bounds.minX, bounds.minZ],
  ];
}

function initIsland(renderer) {
  return {
    mesh: null,
    source: null,
    texture: renderer.createCanvasTexture(createSoilCanvas(), { repeat: true }),
  };
}

// 외곽선(지도 로딩 후 map.islandOutline)이 바뀌었을 때만 메시를 다시 만듭니다.
function drawIsland(renderer, island, map) {
  const bounds = map.bounds;
  const source = map.islandOutline
    || [bounds.minX, bounds.maxX, bounds.minZ, bounds.maxZ].join(',');
  if (source !== island.source) {
    const outline = map.islandOutline || islandBoundsOutline(bounds);
    island.mesh = renderer.createMesh(createSlabMeshData(outline, getIslandExtent(bounds).rimDepth));
    island.source = source;
  }
  renderer.drawMesh(island.mesh, identity(), {
    texture: island.texture,
    specular: 0.05,
    shininess: 8,
  });
}

window.initIsland = initIsland;
window.drawIsland = drawIsland;
window.getIslandExtent = getIslandExtent;
window.createIslandOutline = createIslandOutline;
window.createLandMeshData = createLandMeshData;
window.clipPathsToOutline = clipPathsToOutline;
window.createIslandMask = createIslandMask;
