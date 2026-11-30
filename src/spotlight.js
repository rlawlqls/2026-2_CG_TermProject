'use strict';

// ============================================================================
// 드론 탐조등 데이터 (담당: B, shader 연동: C) — 개인 자유 기능 (B)
// 계약: getSpotlight(drone, enabled) → world position/direction, 각도, 강도
//       drawSpotlightBeam(renderer, drone, spotlight, camera) → 빛기둥(Volumetric Lighting)
// 지면·물체 조명은 common/shaders.js, 수면 조명은 src/water.js 가 같은 spotlight 값을 씁니다.
// ============================================================================

const DRONE_SPOTLIGHT_RANGE = 45;

// 실제 조명과 빛기둥이 함께 쓰는 원뿔 각도.
//   outer 30°: 빛이 닿는 범위 (기존과 같음)
//   inner 8°:  가장 밝은 중심부. 8°~30° 전체에 걸쳐 smoothstep 으로 서서히 어두워져
//              지면의 빛 웅덩이와 빛기둥 모두 테두리 선이 보이지 않습니다. (기존 20°~30°는 경계가 좁았음)
const DRONE_SPOT_INNER_DEG = 8;
const DRONE_SPOT_OUTER_DEG = 30;

// 빛기둥(공기 중 산란광) 설정
const SPOTLIGHT_BEAM = Object.freeze({
  density: 0.05,          // 산란 세기: 빛기둥 중심을 가로질러 볼 때 더해지는 밝기 비율
  segments: 32,           // 경계 원뿔 Mesh 둘레 분할 (실제 경계는 셰이더가 수식으로 계산)
  groundY: 0.0,           // 지면·수면 높이. 빛기둥은 이 평면에서 끝남
  groundSoftness: 0.8,    // 지면 바로 위 이 높이 안에서 산란을 줄여 지면과 닿는 선을 없앰
  nearFade: [0.3, 2.5],   // 카메라에서 이 거리 사이의 산란을 줄임 (1인칭에서 렌즈 앞이 하얗게 차지 않게)
  farFade: [80, 300, 0.3], // 카메라 거리 80→300 사이에서 세기를 100%→30%로 (가로등 빛기둥과 같은 기준)
});

function getSpotlight(drone, enabled) {
  const lamp = getDroneLampMatrix(drone);
  return {
    enabled: Boolean(enabled),
    // 렌즈 중심과 광원/빛 기둥의 시작점을 일치시킵니다.
    position: transformPoint(lamp, [0, -0.23, 0]),
    direction: normalize(transformDirection(lamp, [0, -1, 0])),
    innerAngle: DRONE_SPOT_INNER_DEG * Math.PI / 180,
    outerAngle: DRONE_SPOT_OUTER_DEG * Math.PI / 180,
    range: DRONE_SPOTLIGHT_RANGE,
    color: [1.0, 0.72, 0.4],
  };
}

// ---- 빛기둥 경계 Mesh -------------------------------------------------------
// 꼭짓점 y=0, 밑면 y=-1, 밑면 반지름 1 인 닫힌 원뿔(옆면 + 밑면). 모든 면은 바깥을 향합니다.
// 다각형 원뿔이 수식 원뿔을 빠짐없이 감싸도록 반지름을 1/cos(π/N) 배로 키웁니다.
// 이 Mesh 는 화면에서 빛기둥이 차지할 수 있는 픽셀을 고르는 용도일 뿐이고,
// 실제 모양·밝기는 셰이더가 광선과 원뿔의 교차를 계산해 정합니다.
function createSpotlightVolumeMesh() {
  const n = SPOTLIGHT_BEAM.segments;
  const r = 1 / Math.cos(Math.PI / n);
  const positions = [0, 0, 0, 0, -1, 0];   // 0: 꼭짓점, 1: 밑면 중심
  for (let i = 0; i < n; i++) {
    const a = 2 * Math.PI * i / n;
    positions.push(r * Math.cos(a), -1, r * Math.sin(a));
  }
  const indices = [];
  for (let i = 0; i < n; i++) {
    const a = 2 + i;
    const b = 2 + (i + 1) % n;
    indices.push(0, b, a);   // 옆면 (바깥에서 보면 반시계)
    indices.push(1, a, b);   // 밑면 (아래에서 보면 반시계)
  }
  const count = positions.length / 3;
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(count * 3),
    uvs: new Float32Array(count * 2),
    indices: new Uint16Array(indices),
  };
}

