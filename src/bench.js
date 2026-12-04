'use strict';

// ============================================================================
// 공원 벤치
// - 육지 산책로 가장자리에 배치하고 좌석이 호수를 향하도록 회전한다.
// - 목재 슬랫 좌판·등받이와 어두운 금속 프레임을 저폴리 큐브로 구성한다.
// ============================================================================

function benchDistanceToSegment(point, a, b) {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const lengthSquared = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1,
    ((point[0] - a[0]) * dx + (point[1] - a[1]) * dz) / lengthSquared));
  return {
    distance: Math.hypot(point[0] - a[0] - dx * t, point[1] - a[1] - dz * t),
    point: [a[0] + dx * t, a[1] + dz * t],
  };
}

function benchNearestPointOnRing(point, ring) {
  let nearest = { distance: Infinity, point: ring[0] };
  for (let i = 0; i < ring.length; i++) {
    const candidate = benchDistanceToSegment(point, ring[i], ring[(i + 1) % ring.length]);
    if (candidate.distance < nearest.distance) nearest = candidate;
  }
  return nearest;
}

function benchPolylines(features) {
  return features.flatMap((feature) => feature.geometryType === 'Polygon'
    ? feature.coordinates
    : [feature.coordinates]);
}

function createBenchPlacements(data, landPaths, lakeRing, trees, lamps) {
  const parkRing = data.parkBoundary[0].coordinates[0];
  const paths = benchPolylines(landPaths);
  const buildingPoints = data.buildings.flatMap((feature) => feature.geometryType === 'Polygon'
    ? feature.coordinates[0]
    : []);
  const candidates = [];
  const nearestPathSegment = (point) => {
    let nearest = { distance: Infinity, dx: 1, dz: 0 };
    paths.forEach((line) => line.slice(0, -1).forEach((a, index) => {
      const b = line[index + 1];
      const result = benchDistanceToSegment(point, a, b);
      if (result.distance < nearest.distance) {
        nearest = { distance: result.distance, dx: b[0] - a[0], dz: b[1] - a[1] };
      }
    }));
    return nearest;
  };
  const farFrom = (point, points, minimum) => points.every(([x, z]) =>
    Math.hypot(point[0] - x, point[1] - z) >= minimum);

  paths.forEach((points, pathIndex) => {
    let walked = 0;
    for (let i = 0; i < points.length - 1; i++) {
      const [x0, z0] = points[i];
      const [x1, z1] = points[i + 1];
      const dx = x1 - x0;
      const dz = z1 - z0;
      const length = Math.hypot(dx, dz);
      if (length < 1e-5) continue;
      const spacing = 34;
      let nextDistance = spacing - ((walked + pathIndex * 9) % spacing);
      while (nextDistance < length) {
        const t = nextDistance / length;
        const center = [x0 + dx * t, z0 + dz * t];
        const nx = -dz / length;
        const nz = dx / length;
        [-1, 1].forEach((side) => {
          const point = [center[0] + nx * 3 * side, center[1] + nz * 3 * side];
          if (!isPointInsidePolygon(point, parkRing) || isPointInsidePolygon(point, lakeRing)) return;
          if (!farFrom(point, buildingPoints, 5.5)) return;
          if (!farFrom(point, trees, 3.4) || !farFrom(point, lamps, 3.6)) return;
          // 교차 산책로 한가운데 놓이는 후보를 제외한다. 원래 산책로와는 중심에서 3 떨어져 있다.
          const nearestPath = nearestPathSegment(point);
          if (nearestPath.distance < 2.45) return;
          const lake = benchNearestPointOnRing(point, lakeRing);
          // 호숫가 자연석 위에 걸치지 않도록 돌 경계보다 육지 쪽 후보만 사용한다.
          if (lake.distance < 4.5 || lake.distance > 30) return;
          candidates.push({
            point,
            lakePoint: lake.point,
            lakeDistance: lake.distance,
            pathYaw: Math.atan2(-nearestPath.dz, nearestPath.dx),
          });
        });
        nextDistance += spacing;
      }
      walked += length;
    }
  });

  candidates.sort((a, b) => a.lakeDistance - b.lakeDistance);
  const placements = [];
  candidates.forEach((candidate) => {
    if (placements.length >= 13) return;
    if (!placements.every((other) => Math.hypot(
      candidate.point[0] - other.x,
      candidate.point[1] - other.z
    ) >= 20)) return;
    const towardLakeX = candidate.lakePoint[0] - candidate.point[0];
    const towardLakeZ = candidate.lakePoint[1] - candidate.point[1];
    let yaw = candidate.pathYaw;
    const frontX = -Math.sin(yaw);
    const frontZ = -Math.cos(yaw);
    // 산책로와 평행한 두 방향 중 좌석 앞면(local -Z)이 호수를 향하는 쪽을 고른다.
    if (frontX * towardLakeX + frontZ * towardLakeZ < 0) yaw += Math.PI;
    placements.push({
      x: candidate.point[0],
      z: candidate.point[1],
      yaw,
    });
  });
  return placements;
}

