'use strict';

// ============================================================================
// 수상 다리 (상판 + 난간 + 하부 구조)
// OSM 수상 경로들을 하나의 그래프로 묶어 처리한다.
//   - 꺾이는 곳: 양쪽 테두리를 miter 로 이어 상판과 난간이 끊김 없이 같은 선을 따라간다.
//   - 세 갈래 이상 교차점: 각 갈래를 조금 잘라내고, 갈래 사이를 상판 다각형과 난간으로 막는다.
//     → 통로는 갈래 방향으로만 열리고, 갈래 사이 구멍은 없다.
//   - 끝점:
//       · 육지 쪽 끝 → 물가선(호수 외곽선)을 landOverlap 만큼 지나 둑 위에서 끝낸다(cutBridgesAtShore).
//         끝에서 땅 높이, 다리 안쪽으로 rampLength 동안 올라간다. 둑 위 구간 아래는 돌 받침(교대)으로 막는다.
//         다리 끝 뒤에 남은 육지 구간은 map.js 가 일반 산책로로 그린다.
//       · 정자 섬·도서관 대지 입구 → 대지 윗면과 같은 높이에서 열어 두고, 상판을 대지 안쪽으로 조금 밀어 넣는다.
//       · 물 위에서 끝나는 진짜 막다른 끝 → 난간으로 막는다.
// 상판은 수면(y=0.02)보다 약 0.9 높게 띄우고, 아래에 장선(stringer)·멍에·말뚝을 둔다.
// 난간 (참고 사진: 수변 데크 산책로 난간)
//   기둥(위에 사각 등갓) + 아래 가로대 + 위 가로대 + 넓적한 나무 손잡이 + 촘촘한 세로살
// 재질별로 Mesh 를 나누고(상판·골조·손잡이·등갓 유리·등갓 지붕),
// 한 Mesh 의 정점이 Uint16 범위를 넘지 않도록 여러 조각(chunk)으로 나눈다.
// ============================================================================

const BRIDGE_SETTINGS = {
  halfWidth: 1.45,       // 상판 반폭
  railOffset: 1.3,       // 난간 중심선 (상판 테두리 바로 안쪽)
  deckTop: 0.92,         // 상판 윗면. 수면(0.02)보다 0.9 높다
  deckThickness: 0.14,
  // 하부 구조
  stringerInset: 0.35,   // 장선 중심이 상판 테두리에서 안쪽으로 들어온 거리
  stringerHalfWidth: 0.07,
  stringerHeight: 0.2,
  capBeamHeight: 0.14,   // 말뚝 머리를 가로로 잇는 멍에
  pileHalf: 0.1,
  pileBottom: -0.6,      // 호수 바닥 쪽으로 박힌 깊이
  pileEvery: 2,          // 난간 기둥 몇 칸마다 말뚝 한 쌍
  // 난간 (높이는 모두 그 자리 상판 윗면 기준)
  postSpacing: 1.7,
  postMergeRadius: 0.6,  // 이 거리 안에 몰린 기둥(갈래 끝·입구)은 하나로 합친다
  postHalf: 0.075,
  postHeight: 1.12,
  bottomRailY: 0.12,
  topRailY: 0.88,
  railHalf: 0.035,
  handrailY: 0.97,       // 손잡이 중심 높이
  handrailHalfWidth: 0.1,
  handrailHalfHeight: 0.035,
  balusterSpacing: 0.2,
  balusterHalf: 0.022,
  // 기둥 위 사각 등갓 (빛은 나중에 lantern Mesh 에 입힌다)
  lanternHalf: 0.11,
  lanternHeight: 0.1,
  lanternRoofHalf: 0.15,
  lanternRoofSlab: 0.035,
  lanternRoofPeak: 0.07,
  // 등갓 빛 (밤에 lighting.lampEmissive 만큼 켜짐 — 가로등과 같이 켜지고 꺼진다)
  lightColor: [1.0, 0.76, 0.42],   // 따뜻한 금빛 (sRGB)
  lanternGlow: 1.0,      // 등갓 유리 발광 세기
  handrailGlow: 0.1,     // 멀리서도 난간이 빛을 받은 듯 보이게 하는 은은한 밝기 (emissive 비율). 가까이는 점광원이 비춤
  frameGlow: 0.03,
  // 점광원: 카메라에서 가까운 등(등갓·발밑 조명) maxPointLights 개가 실제로 주변을 비춘다 (Phong, shaders.js bridgeLighting)
  maxPointLights: 48,    // shaders.js MAX_BRIDGE_LIGHTS 와 같게
  pointIntensity: 1.15,  // 세기 × lampEmissive
  pointRadius: 0.7,      // 이 거리에서 빛이 절반 (작은 등이라 가로등 7.0 보다 훨씬 짧게)
  pointRange: 4.5,       // 이 거리 밖은 0
  // 점광원 고르기 (getBridgeLights): 카메라 뒤쪽 등은 거리를 늘려 보고(behindPenalty), 고른 등 중 끝 순위 쪽은
  // 세기를 서서히 줄여(selectionFade) 목록에서 빠지는 순간 이미 0 이 되게 한다.
  behindPenalty: 2.0,    // 정확히 뒤에 있는 등은 거리 × (1 + 2) 로 본다
  selectionFade: 0.8,    // 기준 거리의 80% 부터 줄이기 시작해 기준 거리(첫 탈락 등)에서 0
  footLightScale: 0.4,   // 발밑 조명 세기 (등갓 = 1)
  // 수면 (water.js)
  //   직접 조명·산란: 등갓 641개 전부를 라이트맵 텍스처에 한 번 구워 둔다 (createBridgeWaterLightMap).
  //     등은 움직이지 않고 이 두 빛은 보는 방향과 무관하므로 매 프레임 계산할 필요가 없다.
  //     굽는 동안 상판이 빛을 가리는지 검사해서, 상판 아래 수면에는 빛이 들어가지 않는다.
  //   반사: 보는 방향에 따라 달라지므로 카메라에서 가까운 등갓 waterLights 개만 셰이더에서 계산하고,
  //     물 위 점 → 등 사이를 상판이 막으면 반사를 지운다 (상판 마스크 텍스처).
  //   발밑 조명은 상판 위·난간 안쪽이라 물까지 빛이 닿지 않으므로 수면 계산에서 모두 뺀다.
  waterLights: 40,           // water.js uBridgeLights 배열 크기와 같게
  waterLightStrength: 0.35,  // 수면을 직접 밝히는 빛 (빨리 감쇠)
  waterLightSpecular: 1.2,   // 물결에 비친 등불 — 좁은 반사만 쓰므로(water.js) 작고 반짝이는 점·줄무늬
  waterLightShininess: 900,  // 작은 광원이라 반사 상이 작게 — 낮으면 수면 전체가 뿌옇게 번짐
  waterScatterStrength: 0.16, // 탁한 얕은 호수에서 물속으로 들어간 빛이 흩어져 수면이 은은하게 밝아지는 정도
  waterScatterRadius: 1.0,   // 등 바로 아래에서 이 수평 거리면 절반
  waterScatterRange: 3.0,    // 이 수평 거리 밖은 0
  waterLightMapSize: 1024,   // 라이트맵 한 변 텍셀 수 (2의 거듭제곱이어야 mipmap 으로 멀리서 흐리게 보임). 약 0.22 unit/텍셀
  deckMaskSize: 2048,        // 굽기 전용 상판 마스크 해상도 (약 0.11 unit/텍셀 — 등이 상판 테두리에서 0.15 안쪽이라 더 촘촘하게)
  // 가산 혼합 빛 판(상판·섬 바닥·발밑)은 점광원이 비추는 가까운 곳에서는 사라지고 먼 곳에서만 보인다 (거리 LOD)
  decalFadeNear: 10,
  decalFadeFar: 18,
  poolStrength: 0.65,    // 상판 위 빛 (난간 쪽이 진하고 가운데로 갈수록 옅게, 다리 전체에 이어짐)
  poolInner: 0.0,        // 빛 웅덩이: 다리 중심선에서 이 거리 ~ poolOuter 까지
  poolOuter: 1.42,
  poolLift: 0.012,       // 상판 위로 띄우는 높이 (z-fighting 방지)
  haloSize: 0.45,        // 등갓 둘레 빛 번짐(halo) 반지름 — 눈·카메라에 생기는 번짐이라 작고 옅게
  haloStrength: 0.45,
  // 발밑 조명: 기둥 몇 개마다 기둥 안쪽 아래에 작은 등 + 상판 위 작은 빛 (참고 사진: 데크 난간 하단 조명)
  footEvery: 2,          // 기둥 2개마다 하나
  footHeight: 0.26,      // 상판 위 등 중심 높이 (아래 가로대 바로 위)
  footHalfAlong: 0.07,   // 등 크기 (반폭)
  footHalfHeight: 0.03,
  footDepth: 0.015,      // 기둥 안쪽 면에서 튀어나온 반두께
  footReach: 1.1,        // 상판 위 빛이 안쪽으로 닿는 거리
  footAlong: 0.85,       // 상판 위 빛의 앞뒤 반길이
  footStrength: 0.75,
  // 물가 경사로 (물가선에서 다리 안쪽으로)
  rampLength: 5.0,
  rampMaxShare: 0.6,     // 짧은 다리는 경사로가 전체 길이의 이 비율까지만
  rampBottomY: 0.06,     // 다리 끝 상판 높이 (산책로 윗면 0.04 바로 위)
  landOverlap: 1.2,      // 물가선을 지나 둑 위로 올라가는 길이
  abutmentBottom: -0.35, // 물가선 돌 받침 앞면이 물속으로 내려가는 깊이
  groundY: -0.1,         // 둑 위 돌 받침 옆면 아래 끝 (잔디 -0.08 바로 아래)
  platformOverlap: 0.4,  // 대지 입구에서 상판을 대지 안쪽으로 밀어 넣는 길이 (둥근 대지와 틈 방지)
  plankRepeat: 4,        // 상판 널 무늬 한 장이 덮는 길이
  miterLimit: 2.4,
};

