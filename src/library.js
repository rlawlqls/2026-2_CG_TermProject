'use strict';

// ============================================================================
// 연화정 도서관 한옥 (담당: A)
// - 실제 도서관은 호수 안에 있으므로 건물·안마당·출입문을 하나의 돌 기단(대지) 위에 올린다.
// - 대지 = 건물 외곽 + 건물에 붙은 안마당 산책로 + 출입문(지붕 polygon) 중심의 볼록 껍질
// - 수상 다리는 대지 경계에서 잘라 대지 위에는 그리지 않고, 잘린 끝은 난간 없이 연다.
// - 건물: 돌 기단, 목재 벽과 문살, 기둥, 단청 띠, ㄱ자 두 날개의 팔작풍 지붕
// - 안마당 쪽에는 기와를 얹은 낮은 담장을 두른다. pavilion.js 의 Mesh 도우미를 재사용한다.
// ============================================================================

const LIBRARY_NAME = '연화정 도서관';
const LIBRARY_SETTINGS = {
  siteMargin: 1.6,       // 볼록 껍질 바깥 여유
  rockWidth: 0.6,
  plinthOffset: 0.7,     // 건물 돌 기단이 벽 밖으로 나온 폭
  plinthHeight: 0.4,
  wallHeight: 3.0,
  bayLength: 3.2,        // 기둥 간격(칸) 최대 길이
  roofOverhang: 1.3,
  roofRise: 2.5,
  wallHeightCourtyard: 1.0,
  gateClearance: 1.6,    // 담장에서 문·다리 입구 양옆으로 비우는 반폭
};

function libraryCross2(o, a, b) {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

// Andrew monotone chain. 결과는 XZ 평면 기준 반시계(+Y에서 볼 때) 순서.
function libraryConvexHull(points) {
  const sorted = points.map(([x, z]) => [x, z])
    .sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
  const build = (list) => {
    const hull = [];
    list.forEach((point) => {
      while (hull.length >= 2 && libraryCross2(hull[hull.length - 2], hull[hull.length - 1], point) <= 0) {
        hull.pop();
      }
      hull.push(point);
    });
    hull.pop();
    return hull;
  };
  return build(sorted).concat(build(sorted.slice().reverse()));
}

// 볼록 다각형의 각 변을 바깥으로 d 만큼 밀고 이웃 변과의 교점을 새 꼭짓점으로 삼는다.
function libraryOffsetConvex(polygon, d) {
  const center = ringCentroid(polygon);
  const lines = polygon.map((a, i) => {
    const b = polygon[(i + 1) % polygon.length];
    const [nx, nz] = outwardEdgeNormal(a, b, center);
    return { p: [a[0] + nx * d, a[1] + nz * d], dir: [b[0] - a[0], b[1] - a[1]] };
  });
  return lines.map((line, i) => {
    const prev = lines[(i + lines.length - 1) % lines.length];
    const det = prev.dir[0] * line.dir[1] - prev.dir[1] * line.dir[0];
    if (Math.abs(det) < 1e-9) return line.p;
    const dx = line.p[0] - prev.p[0];
    const dz = line.p[1] - prev.p[1];
    const t = (dx * line.dir[1] - dz * line.dir[0]) / det;
    return [prev.p[0] + prev.dir[0] * t, prev.p[1] + prev.dir[1] * t];
  });
}

function libraryDistanceToSegment(p, a, b) {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const lengthSq = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / lengthSq));
  return Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dz * t));
}

function libraryDistanceToRing(p, ring) {
  return Math.min(...ring.map((a, i) => libraryDistanceToSegment(p, a, ring[(i + 1) % ring.length])));
}

// 볼록 다각형 안쪽(경계 포함)인지
function libraryInsideConvex(p, polygon) {
  const center = ringCentroid(polygon);
  return polygon.every((a, i) => {
    const b = polygon[(i + 1) % polygon.length];
    return Math.sign(libraryCross2(a, b, p)) !== -Math.sign(libraryCross2(a, b, center))
      || Math.abs(libraryCross2(a, b, p)) < 1e-9;
  });
}

