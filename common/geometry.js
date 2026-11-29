'use strict';

// ============================================================================
// 기본 도형 Mesh 생성 (담당: B, A와 공유)
//
// MeshData 규격 (모든 팀원 공통):
// {
//   positions: Float32Array, // xyz
//   normals:   Float32Array, // xyz, 정점별
//   uvs:       Float32Array, // uv, 정점별
//   indices:   Uint16Array,  // 삼각형, Mesh당 정점 65536개 이내
// }
//
// 기본 도형 규약: 모두 원점 중심, 반지름/반변 길이 1 (HW1 정육면체·HW2 구와 동일)
//   - Cube     : -1 ~ 1 (한 변 2)
//   - Sphere   : 반지름 1
//   - Cylinder : 반지름 1, y = -1 ~ 1 (높이 2), 축 = Y
//   - Plane    : XZ 평면, -1 ~ 1, 법선 +Y
// 크기·위치는 Model Matrix(scaling, translation)로 조절합니다.
// ============================================================================

function toMeshData(positions, normals, uvs, indices) {
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint16Array(indices),
  };
}

// HW2 task1_geometry.js createSphere 기반 (texCoords → uvs 로 이름만 통일)
function createSphere(latitudeBands = 24, longitudeBands = 24) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];

  for (let latitude = 0; latitude <= latitudeBands; latitude++) {
    const theta = latitude * Math.PI / latitudeBands;
    const sinTheta = Math.sin(theta);
    const cosTheta = Math.cos(theta);

    for (let longitude = 0; longitude <= longitudeBands; longitude++) {
      const phi = longitude * 2 * Math.PI / longitudeBands;

      const x = sinTheta * Math.cos(phi);
      const y = cosTheta;
      const z = sinTheta * Math.sin(phi);

      // 단위 구에서는 정점 위치와 법선 방향이 같습니다.
      positions.push(x, y, z);
      normals.push(x, y, z);
      uvs.push(longitude / longitudeBands, 1 - latitude / latitudeBands);
    }
  }

  for (let latitude = 0; latitude < latitudeBands; latitude++) {
    for (let longitude = 0; longitude < longitudeBands; longitude++) {
      const first = latitude * (longitudeBands + 1) + longitude;
      const second = first + longitudeBands + 1;

      // CCW from outside: the old order made the sphere face inward.
      indices.push(first, first + 1, second);
      indices.push(second, first + 1, second + 1);
    }
  }

  return toMeshData(positions, normals, uvs, indices);
}

// HW1 정육면체(중심 0, 한 변 2)에 면별 법선과 UV를 추가한 버전.
// 법선이 면마다 달라야 하므로 꼭짓점을 공유하지 않고 면당 4개(총 24개) 정점을 사용합니다.
function createCube() {
  // [법선, u축, v축] — 바깥에서 볼 때 CCW가 되도록 u × v = 법선
  const faces = [
    [[0, 0, 1], [1, 0, 0], [0, 1, 0]],   // 앞 (+Z)
    [[1, 0, 0], [0, 0, -1], [0, 1, 0]],  // 오른쪽 (+X)
    [[0, 0, -1], [-1, 0, 0], [0, 1, 0]], // 뒤 (-Z)
    [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],  // 왼쪽 (-X)
    [[0, 1, 0], [1, 0, 0], [0, 0, -1]],  // 위 (+Y)
    [[0, -1, 0], [1, 0, 0], [0, 0, 1]],  // 아래 (-Y)
  ];
  const corners = [[-1, -1, 0, 0], [1, -1, 1, 0], [1, 1, 1, 1], [-1, 1, 0, 1]];

  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];

  faces.forEach(([n, u, v], faceIndex) => {
    corners.forEach(([a, b, tu, tv]) => {
      positions.push(
        n[0] + a * u[0] + b * v[0],
        n[1] + a * u[1] + b * v[1],
        n[2] + a * u[2] + b * v[2]
      );
      normals.push(...n);
      uvs.push(tu, tv);
    });
    const base = faceIndex * 4;
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  });

  return toMeshData(positions, normals, uvs, indices);
}

// XZ 평면. uvRepeat > 1 이면 텍스처를 그만큼 반복합니다 (REPEAT wrap 필요).
function createPlane(uvRepeat = 1) {
  const positions = [-1, 0, 1, 1, 0, 1, 1, 0, -1, -1, 0, -1];
  const normals = [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0];
  const r = uvRepeat;
  const uvs = [0, 0, r, 0, r, r, 0, r];
  const indices = [0, 1, 2, 0, 2, 3];
  return toMeshData(positions, normals, uvs, indices);
}

// 옆면 + 위/아래 뚜껑. 나무 줄기, 가로등 기둥, 드론 지지대 등에 사용합니다.
function createCylinder(segments = 24) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];

  // 옆면
  for (let i = 0; i <= segments; i++) {
    const angle = (i / segments) * 2 * Math.PI;
    const x = Math.cos(angle);
    const z = Math.sin(angle);
    positions.push(x, -1, z, x, 1, z);
    normals.push(x, 0, z, x, 0, z);
    uvs.push(i / segments, 0, i / segments, 1);
  }
  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }

  // 뚜껑 (y = +1, y = -1)
  [1, -1].forEach((y) => {
    const center = positions.length / 3;
    positions.push(0, y, 0);
    normals.push(0, y, 0);
    uvs.push(0.5, 0.5);
    for (let i = 0; i <= segments; i++) {
      const angle = (i / segments) * 2 * Math.PI;
      const x = Math.cos(angle);
      const z = Math.sin(angle);
      positions.push(x, y, z);
      normals.push(0, y, 0);
      uvs.push(0.5 + 0.5 * x, 0.5 + 0.5 * z);
    }
    for (let i = 0; i < segments; i++) {
      if (y > 0) {
        indices.push(center, center + i + 2, center + i + 1);
      } else {
        indices.push(center, center + i + 1, center + i + 2);
      }
    }
  });

  return toMeshData(positions, normals, uvs, indices);
}

window.createSphere = createSphere;
window.createCube = createCube;
window.createPlane = createPlane;
window.createCylinder = createCylinder;
