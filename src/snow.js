'use strict';

// ============================================================================
// 눈 내림 효과 (담당: A) — 개인 자유 기능 (A)
// 계약: initSnow(renderer, bounds) → snow
//       updateSnow(snow, dt, bounds, isInside)   ← isInside(x, z): 섬 안쪽 판정 (선택, C 가 전달)
//       drawSnow(renderer, snow, view, projection, lighting, lights)
//         ← lights (선택): { eye, lampLights, bridgeLights, spotlight }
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

// 밤에도 보이는 눈 (C, 2026-12-05)
//   1) 밝기: 해가 지는 순간 바로 어두워지지 않게, 하늘 밝기보다 늘 조금 밝게 (하늘이 밝은 노을 무렵에도 눈이 하늘보다 어둡지 않음)
//   2) 조명: 가로등·다리 등갓 근처의 눈은 그 빛을 받아 밝게 빛남 (점광원 거리 감쇠, 입자마다 vertex shader 에서 계산)
//   3) 카메라 주변 층: 맵 전체에 흩어진 1200개만으로는 가까이에 눈이 몇 개 없어서, 카메라를 둘러싼 상자 안에 눈을 더 둔다.
//      상자 안 좌표를 카메라 기준으로 되풀이(mod)해서 그리므로 카메라가 어디로 가도 주변에 늘 눈이 있다.
const SNOW_SETTINGS = {
  fallSpeedScale: 0.8,    // 기존 낙하 속도의 80% (맵 전체·카메라 주변 층 공통)
  brightnessScale: 0.9,   // 기본 밝기만 10% 감소. 조명에 의한 발광은 별도 계산
  nightBrightness: 0.55,   // 밤 기본 밝기 (낮 = 1). 전: 0.30
  nightOpacity: 0.75,      // 밤 불투명도 (낮 = 0.9). 전: 0.45
  skyMargin: 0.18,         // 눈 밝기 ≥ 하늘 밝기(배경색 휘도) + 이 값
  lampGain: 0.9,           // 가로등·등갓 빛을 받는 세기
  pointScale: 88,          // 기존 110에서 20% 감소
  pointMin: 2.0,           // 기존 2.5에서 20% 감소
  pointMax: 6.4,           // 기존 8.0에서 20% 감소
  spotGain: 1.0,           // 탐조등에 의한 눈의 발광 세기
  nearCount: 2000,         // 카메라 주변 층 입자 수
  nearBox: [36, 18, 36],   // 카메라 주변 층 상자 크기 (x, y, z). 카메라 위아래 9 까지
};
const SNOW_MAX_LAMPS = 64;    // 가로등 점광원 최대 (renderer 와 같게)
const SNOW_MAX_BRIDGE = 48;   // 다리 등 점광원 최대 (bridge.js maxPointLights 와 같게)