const BRIDGE_MAX_CHUNK_VERTICES = 60000;

// ---- Mesh 조각 builder -------------------------------------------------------

function createBridgeBuilder() {
  return { chunks: [] };
}

// vertexCount 개를 더 넣을 수 있는 조각. 넘치면 새 조각을 연다.
function bridgeChunk(builder, vertexCount) {
  let chunk = builder.chunks[builder.chunks.length - 1];
  if (!chunk || chunk.positions.length / 3 + vertexCount > BRIDGE_MAX_CHUNK_VERTICES) {
    chunk = { positions: [], normals: [], uvs: [], indices: [] };
    builder.chunks.push(chunk);
  }
  return chunk;
}

function finishBridgeBuilder(builder) {
  return builder.chunks.map((chunk) => ({
    positions: new Float32Array(chunk.positions),
    normals: new Float32Array(chunk.normals),
    uvs: new Float32Array(chunk.uvs),
    indices: new Uint16Array(chunk.indices),
  }));
}

// 난간 재질별 builder 묶음 + 아직 만들지 않은 기둥·칸 목록.
// 정자 섬 난간(pavilion.js)도 같은 모양을 쓰려고 이 함수를 공유한다.
function createBridgeRailParts() {
  return {
    frame: createBridgeBuilder(),
    handrail: createBridgeBuilder(),
    lantern: createBridgeBuilder(),
    roof: createBridgeBuilder(),
    halo: createBridgeBuilder(),   // 등갓 둘레 빛 번짐 (가산 혼합)
    foot: createBridgeBuilder(),   // 발밑 조명이 상판에 만드는 빛 (가산 혼합)
    lights: [],                    // 점광원 위치 [x, y, z, 세기 배율] (등갓 1, 발밑 footLightScale)
    posts: [],
    spans: [],
  };
}

// 모아 둔 난간을 만든 뒤 { 재질 이름: builder } → { 재질 이름: [Mesh 데이터 조각, ...] }
// fixedPosts: [{ p: [x, z], y }, ...] 다른 Mesh 에 이미 있는 기둥 (그 근처 기둥은 새로 세우지 않고 붙인다)
function finishBridgeParts(parts, fixedPosts = []) {
  buildBridgeRails(parts, fixedPosts);
  const result = Object.fromEntries(Object.entries(parts)
    .filter(([name]) => !['posts', 'spans', 'lights'].includes(name))
    .map(([name, builder]) => [name, finishBridgeBuilder(builder)]));
  result.lights = new Float32Array(parts.lights.flat());
  return result;
}

// 볼록 다각형 하나(모든 정점이 같은 법선). points: [[x, y, z], ...]
function pushBridgePolygon(builder, points, normal, uvs) {
  const chunk = bridgeChunk(builder, points.length);
  const base = chunk.positions.length / 3;
  points.forEach((p, i) => {
    chunk.positions.push(p[0], p[1], p[2]);
    chunk.normals.push(normal[0], normal[1], normal[2]);
    chunk.uvs.push(uvs[i][0], uvs[i][1]);
  });
  for (let i = 1; i < points.length - 1; i++) chunk.indices.push(base, base + i, base + i + 1);
}

const bridgeAdd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const bridgeScale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const BRIDGE_QUAD_UV = [[0, 0], [1, 0], [1, 1], [0, 1]];

// 중심 center, 서로 수직인 단위축 axes = [A0, A1, A2] (A0 × A1 = A2), 축별 반길이 half 인 직육면체.
// 면 (+Ak) 의 네 꼭짓점은 나머지 두 축 b, c 를 b × c = +Ak 가 되게 골라 바깥에서 반시계 순서로 둔다.
// skipVertical: 위·아래 면(±A1)을 생략 (가로대에 가려지는 세로살용)
function appendBridgeBox(builder, center, axes, half, skipVertical = false) {
  const a = axes.map((axis, i) => bridgeScale(axis, half[i]));
  for (let k = 0; k < 3; k++) {
    if (skipVertical && k === 1) continue;
    [1, -1].forEach((sign) => {
      const b = a[sign > 0 ? (k + 1) % 3 : (k + 2) % 3];
      const c = a[sign > 0 ? (k + 2) % 3 : (k + 1) % 3];
      const f = bridgeAdd(center, bridgeScale(a[k], sign));
      pushBridgePolygon(builder, [
        bridgeAdd(bridgeAdd(f, bridgeScale(b, -1)), bridgeScale(c, -1)),
        bridgeAdd(bridgeAdd(f, b), bridgeScale(c, -1)),
        bridgeAdd(bridgeAdd(f, b), c),
        bridgeAdd(bridgeAdd(f, bridgeScale(b, -1)), c),
      ], bridgeScale(axes[k], sign), BRIDGE_QUAD_UV);
    });
  }
}

// 수평 방향 (dx, dz) 기준 [옆 s, 위 u, 앞 f]. s × u = f 인 오른손 좌표계.
function bridgeFlatBasis([dx, dz]) {
  return [[dz, 0, -dx], [0, 1, 0], [dx, 0, dz]];
}

// 3D 두 점 p → q 를 잇는 각재 (경사로에서는 기울어진다). 가로 부재 전용(완전히 수직이면 안 됨).
function appendBridgeBeam(builder, p, q, halfWidth, halfHeight, extend = 0.02) {
  const d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
  const length = Math.hypot(d[0], d[1], d[2]);
  if (length < 1e-4) return;
  const f = bridgeScale(d, 1 / length);
  const s = normalize([f[2], 0, -f[0]]);
  const u = cross(f, s);
  appendBridgeBox(builder, bridgeScale(bridgeAdd(p, q), 0.5), [s, u, f],
    [halfWidth, halfHeight, length * 0.5 + extend]);
}

// (x, z) 에 y0 ~ y1 로 세운 사각 기둥. dir 은 기둥 면을 맞출 수평 방향.
function appendBridgeColumn(builder, [x, z], y0, y1, half, dir, skipVertical = false) {
  appendBridgeBox(builder, [x, (y0 + y1) * 0.5, z], bridgeFlatBasis(dir),
    [half, (y1 - y0) * 0.5, half], skipVertical);
}

// 밑변 반폭 half, 높이 peak 인 사각뿔 (등갓 지붕 꼭대기)
function appendBridgePyramid(builder, [x, z], y0, half, peak, dir) {
  const [s, , f] = bridgeFlatBasis(dir);
  const corner = (i, j) => [x + (s[0] * i + f[0] * j) * half, y0, z + (s[2] * i + f[2] * j) * half];
  const ring = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
  const apex = [x, y0 + peak, z];
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length];
    let n = normalize(cross([q[0] - p[0], q[1] - p[1], q[2] - p[2]], [apex[0] - p[0], apex[1] - p[1], apex[2] - p[2]]));
    if (n[1] < 0) n = bridgeScale(n, -1);
    pushBridgePolygon(builder, [p, q, apex], n, [[0, 0], [1, 0], [0.5, 1]]);
  });
}

// ---- 난간 ------------------------------------------------------------------

// 난간은 바로 만들지 않고 기둥·칸을 먼저 모은 뒤(finishBridgeParts 에서) 한꺼번에 만든다.
// 교차점 안쪽 모서리, 다리–정자 입구처럼 서로 다른 갈래의 끝 기둥이 몇십 cm 안에 몰리면
// 등갓이 2~3개 겹쳐 보이므로, 가까운 기둥들을 하나로 합치고 그 기둥에 닿던 칸 끝도 옮긴다.
function appendBridgePost(parts, point, y, dir) {
  parts.posts.push({ p: point, y, dir });
}

// 기둥 사이 한 칸. a, b 는 (x, z) — 반드시 appendBridgePost 로 등록한 기둥 위치여야 합쳐질 때 같이 옮겨진다.
function appendBridgeRailSpan(parts, a, b, ya, yb) {
  parts.spans.push({ a, b, ya, yb });
}

const bridgePostKey = (p, y) => `${bridgeJointKey(p[0], p[1])},${y.toFixed(3)}`;

