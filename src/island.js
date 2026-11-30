'use strict';

// ============================================================================
// 맵 두께(땅 단면) (담당: C)
// 계약: initIsland(renderer) → island
//       drawIsland(renderer, island, map)        ← map.bounds 사용
//       getIslandExtent(bounds) → { centerX, centerZ, halfWidth, halfDepth, rimDepth }
//
// 맵 윗면(직사각형 잔디)은 A의 map.js 가 그리고, 이 파일은 그 아래 두께만 그립니다.
// 직사각형 맵 모양 그대로 아래로 내린 직육면체(판)입니다.
//
//   ┌──────────────────────────┐  ← A 의 지면 (y = topY)
//   │▒▒ 잔디 뿌리 ▒▒▒▒▒▒▒▒▒▒▒▒▒│
//   │░░ 흙 ░░░░░░░░░░░░░░░░░░░░│  ← 옆면 4개: 위에서부터 흙 지층 (경계가 물결치듯 자연스럽게)
//   │▓▓ 바위 ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓│
//   └──────────────────────────┘  ← 바닥면 (아래를 향한 면)
//
// 옆면 텍스처 좌표: u = 벽을 따라간 거리 / 반복 간격, v = 1 − (윗면에서 내려간 깊이 / 두께)
// → 어느 벽이든 같은 깊이에 같은 지층이 오고, 모서리에서 무늬가 이어집니다.
// ============================================================================

const ISLAND = Object.freeze({
  topY: -0.08,          // A 의 지면 높이와 같음
  thicknessRatio: 0.09, // 두께 = 짧은 변 × 0.09 (280 → 약 25)
  textureRepeat: 64,    // 옆면 텍스처 한 장이 덮는 벽 길이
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
    [0.06, [86, 120, 52], 0.015],    // 잔디 뿌리
    [0.30, [104, 76, 50], 0.04],     // 겉흙
    [0.55, [134, 100, 66], 0.05],    // 밝은 흙
    [0.78, [118, 104, 88], 0.04],    // 자갈 섞인 흙
    [1.01, [92, 88, 86], 0],         // 바위
  ];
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
        if (depth < end + wave) break;
        k++;
      }
      // 작은 얼룩: 4px 블록마다 명도를 조금씩 흔듦
      const grain = 0.9 + islandHash(Math.floor(x / 4), Math.floor(y / 3) + k * 17) * 0.2;
      const i = (y * width + x) * 4;
      layers[k][1].forEach((c, ch) => { image.data[i + ch] = Math.min(255, Math.round(c * grain)); });
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

function createSlabMeshData(bounds, thickness) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const top = ISLAND.topY;
  const bottom = top - thickness;
  const { minX, maxX, minZ, maxZ } = bounds;
  const repeat = ISLAND.textureRepeat;
  // 텍스처 맨 위·맨 아래 줄은 반복(REPEAT) 시 반대쪽과 섞일 수 있어 살짝 안쪽까지만 사용
  const vTop = 0.99;
  const vBottom = 0.01;

  function addQuad(corners, normal, cornerUvs) {
    const base = positions.length / 3;
    corners.forEach((p, k) => {
      positions.push(...p);
      normals.push(...normal);
      uvs.push(...cornerUvs[k]);
    });
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  // 옆면 4개. u 는 둘레를 따라 누적한 거리라 모서리에서 무늬가 이어짐
  const walls = [
    // [시작점, 끝점, 바깥 법선]  — 위에서 보면 시계 반대 방향으로 한 바퀴
    [[minX, maxZ], [maxX, maxZ], [0, 0, 1]],    // 남쪽 (+z)
    [[maxX, maxZ], [maxX, minZ], [1, 0, 0]],    // 동쪽 (+x)
    [[maxX, minZ], [minX, minZ], [0, 0, -1]],   // 북쪽 (-z)
    [[minX, minZ], [minX, maxZ], [-1, 0, 0]],   // 서쪽 (-x)
  ];
  let along = 0;
  walls.forEach(([[x0, z0], [x1, z1], normal]) => {
    const length = Math.hypot(x1 - x0, z1 - z0);
    const u0 = along / repeat;
    const u1 = (along + length) / repeat;
    addQuad(
      [[x0, top, z0], [x1, top, z1], [x1, bottom, z1], [x0, bottom, z0]],
      normal,
      [[u0, vTop], [u1, vTop], [u1, vBottom], [u0, vBottom]]
    );
    along += length;
  });

  // 바닥면: 바위 줄(맨 아래)만 쓰고 u 는 x 로 반복
  addQuad(
    [[minX, bottom, minZ], [maxX, bottom, minZ], [maxX, bottom, maxZ], [minX, bottom, maxZ]],
    [0, -1, 0],
    [[minX / repeat, vBottom], [maxX / repeat, vBottom], [maxX / repeat, vBottom + 0.05], [minX / repeat, vBottom + 0.05]]
  );

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint16Array(indices),
  };
}

function initIsland(renderer) {
  return {
    mesh: null,
    boundsKey: '',
    texture: renderer.createCanvasTexture(createSoilCanvas(), { repeat: true }),
  };
}

// 지도 JSON 이 로드되면 bounds 가 바뀌므로, bounds 가 달라졌을 때만 메시를 다시 만듭니다.
function drawIsland(renderer, island, map) {
  const bounds = map.bounds;
  const key = [bounds.minX, bounds.maxX, bounds.minZ, bounds.maxZ].join(',');
  if (key !== island.boundsKey) {
    island.mesh = renderer.createMesh(createSlabMeshData(bounds, getIslandExtent(bounds).rimDepth));
    island.boundsKey = key;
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