const SNOW_VERTEX_SHADER = `
  attribute vec3 aPosition;
  uniform mat4 uViewProjectionMatrix;
  uniform vec3 uPoint;                 // x: 크기 배율, y: 최소, z: 최대 (픽셀)
  // 카메라 주변 층: 위치를 카메라 기준 상자 안으로 되풀이
  uniform bool uWrap;
  uniform vec3 uEye;
  uniform vec3 uBox;
  uniform vec2 uHeightRange;           // 눈이 내리는 높이 범위 (바닥, 꼭대기)
  // 점광원 (C): 가로등·다리 등. 색 × 세기는 JS 에서 곱해 넘김
  uniform vec3 uLampPositions[${SNOW_MAX_LAMPS}];
  uniform int uLampCount;
  uniform vec3 uLampLight;
  uniform vec2 uLampFalloff;           // x: 빛이 절반이 되는 거리, y: 이 거리 밖은 0
  uniform vec4 uBridgeLights[${SNOW_MAX_BRIDGE}];   // xyz: 위치, w: 세기 배율
  uniform int uBridgeLightCount;
  uniform vec3 uBridgeLight;
  uniform vec2 uBridgeFalloff;
  uniform bool uSpotEnabled;
  uniform vec3 uSpotPosition;
  uniform vec3 uSpotDirection;
  uniform vec3 uSpotLight;
  uniform vec2 uSpotAngles;
  uniform float uSpotRange;
  varying vec3 vLit;

  // 점광원 하나가 눈송이를 밝히는 정도: 1 / (1 + (d / radius)²) × 끝부분 smoothstep 소멸 (shaders.js pointLight 와 같은 감쇠)
  // 눈송이는 작은 알갱이라 면의 방향(N·L)이 없으므로 거리 감쇠만 씀
  float pointGlow(vec3 toLight, vec2 falloff) {
    float d = length(toLight);
    if (d >= falloff.y) return 0.0;
    float r = d / falloff.x;
    return (1.0 - smoothstep(falloff.y * 0.3, falloff.y, d)) / (1.0 + r * r);
  }

  void main() {
    vec3 p = aPosition;
    float visible = 1.0;
    if (uWrap) {
      p = uEye + mod(p - uEye + 0.5 * uBox, uBox) - 0.5 * uBox;
      // 상자 가장자리에서 서서히 사라지게 (먼 곳은 맵 전체 층이 맡음) + 눈 내리는 높이 밖은 그리지 않음
      visible = 1.0 - smoothstep(0.3 * uBox.x, 0.5 * uBox.x, length(p.xz - uEye.xz));
      visible *= step(uHeightRange.x, p.y) * step(p.y, uHeightRange.y);
    }
    vec3 lit = vec3(0.0);
    for (int i = 0; i < ${SNOW_MAX_LAMPS}; i++) {
      if (i >= uLampCount) break;
      lit += uLampLight * pointGlow(uLampPositions[i] - p, uLampFalloff);
    }
    for (int i = 0; i < ${SNOW_MAX_BRIDGE}; i++) {
      if (i >= uBridgeLightCount) break;
      lit += uBridgeLight * uBridgeLights[i].w * pointGlow(uBridgeLights[i].xyz - p, uBridgeFalloff);
    }
    if(uSpotEnabled) {
      vec3 delta=p-uSpotPosition;
      float d=length(delta);
      if(d>0.001&&d<uSpotRange) {
        float cone=smoothstep(uSpotAngles.y,uSpotAngles.x,dot(delta/d,normalize(uSpotDirection)));
        float f=d/uSpotRange;
        float fade=2.0/(1.0+10.0*f*f)*(1.0-smoothstep(0.8,1.0,f));
        lit+=uSpotLight*cone*fade;
      }
    }
    vLit = lit * visible;
    vec4 clipPosition = uViewProjectionMatrix * vec4(p, 1.0);
    // 안 보이는 입자는 화면 밖으로 보냄 (크기 0 점은 그리는 방식이 GPU 마다 다름)
    gl_Position = visible > 0.001 ? clipPosition : vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = clamp(uPoint.x / max(clipPosition.w, 1.0), uPoint.y, uPoint.z) * visible;
  }
`;