// 모은 기둥을 묶는다. 묶음의 첫 기둥에서 postMergeRadius 안, 높이 차 0.3 미만이면 같은 묶음
// (첫 기둥 기준이라 짧은 간격의 기둥이 줄줄이 이어 붙지 않는다).
// 묶음 위치 = 평균. 단 fixedPosts(다른 Mesh 에 이미 있는 기둥, 예: 정자 난간 끝) 근처면 그 자리로 붙이고 새로 세우지 않는다.
// 칸 양 끝을 묶음 위치로 옮기고, 같은 묶음 안에서 끝나는(길이 0이 된) 칸은 버린다.
function buildBridgeRails(parts, fixedPosts = []) {
  const s = BRIDGE_SETTINGS;
  const near = (a, ay, b, by) =>
    Math.hypot(a[0] - b[0], a[1] - b[1]) < s.postMergeRadius && Math.abs(ay - by) < 0.3;
  const groups = [];
  const groupOf = new Map();   // 기둥 key → 묶음
  parts.posts.forEach((post) => {
    const key = bridgePostKey(post.p, post.y);
    if (groupOf.has(key)) return;
    let group = groups.find((g) => near(g.seed.p, g.seed.y, post.p, post.y));
    if (!group) {
      group = { seed: post, members: [] };
      groups.push(group);
    }
    group.members.push(post);
    groupOf.set(key, group);
  });
  groups.forEach((group) => {
    const count = group.members.length;
    group.p = [0, 1].map((k) => group.members.reduce((sum, m) => sum + m.p[k], 0) / count);
    group.y = group.members.reduce((sum, m) => sum + m.y, 0) / count;
  });
  // 고정 기둥마다 가장 가까운 묶음 하나만 그 자리로 붙인다.
  // snapRadius 가 있는 고정 기둥(정자 난간이 다리 난간 선과 만나는 점)은 더 멀리서도 끌어온다.
  fixedPosts.forEach((fixed) => {
    const radius = fixed.snapRadius || s.postMergeRadius;
    let best = null;
    let bestDistance = radius;
    groups.forEach((group) => {
      if (group.fixed || Math.abs(group.y - fixed.y) >= 0.3) return;
      const distance = Math.hypot(group.p[0] - fixed.p[0], group.p[1] - fixed.p[1]);
      if (distance < bestDistance) {
        best = group;
        bestDistance = distance;
      }
    });
    if (!best) return;
    best.p = fixed.p;
    best.y = fixed.y;
    best.fixed = true;
  });

  const moved = (p, y) => groupOf.get(bridgePostKey(p, y)) || { p, y };
  parts.spans.forEach((span) => {
    const a = moved(span.a, span.ya);
    const b = moved(span.b, span.yb);
    if (a === b) return;
    appendBridgeRailSpanGeometry(parts, a.p, b.p, a.y, b.y);
  });
  groups.forEach((group) => {
    if (!group.fixed) appendBridgePostGeometry(parts, group.p, group.y, group.seed.dir);
  });
  parts.posts = [];
  parts.spans = [];
}

// 난간 기둥 + 기둥 위 등갓(유리 상자 + 얇은 지붕판 + 사각뿔)
function appendBridgePostGeometry(parts, point, y, dir) {
  const s = BRIDGE_SETTINGS;
  const top = y + s.postHeight;
  const roofY = top + s.lanternHeight;
  appendBridgeColumn(parts.frame, point, y, top, s.postHalf, dir);
  appendBridgeColumn(parts.lantern, point, top, roofY, s.lanternHalf, dir);
  appendBridgeColumn(parts.roof, point, roofY, roofY + s.lanternRoofSlab, s.lanternRoofHalf, dir);
  appendBridgePyramid(parts.roof, point, roofY + s.lanternRoofSlab, s.lanternRoofHalf, s.lanternRoofPeak, dir);
  appendBridgeHalo(parts.halo, [point[0], top + s.lanternHeight * 0.5, point[1]], s.haloSize);
  parts.lights.push([point[0], top + s.lanternHeight * 0.5, point[1], 1]);
}

// 발밑 조명: 난간 기둥 안쪽 면 아래쪽에 작은 등(유리 = lantern 재질이라 밤에 빛남)을 붙이고,
// 상판 위에 등 앞쪽으로 퍼지는 작은 빛 판을 깐다.
// point: 기둥 위치 (x, z), inward: 통로 쪽 수평 단위 방향, along: 난간 방향, y: 그 자리 바닥 높이
function appendBridgeFootLight(parts, point, inward, along, y) {
  const s = BRIDGE_SETTINGS;
  const offset = s.postHalf + s.footDepth;
  appendBridgeBox(parts.lantern,
    [point[0] + inward[0] * offset, y + s.footHeight, point[1] + inward[1] * offset],
    bridgeFlatBasis(inward), [s.footHalfAlong, s.footHalfHeight, s.footDepth]);
  // 점광원은 등 앞쪽 조금 떨어진 곳에 둔다 (기둥 면 바로 위면 기둥 자체만 밝아짐)
  parts.lights.push([point[0] + inward[0] * (offset + 0.12), y + s.footHeight, point[1] + inward[1] * (offset + 0.12),
    s.footLightScale]);
  // u: 0(통로 안쪽 끝) → 1(기둥), v: 0 → 1 (난간 방향). 'foot' 텍스처는 (u=1, v=0.5)에서 가장 밝고 가장자리 0.
  const lift = y + s.poolLift;
  const at = (reach, t) => [
    point[0] + inward[0] * reach + along[0] * t, lift, point[1] + inward[1] * reach + along[1] * t,
  ];
  pushBridgePolygon(parts.foot, [
    at(s.footReach, -s.footAlong), at(0, -s.footAlong), at(0, s.footAlong), at(s.footReach, s.footAlong),
  ], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
}

// 등갓 빛 번짐: 등갓 중심을 지나는 서로 수직인 판 3장(세로 2장 + 가로 1장)에 둥근 빛 텍스처를 붙인다.
// 카메라를 향해 매 프레임 돌리는 대신(정점 셰이더 수정 필요) 판 3장을 겹쳐 어느 방향에서 봐도 둥글게 보이게 한다.
function appendBridgeHalo(builder, [x, y, z], r) {
  const uv = BRIDGE_QUAD_UV;
  pushBridgePolygon(builder, [[x - r, y - r, z], [x + r, y - r, z], [x + r, y + r, z], [x - r, y + r, z]], [0, 0, 1], uv);
  pushBridgePolygon(builder, [[x, y - r, z - r], [x, y - r, z + r], [x, y + r, z + r], [x, y + r, z - r]], [1, 0, 0], uv);
  pushBridgePolygon(builder, [[x - r, y, z - r], [x + r, y, z - r], [x + r, y, z + r], [x - r, y, z + r]], [0, 1, 0], uv);
}

// 기둥 사이 한 칸: 아래·위 가로대, 손잡이, 세로살. a, b 는 (x, z), ya, yb 는 그 자리 상판 높이.
function appendBridgeRailSpanGeometry(parts, a, b, ya, yb) {
  const s = BRIDGE_SETTINGS;
  const at = (p, y, h) => [p[0], y + h, p[1]];
  appendBridgeBeam(parts.frame, at(a, ya, s.bottomRailY), at(b, yb, s.bottomRailY), s.railHalf, s.railHalf);
  appendBridgeBeam(parts.frame, at(a, ya, s.topRailY), at(b, yb, s.topRailY), s.railHalf, s.railHalf);
  appendBridgeBeam(parts.handrail, at(a, ya, s.handrailY), at(b, yb, s.handrailY),
    s.handrailHalfWidth, s.handrailHalfHeight, 0.06);

  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (length < 1e-4) return;
  const dir = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
  const count = Math.max(1, Math.round(length / s.balusterSpacing));
  for (let k = 1; k < count; k++) {
    const t = k / count;
    const y = ya + (yb - ya) * t;
    appendBridgeColumn(parts.frame, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
      y + s.bottomRailY + s.railHalf, y + s.topRailY - s.railHalf, s.balusterHalf, dir, true);
  }
}

// 평평한 직선 난간 (교차점 갈래 사이, 막다른 끝). 길면 postSpacing 이하로 나누고 사이에 기둥을 세운다.
function appendBridgeRailRun(parts, a, b, y) {
  const s = BRIDGE_SETTINGS;
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (length < 1e-4) return;
  const dir = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
  const pieces = Math.max(1, Math.ceil(length / s.postSpacing));
  let previous = a;
  for (let k = 1; k <= pieces; k++) {
    const t = k / pieces;
    const p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    appendBridgeRailSpan(parts, previous, p, y, y);
    if (k < pieces) appendBridgePost(parts, p, y, dir);
    previous = p;
  }
}

// ---- 등갓 빛 웅덩이 ------------------------------------------------------------

// 기둥이 선 점열을 따라 바닥 위에 빛 웅덩이 판을 깐다. (다리 상판, 정자 섬 바닥 공용)
// inner[i], outer[i]: 점 i 의 안쪽·난간 쪽 (x, z), ys[i]: 그 자리 바닥 높이.
// 점 i 마다 앞·뒤 이웃 점과의 중간까지 판 두 장. u: 0(안쪽) → 1(난간 쪽), v: 0(앞 중간) → 0.5(기둥) → 1(뒤 중간).
// 텍스처 알파는 v=0 과 v=1 에서 같은 값이라 이웃 판과 이어 붙어도 경계가 안 보인다 (createBridgeLightCanvas).
// include(i): false 인 점이 끼인 판은 건너뛴다.
function appendBridgeGlowStrip(builder, inner, outer, ys, closed, lift = BRIDGE_SETTINGS.poolLift, include = () => true) {
  const count = inner.length;
  const point = (line, i, y) => [line[i][0], y, line[i][1]];
  const midPoint = (line, i, k, y) => [(line[i][0] + line[k][0]) / 2, y, (line[i][1] + line[k][1]) / 2];
  for (let i = 0; i < count; i++) {
    const prev = i > 0 ? i - 1 : (closed ? count - 1 : -1);
    const next = i < count - 1 ? i + 1 : (closed ? 0 : -1);
    [[prev, 0], [next, 1]].forEach(([k, vEdge]) => {
      if (k < 0 || k === i || !include(i) || !include(k)) return;
      const y = ys[i] + lift;
      const yMid = (ys[i] + ys[k]) / 2 + lift;
      pushBridgePolygon(builder, [
        point(inner, i, y), point(outer, i, y), midPoint(outer, i, k, yMid), midPoint(inner, i, k, yMid),
      ], [0, 1, 0], [[0, 0.5], [1, 0.5], [1, vEdge], [0, vEdge]]);
    });
  }
}

// ---- 상판 ------------------------------------------------------------------

// 상판 옆면(두께) 사각형. a → b, normal 은 바깥쪽 수평 방향. u 는 널 한 장 폭만 쓴다.
function appendBridgeFascia(builder, a, b, ya, yb, normal) {
  const t = BRIDGE_SETTINGS.deckThickness;
  const v = Math.hypot(b[0] - a[0], b[1] - a[1]) / BRIDGE_SETTINGS.plankRepeat;
  pushBridgePolygon(builder, [
    [a[0], ya - t, a[1]], [b[0], yb - t, b[1]], [b[0], yb, b[1]], [a[0], ya, a[1]],
  ], [normal[0], 0, normal[1]], [[0.02, 0], [0.02, v], [0.05, v], [0.05, 0]]);
}

// 상판 아래 돌 받침 면: a → b 위쪽 끝(상판 아랫면 높이 ya, yb)에서 bottom 까지. normal 은 바깥쪽 수평 방향.
function appendBridgeSkirt(builder, a, b, ya, yb, bottom, normal) {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  pushBridgePolygon(builder, [
    [a[0], bottom, a[1]], [b[0], bottom, b[1]], [b[0], yb, b[1]], [a[0], ya, a[1]],
  ], [normal[0], 0, normal[1]], [[0, 0], [length / 2, 0], [length / 2, (yb - bottom) / 2], [0, (ya - bottom) / 2]]);
}

// 상판 한 구간: 윗면(경사면이면 기울어진 법선) + 아랫면 + 양 옆면
function appendBridgeDeckSegment(builder, li, ri, rj, lj, yi, yj, v0, v1) {
  const t = BRIDGE_SETTINGS.deckThickness;
  const top = [[li[0], yi, li[1]], [ri[0], yi, ri[1]], [rj[0], yj, rj[1]], [lj[0], yj, lj[1]]];
  let n = normalize(cross(
    [top[3][0] - top[0][0], top[3][1] - top[0][1], top[3][2] - top[0][2]],
    [top[1][0] - top[0][0], top[1][1] - top[0][1], top[1][2] - top[0][2]]
  ));
  if (n[1] < 0) n = bridgeScale(n, -1);
  pushBridgePolygon(builder, top, n, [[0, v0], [1, v0], [1, v1], [0, v1]]);
  pushBridgePolygon(builder, top.map(([x, y, z]) => [x, y - t, z]), [0, -1, 0],
    [[0, v0], [1, v0], [1, v1], [0, v1]]);

  const along = [lj[0] - li[0], lj[1] - li[1]];
  const length = Math.hypot(along[0], along[1]) || 1;
  const left = bridgeLeftNormal([along[0] / length, along[1] / length]);
  appendBridgeFascia(builder, li, lj, yi, yj, left);
  appendBridgeFascia(builder, rj, ri, yj, yi, [-left[0], -left[1]]);
}

// 상판 널 무늬: u(가로) 방향으로 널 16장, v(길이) 방향으로 널 이음매. 색은 회갈색 목재.
function createBridgePlankCanvas() {
  const size = 256;
  const boards = 16;
  const width = size / boards;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  let seed = 11;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let b = 0; b < boards; b++) {
    const x = b * width;
    const shade = 0.88 + random() * 0.22;
    ctx.fillStyle = `rgb(${Math.round(134 * shade)}, ${Math.round(118 * shade)}, ${Math.round(100 * shade)})`;
    ctx.fillRect(x, 0, width, size);
    ctx.fillStyle = 'rgba(60, 45, 34, 0.14)';
    for (let g = 0; g < 3; g++) ctx.fillRect(x + 3 + random() * (width - 6), 0, 1, size);
    ctx.fillStyle = 'rgba(42, 32, 25, 0.85)';
    const seams = 1 + Math.floor(random() * 2);
    for (let k = 0; k < seams; k++) ctx.fillRect(x, Math.floor(random() * size), width, 2);
    ctx.fillStyle = 'rgb(46, 37, 30)';
    ctx.fillRect(x, 0, 2, size);
  }
  return canvas;
}