// ---- Volumetric Lighting 셰이더 ---------------------------------------------
// 경계 원뿔의 뒷면(back face)만 그립니다. 카메라가 원뿔 밖에 있든 안에 있든 빛기둥이 보이는 모든 픽셀에
// 뒷면이 정확히 한 겹 있으므로, 픽셀마다 한 번씩 다음을 계산합니다.
//   1) 카메라 → 픽셀 광선과 원뿔(한쪽 nappe, 축 방향 거리 ≤ range)의 교차 구간 [t_in, t_out] 을 수식으로 구함
//   2) t_out 을 지면(y = groundY)에서 자름 → 빛기둥이 땅속으로 들어가지 않음
//   3) 구간을 SAMPLES 개로 나눠 광선 진행(ray marching)하며 산란광을 더함
//        밀도 = 각도 감쇠 smoothstep(cosOuter, cosInner, cosθ)   … 실제 탐조등과 같은 식
//             × 거리 감쇠 spotDistanceFalloff(d / range)          … 실제 탐조등과 같은 식
//             × 지면 근처·카메라 근처 감쇠
//      각도 감쇠가 원뿔 가장자리에서 0, 거리 감쇠가 range 에서 0 이므로 테두리·끝부분에 선이 생기지 않습니다.
//      픽셀마다 시작 위치를 조금씩 흔들어(dither) 샘플 수가 적어도 줄무늬가 보이지 않게 합니다.
//   4) 깊이는 뒷면이 아니라 빛기둥이 시작되는 점(t_in)의 깊이로 씁니다 (EXT_frag_depth).
//      → 빛기둥보다 앞에 있는 건물·지형은 빛기둥을 가리고, 빛기둥 뒤의 지면은 빛기둥을 자르지 않습니다.
//   5) 가산 혼합(ONE, ONE): 반투명 물체가 아니라 빛이 더해지는 것처럼 보입니다.
const SPOTLIGHT_VOLUME_VERTEX_SHADER = `
  attribute vec3 aPosition;
  uniform mat4 uModel;
  uniform mat4 uViewProjection;
  varying vec3 vWorld;
  void main() {
    vec4 world = uModel * vec4(aPosition, 1.0);
    vWorld = world.xyz;
    gl_Position = uViewProjection * world;
  }
`;