const SNOW_FRAGMENT_SHADER = `
  precision mediump float;
  uniform float uBrightness;   // 기본 밝기 (하늘보다 늘 조금 밝게, JS 에서 계산)
  uniform float uOpacity;
  varying vec3 vLit;

  void main() {
    vec2 fromCenter = gl_PointCoord - vec2(0.5);
    float radiusSquared = dot(fromCenter, fromCenter);
    if (radiusSquared > 0.25) discard;
    float alpha = 1.0 - smoothstep(0.06, 0.25, radiusSquared);
    // 등 빛을 받은 만큼 더 밝고 더 진하게 (빛을 받은 눈송이는 반짝여 보임)
    vec3 color = vec3(0.92, 0.96, 1.0) * uBrightness + vLit;
    float glow = max(vLit.r, max(vLit.g, vLit.b));
    gl_FragColor = vec4(min(color, vec3(1.0)), alpha * min(1.0, uOpacity + glow));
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
    uniforms: {},
    positionBuffer: gl.createBuffer(),
    positions: new Float32Array(SNOW_COUNT * 3),
    fallSpeeds: new Float32Array(SNOW_COUNT),
    driftX: new Float32Array(SNOW_COUNT),
    driftZ: new Float32Array(SNOW_COUNT),
  };

  ['uViewProjectionMatrix', 'uPoint', 'uWrap', 'uEye', 'uBox', 'uHeightRange',
    'uLampPositions', 'uLampCount', 'uLampLight', 'uLampFalloff',
    'uBridgeLights', 'uBridgeLightCount', 'uBridgeLight', 'uBridgeFalloff',
    'uSpotEnabled','uSpotPosition','uSpotDirection','uSpotLight','uSpotAngles','uSpotRange',
    'uBrightness', 'uOpacity'].forEach((name) => { snow.uniforms[name] = gl.getUniformLocation(program, name); });

  for (let index = 0; index < snow.count; index++) {
    resetSnowParticle(snow, index, bounds);
  }

  gl.bindBuffer(gl.ARRAY_BUFFER, snow.positionBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, snow.positions, gl.DYNAMIC_DRAW);

  // 카메라 주변 층: 상자 [0, nearBox) 안 좌표. 그릴 때 셰이더가 카메라 기준으로 되풀이한다.
  const s = SNOW_SETTINGS;
  const near = {
    count: s.nearCount,
    positions: new Float32Array(s.nearCount * 3),
    fallSpeeds: new Float32Array(s.nearCount),
    driftX: new Float32Array(s.nearCount),
    driftZ: new Float32Array(s.nearCount),
    buffer: gl.createBuffer(),
  };
  for (let index = 0; index < near.count; index++) {
    for (let axis = 0; axis < 3; axis++) near.positions[index * 3 + axis] = Math.random() * s.nearBox[axis];
    near.fallSpeeds[index] = randomRange(4.0, 8.5);
    near.driftX[index] = randomRange(-0.8, 0.8);
    near.driftZ[index] = randomRange(-0.45, 0.45);
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, near.buffer);
  gl.bufferData(gl.ARRAY_BUFFER, near.positions, gl.DYNAMIC_DRAW);
  snow.near = near;
  return snow;
}

function updateSnow(snow, dt, bounds, isInside = null) {
  for (let index = 0; index < snow.count; index++) {
    const offset = index * 3;
    snow.positions[offset] += snow.driftX[index] * dt;
    snow.positions[offset + 1] -= snow.fallSpeeds[index] * SNOW_SETTINGS.fallSpeedScale * dt;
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

  // 카메라 주변 층: 같은 속도로 떨어지고, 상자 밖으로 나가면 반대편으로 (나머지 연산으로 [0, 상자) 유지)
  const near = snow.near;
  const box = SNOW_SETTINGS.nearBox;
  const wrap = (value, size) => ((value % size) + size) % size;
  for (let index = 0; index < near.count; index++) {
    const offset = index * 3;
    near.positions[offset] = wrap(near.positions[offset] + near.driftX[index] * dt, box[0]);
    near.positions[offset + 1] = wrap(near.positions[offset + 1] - near.fallSpeeds[index] * SNOW_SETTINGS.fallSpeedScale * dt, box[1]);
    near.positions[offset + 2] = wrap(near.positions[offset + 2] + near.driftZ[index] * dt, box[2]);
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, near.buffer);
  gl.bufferSubData(gl.ARRAY_BUFFER, 0, near.positions);
}

// 배경(하늘) 색의 밝기 (sRGB 값으로 휘도 근사)
function snowSkyLuminance(lighting) {
  const c = lighting.clearColor || [0, 0, 0];
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

// 가로등이 많으면 카메라에서 가까운 것만 (지금은 38개라 전부)
function snowNearestLamps(lampLights, eye) {
  const count = lampLights.count;
  if (count <= SNOW_MAX_LAMPS || !eye) return { positions: lampLights.positions.subarray(0, Math.min(count, SNOW_MAX_LAMPS) * 3), count: Math.min(count, SNOW_MAX_LAMPS) };
  const p = lampLights.positions;
  const order = Array.from({ length: count }, (_, i) => i)
    .sort((a, b) => ((p[a * 3] - eye[0]) ** 2 + (p[a * 3 + 2] - eye[2]) ** 2) - ((p[b * 3] - eye[0]) ** 2 + (p[b * 3 + 2] - eye[2]) ** 2));
  const positions = new Float32Array(SNOW_MAX_LAMPS * 3);
  for (let k = 0; k < SNOW_MAX_LAMPS; k++) positions.set(p.subarray(order[k] * 3, order[k] * 3 + 3), k * 3);
  return { positions, count: SNOW_MAX_LAMPS };
}

function drawSnow(renderer, snow, view, projection, lighting, lights = {}) {
  const gl = snow.gl;
  const s = SNOW_SETTINGS;
  const u = snow.uniforms;
  const blendEnabled = gl.isEnabled(gl.BLEND);
  const depthWrite = gl.getParameter(gl.DEPTH_WRITEMASK);
  const srcRGB = gl.getParameter(gl.BLEND_SRC_RGB);
  const dstRGB = gl.getParameter(gl.BLEND_DST_RGB);
  const srcAlpha = gl.getParameter(gl.BLEND_SRC_ALPHA);
  const dstAlpha = gl.getParameter(gl.BLEND_DST_ALPHA);

  gl.useProgram(snow.program);
  gl.uniformMatrix4fv(u.uViewProjectionMatrix, false, multiply(projection, view));
  gl.uniform3f(u.uPoint, s.pointScale, s.pointMin, s.pointMax);
  gl.uniform2f(u.uHeightRange, SNOW_BOTTOM, SNOW_TOP);
  gl.uniform3fv(u.uBox, s.nearBox);
  gl.uniform3fv(u.uEye, lights.eye || [0, 0, 0]);

  // 1) 기본 밝기: 태양광 세기(daylight, 자정 달빛 0.08 은 제외하고 0~1)로 밤 ↔ 낮을 섞되,
  //    하늘(배경색)보다 늘 skyMargin 만큼 밝게 → 해가 진 직후 밝은 노을 하늘에서도 눈이 어두운 점이 되지 않음
  const daylight = Math.max(0, Math.min(1, (lighting.diffuse - 0.08) / 0.92));
  const brightness = Math.min(1, Math.max(s.nightBrightness + (1 - s.nightBrightness) * daylight,
    snowSkyLuminance(lighting) + s.skyMargin));
  gl.uniform1f(u.uBrightness, brightness*s.brightnessScale);
  gl.uniform1f(u.uOpacity, s.nightOpacity + (0.9 - s.nightOpacity) * daylight);

  // 2) 가로등·다리 등 빛 (낮에는 세기 0 → 개수 0)
  const lamps = lights.lampLights;
  const lampCount = lamps && lamps.intensity > 0 ? lamps.count : 0;
  gl.uniform1i(u.uLampCount, 0);
  if (lampCount > 0) {
    const nearest = snowNearestLamps(lamps, lights.eye);
    gl.uniform3fv(u.uLampPositions, nearest.positions);
    gl.uniform1i(u.uLampCount, nearest.count);
    gl.uniform3fv(u.uLampLight, lamps.color.map((c) => c * lamps.intensity * s.lampGain));
    gl.uniform2f(u.uLampFalloff, lamps.radius, lamps.range);
  }
  const bridge = lights.bridgeLights;
  const bridgeCount = bridge && bridge.count ? Math.min(bridge.count, SNOW_MAX_BRIDGE) : 0;
  gl.uniform1i(u.uBridgeLightCount, bridgeCount);
  if (bridgeCount > 0) {
    gl.uniform4fv(u.uBridgeLights, bridge.positions.subarray(0, bridgeCount * 4));
    gl.uniform3fv(u.uBridgeLight, bridge.color.map((c) => c * bridge.intensity * s.lampGain));
    gl.uniform2f(u.uBridgeFalloff, bridge.radius, bridge.range);
  }

  const spot=lights.spotlight;
  gl.uniform1i(u.uSpotEnabled,spot?.enabled?1:0);
  if(spot?.enabled){
    gl.uniform3fv(u.uSpotPosition,spot.position);
    gl.uniform3fv(u.uSpotDirection,spot.direction);
    gl.uniform3fv(u.uSpotLight,spot.color.map(c=>c*s.spotGain));
    gl.uniform2f(u.uSpotAngles,Math.cos(spot.innerAngle),Math.cos(spot.outerAngle));
    gl.uniform1f(u.uSpotRange,spot.range);
  }
  gl.enableVertexAttribArray(snow.positionLocation);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  gl.depthMask(false);
  try {
    // 맵 전체 층
    gl.uniform1i(u.uWrap, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, snow.positionBuffer);
    gl.vertexAttribPointer(snow.positionLocation, 3, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.POINTS, 0, snow.count);
    // 3) 카메라 주변 층 (카메라 위치를 모르면 그리지 않음)
    if (lights.eye) {
      gl.uniform1i(u.uWrap, 1);
      gl.bindBuffer(gl.ARRAY_BUFFER, snow.near.buffer);
      gl.vertexAttribPointer(snow.positionLocation, 3, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.POINTS, 0, snow.near.count);
    }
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
