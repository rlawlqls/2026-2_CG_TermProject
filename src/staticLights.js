'use strict';

// ---- 움직이지 않는 빛의 지도 (C) ----------------------------------------------------
// 가로등(38개)·다리와 정자 등갓(641개)처럼 움직이지 않는 빛을 "카메라 가까운 몇 개"로 고르지 않고
// 모두, 거리와 상관없이 같은 방식으로 그리기 위한 공통 모듈.
//
// 원리 (수면 반사):
//   수면 점 P 에서 보이는 반사 = P 에서 반사 방향 R 로 쏜 광선이 처음 닿는 것.
//   같은 종류의 등은 거의 같은 높이 h 에 있으므로, 광선이 높이 h 에 닿는 수평 위치
//     Q = P.xz + (R.xz / R.y)·(h − P.y)
//   에 등이 있으면 등이 비치고 없으면 하늘이 비친다.
//   → 높이 h 의 수평면에 등마다 작은 빛 점을 그린 "발광 지도"를 시작할 때 한 번 만들어 두면
//     셰이더는 Q 에서 한 번 읽기만 하면 된다.
//   · 등 개수와 상관없이 비용이 같다 (셰이더 배열 크기 제한이 없음) → 모든 등이 늘 비친다.
//   · 등을 고르지 않으므로 카메라를 움직여도 반사가 생겼다 사라지지 않는다.
//   · 멀리 있는 수면은 화면에서 작아 GPU 가 미리 평균 낸 작은 mipmap 을 읽는다
//     → 멀리서는 흐려지기만 하고(해상도만 낮아짐) 평균 밝기는 같다.
// 상판 마스크: 광선이 상판 높이에서 상판 위를 지나면 그 앞에서 상판에 막힌 것 → 등·하늘 대신 다리 밑면이 비친다.
//
// 지도 값은 등 세기 1 기준으로 굽고, 밤낮은 셰이더 uniform(lampEmissive)으로만 조절한다.

// 점들을 덮는 사각형 + 격자. 반환 { minX, minZ, sizeX, sizeZ, size, scaleX, scaleZ, rect }
//   rect: 셰이더용 [최소 x, 최소 z, 1/폭, 1/깊이] → uv = (xz − rect.xy)·rect.zw
function createStaticLightGrid(points, size, pad) {
  const minX = Math.min(...points.map((p) => p[0])) - pad;
  const minZ = Math.min(...points.map((p) => p[1])) - pad;
  const sizeX = Math.max(...points.map((p) => p[0])) + pad - minX;
  const sizeZ = Math.max(...points.map((p) => p[1])) + pad - minZ;
  return {
    minX, minZ, sizeX, sizeZ, size,
    scaleX: size / sizeX, scaleZ: size / sizeZ,
    rect: [minX, minZ, 1 / sizeX, 1 / sizeZ],
  };
}

// 발광 지도: 점 (x, z) 마다 가운데 진한 빛 점(가우스 σ = core) + 옅은 번짐(σ = halo, 세기 haloStrength).
// 겹치면 더하고 1 에서 자른 8비트 밝기 배열을 돌려준다.
function paintStaticLightEmitters(grid, points, core, halo, haloStrength) {
  const { size: N, minX, minZ, scaleX, scaleZ } = grid;
  const light = new Float32Array(N * N);
  const reach = Math.max(core, halo) * 2.5;   // 이 밖은 거의 0
  points.forEach(([lx, lz]) => {
    const i0 = Math.max(0, Math.floor((lx - reach - minX) * scaleX));
    const i1 = Math.min(N - 1, Math.floor((lx + reach - minX) * scaleX));
    const j0 = Math.max(0, Math.floor((lz - reach - minZ) * scaleZ));
    const j1 = Math.min(N - 1, Math.floor((lz + reach - minZ) * scaleZ));
    for (let j = j0; j <= j1; j++) {
      const dz = minZ + (j + 0.5) / scaleZ - lz;
      for (let i = i0; i <= i1; i++) {
        const dx = minX + (i + 0.5) / scaleX - lx;
        const r2 = dx * dx + dz * dz;
        light[j * N + i] += Math.exp(-r2 / (core * core)) + haloStrength * Math.exp(-r2 / (halo * halo));
      }
    }
  });
  const pixels = new Uint8Array(N * N);
  for (let k = 0; k < N * N; k++) pixels[k] = Math.round(255 * Math.min(1, light[k]));
  return pixels;
}