const SPOTLIGHT_VOLUME_FRAGMENT_SHADER = `
  #extension GL_EXT_frag_depth : enable
  #ifdef GL_FRAGMENT_PRECISION_HIGH
  precision highp float;
  #else
  precision mediump float;
  #endif
  #define SAMPLES 20
  uniform mat4 uViewProjection;
  uniform vec3 uEye;
  uniform vec3 uApex;
  uniform vec3 uAxis;
  uniform float uCosInner;
  uniform float uCosOuter;
  uniform float uRange;
  uniform vec3 uColor;
  uniform float uDensity;
  uniform float uGroundY;
  uniform float uGroundSoftness;
  uniform vec2 uNearFade;
  uniform vec3 uFarFade;
  varying vec3 vWorld;

  // common/shaders.js 의 탐조등 거리 감쇠와 같은 식
  float spotDistanceFalloff(float fraction) {
    float d = clamp(fraction, 0.0, 1.0);
    return 1.0 / (1.0 + 10.0 * d * d) * (1.0 - smoothstep(0.8, 1.0, d));
  }

  void main() {
    vec3 toBack = vWorld - uEye;
    float tBack = length(toBack);
    vec3 V = toBack / tBack;

    // ---- 1) 광선 ∩ 원뿔 ----
    // 원뿔 안: dot(P−A, D) ≥ |P−A|·cosα  ⇔  f(t) = (dot(P−A,D))² − cos²α·|P−A|² ≥ 0 이고 dot(P−A,D) ≥ 0
    vec3 co = uEye - uApex;
    float vd = dot(V, uAxis);
    float cd = dot(co, uAxis);
    float cos2 = uCosOuter * uCosOuter;
    float a = vd * vd - cos2;
    float b = 2.0 * (vd * cd - cos2 * dot(V, co));
    float c = cd * cd - cos2 * dot(co, co);
    float tIn = 0.0;
    float tOut = tBack * 1.01;
    float disc = b * b - 4.0 * a * c;
    if (abs(a) < 1e-5) {
      // 광선이 원뿔 옆면과 평행: 근 하나
      float t = -c / b;
      if (cd + t * vd >= 0.0) { if (vd > 0.0) tIn = max(tIn, t); else tOut = min(tOut, t); }
    } else if (disc < 0.0) {
      if (a < 0.0 || cd < 0.0) discard;   // 원뿔과 만나지 않음
    } else {
      float s = sqrt(disc);
      float t1 = (-b - s) / (2.0 * a);
      float t2 = (-b + s) / (2.0 * a);
      if (t1 > t2) { float tmp = t1; t1 = t2; t2 = tmp; }
      if (a < 0.0) {
        // 두 근 사이가 원뿔 안 (반대쪽 nappe 이면 빈 구간)
        if (cd + 0.5 * (t1 + t2) * vd < 0.0) discard;
        tIn = max(tIn, t1);
        tOut = min(tOut, t2);
      } else if (cd + t2 * vd >= 0.0) {
        tIn = max(tIn, t2);                 // [t2, ∞)
      } else {
        tOut = min(tOut, t1);               // (−∞, t1]
      }
    }
    // 축 방향 거리 ≤ range (밑면)
    if (abs(vd) > 1e-6) {
      float tCap = (uRange - cd) / vd;
      if (vd > 0.0) tOut = min(tOut, tCap); else tIn = max(tIn, tCap);
    } else if (cd > uRange) discard;
    // ---- 2) 지면에서 자르기 ----
    if (V.y < -1e-6) tOut = min(tOut, (uGroundY - uEye.y) / V.y);
    else if (uEye.y < uGroundY) discard;
    if (tOut <= tIn) discard;

    // ---- 3) 광선 진행 ----
    float stepLength = (tOut - tIn) / float(SAMPLES);
    float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float total = 0.0;
    for (int i = 0; i < SAMPLES; i++) {
      float t = tIn + (float(i) + jitter) * stepLength;
      vec3 p = uEye + V * t;
      vec3 fromApex = p - uApex;
      float dist = length(fromApex);
      float cosTheta = dot(fromApex, uAxis) / max(dist, 1e-4);
      float density = smoothstep(uCosOuter, uCosInner, cosTheta)
                    * spotDistanceFalloff(dist / uRange)
                    * smoothstep(uGroundY, uGroundY + uGroundSoftness, p.y)
                    * smoothstep(uNearFade.x, uNearFade.y, t);
      total += density;
    }
    total *= stepLength * uDensity;
    total *= mix(1.0, uFarFade.z, smoothstep(uFarFade.x, uFarFade.y, tIn));

    // ---- 4) 빛기둥이 시작되는 점의 깊이 ----
    #ifdef GL_EXT_frag_depth
    vec4 clip = uViewProjection * vec4(uEye + V * max(tIn, 0.0), 1.0);
    gl_FragDepthEXT = clamp(clip.z / clip.w * 0.5 + 0.5, 0.0, 1.0);
    #endif

    // ---- 5) 가산 혼합으로 더할 빛 ----
    gl_FragColor = vec4(uColor * min(total, 1.0), 1.0);
  }
`;

function initSpotlightVolume(renderer) {
  const gl = renderer.gl;
  const fragDepth = Boolean(gl.getExtension('EXT_frag_depth'));
  const program = renderer.createProgram(SPOTLIGHT_VOLUME_VERTEX_SHADER, SPOTLIGHT_VOLUME_FRAGMENT_SHADER);
  const uniforms = {};
  ['uModel', 'uViewProjection', 'uEye', 'uApex', 'uAxis', 'uCosInner', 'uCosOuter', 'uRange', 'uColor',
    'uDensity', 'uGroundY', 'uGroundSoftness', 'uNearFade', 'uFarFade']
    .forEach((name) => { uniforms[name] = gl.getUniformLocation(program, name); });
  return {
    program,
    uniforms,
    position: gl.getAttribLocation(program, 'aPosition'),
    mesh: renderer.createMesh(createSpotlightVolumeMesh()),
    fragDepth,
  };
}