// inside 점 a 와 outside 점 b 사이에서 경계와 만나는 점(이분 탐색)
function libraryBoundaryPoint(a, b, polygon) {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) * 0.5;
    const p = [a[0] + (b[0] - a[0]) * mid, a[1] + (b[1] - a[1]) * mid];
    if (libraryInsideConvex(p, polygon)) lo = mid; else hi = mid;
  }
  // 상판 가장자리보다 살짝 안쪽에서 끝나게 해 틈이 보이지 않도록 함
  const t = Math.max(0, lo - 0.25 / (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1));
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

// 대지 위 구간은 잘라내고 바깥 구간만 남긴다. 잘린 끝점은 openEnds 로 돌려준다.
function clipPolylinesOutsideSite(polylines, site) {
  const result = [];
  const openEnds = [];
  polylines.forEach((points) => {
    let run = [];
    const flush = () => {
      if (run.length >= 2) result.push(run);
      run = [];
    };
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      const inside = libraryInsideConvex(p, site);
      if (!inside) {
        if (run.length === 0 && i > 0 && libraryInsideConvex(points[i - 1], site)) {
          const entry = libraryBoundaryPoint(points[i - 1], p, site);
          run.push(entry);
          openEnds.push(entry);
        }
        run.push(p);
      } else if (run.length > 0) {
        const exit = libraryBoundaryPoint(p, run[run.length - 1], site);
        run.push(exit);
        openEnds.push(exit);
        flush();
      }
    }
    flush();
  });
  return { polylines: result, openEnds };
}

function findLibrarySite(data) {
  const building = data.buildings.find((feature) =>
    feature.name === LIBRARY_NAME && feature.geometryType === 'Polygon');
  if (!building) return null;
  const footprint = openRing(building.coordinates[0]);
  const gates = data.buildings
    .filter((feature) => feature.building === 'roof' && feature.geometryType === 'Polygon')
    .map((feature) => {
      const ring = openRing(feature.coordinates[0]);
      const center = ringCentroid(ring);
      let axis = [1, 0];
      let longest = 0;
      ring.forEach((point, index) => {
        const next = ring[(index + 1) % ring.length];
        const dx = next[0] - point[0];
        const dz = next[1] - point[1];
        const length = Math.hypot(dx, dz);
        if (length > longest) {
          longest = length;
          axis = [dx / length, dz / length];
        }
      });
      return { center, axis };
    })
    .filter((gate) => libraryDistanceToRing(gate.center, footprint) < 25);
  // 건물에 2.5m 이내로 붙은 포장 산책로 = 안마당 동선
  const courtyardPoints = data.paths
    .filter((feature) => feature.geometryType === 'LineString')
    .filter((feature) => feature.coordinates.some((p) => libraryDistanceToRing(p, footprint) < 2.5))
    .flatMap((feature) => feature.coordinates);
  const hull = libraryConvexHull([...footprint, ...gates.map((gate) => gate.center), ...courtyardPoints]);
  const site = libraryOffsetConvex(hull, LIBRARY_SETTINGS.siteMargin);
  return { building, footprint, gates, site };
}

// 볼록 대지의 상판(포장)과 옆면(축대 + 물속 돌 단)
function createLibrarySiteMeshes(site) {
  const s = PAVILION_SETTINGS;
  const top = createPavilionBuilder();
  const rock = createPavilionBuilder();
  const uvScale = 1 / 3;
  const topBase = top.positions.length / 3;
  site.forEach(([x, z]) => {
    top.positions.push(x, s.platformTop, z);
    top.normals.push(0, 1, 0);
    top.uvs.push(x * uvScale, z * uvScale);
  });
  triangulatePolygon(site).forEach((index) => top.indices.push(topBase + index));

  const center = ringCentroid(site);
  let piece = 0;
  site.forEach((a, i) => {
    const b = site[(i + 1) % site.length];
    const [nx, nz, length] = outwardEdgeNormal(a, b, center);
    const steps = Math.max(1, Math.round(length / 1.6));
    for (let k = 0; k < steps; k++, piece++) {
      const t0 = k / steps;
      const t1 = (k + 1) / steps;
      const p0 = [a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0];
      const p1 = [a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1];
      const w0 = LIBRARY_SETTINGS.rockWidth * (0.55 + 0.9 * pavilionHash(piece));
      const w1 = LIBRARY_SETTINGS.rockWidth * (0.55 + 0.9 * pavilionHash(k + 1 === steps ? piece + 1000 : piece + 1));
      const h = s.rockTop;
      const v = (p, w, y) => [p[0] + nx * w, y, p[1] + nz * w];
      pushPavilionQuad(rock, [v(p0, 0, h), v(p1, 0, h), v(p1, 0, s.platformTop), v(p0, 0, s.platformTop)],
        [nx, 0, nz]);
      pushPavilionQuad(rock, [v(p0, 0, h), v(p0, w0, h - 0.05), v(p1, w1, h - 0.05), v(p1, 0, h)],
        normalize([nx * 0.15, 1, nz * 0.15]));
      pushPavilionQuad(rock, [v(p0, w0, s.bottom), v(p1, w1, s.bottom), v(p1, w1, h - 0.05), v(p0, w0, h - 0.05)],
        [nx, 0, nz]);
    }
  });
  return { top: finishPavilionMesh(top), rock: finishPavilionMesh(rock) };
}

