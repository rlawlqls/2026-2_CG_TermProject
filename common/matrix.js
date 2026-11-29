'use strict';

// ============================================================================
// 공통 행렬 연산 (HW2 common/matrix.js 기반)
// - 모든 mat4는 column-major Float32Array(16)
// - 곱셈 순서: P × V × M × position
// - 새 함수는 아래쪽 "확장" 구역에 추가하고 팀원에게 공유합니다.
// ============================================================================

// ---- HW2 matrix.js 원본 ----------------------------------------------------

function multiply(a, b) {
  const result = new Float32Array(16);

  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 4; row++) {
      for (let k = 0; k < 4; k++) {
        result[column * 4 + row] +=
          a[k * 4 + row] * b[column * 4 + k];
      }
    }
  }

  return result;
}

function translation(x, y, z) {
  return new Float32Array([
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    x, y, z, 1,
  ]);
}

// HW2: scaling(s) 균일 스케일 → 확장: scaling(sx, sy, sz) 비균일 스케일도 허용
function scaling(sx, sy = sx, sz = sx) {
  return new Float32Array([
    sx, 0, 0, 0,
    0, sy, 0, 0,
    0, 0, sz, 0,
    0, 0, 0, 1,
  ]);
}

function rotationY(angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);

  return new Float32Array([
    c, 0, -s, 0,
    0, 1, 0, 0,
    s, 0, c, 0,
    0, 0, 0, 1,
  ]);
}

function perspective(fieldOfView, aspect, near, far) {
  const f = 1 / Math.tan(fieldOfView / 2);
  const range = 1 / (near - far);

  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (near + far) * range, -1,
    0, 0, 2 * near * far * range, 0,
  ]);
}

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function normalize(vector) {
  const length = Math.hypot(vector[0], vector[1], vector[2]);
  return vector.map((value) => value / length);
}

function lookAt(eye, target, up) {
  const zAxis = normalize([
    eye[0] - target[0],
    eye[1] - target[1],
    eye[2] - target[2],
  ]);
  const xAxis = normalize(cross(up, zAxis));
  const yAxis = cross(zAxis, xAxis);

  return new Float32Array([
    xAxis[0], yAxis[0], zAxis[0], 0,
    xAxis[1], yAxis[1], zAxis[1], 0,
    xAxis[2], yAxis[2], zAxis[2], 0,
    -dot(xAxis, eye), -dot(yAxis, eye), -dot(zAxis, eye), 1,
  ]);
}

// ---- 확장 (Term Project에서 추가) -------------------------------------------

function identity() {
  return translation(0, 0, 0);
}

function rotationX(angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);

  return new Float32Array([
    1, 0, 0, 0,
    0, c, s, 0,
    0, -s, c, 0,
    0, 0, 0, 1,
  ]);
}

function rotationZ(angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);

  return new Float32Array([
    c, s, 0, 0,
    -s, c, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1,
  ]);
}

// 여러 행렬을 왼쪽부터 차례로 곱합니다. multiplyAll(A, B, C) = A × B × C
function multiplyAll(...matrices) {
  return matrices.reduce((acc, m) => multiply(acc, m));
}

// Model Matrix 3×3의 역전치 행렬. 비균일 스케일에서도 법선 방향을 유지합니다.
// (HW1 lib/gl-matrix-min.js 의 mat3.normalFromMat4 사용)
function normalMatrix(modelMatrix) {
  const out = new Float32Array(9);
  glMatrix.mat3.normalFromMat4(out, modelMatrix);
  return out;
}

// 점 변환 (w = 1): 위치 벡터를 world 좌표로 옮길 때 사용
function transformPoint(m, p) {
  return [
    m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
    m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
    m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
  ];
}

// 방향 변환 (w = 0): 이동 성분을 무시하고 회전/스케일만 적용
function transformDirection(m, d) {
  return [
    m[0] * d[0] + m[4] * d[1] + m[8] * d[2],
    m[1] * d[0] + m[5] * d[1] + m[9] * d[2],
    m[2] * d[0] + m[6] * d[1] + m[10] * d[2],
  ];
}
