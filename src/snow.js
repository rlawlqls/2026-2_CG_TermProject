'use strict';

// ============================================================================
// 눈 내림 효과 (담당: A) — 개인 자유 기능 (A)
// 계약: initSnow(renderer) → snow
//       updateSnow(snow, dt, eye)
//       drawSnow(renderer, snow, view, projection)
//
// 구현 방향 (계획서 5.6):
//   - 카메라 주변 제한된 공간에 입자 300~800개
//   - 매 프레임 아래로 이동, 바닥에 닿으면 위쪽에서 재생성
//   - GL_POINTS + 별도의 간단한 shader (renderer.createProgram 사용)
//   - 하나의 동적 Buffer (gl.DYNAMIC_DRAW + bufferSubData)
//   - drawSnow 후에는 renderer.beginFrame 이 다음 프레임에 기본 program 을 다시 설정합니다.
// ============================================================================

const SNOW_COUNT = 600;
const SNOW_HALF_WIDTH = 42;
const SNOW_HALF_DEPTH = 42;
const SNOW_HALF_HEIGHT = 24;

const SNOW_VERTEX_SHADER = `
  attribute vec3 aPosition;
  uniform mat4 uViewProjectionMatrix;

  void main() {
    vec4 clipPosition = uViewProjectionMatrix * vec4(aPosition, 1.0);
    gl_Position = clipPosition;
    gl_PointSize = clamp(70.0 / max(clipPosition.w, 1.0), 2.0, 5.5);
  }
`;

const SNOW_FRAGMENT_SHADER = `
  precision mediump float;

  void main() {
    vec2 fromCenter = gl_PointCoord - vec2(0.5);
    float radiusSquared = dot(fromCenter, fromCenter);
    if (radiusSquared > 0.25) discard;
    float alpha = 1.0 - smoothstep(0.06, 0.25, radiusSquared);
    gl_FragColor = vec4(0.92, 0.96, 1.0, alpha * 0.9);
  }
`;

function randomRange(min, max) {
  return min + Math.random() * (max - min);
}

function resetSnowParticle(snow, index, center, atTop = false) {
  const offset = index * 3;
  const bottom = Math.max(0.3, center[1] - SNOW_HALF_HEIGHT);
  const top = center[1] + SNOW_HALF_HEIGHT;
  snow.positions[offset] = center[0] + randomRange(-SNOW_HALF_WIDTH, SNOW_HALF_WIDTH);
  snow.positions[offset + 1] = atTop ? randomRange(top - 4, top) : randomRange(bottom, top);
  snow.positions[offset + 2] = center[2] + randomRange(-SNOW_HALF_DEPTH, SNOW_HALF_DEPTH);
  snow.fallSpeeds[index] = randomRange(4.0, 8.5);
  snow.driftX[index] = randomRange(-0.8, 0.8);
  snow.driftZ[index] = randomRange(-0.45, 0.45);
}

function initSnow(renderer) {
  const gl = renderer.gl;
  const program = renderer.createProgram(SNOW_VERTEX_SHADER, SNOW_FRAGMENT_SHADER);
  const snow = {
    gl,
    count: SNOW_COUNT,
    program,
    positionLocation: gl.getAttribLocation(program, 'aPosition'),
    viewProjectionLocation: gl.getUniformLocation(program, 'uViewProjectionMatrix'),
    positionBuffer: gl.createBuffer(),
    positions: new Float32Array(SNOW_COUNT * 3),
    fallSpeeds: new Float32Array(SNOW_COUNT),
    driftX: new Float32Array(SNOW_COUNT),
    driftZ: new Float32Array(SNOW_COUNT),
  };

  const initialCenter = [0, 12, 0];
  for (let index = 0; index < snow.count; index++) {
    resetSnowParticle(snow, index, initialCenter);
  }

  gl.bindBuffer(gl.ARRAY_BUFFER, snow.positionBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, snow.positions, gl.DYNAMIC_DRAW);
  return snow;
}

function updateSnow(snow, dt, center) {
  const bottom = Math.max(0.3, center[1] - SNOW_HALF_HEIGHT);
  for (let index = 0; index < snow.count; index++) {
    const offset = index * 3;
    snow.positions[offset] += snow.driftX[index] * dt;
    snow.positions[offset + 1] -= snow.fallSpeeds[index] * dt;
    snow.positions[offset + 2] += snow.driftZ[index] * dt;

    const outsideHorizontalVolume =
      Math.abs(snow.positions[offset] - center[0]) > SNOW_HALF_WIDTH
      || Math.abs(snow.positions[offset + 2] - center[2]) > SNOW_HALF_DEPTH;
    if (snow.positions[offset + 1] < bottom || outsideHorizontalVolume) {
      resetSnowParticle(snow, index, center, true);
    }
  }

  const gl = snow.gl;
  gl.bindBuffer(gl.ARRAY_BUFFER, snow.positionBuffer);
  gl.bufferSubData(gl.ARRAY_BUFFER, 0, snow.positions);
}

function drawSnow(renderer, snow, view, projection) {
  const gl = snow.gl;
  const blendEnabled = gl.isEnabled(gl.BLEND);
  const depthWrite = gl.getParameter(gl.DEPTH_WRITEMASK);
  const srcRGB = gl.getParameter(gl.BLEND_SRC_RGB);
  const dstRGB = gl.getParameter(gl.BLEND_DST_RGB);
  const srcAlpha = gl.getParameter(gl.BLEND_SRC_ALPHA);
  const dstAlpha = gl.getParameter(gl.BLEND_DST_ALPHA);

  gl.useProgram(snow.program);
  gl.uniformMatrix4fv(
    snow.viewProjectionLocation,
    false,
    multiply(projection, view)
  );
  gl.bindBuffer(gl.ARRAY_BUFFER, snow.positionBuffer);
  gl.enableVertexAttribArray(snow.positionLocation);
  gl.vertexAttribPointer(snow.positionLocation, 3, gl.FLOAT, false, 0, 0);

  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  gl.depthMask(false);
  try {
    gl.drawArrays(gl.POINTS, 0, snow.count);
  } finally {
    gl.depthMask(depthWrite);
    gl.blendFuncSeparate(srcRGB, dstRGB, srcAlpha, dstAlpha);
    if (!blendEnabled) gl.disable(gl.BLEND);
    gl.disableVertexAttribArray(snow.positionLocation);
  }
}

window.initSnow = initSnow;
window.updateSnow = updateSnow;
window.drawSnow = drawSnow;