// 일반(비볼록 포함) 다각형을 꼭짓점마다 miter 방식으로 d 만큼 바깥으로 민다.
function libraryOffsetPolygon(ring, d) {
  const sign = polygonSignedArea(ring) >= 0 ? 1 : -1;
  return ring.map((p, i) => {
    const prev = ring[(i + ring.length - 1) % ring.length];
    const next = ring[(i + 1) % ring.length];
    const normalOf = (a, b) => {
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const length = Math.hypot(dx, dz) || 1;
      return [sign * dz / length, sign * -dx / length];
    };
    const n0 = normalOf(prev, p);
    const n1 = normalOf(p, next);
    const sum = [n0[0] + n1[0], n0[1] + n1[1]];
    const sumLength = Math.hypot(sum[0], sum[1]) || 1;
    const miter = [sum[0] / sumLength, sum[1] / sumLength];
    const scale = d / Math.max(0.3, miter[0] * n1[0] + miter[1] * n1[1]);
    return [p[0] + miter[0] * scale, p[1] + miter[1] * scale];
  });
}

// 변마다 실제 바깥 법선(면적 부호 기준, 오목 다각형에서도 정확)
function libraryEdgeNormal(ring, a, b) {
  const sign = polygonSignedArea(ring) >= 0 ? 1 : -1;
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const length = Math.hypot(dx, dz);
  return [sign * dz / length, sign * -dx / length, length];
}

// ㄱ자(6각형) 외곽을 두 직사각형 날개로 나눈다. 실패하면 null.
function splitLibraryWings(ring) {
  if (ring.length !== 6) return null;
  const sign = polygonSignedArea(ring) >= 0 ? 1 : -1;
  const reflex = ring.findIndex((p, i) => {
    const prev = ring[(i + 5) % 6];
    const next = ring[(i + 1) % 6];
    return sign * libraryCross2(prev, p, next) < 0;
  });
  if (reflex < 0) return null;
  const at = (k) => ring[(reflex + k + 6) % 6];
  const A = at(-2);
  const B = at(-1);
  const C = at(0);
  const D = at(1);
  const E = at(2);
  const F = at(3);
  const G = [C[0] + A[0] - B[0], C[1] + A[1] - B[1]];
  return [[A, B, C, G], [G, D, E, F]];
}