function initBenches(renderer, data, landPaths, lakeRing, trees, lamps) {
  return {
    placements: createBenchPlacements(data, landPaths, lakeRing, trees, lamps),
    cube: renderer.createMesh(createCube()),
  };
}

function settleBenches(benches,heightAt){
  for(const bench of benches.placements){
    const root=multiply(translation(bench.x,0,bench.z),rotationY(bench.yaw));
    bench.footHeights=[];
    for(const x of [-1.58,1.58])for(const z of [-0.46,0.46]){
      const p=transformPoint(root,[x,0,z]);bench.footHeights.push(heightAt(p[0],p[2]));
    }
    bench.baseY=Math.min(...bench.footHeights);
  }
}

function drawBenches(renderer, benches) {
  if (!benches) return;
  const wood = {
    baseColor: [0.38, 0.19, 0.08], ambient: 0.78, diffuse: 0.82, specular: 0.22, shininess: 20,
  };
  const metal = {
    baseColor: [0.1, 0.12, 0.12], ambient: 0.68, diffuse: 0.72, specular: 0.5, shininess: 38,
  };
  benches.placements.forEach((bench) => {
    const baseY=bench.baseY??SURFACE_HEIGHTS.grass;
    const root = multiply(translation(bench.x, baseY, bench.z), rotationY(bench.yaw));
    const part = (x, y, z, sx, sy, sz, extraRotation = null) => multiplyAll(
      root,
      translation(x, y, z),
      ...(extraRotation ? [extraRotation] : []),
      scaling(sx, sy, sz)
    );

    // 양쪽 금속 프레임 사이에 끼워진 목재 좌판 5줄.
    for (let i = 0; i < 5; i++) {
      renderer.drawMesh(benches.cube, part(0, 0.82, -0.4 + i * 0.2, 1.48, 0.04, 0.085), wood);
    }
    // 검정 외곽 프레임 안에 들어가는 목재 등받이 4줄.
    for (let i = 0; i < 4; i++) {
      renderer.drawMesh(
        benches.cube,
        part(0, 1.05 + i * 0.19, 0.5, 1.48, 0.065, 0.045),
        wood
      );
    }
    // 좌판과 등받이의 양 끝을 감싸는 일체형 검정 금속 측면 프레임.
    [-1.58, 1.58].forEach((x,index) => {
      renderer.drawMesh(benches.cube, part(x, 0.42, -0.34, 0.075, 0.4, 0.075, rotationX(0.2)), metal);
      renderer.drawMesh(benches.cube, part(x, 0.42, 0.34, 0.075, 0.4, 0.075, rotationX(-0.16)), metal);
      renderer.drawMesh(benches.cube, part(x, 0.77, 0, 0.085, 0.075, 0.52), metal);
      renderer.drawMesh(benches.cube, part(x, 1.265, 0.52, 0.085, 0.42, 0.055), metal);
      // 받침발의 실제 밑면(local center - halfHeight)이 각 설치 면에 닿도록 합니다.
      const front=(bench.footHeights?.[index*2]??baseY)-baseY;
      const back=(bench.footHeights?.[index*2+1]??baseY)-baseY;
      renderer.drawMesh(benches.cube, part(x, front+0.035, -0.46, 0.13, 0.035, 0.12), metal);
      renderer.drawMesh(benches.cube, part(x, back+0.035, 0.46, 0.13, 0.035, 0.12), metal);
    });
  });
}

window.createBenchPlacements = createBenchPlacements;
window.initBenches = initBenches;
window.drawBenches = drawBenches;
