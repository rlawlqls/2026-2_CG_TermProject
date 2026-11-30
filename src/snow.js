'use strict';

// ============================================================================
// 눈 내림 효과 (담당: A) — 개인 자유 기능 (A)
// 계약: initSnow(renderer, bounds) → snow
//       updateSnow(snow, dt, bounds, isInside)   ← isInside(x, z): 섬 안쪽 판정 (선택, C 가 전달)
//       drawSnow(renderer, snow, view, projection, lighting)
//
// 구현 방향 (계획서 5.6):
//   - 공원 전체 지도 경계에 입자를 균일하게 배치
//   - 매 프레임 아래로 이동, 바닥에 닿으면 위쪽에서 재생성
//   - GL_POINTS + 별도의 간단한 shader (renderer.createProgram 사용)
//   - 하나의 동적 Buffer (gl.DYNAMIC_DRAW + bufferSubData)
//   - drawSnow 후에는 renderer.beginFrame 이 다음 프레임에 기본 program 을 다시 설정합니다.
// ============================================================================

const SNOW_COUNT = 1200;
const SNOW_HORIZONTAL_PADDING = 8;
const SNOW_BOTTOM = 0.3;
const SNOW_TOP = 38;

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
  uniform float uDaylight;

  void main() {
    vec2 fromCenter = gl_PointCoord - vec2(0.5);
    float radiusSquared = dot(fromCenter, fromCenter);
    if (radiusSquared > 0.25) discard;
    float alpha = 1.0 - smoothstep(0.06, 0.25, radiusSquared);
    float brightness = mix(0.30, 1.0, uDaylight);
    float opacity = mix(0.45, 0.9, uDaylight);
    gl_FragColor = vec4(vec3(0.92, 0.96, 1.0) * brightness, alpha * opacity);
  }
`;

function randomRange(min, max) {
  return min + Math.random() * (max - min);
}

// isInside(x, z): 섬 안쪽 판정 (C, island.js createIslandMask). 주어지면 섬 안쪽에서만 생성한다.
// 지도 로딩 전처럼 없으면 기존처럼 bounds 직사각형 전체에 생성한다.
function resetSnowParticle(snow, index, bounds, atTop = false, isInside = null) {
  const offset = index * 3;
  // 섬 안쪽이 나올 때까지 다시 뽑는다 (섬이 bounds 의 대부분을 차지해 보통 1~2번이면 됨)
  for (let attempt = 0; attempt < 30; attempt++) {
    snow.positions[offset] = randomRange(
      bounds.minX - SNOW_HORIZONTAL_PADDING,
      bounds.maxX + SNOW_HORIZONTAL_PADDING
    );
    snow.positions[offset + 2] = randomRange(
      bounds.minZ - SNOW_HORIZONTAL_PADDING,
      bounds.maxZ + SNOW_HORIZONTAL_PADDING
    );
    if (!isInside || isInside(snow.positions[offset], snow.positions[offset + 2])) break;
  }
  snow.positions[offset + 1] = atTop
    ? randomRange(SNOW_TOP - 4, SNOW_TOP)
    : randomRange(SNOW_BOTTOM, SNOW_TOP);
  snow.fallSpeeds[index] = randomRange(4.0, 8.5);
  snow.driftX[index] = randomRange(-0.8, 0.8);
  snow.driftZ[index] = randomRange(-0.45, 0.45);
}

function initSnow(renderer, bounds) {
  const gl = renderer.gl;
  const program = renderer.createProgram(SNOW_VERTEX_SHADER, SNOW_FRAGMENT_SHADER);
  const snow = {
    gl,
    count: SNOW_COUNT,
    program,
    positionLocation: gl.getAttribLocation(program, 'aPosition'),
    viewProjectionLocation: gl.getUniformLocation(program, 'uViewProjectionMatrix'),
    daylightLocation: gl.getUniformLocation(program, 'uDaylight'),
    positionBuffer: gl.createBuffer(),
    positions: new Float32Array(SNOW_COUNT * 3),
    fallSpeeds: new Float32Array(SNOW_COUNT),
    driftX: new Float32Array(SNOW_COUNT),
    driftZ: new Float32Array(SNOW_COUNT),
  };

  for (let index = 0; index < snow.count; index++) {
    resetSnowParticle(snow, index, bounds);
  }

  gl.bindBuffer(gl.ARRAY_BUFFER, snow.positionBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, snow.positions, gl.DYNAMIC_DRAW);
  return snow;
}

function updateSnow(snow, dt, bounds, isInside = null) {
  for (let index = 0; index < snow.count; index++) {
    const offset = index * 3;
    snow.positions[offset] += snow.driftX[index] * dt;
    snow.positions[offset + 1] -= snow.fallSpeeds[index] * dt;
    snow.positions[offset + 2] += snow.driftZ[index] * dt;

    // 섬 밖(허공)으로 흘러나간 입자는 섬 안쪽 위에서 다시 생성한다.
    // 지도 로딩 직후 첫 프레임에는 직사각형 범위에 있던 입자 중 섬 밖 입자가 모두 여기서 옮겨진다.
    const outsideMap = isInside
      ? !isInside(snow.positions[offset], snow.positions[offset + 2])
      : snow.positions[offset] < bounds.minX - SNOW_HORIZONTAL_PADDING
        || snow.positions[offset] > bounds.maxX + SNOW_HORIZONTAL_PADDING
        || snow.positions[offset + 2] < bounds.minZ - SNOW_HORIZONTAL_PADDING
        || snow.positions[offset + 2] > bounds.maxZ + SNOW_HORIZONTAL_PADDING;
    if (snow.positions[offset + 1] < SNOW_BOTTOM || outsideMap) {
      resetSnowParticle(snow, index, bounds, true, isInside);
    }
  }

  const gl = snow.gl;
  gl.bindBuffer(gl.ARRAY_BUFFER, snow.positionBuffer);
  gl.bufferSubData(gl.ARRAY_BUFFER, 0, snow.positions);
}

function drawSnow(renderer, snow, view, projection, lighting) {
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
  // 자정 달빛(MOON_DIFFUSE=0.08)은 제외하고 태양광 세기만 0~1로 정규화한다.
  const daylight = Math.max(0, Math.min(1, (lighting.diffuse - 0.08) / 0.92));
  gl.uniform1f(snow.daylightLocation, daylight);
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
