'use strict';

// B: Low-poly footbridge. A passes the actual OSM polyline when available.
// The old temporary placement remains as a fallback for compatibility.
function drawBridge(renderer, meshes, polyline = null) {
  const wood = { baseColor: [0.52, 0.34, 0.2], specular: 0.12 };
  const rail = { baseColor: [0.36, 0.25, 0.16], specular: 0.1 };
  const cube = meshes.cube;
  const points = polyline && polyline.length >= 2
    ? polyline
    : [[20, -6.5], [20, 16.5]];

  for (let i = 0; i < points.length - 1; i++) {
    const [x0, z0] = points[i];
    const [x1, z1] = points[i + 1];
    const dx = x1 - x0;
    const dz = z1 - z0;
    const length = Math.hypot(dx, dz);
    if (length < 1e-5) continue;

    const centerX = (x0 + x1) * 0.5;
    const centerZ = (z0 + z1) * 0.5;
    const yaw = Math.atan2(dx, dz);
    const segmentRoot = multiply(translation(centerX, 0, centerZ), rotationY(yaw));
    const model = (localX, y, localZ, sx, sy, sz) => multiplyAll(
      segmentRoot,
      translation(localX, y, localZ),
      scaling(sx, sy, sz)
    );

    // createCube()의 한 변은 2이므로 scale 값은 실제 크기의 절반이다.
    renderer.drawMesh(cube, model(0, 0.38, 0, 1.45, 0.14, length * 0.5 + 0.08), wood);

    [-1.22, 1.22].forEach((side) => {
      renderer.drawMesh(cube, model(side, 1.15, 0, 0.065, 0.065, length * 0.5 + 0.08), rail);
      const postPositions = [-length * 0.5];
      if (length > 12) postPositions.push(0);
      if (i === points.length - 2) postPositions.push(length * 0.5);
      postPositions.forEach((localZ) => {
        renderer.drawMesh(cube, model(side, 0.78, localZ, 0.075, 0.5, 0.075), rail);
      });
    });
  }
}

window.drawBridge = drawBridge;