// 직사각형 날개 하나의 팔작풍 지붕. 처마 모서리는 들고, 변 가운데는 처지게.
function appendWingRoof(builder, rect, eaveY, settings) {
  const center = ringCentroid(rect);
  const edge0 = Math.hypot(rect[1][0] - rect[0][0], rect[1][1] - rect[0][1]);
  const edge1 = Math.hypot(rect[2][0] - rect[1][0], rect[2][1] - rect[1][1]);
  // c0-c1 이 긴 변이 되도록 회전
  const corners = edge0 >= edge1 ? rect : [rect[1], rect[2], rect[3], rect[0]];
  const longLength = Math.max(edge0, edge1);
  const shortLength = Math.min(edge0, edge1);
  const eave = libraryOffsetConvex(corners, settings.roofOverhang);
  const lift = 0.38;
  const c = eave.map(([x, z]) => [x, eaveY + lift, z]);
  const mid = (a, b) => [(a[0] + b[0]) * 0.5, eaveY, (a[2] + b[2]) * 0.5];
  const m01 = mid(c[0], c[1]);
  const m12 = mid(c[1], c[2]);
  const m23 = mid(c[2], c[3]);
  const m30 = mid(c[3], c[0]);
  const axis = [(corners[1][0] - corners[0][0]) / longLength, (corners[1][1] - corners[0][1]) / longLength];
  const ridgeHalf = Math.max(0.5, longLength * 0.5 - shortLength * 0.32);
  const ridgeY = eaveY + settings.roofRise;
  const r0 = [center[0] - axis[0] * ridgeHalf, ridgeY, center[1] - axis[1] * ridgeHalf];
  const r1 = [center[0] + axis[0] * ridgeHalf, ridgeY, center[1] + axis[1] * ridgeHalf];

  const tri = (p0, p1, p2) => {
    let normal = normalize(cross(
      [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]],
      [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]]
    ));
    if (normal[1] < 0) normal = normal.map((v) => -v);
    const base = builder.positions.length / 3;
    builder.positions.push(...p0, ...p1, ...p2);
    for (let k = 0; k < 3; k++) builder.normals.push(...normal);
    builder.uvs.push(0, 0, 1, 0, 0.5, 1);
    builder.indices.push(base, base + 1, base + 2);
  };
  // 긴 변(앞뒤) 두 면
  tri(c[0], m01, r0); tri(m01, r1, r0); tri(m01, c[1], r1);
  tri(c[2], m23, r1); tri(m23, r0, r1); tri(m23, c[3], r0);
  // 짧은 변(합각 쪽) 두 면
  tri(c[1], m12, r1); tri(m12, c[2], r1);
  tri(c[3], m30, r0); tri(m30, c[0], r0);

  // 윗면만 들고, 아랫선은 벽 상단과 겹치게 내려 지붕이 떠 보이지 않게 한다.
  // 윗면과 밑면 사이는 아래의 처마 앞면으로 막아 하나의 지붕으로 연결한다.
  const eaveOutline = [c[0], m01, c[1], m12, c[2], m23, c[3], m30];
  const underY = eaveY - 0.12;
  const underside = eaveOutline.map(([x, , z]) => [x, underY, z]);
  const base = builder.positions.length / 3;
  underside.forEach(([x, y, z]) => {
    builder.positions.push(x, y, z);
    builder.normals.push(0, -1, 0);
    builder.uvs.push(0, 0);
  });
  for (let k = 1; k < 7; k++) builder.indices.push(base, base + k, base + k + 1);

  // 처마 앞면을 막아 윗면과 밑면이 한 덩어리로 이어지게 한다.
  eaveOutline.forEach((top0, index) => {
    const next = (index + 1) % eaveOutline.length;
    const top1 = eaveOutline[next];
    const bottom0 = underside[index];
    const bottom1 = underside[next];
    const normal = normalize(cross(
      [top1[0] - top0[0], top1[1] - top0[1], top1[2] - top0[2]],
      [bottom0[0] - top0[0], bottom0[1] - top0[1], bottom0[2] - top0[2]]
    ));
    pushPavilionQuad(builder, [top0, top1, bottom1, bottom0], normal);
  });

  return { r0, r1 };
}