// ---- 경로 도우미 -------------------------------------------------------------

function bridgeJointKey(x, z) {
  return `${x.toFixed(3)},${z.toFixed(3)}`;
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

// 긴 구간을 maxStep 이하로 고르게 나눈다 → 나눈 점마다 난간 기둥이 선다.
function resampleBridgeLine(points, closed, maxStep) {
  const result = [];
  const count = closed ? points.length : points.length - 1;
  for (let i = 0; i < count; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const pieces = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / maxStep));
    for (let k = 0; k < pieces; k++) {
      result.push([a[0] + (b[0] - a[0]) * k / pieces, a[1] + (b[1] - a[1]) * k / pieces]);
    }
  }
  if (!closed) result.push(points[points.length - 1].slice());
  return result;
}

// 다리 끝을 물가 둑 위에 얹는다.
// 육지 쪽 다리 끝(다른 다리와 이어지지 않은 끝 중 육지 산책로에 닿거나 호수 밖에 있는 끝)마다
// 물에서 육지 쪽으로 걸어가는 안내선(guide)을 만든다:
//   호수 안 첫 다리 점 → (호수 밖 다리 점들) → 다리 끝 node → 그 node 에서 이어지는 육지 산책로
// 안내선이 호수 외곽선을 넘는 점(물가선 S)에서 landOverlap 만큼 더 육지로 들어간 점 L 에서 다리를 끝낸다.
// → 다리 끝이 물 위가 아니라 잔디·산책로 위에 놓이고, 물가선에는 돌 받침(교대)이 선다.
//   - L 이 다리 자체의 육지 구간 안이면, L 부터 node 까지 남은 부분은 landTails 로 돌려주어 산책로로 그린다.
//   - L 이 육지 산책로 위면 산책로는 이미 있으므로 따로 돌려줄 것이 없다 (상판이 산책로를 덮는다).
// options: { lakeRing, landPolylines, openEnds }
// 반환: { polylines: 고친 다리 선들, landfalls: 다리 끝 L [[x, z], ...], landTails: [[[x, z], ...], ...] }
function cutBridgesAtShore(polylines, options = {}) {
  const s = BRIDGE_SETTINGS;
  const lakeRing = options.lakeRing;
  if (!lakeRing) return { polylines, landfalls: [], landTails: [] };
  const landPolylines = options.landPolylines || [];
  const landKeys = new Set(landPolylines.flat().map(([x, z]) => bridgeJointKey(x, z)));
  const platformKeys = new Set((options.openEnds || []).map(([x, z]) => bridgeJointKey(x, z)));
  const degree = new Map();   // 다리 좌표 key → 차수 (끝점 1, 중간점 2)
  polylines.forEach((points) => points.forEach((p, i) => {
    const key = bridgeJointKey(p[0], p[1]);
    degree.set(key, (degree.get(key) || 0) + (i === 0 || i === points.length - 1 ? 1 : 2));
  }));
  const inside = (p) => isPointInsidePolygon(p, lakeRing);
  const isLandEnd = (p) => {
    const key = bridgeJointKey(p[0], p[1]);
    return degree.get(key) === 1 && !platformKeys.has(key) && (landKeys.has(key) || !inside(p));
  };
  // 호수 안 점 a 와 호수 밖 점 b 사이에서 외곽선과 만나는 점 (이분 탐색)
  const shorePoint = (a, b) => {
    let lo = 0;
    let hi = 1;
    for (let k = 0; k < 30; k++) {
      const mid = (lo + hi) * 0.5;
      if (inside([a[0] + (b[0] - a[0]) * mid, a[1] + (b[1] - a[1]) * mid])) lo = mid; else hi = mid;
    }
    return [a[0] + (b[0] - a[0]) * hi, a[1] + (b[1] - a[1]) * hi];
  };
  // node 에서 이어지는 육지 산책로 중 dir 방향과 가장 비슷한 쪽의 점들 (node 제외)
  const landContinuation = (node, dir) => {
    const key = bridgeJointKey(node[0], node[1]);
    let best = null;
    landPolylines.forEach((line) => line.forEach((p, i) => {
      if (bridgeJointKey(p[0], p[1]) !== key) return;
      [-1, 1].forEach((step) => {
        const q = line[i + step];
        if (!q) return;
        const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (length < 1e-4) return;
        const score = ((q[0] - p[0]) * dir[0] + (q[1] - p[1]) * dir[1]) / length;
        if (!best || score > best.score) best = { line, i, step, score };
      });
    }));
    if (!best || best.score <= 0) return [];
    const result = [];
    for (let i = best.i + best.step; i >= 0 && i < best.line.length; i += best.step) result.push(best.line[i]);
    return result;
  };

  const landfalls = [];
  const landTails = [];
  // points[0] 쪽 끝을 처리해 고친 점열을 돌려준다. (끝 쪽은 뒤집어서 같은 함수로)
  const fixStart = (points) => {
    if (points.length < 2 || !isLandEnd(points[0])) return points;
    const k = points.findIndex(inside);
    if (k < 0) return points;   // 전부 호수 밖: 물 위 구간이 없는 선은 그대로 둔다
    const node = points[0];
    const outLength = Math.hypot(node[0] - points[1][0], node[1] - points[1][1]) || 1;
    const outDir = [(node[0] - points[1][0]) / outLength, (node[1] - points[1][1]) / outLength];
    const guide = [...points.slice(0, k + 1).reverse(), ...landContinuation(node, outDir)];
    const nodeIndex = k;   // guide[k] === node

    // 안내선이 처음 호수 밖으로 나가는 구간 i → i+1 과 물가선 S
    const i = guide.findIndex((p, index) => index + 1 < guide.length && inside(p) && !inside(guide[index + 1]));
    if (i < 0) {
      landfalls.push(node);
      return points;
    }
    const shore = shorePoint(guide[i], guide[i + 1]);
    // S 에서 안내선을 따라 landOverlap 만큼 더 간 점 L (안내선이 짧으면 안내선 끝)
    let remaining = s.landOverlap;
    let from = shore;
    let segment = i;
    const passed = [];
    let end = guide[guide.length - 1];
    while (segment + 1 < guide.length) {
      const to = guide[segment + 1];
      const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
      if (remaining <= length) {
        const t = remaining / (length || 1);
        end = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
        break;
      }
      remaining -= length;
      passed.push(to);
      from = to;
      segment += 1;
    }
    if (segment + 1 >= guide.length) passed.pop();   // 안내선 끝까지 간 경우 끝점은 end 로만 쓴다
    landfalls.push(end);
    // L 이 다리 자체의 육지 구간 안이면 L → node 를 산책로로
    if (segment < nodeIndex && landKeys.has(bridgeJointKey(node[0], node[1]))) {
      landTails.push([end, ...guide.slice(segment + 1, nodeIndex + 1)]);
    }
    return [end, ...passed.reverse(), shore, ...guide.slice(0, i + 1).reverse(), ...points.slice(k + 1)];
  };
  const result = polylines.map((points) => {
    let fixed = fixStart(points.map((p) => p.slice()));
    fixed = fixStart(fixed.reverse()).reverse();
    return fixed;
  });
  return { polylines: result, landfalls, landTails };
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

// ---- 전체 다리 ---------------------------------------------------------------

// polylines 는 cutBridgesAtShore 로 물가선에서 자른 다리 선.
// options.openEnds: [[x, z], ...] 섬·대지 입구 — 대지 높이에서 열어 둔다.
// options.landfalls: [[x, z], ...] 둑 위 다리 끝 (cutBridgesAtShore 결과) — 여기서 땅 높이로 내려와 열어 둔다.
// options.lakeRing: 호수 외곽 — 경사로 중 호수 밖(둑 위) 구간 아래에 돌 받침을 세운다.
// options.fixedPosts: [{ p, y, snapRadius? }, ...] 정자 난간 기둥 — 근처 다리 끝 기둥을 이 자리로 붙인다.
function createBridgeMeshData(polylines, options = {}) {
  const s = BRIDGE_SETTINGS;
  const parts = {
    deck: createBridgeBuilder(),
    stone: createBridgeBuilder(),
    glow: createBridgeBuilder(),   // 등갓 아래 빛 웅덩이 (가산 혼합 데칼)
    ...createBridgeRailParts(),
  };
  const onLand = (p) => options.lakeRing && !isPointInsidePolygon(p, options.lakeRing);
  const platformKeys = new Set((options.openEnds || []).map(([x, z]) => bridgeJointKey(x, z)));
  const landfallKeys = new Set((options.landfalls || []).map(([x, z]) => bridgeJointKey(x, z)));
  const isRampEnd = (n) => landfallKeys.has(n.key);
  const isOpenEnd = (n) => platformKeys.has(n.key) || isRampEnd(n);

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
    const startNode = nodes.get(keys[0]);
    const endNode = nodes.get(keys[keys.length - 1]);
    const startJunction = !closed && junctions.get(startNode.key);
    const endJunction = !closed && junctions.get(endNode.key);
    const pullToward = (from, to, distance) => {
      const length = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
      return [from[0] + (to[0] - from[0]) / length * distance, from[1] + (to[1] - from[1]) / length * distance];
    };
    if (startJunction) points[0] = pullToward(points[0], points[1], startJunction.trim);
    if (endJunction) {
      const last = points.length - 1;
      points[last] = pullToward(points[last], points[last - 1], endJunction.trim);
    }

    // 대지 입구: 상판 끝을 대지 안쪽으로 조금 밀어 넣어, 곧은 상판 끝과 둥근 대지 가장자리 사이 틈을 없앤다.
    // (대지 윗면이 상판보다 0.02 높아 겹친 부분은 가려진다)
    const pushInto = (index, inner) => {
      const end = points[index];
      const length = Math.hypot(end[0] - inner[0], end[1] - inner[1]) || 1;
      points[index] = [end[0] + (end[0] - inner[0]) / length * s.platformOverlap,
        end[1] + (end[1] - inner[1]) / length * s.platformOverlap];
    };
    if (!closed && !startJunction && platformKeys.has(startNode.key)) pushInto(0, points[1]);
    if (!closed && !endJunction && platformKeys.has(endNode.key)) pushInto(points.length - 1, points[points.length - 2]);

    const line = resampleBridgeLine(points, closed, s.postSpacing)
      .map((p) => ({ p, y: s.deckTop }));

    // 물가 경사로: 물가선에서 끝나는 쪽은 그 끝에서 땅 높이, 다리 안쪽으로 rampLength 까지 거리에 비례해 올라간다.
    const startRamp = !closed && !startJunction && isRampEnd(startNode);
    const endRamp = !closed && !endJunction && isRampEnd(endNode);
    if (startRamp || endRamp) {
      const along = [0];
      for (let i = 1; i < line.length; i++) {
        along.push(along[i - 1] + Math.hypot(line[i].p[0] - line[i - 1].p[0], line[i].p[1] - line[i - 1].p[1]));
      }
      const total = along[along.length - 1];
      const rampLength = Math.min(s.rampLength, total * s.rampMaxShare);
      line.forEach((item, i) => {
        const d = Math.min(startRamp ? along[i] : Infinity, endRamp ? total - along[i] : Infinity);
        if (d < rampLength) item.y = s.rampBottomY + (s.deckTop - s.rampBottomY) * d / rampLength;
      });
    }

    const pts = line.map((item) => item.p);
    const ys = line.map((item) => item.y);
    const count = pts.length;
    const miters = bridgeMiters(pts, closed);
    const at = (d) => pts.map((p, i) => bridgeOffset(p, miters[i], d));
    const deckLeft = at(s.halfWidth);
    const deckRight = at(-s.halfWidth);
    const railLeft = at(s.railOffset);
    const railRight = at(-s.railOffset);
    const stringerLeft = at(s.halfWidth - s.stringerInset);
    const stringerRight = at(-(s.halfWidth - s.stringerInset));
    const under = (i) => ys[i] - s.deckThickness;   // 상판 아랫면 높이

    // 둑 위(호수 밖)에 놓인 경사로 점
    const landRamp = pts.map((p, i) => ys[i] < s.deckTop - 0.01 && onLand(p));

    const segmentCount = closed ? count : count - 1;
    let walked = 0;
    for (let i = 0; i < segmentCount; i++) {
      const j = (i + 1) % count;
      const length = Math.hypot(pts[j][0] - pts[i][0], pts[j][1] - pts[i][1]);
      const v0 = walked / s.plankRepeat;
      const v1 = (walked + length) / s.plankRepeat;
      walked += length;
      appendBridgeDeckSegment(parts.deck, deckLeft[i], deckRight[i], deckRight[j], deckLeft[j], ys[i], ys[j], v0, v1);
      [stringerLeft, stringerRight].forEach((stringer) => {
        appendBridgeBeam(parts.frame,
          [stringer[i][0], under(i) - s.stringerHeight * 0.5, stringer[i][1]],
          [stringer[j][0], under(j) - s.stringerHeight * 0.5, stringer[j][1]],
          s.stringerHalfWidth, s.stringerHeight * 0.5, 0.04);
      });
      [railLeft, railRight].forEach((rail) => appendBridgeRailSpan(parts, rail[i], rail[j], ys[i], ys[j]));
      // 둑 위 경사로 구간: 상판 아래를 땅까지 돌 옆면으로 막는다
      if (landRamp[i] && landRamp[j]) {
        const along = [(pts[j][0] - pts[i][0]) / (length || 1), (pts[j][1] - pts[i][1]) / (length || 1)];
        const left = bridgeLeftNormal(along);
        appendBridgeSkirt(parts.stone, deckLeft[i], deckLeft[j], under(i), under(j), s.groundY, left);
        appendBridgeSkirt(parts.stone, deckRight[j], deckRight[i], under(j), under(i), s.groundY, [-left[0], -left[1]]);
      }
    }
    // 물가선 돌 받침 앞면: 둑 위 구간이 물 쪽 구간과 만나는 점에서 상판 폭만큼, 물속까지
    for (let i = 0; i < count; i++) {
      if (!landRamp[i]) continue;
      [i - 1, i + 1].forEach((k) => {
        if (k < 0 || k >= count || landRamp[k]) return;
        const toWater = [pts[k][0] - pts[i][0], pts[k][1] - pts[i][1]];
        const length = Math.hypot(...toWater) || 1;
        appendBridgeSkirt(parts.stone, deckLeft[i], deckRight[i], under(i), under(i), s.abutmentBottom,
          [toWater[0] / length, toWater[1] / length]);
      });
    }

    // 점마다 난간 기둥, 물 위 구간에는 몇 칸마다 말뚝 + 멍에
    for (let i = 0; i < count; i++) {
      const m = miters[i];
      const dir = normalize([m[1], 0, -m[0]]);
      const flatDir = [dir[0], dir[2]];
      appendBridgePost(parts, railLeft[i], ys[i], flatDir);
      appendBridgePost(parts, railRight[i], ys[i], flatDir);
      const isEnd = !closed && (i === 0 || i === count - 1);
      // 발밑 조명: 평평한 구간에서 기둥 footEvery 개마다 양쪽 (끝 기둥은 교차점·입구에서 합쳐질 수 있어 뺌)
      if (!isEnd && i % s.footEvery === 1 && ys[i] > s.deckTop - 0.01) {
        const len = Math.hypot(m[0], m[1]) || 1;
        const leftNormal = [m[0] / len, m[1] / len];
        appendBridgeFootLight(parts, railLeft[i], [-leftNormal[0], -leftNormal[1]], flatDir, ys[i]);
        appendBridgeFootLight(parts, railRight[i], leftNormal, flatDir, ys[i]);
      }
      // 경사로처럼 낮아진 곳은 말뚝 없이 상판·장선만
      if (ys[i] < s.deckTop - 0.3 || (i % s.pileEvery !== 0 && !isEnd)) continue;
      const capTop = under(i) - s.stringerHeight;
      const capBottom = capTop - s.capBeamHeight;
      appendBridgeBeam(parts.frame,
        [stringerLeft[i][0], (capTop + capBottom) * 0.5, stringerLeft[i][1]],
        [stringerRight[i][0], (capTop + capBottom) * 0.5, stringerRight[i][1]],
        0.09, s.capBeamHeight * 0.5, 0.18);
      [stringerLeft[i], stringerRight[i]].forEach((p) =>
        appendBridgeColumn(parts.frame, p, s.pileBottom, capBottom, s.pileHalf, flatDir));
    }

    // 등갓 빛 웅덩이: 양쪽 난간 기둥(점 i)마다 상판 위에 깐다 (appendBridgeGlowStrip). 먼 곳용 — 가까이는 점광원.
    // 수면 빛은 등 위치로 따로 계산한다 (createBridgeWaterLightMap, water.js).
    [1, -1].forEach((side) => {
      appendBridgeGlowStrip(parts.glow, at(side * s.poolInner), at(side * s.poolOuter), ys, closed);
    });
    if (closed) return;

    // 사슬 양 끝 처리
    const finishEnd = (index, endNode, junction, towardInside) => {
      if (junction) {
        // 갈래 방향(교차점에서 바깥쪽) 기준 왼쪽/오른쪽으로 저장
        const atStart = index === 0;
        junction.ends.push({
          angle: Math.atan2(pts[index][1] - endNode.p[1], pts[index][0] - endNode.p[0]),
          deckLeft: atStart ? deckLeft[index] : deckRight[index],
          deckRight: atStart ? deckRight[index] : deckLeft[index],
          railLeft: atStart ? railLeft[index] : railRight[index],
          railRight: atStart ? railRight[index] : railLeft[index],
        });
        return;
      }
      const capNormal = [pts[index][0] - pts[towardInside][0], pts[index][1] - pts[towardInside][1]];
      const capLength = Math.hypot(...capNormal) || 1;
      appendBridgeFascia(parts.deck, deckLeft[index], deckRight[index], ys[index], ys[index],
        [capNormal[0] / capLength, capNormal[1] / capLength]);
      if (isOpenEnd(endNode)) return;
      appendBridgeRailRun(parts, railLeft[index], railRight[index], ys[index]);
    };
    finishEnd(0, startNode, startJunction, 1);
    finishEnd(count - 1, endNode, endJunction, count - 2);
  });

  // 교차점: 갈래 끝을 각도순으로 이어 상판 다각형을 만들고, 갈래 사이 변에 난간을 세운다.
  junctions.forEach(({ node, ends }) => {
    if (ends.length < 2) return;
    ends.sort((a, b) => a.angle - b.angle);
    const ring = [];
    ends.forEach((end) => ring.push(end.deckRight, end.deckLeft));
    const fan = [node.p, ...ring, ring[0]];
    const fanUv = fan.map(([x, z]) => [x / (s.halfWidth * 2), z / s.plankRepeat]);
    pushBridgePolygon(parts.deck, fan.map(([x, z]) => [x, s.deckTop, z]), [0, 1, 0], fanUv);
    pushBridgePolygon(parts.deck, fan.map(([x, z]) => [x, s.deckTop - s.deckThickness, z]), [0, -1, 0], fanUv);
    // 교차점 상판에도 빛이 끊기지 않게: 'pool' 텍스처에서 갈래 끝(기둥 사이, 가운데 쪽)과 비슷한 밝기의 한 점을 고르게 쓴다
    pushBridgePolygon(parts.glow, fan.map(([x, z]) => [x, s.deckTop + s.poolLift, z]), [0, 1, 0], fan.map(() => [0.6, 0]));
    ends.forEach((end, i) => {
      const next = ends[(i + 1) % ends.length];
      const edge = [next.deckRight[0] - end.deckLeft[0], next.deckRight[1] - end.deckLeft[1]];
      const length = Math.hypot(...edge) || 1;
      appendBridgeFascia(parts.deck, end.deckLeft, next.deckRight, s.deckTop, s.deckTop,
        [edge[1] / length, -edge[0] / length]);
      appendBridgeRailRun(parts, end.railLeft, next.railRight, s.deckTop);
    });
  });

  return finishBridgeParts(parts, options.fixedPosts || []);
}

