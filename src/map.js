'use strict';

// ============================================================================
// 맵 생성 및 배치 (담당: A)
// 계약: initMap(renderer) → map,  drawMap(renderer, map)
//       map.bounds = { minX, maxX, minZ, maxZ } 를 드론·카메라와 공유
//
// 좌표계: 오른손 좌표계, X=동쪽, Y=위쪽, Z=남쪽(북쪽은 -Z), 1 world unit = 축소 후 1m
//
// 아래 내용은 동작 확인용 임시 배치입니다. 실제 지도 데이터로 교체하세요.
// TODO(A): assets/map/ 의 로컬 좌표 데이터로 지면·연못·산책로 Mesh 생성
// TODO(A): 건축물·다리·나무·가로등 배치, 잔디·보도·외벽 텍스처 적용
// ============================================================================

function initMap(renderer) {
  const map = {
    bounds: { minX: -100, maxX: 100, minZ: -100, maxZ: 100 },
    meshes: {
      ground: renderer.createMesh(createPlane(20)),   // 텍스처 20×20 반복
      cube: renderer.createMesh(createCube()),
      sphere: renderer.createMesh(createSphere(12, 12)),
      cylinder: renderer.createMesh(createCylinder(12)),
    },
    textures: {
      // 임시 체크무늬. 예: renderer.loadTexture('assets/textures/grass.png', { repeat: true })
      grass: renderer.createCheckerTexture(),
    },
    // 같은 Mesh 를 서로 다른 Model Matrix 로 재사용 (나무 예시)
    trees: [
      [-20, -15], [-28, -5], [-15, 10], [25, 20], [30, -25], [10, -30],
    ],
  };

  // 실제 이미지 텍스처 로딩 예시 (파일을 넣은 뒤 주석 해제)
  // renderer.loadTexture('assets/textures/grass.png', { repeat: true })
  //   .then((texture) => { map.textures.grass = texture; })
  //   .catch(console.error);

  return map;
}

function drawMap(renderer, map) {
  const { ground, cube, sphere, cylinder } = map.meshes;
  const b = map.bounds;

  // 지면: Plane(-1~1)을 맵 크기로 확대
  renderer.drawMesh(
    ground,
    scaling((b.maxX - b.minX) / 2, 1, (b.maxZ - b.minZ) / 2),
    { texture: map.textures.grass, specular: 0.05 }
  );

  // 임시 건물 (예: 연화정 도서관 자리)
  renderer.drawMesh(
    cube,
    multiply(translation(0, 4, -20), scaling(8, 4, 6)),
    { baseColor: [0.85, 0.8, 0.7], specular: 0.1 }
  );

  // 임시 연못 (납작한 원기둥) — 물은 Specular 강하게
  renderer.drawMesh(
    cylinder,
    multiply(translation(20, 0.05, 5), scaling(15, 0.05, 10)),
    { baseColor: [0.2, 0.45, 0.7], specular: 0.9, shininess: 64 }
  );

  // B's simple bridge is placed over the temporary pond.
  drawBridge(renderer, map.meshes);

  // 나무: 줄기(Cylinder) + 잎(Sphere)
  map.trees.forEach(([x, z]) => {
    renderer.drawMesh(
      cylinder,
      multiply(translation(x, 1.5, z), scaling(0.3, 1.5, 0.3)),
      { baseColor: [0.45, 0.3, 0.18] }
    );
    renderer.drawMesh(
      sphere,
      multiply(translation(x, 4, z), scaling(1.8)),
      { baseColor: [0.25, 0.55, 0.25], specular: 0.05 }
    );
  });
}

window.initMap = initMap;
window.drawMap = drawMap;