// 삼각형 하나를 격자에 칠한다: 칸 중심이 삼각형 안이면 그 자리 높이를 적는다.
// 칸 중심 P = A + u(B − A) + v(C − A) 의 (u, v) 를 풀어 u ≥ 0, v ≥ 0, u + v ≤ 1 이면 안쪽 (무게중심 좌표).
function rasterizeStaticLightTriangle(grid, heights, t, o) {
  const { size, minX, minZ, scaleX, scaleZ } = grid;
  const [ax, ay, az, bx, by, bz, cx, cy, cz] = t.subarray(o, o + 9);
  const det = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
  if (Math.abs(det) < 1e-9) return;
  const cell = (value, min, scale) => Math.floor((value - min) * scale);
  const i0 = Math.max(0, cell(Math.min(ax, bx, cx), minX, scaleX));
  const i1 = Math.min(size - 1, cell(Math.max(ax, bx, cx), minX, scaleX));
  const j0 = Math.max(0, cell(Math.min(az, bz, cz), minZ, scaleZ));
  const j1 = Math.min(size - 1, cell(Math.max(az, bz, cz), minZ, scaleZ));
  for (let j = j0; j <= j1; j++) {
    const z = minZ + (j + 0.5) / scaleZ;
    for (let i = i0; i <= i1; i++) {
      const x = minX + (i + 0.5) / scaleX;
      const u = ((x - ax) * (cz - az) - (cx - ax) * (z - az)) / det;
      const v = ((bx - ax) * (z - az) - (x - ax) * (bz - az)) / det;
      if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
      const y = ay + u * (by - ay) + v * (cy - ay);
      const k = j * size + i;
      if (y > heights[k]) heights[k] = y;
    }
  }
}

// 면 마스크: 삼각형 목록([x, y, z] × 3 반복)이 덮는 칸은 255
function paintStaticLightFootprint(grid, triangleLists) {
  const N = grid.size;
  const heights = new Float32Array(N * N).fill(-Infinity);
  triangleLists.forEach((t) => {
    if (t) for (let o = 0; o < t.length; o += 9) rasterizeStaticLightTriangle(grid, heights, t, o);
  });
  const mask = new Uint8Array(N * N);
  for (let k = 0; k < N * N; k++) mask[k] = heights[k] > -Infinity ? 255 : 0;
  return mask;
}

// 8비트 밝기 배열 → LUMINANCE 텍스처. mipmap 이면 멀리서 평균 낸 작은 단계를 읽는다.
// 배열은 텍스처 (0, 0) 이 (minX, minZ) 이므로 뒤집지 않는다 (renderer 가 켜 둔 FLIP_Y 를 잠시 끔).
function uploadStaticLightTexture(gl, pixels, size, mipmap) {
  const flipY = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, size, size, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, pixels);
  if (mipmap) gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mipmap ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flipY);
  return texture;
}

// 다리·정자 등갓 (설정은 BRIDGE_SETTINGS). 반환 { lampMap, deckMask, rect, lampHeight } 또는 null
//   등갓(세기 배율 1)만 넣는다: 발밑 조명은 상판 위·난간 안쪽이라 물에 비치지 않는다.
//   등갓 높이는 다리 대부분(상판 높이)의 값 하나로 둔다. (물가 경사로의 낮은 등갓 몇 개는 위치가 조금 어긋남)
//   상판 마스크는 등갓 지도와 같은 격자라 셰이더가 같은 uv 로 읽는다.
function createBridgeLanternWaterMaps(gl, map) {
  if (!map.bridge || typeof getBridgeLightGroups !== 'function') return null;
  const s = BRIDGE_SETTINGS;
  const groups = getBridgeLightGroups(map);
  const lanterns = [];
  groups.forEach((group) => {
    const l = group.lights || [];
    for (let i = 0; i < l.length; i += 4) if (l[i + 3] > 0.99) lanterns.push([l[i], l[i + 2]]);
  });
  if (lanterns.length === 0) return null;
  const grid = createStaticLightGrid(lanterns, s.waterMapSize, 2);
  return {
    lampMap: uploadStaticLightTexture(gl,
      paintStaticLightEmitters(grid, lanterns, s.lampReflectCore, s.lampReflectHalo, s.lampReflectHaloStrength),
      grid.size, true),
    deckMask: uploadStaticLightTexture(gl,
      paintStaticLightFootprint(grid, groups.map((group) => group.deckFootprint)), grid.size, false),
    rect: grid.rect,
    lampHeight: s.deckTop + s.postHeight + s.lanternHeight * 0.5,
  };
}

// 가로등 (설정은 WATER_SETTINGS). 반환 { lampMap, rect } 또는 null
function createStreetLampWaterMap(gl, map) {
  const s = WATER_SETTINGS;
  const lamps = (map.lamps || []).map(([x, z]) => [x, z]);
  if (lamps.length === 0) return null;
  const grid = createStaticLightGrid(lamps, s.lampMapSize, 4);
  return {
    lampMap: uploadStaticLightTexture(gl,
      paintStaticLightEmitters(grid, lamps, s.lampReflectCore, s.lampReflectHalo, s.lampReflectHaloStrength),
      grid.size, true),
    rect: grid.rect,
  };
}

// 수면이 쓰는 지도 전부. 지도 로딩이 끝난 뒤 처음 그릴 때 한 번 부른다 (drawWater).
function createStaticLightWaterMaps(gl, map) {
  return {
    bridge: createBridgeLanternWaterMaps(gl, map),
    street: createStreetLampWaterMap(gl, map),
  };
}

window.createStaticLightWaterMaps = createStaticLightWaterMaps;