// ---- GPU 업로드 · 그리기 --------------------------------------------------------

const BRIDGE_MATERIALS = {
  deck: { baseColor: [1, 1, 1], specular: 0.08, shininess: 12 },             // 널 텍스처 색 그대로
  stone: { baseColor: [0.5, 0.49, 0.46], specular: 0.06, shininess: 8 },      // 물가 돌 받침 (호숫가 자연석과 비슷한 회색)
  frame: { baseColor: [0.33, 0.28, 0.24], specular: 0.1 },                     // 기둥·가로대·세로살·하부 구조
  handrail: { baseColor: [0.74, 0.52, 0.31], specular: 0.18, shininess: 20 },  // 나무 손잡이
  lantern: { baseColor: [0.86, 0.84, 0.76], specular: 0.3, shininess: 30 },    // 등갓 유리 (밤에 발광, drawBridgeParts)
  roof: { baseColor: [0.24, 0.23, 0.22], specular: 0.2 },                      // 등갓 지붕
};

// { 재질 이름: [Mesh 데이터, ...] } 를 GPU 에 올린다. (다리 전체, 정자 난간 공용)
// lights(점광원 위치)는 Mesh 가 아니므로 그대로 넘긴다.
function uploadBridgeParts(renderer, meshData) {
  return Object.fromEntries(Object.entries(meshData)
    .map(([part, list]) => [part, part === 'lights' ? list : list.map((data) => renderer.createMesh(data))]));
}

