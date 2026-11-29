'use strict';

// B: Simple low-poly footbridge across the temporary pond in map.js.
// Reuses the map's cube mesh, so it needs no downloaded model or extra GPU buffers.
function drawBridge(renderer, meshes) {
  const wood = { baseColor: [0.52, 0.34, 0.2], specular: 0.12 };
  const rail = { baseColor: [0.36, 0.25, 0.16], specular: 0.1 };
  const cube = meshes.cube;

  renderer.drawMesh(cube, multiply(translation(20, 0.75, 5), scaling(2.3, 0.18, 11.5)), wood);

  [-2.05, 2.05].forEach((side) => {
    renderer.drawMesh(cube, multiply(translation(20 + side, 1.75, 5), scaling(0.08, 0.09, 11.5)), rail);
    [-5, 0, 5, 10, 15].forEach((z) => {
      renderer.drawMesh(cube, multiply(translation(20 + side, 1.3, z), scaling(0.1, 0.65, 0.1)), rail);
    });
  });
}

window.drawBridge = drawBridge;