// 불투명 물체·수면을 모두 그린 뒤 호출합니다.
function drawSpotlightBeam(renderer, drone, spotlight, camera) {
  if (!spotlight.enabled || !camera) return;
  if (!drone.beamVolume) drone.beamVolume = initSpotlightVolume(renderer);
  const volume = drone.beamVolume;
  const gl = renderer.gl;
  const u = volume.uniforms;

  // local -Y 를 광원 방향에 맞춰 위치·방향·범위·각도를 실제 탐조등과 공유합니다.
  const up = spotlight.direction.map((value) => -value);
  const helper = Math.abs(up[1]) < 0.95 ? [0, 1, 0] : [0, 0, 1];
  const x = normalize(cross(helper, up));
  const z = cross(x, up);
  const p = spotlight.position;
  const basis = new Float32Array([
    x[0], x[1], x[2], 0,
    up[0], up[1], up[2], 0,
    z[0], z[1], z[2], 0,
    p[0], p[1], p[2], 1,
  ]);
  const radius = Math.tan(spotlight.outerAngle) * spotlight.range;
  const model = multiply(basis, scaling(radius, spotlight.range, radius));

  const previous = {
    program: gl.getParameter(gl.CURRENT_PROGRAM),
    blend: gl.isEnabled(gl.BLEND),
    cull: gl.isEnabled(gl.CULL_FACE),
    cullMode: gl.getParameter(gl.CULL_FACE_MODE),
    depthTest: gl.isEnabled(gl.DEPTH_TEST),
    depthWrite: gl.getParameter(gl.DEPTH_WRITEMASK),
    src: gl.getParameter(gl.BLEND_SRC_RGB), dst: gl.getParameter(gl.BLEND_DST_RGB),
    srcA: gl.getParameter(gl.BLEND_SRC_ALPHA), dstA: gl.getParameter(gl.BLEND_DST_ALPHA),
  };
  try {
    gl.useProgram(volume.program);
    gl.uniformMatrix4fv(u.uModel, false, model);
    gl.uniformMatrix4fv(u.uViewProjection, false, multiply(camera.projection, camera.view));
    gl.uniform3fv(u.uEye, camera.eye);
    gl.uniform3fv(u.uApex, spotlight.position);
    gl.uniform3fv(u.uAxis, spotlight.direction);
    gl.uniform1f(u.uCosInner, Math.cos(spotlight.innerAngle));
    gl.uniform1f(u.uCosOuter, Math.cos(spotlight.outerAngle));
    gl.uniform1f(u.uRange, spotlight.range);
    gl.uniform3fv(u.uColor, spotlight.color);
    gl.uniform1f(u.uDensity, SPOTLIGHT_BEAM.density);
    gl.uniform1f(u.uGroundY, SPOTLIGHT_BEAM.groundY);
    gl.uniform1f(u.uGroundSoftness, SPOTLIGHT_BEAM.groundSoftness);
    gl.uniform2fv(u.uNearFade, SPOTLIGHT_BEAM.nearFade);
    gl.uniform3fv(u.uFarFade, SPOTLIGHT_BEAM.farFade);

    gl.bindBuffer(gl.ARRAY_BUFFER, volume.mesh.position);
    gl.enableVertexAttribArray(volume.position);
    gl.vertexAttribPointer(volume.position, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, volume.mesh.index);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.enable(gl.CULL_FACE);
    // EXT_frag_depth 가 있으면 뒷면 + 시작점 깊이. 없으면 앞면을 그려 기본 깊이 테스트에 맡깁니다
    // (카메라가 원뿔 밖에 있을 때만 보이는 대체 방식).
    gl.cullFace(volume.fragDepth ? gl.FRONT : gl.BACK);
    gl.drawElements(gl.TRIANGLES, volume.mesh.indexCount, gl.UNSIGNED_SHORT, 0);
  } finally {
    if (previous.cull) gl.enable(gl.CULL_FACE); else gl.disable(gl.CULL_FACE);
    gl.cullFace(previous.cullMode);
    gl.depthMask(previous.depthWrite);
    if (previous.depthTest) gl.enable(gl.DEPTH_TEST); else gl.disable(gl.DEPTH_TEST);
    gl.blendFuncSeparate(previous.src, previous.dst, previous.srcA, previous.dstA);
    if (previous.blend) gl.enable(gl.BLEND); else gl.disable(gl.BLEND);
    gl.useProgram(previous.program);
  }
}

window.getSpotlight = getSpotlight;
window.drawSpotlightBeam = drawSpotlightBeam;