function createLibraryMeshes(info) {
  const s = PAVILION_SETTINGS;
  const L = LIBRARY_SETTINGS;
  const cube = createCube();
  const footprint = info.footprint;
  const baseY = s.platformTop + L.plinthHeight;
  const wallTop = baseY + L.wallHeight;

  // 건물 돌 기단: 오목 외곽을 miter 로 넓혀 세운다.
  const plinth = createPavilionBuilder();
  appendPrism(plinth, libraryOffsetPolygon(footprint, L.plinthOffset), s.platformTop, baseY, 1 / 3);

  const walls = createPavilionBuilder();
  const doors = createPavilionBuilder();
  const timber = createPavilionBuilder();
  const beams = createPavilionBuilder();

  footprint.forEach((a, i) => {
    const b = footprint[(i + 1) % footprint.length];
    const [nx, nz, length] = libraryEdgeNormal(footprint, a, b);
    const dir = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
    pushPavilionQuad(walls,
      [[a[0], baseY, a[1]], [b[0], baseY, b[1]], [b[0], wallTop, b[1]], [a[0], wallTop, a[1]]],
      [nx, 0, nz]);

    const bays = Math.max(1, Math.round(length / L.bayLength));
    const bay = length / bays;
    for (let k = 0; k <= bays; k++) {
      // 칸 사이 기둥 (모서리 기둥은 아래에서 한 번만)
      if (k > 0 && k < bays) {
        const t = k * bay;
        appendPavilionCube(timber, cube, multiply(
          translation(a[0] + dir[0] * t + nx * 0.05, (baseY + wallTop) * 0.5, a[1] + dir[1] * t + nz * 0.05),
          scaling(0.2, L.wallHeight * 0.5, 0.2)
        ));
      }
      if (k === bays) break;
      // 칸마다 문살 창호 한 짝
      const t0 = k * bay + 0.38;
      const t1 = (k + 1) * bay - 0.38;
      const bottom = baseY + 0.45;
      const top = wallTop - 0.7;
      if (t1 - t0 < 0.6) continue;
      const at = (t, y, extra = 0) => [
        a[0] + dir[0] * t + nx * (0.03 + extra), y, a[1] + dir[1] * t + nz * (0.03 + extra),
      ];
      pushPavilionQuad(doors, [at(t0, bottom), at(t1, bottom), at(t1, top), at(t0, top)], [nx, 0, nz]);
      const columns = Math.max(2, Math.round((t1 - t0) / 0.7));
      for (let c = 1; c < columns; c++) {
        const p = at(t0 + (t1 - t0) * (c / columns), 0, 0.02);
        appendPavilionCube(timber, cube, multiplyAll(
          translation(p[0], (bottom + top) * 0.5, p[2]),
          rotationY(Math.atan2(dir[0], dir[1])),
          scaling(0.025, (top - bottom) * 0.5, 0.02)
        ));
      }
      [0.33, 0.66].forEach((f) => {
        const y = bottom + (top - bottom) * f;
        const p0 = at(t0, 0, 0.02);
        const p1 = at(t1, 0, 0.02);
        appendPavilionBar(timber, cube, [p0[0], p0[2]], [p1[0], p1[2]], y, 0.02, 0.025);
      });
      // 창호 위아래 틀
      const p0 = at(t0, 0, 0.02);
      const p1 = at(t1, 0, 0.02);
      appendPavilionBar(timber, cube, [p0[0], p0[2]], [p1[0], p1[2]], bottom, 0.04, 0.05);
      appendPavilionBar(timber, cube, [p0[0], p0[2]], [p1[0], p1[2]], top, 0.04, 0.05);
    }

    // 단청 띠(창방)
    appendPavilionBar(beams, cube,
      [a[0] + nx * 0.07, a[1] + nz * 0.07],
      [b[0] + nx * 0.07, b[1] + nz * 0.07],
      wallTop - 0.22, 0.1, 0.22);
  });
  footprint.forEach(([x, z]) => {
    appendPavilionCube(timber, cube, multiply(
      translation(x, (baseY + wallTop) * 0.5, z),
      scaling(0.22, L.wallHeight * 0.5, 0.22)
    ));
  });

  // 지붕: ㄱ자면 두 날개, 아니면 전체 외곽으로 한 덩어리
  const roof = createPavilionBuilder();
  const ridge = createPavilionBuilder();
  const wings = splitLibraryWings(footprint);
  if (wings) {
    wings.forEach((rect) => {
      const { r0, r1 } = appendWingRoof(roof, rect, wallTop + 0.05, L);
      appendPavilionBar(ridge, cube, [r0[0], r0[2]], [r1[0], r1[2]], r0[1] + 0.12, 0.2, 0.18);
      [r0, r1].forEach(([x, y, z]) => {
        appendPavilionCube(ridge, cube, multiply(translation(x, y + 0.38, z), scaling(0.22, 0.2, 0.22)));
      });
    });
  } else {
    const data = createHanokRoofMeshData({ ...info.building, name: LIBRARY_NAME });
    const offset = wallTop - getBuildingHeight(info.building);
    for (let i = 0; i < data.positions.length; i += 3) {
      roof.positions.push(data.positions[i], data.positions[i + 1] + offset, data.positions[i + 2]);
    }
    roof.normals.push(...data.normals);
    roof.uvs.push(...data.uvs);
    roof.indices.push(...data.indices);
  }

  return {
    plinth: finishPavilionMesh(plinth),
    walls: finishPavilionMesh(walls),
    doors: finishPavilionMesh(doors),
    timber: finishPavilionMesh(timber),
    beams: finishPavilionMesh(beams),
    roof: finishPavilionMesh(roof),
    ridge: finishPavilionMesh(ridge),
  };
}