// 가산 혼합 빛 텍스처 (흰색, 모양은 알파). kind:
//   'pool'  상판 위 빛: 난간 쪽(u=1) 1 → 가운데(u=0) 0.3, 기둥(v=0.5) 1 → 기둥 사이(v=0, 1) 0.55
//           → 기둥 사이에도 빛이 끊기지 않고, 양쪽 판이 가운데서 만나 0.6 정도로 이어진다.
//   'spill' 정자 섬 바닥 빛: 섬 가장자리(u=1) 1 → 안쪽(u=0) 0 (제곱으로 빠르게), 기둥 앞이 더 밝게
//   'foot'  발밑 조명 빛: (u=1, v=0.5)에서 1 → 판 가장자리 0 (둥글게)
//   'halo'  등갓 빛 번짐: 판 가운데 1 → 둘레 0 (둥근 모양)
// v 방향 혹(bump) = 0.5 + 0.5·cos(2π(v − 0.5)) : 기둥(v=0.5)에서 1, 판 끝(v=0, 1)에서 0.
function smoothBridge(e0, e1, t) {
  const k = Math.min(1, Math.max(0, (t - e0) / (e1 - e0)));
  return k * k * (3 - 2 * k);
}

function createBridgeLightCanvas(kind) {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;
      const bump = 0.5 + 0.5 * Math.cos(2 * Math.PI * (v - 0.5));
      let alpha;
      if (kind === 'pool') {
        alpha = (0.3 + 0.7 * Math.pow(u, 1.5)) * (0.55 + 0.45 * bump);
      } else if (kind === 'spill') {
        alpha = u * u * (0.45 + 0.55 * bump);
      } else if (kind === 'foot') {
        const d = Math.min(1, Math.hypot(1 - u, (v - 0.5) / 0.5));
        const t = d * d * (3 - 2 * d);
        alpha = (1 - t) * (1 - t);
      } else {
        const d = Math.min(1, Math.hypot(u - 0.5, v - 0.5) / 0.5);
        alpha = Math.pow(1 - d, 2.2);
      }
      const index = (y * size + x) * 4;
      image.data[index] = 255;
      image.data[index + 1] = 255;
      image.data[index + 2] = 255;
      image.data[index + 3] = Math.round(255 * alpha);
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

// 빛 텍스처는 다리·정자 섬이 함께 쓰므로 처음 그릴 때 종류별로 한 번만 만든다.
const bridgeLightTextures = {};
function getBridgeLightTexture(renderer, kind) {
  if (!bridgeLightTextures[kind]) bridgeLightTextures[kind] = renderer.createCanvasTexture(createBridgeLightCanvas(kind));
  return bridgeLightTextures[kind];
}

// 있는 재질만 그린다. 정자 난간처럼 deck 이 없으면 상판은 건너뛴다.
// 밤에는 lighting.lampEmissive(0~1, 가로등과 같은 값)만큼 등갓 유리가 빛나고,
// 손잡이·골조도 등갓 빛을 받은 것처럼 은은하게 밝아진다.
function drawBridgeParts(renderer, meshes, plankTexture = null) {
  const s = BRIDGE_SETTINGS;
  const model = identity();
  const lighting = renderer.getLighting();
  const lampOn = lighting ? lighting.lampEmissive : 0;
  const glowOf = (strength) => s.lightColor.map((c) => c * strength * lampOn);
  Object.entries(BRIDGE_MATERIALS).forEach(([part, material]) => {
    if (!meshes[part]) return;
    let m = material;
    if (part === 'deck') m = { ...material, texture: plankTexture };
    if (part === 'lantern') m = { ...material, emissive: glowOf(s.lanternGlow) };
    if (part === 'handrail') m = { ...material, emissive: glowOf(s.handrailGlow) };
    if (part === 'frame') m = { ...material, emissive: glowOf(s.frameGlow) };
    meshes[part].forEach((mesh) => renderer.drawMesh(mesh, model, m));
  });
}

// 등갓 빛의 가산 혼합 효과(상판 위 빛, 수면 빛, 등갓 빛 번짐)를 그린다.
// 수면(반투명)보다 나중에 그려야 물에 가려 흐려지지 않으므로 main.js 에서 drawWater 다음에 부른다.
// groups: [다리 Mesh 묶음, 정자 섬 난간 Mesh 묶음, ...]
function drawBridgeLights(renderer, groups) {
  const s = BRIDGE_SETTINGS;
  const lighting = renderer.getLighting();
  const lampOn = lighting ? lighting.lampEmissive : 0;
  if (lampOn <= 0.01) return;
  const model = identity();
  const layers = [
    ['glow', 'pool', s.poolStrength],
    ['spill', 'spill', s.poolStrength],     // 정자 섬 바닥 빛 (상판 빛과 같은 세기)
    ['foot', 'foot', s.footStrength],
    ['halo', 'halo', s.haloStrength],
  ];
  // 바닥 빛 판은 점광원이 비추는 가까운 곳(decalFadeNear 안)에서는 0, decalFadeFar 밖에서 100% (shaders.js uDecalFade)
  const nearFade = [s.decalFadeNear, s.decalFadeFar];
  const fadeOf = { glow: nearFade, spill: nearFade, foot: nearFade, halo: [0, 0] };
  groups.forEach((meshes) => {
    if (!meshes) return;
    layers.forEach(([part, kind, strength]) => {
      if (!meshes[part]) return;
      // 가산 혼합 데칼 (shaders.js 의 uBeamMode && uUseTexture 분기)
      const material = {
        beam: true, texture: getBridgeLightTexture(renderer, kind), emissive: s.lightColor, opacity: strength * lampOn,
        decalFade: fadeOf[part],
      };
      meshes[part].forEach((mesh) => renderer.drawMesh(mesh, model, material));
    });
  });
}

// ---- 점광원 (등갓·발밑 조명) ------------------------------------------------------

// 다리·정자 섬 난간 Mesh 묶음 목록 (main.js, water.js 공용)
function getBridgeLightGroups(map) {
  return [map.bridge, ...(map.pavilions || []).map((item) => item.rails)].filter(Boolean);
}

// 모든 등 위치를 하나로 합친 배열 (처음 한 번만 만든다)
let bridgeAllLights = null;
let bridgeAllLightsSource = null;
function collectBridgeLights(groups) {
  if (bridgeAllLights && bridgeAllLightsSource === groups[0] && bridgeAllLights.groupCount === groups.length) {
    return bridgeAllLights;
  }
  const list = groups.flatMap((group) => Array.from(group.lights || []));
  bridgeAllLights = new Float32Array(list);
  bridgeAllLights.groupCount = groups.length;
  bridgeAllLightsSource = groups[0];
  return bridgeAllLights;
}

// 셰이더 배열 크기(max)만큼 등을 고른다. 카메라를 움직여도 등이 갑자기 켜지거나 꺼지지 않게 하는 두 가지:
//   1) 고르는 기준이 카메라 위치·방향에 따라 "연속적으로" 바뀌는 값이어야 한다.
//      점수 = 거리 × (1 + behindPenalty × max(0, −cosθ))   θ: 카메라 앞 방향과 등 방향 사이 각
//      → 앞쪽 등은 거리 그대로, 뒤로 갈수록 멀게 본다 (뒤쪽 등은 보이는 곳을 비출 일이 적음).
//      예전처럼 "화면 안이면 먼저"로 나누면 등이 화면 테두리를 넘는 순간 순위가 뚝 바뀌었다.
//   2) 목록 끝에서 세기를 0 으로 줄여 둔다. 기준 거리 cut = 첫 탈락 등(max+1 번째)의 점수.
//      세기 배율 × (1 − smoothstep(selectionFade × cut, cut, 점수)) → 목록에서 빠지는 등은 이미 세기 0.
//      k 번째로 작은 점수는 카메라가 움직일 때 연속적으로 변하므로 세기도 연속적으로 변한다.
// 반환 positions: [x, y, z, 세기 배율] × count. 낮(lampEmissive = 0)에는 count 0 → 셰이더가 반복 없이 건너뛴다.
// lanternsOnly: 등갓(세기 배율 1)만 고른다 — 수면 반사용 (발밑 조명은 상판에 막혀 물에 비치지 않음)
function getBridgeLights(groups, lighting, camera, max = BRIDGE_SETTINGS.maxPointLights, lanternsOnly = false) {
  const eye = camera.eye;
  const s = BRIDGE_SETTINGS;
  const intensity = s.pointIntensity * (lighting ? lighting.lampEmissive : 0);
  const all = groups.length ? collectBridgeLights(groups) : new Float32Array(0);
  const total = all.length / 4;
  if (intensity <= 0.001 || total === 0) return { positions: new Float32Array(0), count: 0, intensity: 0 };
  let order = Array.from({ length: total }, (_, i) => i);
  if (lanternsOnly) order = order.filter((i) => all[i * 4 + 3] > 0.99);
  // view 행렬(column-major)의 셋째 행 = 카메라 z 축(world). 카메라는 −z 를 보므로 앞 방향은 그 반대
  const v = camera.view;
  const forward = [-v[2], -v[6], -v[10]];
  const scores = new Float64Array(total);
  order.forEach((i) => {
    const dx = all[i * 4] - eye[0];
    const dy = all[i * 4 + 1] - eye[1];
    const dz = all[i * 4 + 2] - eye[2];
    const distance = Math.hypot(dx, dy, dz);
    const cos = distance > 1e-6 ? (dx * forward[0] + dy * forward[1] + dz * forward[2]) / distance : 1;
    scores[i] = distance * (1 + s.behindPenalty * Math.max(0, -cos));
  });
  order.sort((a, b) => scores[a] - scores[b]);
  const count = Math.min(max, order.length);
  const cut = order.length > count ? scores[order[count]] : Infinity;
  const positions = new Float32Array(count * 4);
  for (let k = 0; k < count; k++) {
    const i = order[k];
    const fade = cut === Infinity ? 1 : 1 - smoothBridge(s.selectionFade * cut, cut, scores[i]);
    positions.set([all[i * 4], all[i * 4 + 1], all[i * 4 + 2], all[i * 4 + 3] * fade], k * 4);
  }
  return { positions, count, color: s.lightColor, intensity, radius: s.pointRadius, range: s.pointRange };
}

// ---- 수면 라이트맵 (C) --------------------------------------------------------------
// 등갓 빛이 수면에 만드는 것 중 보는 방향과 무관한 두 가지(직접 조명, 산란)를 텍스처 한 장에 미리 구워 둔다.
//   · 등갓 641개를 모두 넣는다 → 셰이더 배열 크기 때문에 "가까운 등만" 고를 필요가 없어, 카메라를 돌려도
//     어떤 등의 빛이 생겼다 사라지는 일이 없고, 가까운 곳·먼 곳을 다른 방식으로 그리는 경계도 없다.
//   · 텍스처에 mipmap 을 만들어 둔다. 멀리 있는 수면은 화면에서 작으므로 GPU 가 작은(미리 평균 낸) mipmap 을
//     골라 읽는다 → 멀리서는 빛 무늬가 흐려지지만 평균 밝기는 그대로다.
//   · 굽는 동안 수면 점 P → 등 L 을 잇는 선분이 상판을 지나는지 검사해, 막히면 그 등의 빛을 더하지 않는다(그림자).
//     등갓은 상판 위 난간 기둥에 있으므로 상판 아래 수면과, 상판 건너편 수면 일부가 어두워진다.
// 값은 0~255 정수로 저장하므로 √(값/최대) 로 넣고 셰이더에서 제곱한다. 어두운 끝(빛이 사라지는 테두리)이
// 계단처럼 끊기지 않게 작은 값에 단계를 더 많이 주는 방법이다.

// 상판 윗면 삼각형만 [x, y, z] × 3 씩 모은다 (법선이 위를 향한 면 — 경사로도 포함되도록 y 도 보관).
function collectBridgeDeckFootprint(deckChunks) {
  const out = [];
  (deckChunks || []).forEach(({ positions: p, normals: n, indices }) => {
    for (let i = 0; i < indices.length; i += 3) {
      const tri = [indices[i], indices[i + 1], indices[i + 2]];
      if (tri.some((k) => n[k * 3 + 1] < 0.9)) continue;
      tri.forEach((k) => out.push(p[k * 3], p[k * 3 + 1], p[k * 3 + 2]));
    }
  });
  return new Float32Array(out);
}

// 상판 삼각형 하나를 격자(grid)에 칠한다: 칸 중심이 삼각형 안이면 그 자리 상판 높이를 적는다.
// 칸 중심 P = A + u(B − A) + v(C − A) 의 (u, v) 를 풀어 u ≥ 0, v ≥ 0, u + v ≤ 1 이면 안쪽 (무게중심 좌표).
function rasterizeBridgeDeckTriangle(grid, t, o) {
  const { heights, size, minX, minZ, scaleX, scaleZ } = grid;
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

// groups: getBridgeLightGroups(map). waterY: 수면 높이.
// 반환 { lightMap, deckMask, rect: [최소 x, 최소 z, 1/폭, 1/깊이], max: [산란 최대, 직접 조명 최대] } 또는 null
//   lightMap: R = √(산란/최대), G = √(직접 조명/최대)   (mipmap, 멀리서 흐리게)
//   deckMask: 1 = 상판 아래                              (mipmap 없음, 셰이더 반사 가려짐 검사용)
function createBridgeWaterLightMap(gl, groups, waterY) {
  const s = BRIDGE_SETTINGS;
  const lanterns = [];
  groups.forEach((group) => {
    const l = group.lights || [];
    for (let i = 0; i < l.length; i += 4) if (l[i + 3] > 0.99) lanterns.push([l[i], l[i + 1], l[i + 2]]);
  });
  if (lanterns.length === 0) return null;

  // 라이트맵이 덮는 범위: 등갓 위치 + 빛이 퍼지는 거리
  const range = s.waterScatterRange;
  const pad = range + 1;
  const minX = Math.min(...lanterns.map((p) => p[0])) - pad;
  const minZ = Math.min(...lanterns.map((p) => p[2])) - pad;
  const sizeX = Math.max(...lanterns.map((p) => p[0])) + pad - minX;
  const sizeZ = Math.max(...lanterns.map((p) => p[2])) + pad - minZ;

  // 1) 상판 마스크 (굽기 전용, 촘촘하게): 칸마다 상판 윗면 높이, 상판이 없으면 -Infinity
  const M = s.deckMaskSize;
  const deck = {
    heights: new Float32Array(M * M).fill(-Infinity), size: M, minX, minZ, scaleX: M / sizeX, scaleZ: M / sizeZ,
  };
  groups.forEach((group) => {
    const t = group.deckFootprint;
    if (t) for (let o = 0; o < t.length; o += 9) rasterizeBridgeDeckTriangle(deck, t, o);
  });
  const deckAt = (x, z) => {
    const i = Math.floor((x - minX) * deck.scaleX);
    const j = Math.floor((z - minZ) * deck.scaleZ);
    return i < 0 || j < 0 || i >= M || j >= M ? -Infinity : deck.heights[j * M + i];
  };

  // 2) 등갓마다 둘레 range 안의 라이트맵 텍셀에 빛을 더한다
  const N = s.waterLightMapSize;
  const scaleX = N / sizeX;
  const scaleZ = N / sizeZ;
  const scatter = new Float32Array(N * N);
  const lit = new Float32Array(N * N);
  const step = Math.min(1 / deck.scaleX, 1 / deck.scaleZ);   // 가려짐 검사 간격 = 마스크 한 칸
  const fadeStart = range * 0.35;
  lanterns.forEach(([lx, ly, lz]) => {
    const h = ly - waterY;   // 등 높이 (수면 기준)
    if (h <= 0) return;
    // 선분이 상판 윗면(가장 높은 곳 deckTop)보다 높아지는 지점까지만 검사하면 된다
    const tTop = Math.min(1, (s.deckTop - waterY) / h);
    const i0 = Math.max(0, Math.floor((lx - range - minX) * scaleX));
    const i1 = Math.min(N - 1, Math.floor((lx + range - minX) * scaleX));
    const j0 = Math.max(0, Math.floor((lz - range - minZ) * scaleZ));
    const j1 = Math.min(N - 1, Math.floor((lz + range - minZ) * scaleZ));
    for (let j = j0; j <= j1; j++) {
      const z = minZ + (j + 0.5) / scaleZ;
      for (let i = i0; i <= i1; i++) {
        const x = minX + (i + 0.5) / scaleX;
        const horizontal = Math.hypot(x - lx, z - lz);
        if (horizontal >= range) continue;
        if (deckAt(x, z) > -Infinity) continue;   // 상판 바로 아래 수면: 빛이 닿지 않음
        // P(x, waterY, z) → L 선분 위 점들을 따라가며, 상판 발자국 안인데 선분 높이가 상판보다 낮으면 막힘
        const samples = Math.ceil(horizontal * tTop / step);
        let blocked = false;
        for (let k = 1; k <= samples && !blocked; k++) {
          const t = tTop * k / samples;
          blocked = waterY + h * t < deckAt(x + (lx - x) * t, z + (lz - z) * t);
        }
        if (blocked) continue;
        const fade = 1 - smoothBridge(fadeStart, range, horizontal);
        const q = horizontal / s.waterScatterRadius;
        const distance = Math.hypot(horizontal, h);
        const k = j * N + i;
        // 산란: 수평 거리 감쇠 (water.js 가 매 프레임 계산하던 식 그대로)
        scatter[k] += fade / (1 + q * q);
        // 직접 조명: 수면 법선을 위(0, 1, 0)로 보고 N·L = h / 거리, 거리 감쇠 1/(1 + 0.8 d²)
        lit[k] += fade * (h / distance) * 0.65 / (1 + 0.8 * distance * distance);
      }
    }
  });

  // 3) 0~255 로 저장 (√ 로 어두운 쪽 단계를 촘촘하게)
  let maxScatter = 1e-6;
  let maxLit = 1e-6;
  for (let k = 0; k < N * N; k++) {
    if (scatter[k] > maxScatter) maxScatter = scatter[k];
    if (lit[k] > maxLit) maxLit = lit[k];
  }
  const pixels = new Uint8Array(N * N * 4);
  const mask = new Uint8Array(N * N);
  for (let j = 0; j < N; j++) {
    const z = minZ + (j + 0.5) / scaleZ;
    for (let i = 0; i < N; i++) {
      const k = j * N + i;
      pixels[k * 4] = Math.round(255 * Math.sqrt(scatter[k] / maxScatter));
      pixels[k * 4 + 1] = Math.round(255 * Math.sqrt(lit[k] / maxLit));
      pixels[k * 4 + 3] = 255;
      mask[k] = deckAt(minX + (i + 0.5) / scaleX, z) > -Infinity ? 255 : 0;
    }
  }

  // 배열 데이터는 텍스처 (0, 0) 이 (minX, minZ) 이므로 뒤집지 않는다 (renderer 가 켜 둔 FLIP_Y 를 잠시 끔)
  const flipY = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  const upload = (format, data, mipmap) => {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, format, N, N, 0, format, gl.UNSIGNED_BYTE, data);
    if (mipmap) gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mipmap ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return texture;
  };
  const result = {
    lightMap: upload(gl.RGBA, pixels, true),
    deckMask: upload(gl.LUMINANCE, mask, false),
    rect: [minX, minZ, 1 / sizeX, 1 / sizeZ],
    max: [maxScatter, maxLit],
  };
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flipY);
  return result;
}