// 실제 연화정처럼 건물이 둘러싸지 않은 안마당 쪽에만 낮은 돌담을 잇는다.
// 긴 변을 통째로 제외하지 않고 짧게 나눠 판정해, 건물 모서리부터 자연스럽게 이어지게 한다.
function createLibraryWallMeshes(info, openings) {
  const s = PAVILION_SETTINGS;
  const L = LIBRARY_SETTINGS;
  const cube = createCube();
  const tile = createSphere(5, 6);
  const base = createPavilionBuilder();
  const trim = createPavilionBuilder();
  const body = createPavilionBuilder();
  const courses = createPavilionBuilder();
  const tileEnds = createPavilionBuilder();
  const cap = createPavilionBuilder();
  // 기존 담장 모양은 유지하고 위치만 물가 쪽(오른쪽)으로 이동한다.
  const wallLine = libraryOffsetConvex(info.site, -0.45);
  const wallCenter = ringCentroid(wallLine);
  const baseHeight = 0.46;
  const trimHeight = 0.1;
  const bodyHeight = L.wallHeightCourtyard - baseHeight - trimHeight;
  const segmentLength = 0.4;
  const buildingClearance = 1.6;
  // 기둥 바깥면(1.18m)보다 담장 중심선을 더 일찍 끝낸다.
  // 폭 0.32m인 기와 덮개의 끝만 기둥에 닿아 통행 공간을 침범하지 않는다.
  const gateHalfWidth = 1.5;

  wallLine.forEach((a, i) => {
    const b = wallLine[(i + 1) % wallLine.length];
    const [nx, nz] = outwardEdgeNormal(a, b, wallCenter);
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const dir = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
    const steps = Math.max(1, Math.ceil(length / segmentLength));
    for (let step = 0; step < steps; step++) {
      const t0 = length * step / steps;
      const t1 = length * (step + 1) / steps;
      const tm = (t0 + t1) * 0.5;
      const mid = [a[0] + dir[0] * tm, a[1] + dir[1] * tm];
      // 건물 바로 옆 변에는 담장을 두지 않고, ㄱ자 안마당의 열린 변에만 둔다.
      if (libraryDistanceToRing(mid, info.footprint) < buildingClearance) continue;
      // 검은 기와 덮개의 폭까지 고려한 문 여유 공간을 비운다.
      if (info.gates.some((gate) =>
        Math.hypot(gate.center[0] - mid[0], gate.center[1] - mid[1]) < gateHalfWidth)) {
        continue;
      }
      // 다리가 닿는 곳은 사람과 드론이 지날 수 있도록 조금 더 넓게 비운다.
      if (openings.some((opening) => Math.hypot(opening[0] - mid[0], opening[1] - mid[1]) < L.gateClearance)) {
        continue;
      }
      const snapToGatePillar = (point) => {
        let snapped = point;
        let nearest = Infinity;
        info.gates.forEach((gate) => {
          const distanceToGate = Math.hypot(point[0] - gate.center[0], point[1] - gate.center[1]);
          if (distanceToGate > gateHalfWidth + 0.22) return;
          [-1, 1].forEach((side) => {
            const pillar = [
              gate.center[0] + gate.axis[0] * gateHalfWidth * side,
              gate.center[1] + gate.axis[1] * gateHalfWidth * side,
            ];
            const distance = Math.hypot(point[0] - pillar[0], point[1] - pillar[1]);
            if (distance < nearest) {
              nearest = distance;
              snapped = pillar;
            }
          });
        });
        return snapped;
      };
      const p0 = snapToGatePillar([a[0] + dir[0] * t0, a[1] + dir[1] * t0]);
      const p1 = snapToGatePillar([a[0] + dir[0] * t1, a[1] + dir[1] * t1]);
      appendPavilionBar(base, cube, p0, p1, s.platformTop + baseHeight * 0.5, 0.22, baseHeight * 0.5);
      appendPavilionBar(trim, cube, p0, p1,
        s.platformTop + baseHeight + trimHeight * 0.5, 0.24, trimHeight * 0.5);
      appendPavilionBar(body, cube, p0, p1,
        s.platformTop + baseHeight + trimHeight + bodyHeight * 0.5, 0.18, bodyHeight * 0.5);
      // 황토색 몸체의 얇은 가로 줄로 사진의 층층이 쌓인 벽돌 느낌을 낸다.
      [0.1, 0.22, 0.34].forEach((offset) => {
        appendPavilionBar(courses, cube, p0, p1,
          s.platformTop + baseHeight + trimHeight + offset, 0.19, 0.012);
      });
      appendPavilionBar(cap, cube, p0, p1, s.platformTop + L.wallHeightCourtyard + 0.06, 0.32, 0.08);
      const tileMid = [(p0[0] + p1[0]) * 0.5, (p0[1] + p1[1]) * 0.5];
      appendPavilionCube(tileEnds, tile, multiply(
        translation(
          tileMid[0] + nx * 0.25,
          s.platformTop + L.wallHeightCourtyard - 0.01,
          tileMid[1] + nz * 0.25
        ),
        scaling(0.075, 0.075, 0.055)
      ));
    }
  });
  return {
    base: finishPavilionMesh(base),
    trim: finishPavilionMesh(trim),
    body: finishPavilionMesh(body),
    courses: finishPavilionMesh(courses),
    tileEnds: finishPavilionMesh(tileEnds),
    cap: finishPavilionMesh(cap),
  };
}