function createBridgeMeshes(renderer, meshData) {
  return {
    ...uploadBridgeParts(renderer, meshData),
    plankTexture: renderer.createCanvasTexture(createBridgePlankCanvas(), { repeat: true }),
    deckFootprint: collectBridgeDeckFootprint(meshData.deck),   // 수면 라이트맵의 상판 가려짐 판정용
  };
}

function drawBridge(renderer, bridge) {
  drawBridgeParts(renderer, bridge, bridge.plankTexture);
}

window.createBridgeMeshData = createBridgeMeshData;
window.cutBridgesAtShore = cutBridgesAtShore;
window.createBridgeMeshes = createBridgeMeshes;
window.drawBridge = drawBridge;
window.createBridgeRailParts = createBridgeRailParts;
window.finishBridgeParts = finishBridgeParts;
window.appendBridgeRailSpan = appendBridgeRailSpan;
window.appendBridgePost = appendBridgePost;
window.uploadBridgeParts = uploadBridgeParts;
window.drawBridgeParts = drawBridgeParts;
window.drawBridgeLights = drawBridgeLights;
window.getBridgeLightGroups = getBridgeLightGroups;
window.getBridgeLights = getBridgeLights;
window.createBridgeWaterLightMap = createBridgeWaterLightMap;
window.createBridgeBuilder = createBridgeBuilder;
window.appendBridgeGlowStrip = appendBridgeGlowStrip;
window.appendBridgeFootLight = appendBridgeFootLight;