function initLibrary(renderer, data, bridgePolylines) {
  const info = findLibrarySite(data);
  if (!info) return { library: null, polylines: bridgePolylines, openEnds: [] };
  const clipped = clipPolylinesOutsideSite(bridgePolylines, info.site);
  const toGpu = (parts) => Object.fromEntries(
    Object.entries(parts).map(([key, meshData]) => [key, renderer.createMesh(meshData)])
  );
  const siteData=createLibrarySiteMeshes(info.site);
  const library = {
    info,
    site: toGpu(siteData),
    surfaceData:siteData.top,
    building: toGpu(createLibraryMeshes(info)),
    walls: toGpu(createLibraryWallMeshes(info, clipped.openEnds)),
  };
  return { library, polylines: clipped.polylines, openEnds: clipped.openEnds };
}

function drawLibrary(renderer, library, textures) {
  if (!library) return;
  const model = identity();
  renderer.drawMesh(library.site.top, model, {
    baseColor: [0.86, 0.84, 0.8], texture: textures.path,
    ambient: 0.9, diffuse: 0.85, specular: 0.08, shininess: 8,
  });
  renderer.drawMesh(library.site.rock, model, { baseColor: [0.5, 0.49, 0.46], specular: 0.06, shininess: 8 });
  renderer.drawMesh(library.walls.base, model, { baseColor: [0.72, 0.7, 0.65], specular: 0.08, shininess: 8 });
  renderer.drawMesh(library.walls.trim, model, { baseColor: [0.8, 0.77, 0.7], specular: 0.08, shininess: 8 });
  renderer.drawMesh(library.walls.body, model, { baseColor: [0.56, 0.38, 0.22], specular: 0.05, shininess: 8 });
  renderer.drawMesh(library.walls.courses, model, { baseColor: [0.34, 0.22, 0.13], specular: 0.04, shininess: 6 });
  renderer.drawMesh(library.walls.tileEnds, model, { baseColor: [0.9, 0.88, 0.82], specular: 0.12, shininess: 12 });
  renderer.drawMesh(library.walls.cap, model, { baseColor: [0.13, 0.15, 0.15], specular: 0.25, shininess: 20 });

  const b = library.building;
  renderer.drawMesh(b.plinth, model, {
    baseColor: [0.74, 0.72, 0.68], texture: textures.path, specular: 0.06, shininess: 8,
  });
  renderer.drawMesh(b.walls, model, { baseColor: [0.62, 0.42, 0.24], specular: 0.1, shininess: 12 });
  renderer.drawMesh(b.doors, model, { baseColor: [0.9, 0.8, 0.62], specular: 0.06 });
  renderer.drawMesh(b.timber, model, { baseColor: [0.5, 0.31, 0.16], specular: 0.12, shininess: 14 });
  renderer.drawMesh(b.beams, model, { baseColor: [0.2, 0.42, 0.36], specular: 0.12, shininess: 14 });
  renderer.drawMesh(b.roof, model, {
    baseColor: [0.2, 0.22, 0.23], ambient: 0.8, diffuse: 0.78, specular: 0.28, shininess: 24,
  });
  renderer.drawMesh(b.ridge, model, { baseColor: [0.13, 0.15, 0.15], specular: 0.3, shininess: 24 });
}

window.initLibrary = initLibrary;
window.drawLibrary = drawLibrary;
