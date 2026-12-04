'use strict';

// ============================================================================
// 드론 탐조등 데이터 (담당: B, shader 연동: C) — 개인 자유 기능 (B)
// 계약: getSpotlight(drone, enabled) → world position/direction, 각도, 강도
//       renderSpotlightDepth(renderer, spotlight, camera, drawCasters, drawOccluders)
//         → 탐조등 Shadow Map · 카메라 Scene Depth 를 그리고 spotlight.shadow 를 채움 (beginFrame 전에 호출)
//       drawSpotlightBeam(renderer, drone, spotlight, camera) → 빛기둥(Volumetric Lighting)
// 지면·물체 조명은 common/shaders.js, 수면 조명은 src/water.js 가 같은 spotlight 값과 Shadow Map 을 씁니다.
// ============================================================================

const DRONE_SPOTLIGHT_RANGE = 45;

// 실제 조명이 쓰는 원뿔 각도.
//   outer 30°: 빛이 닿는 범위
//   inner 8°:  가장 밝은 중심부. 8°~30° 전체에 걸쳐 smoothstep 으로 서서히 어두워져 지면 빛 웅덩이 경계가 부드러움
const DRONE_SPOT_INNER_DEG = 8;
const DRONE_SPOT_OUTER_DEG = 30;

// 빛기둥(공기 중 산란광) 설정
//   최초 Volumetric 구현(산란 세기 0.05, 별도 강도 배율 없음 = 1.0)을 기준으로
//   밀도 40%, 강도 66% 를 한 번만 적용한 값입니다.
const SPOTLIGHT_BEAM = Object.freeze({
  scatteringDensity: 0.05 * 0.4,   // σ: 단위 길이당 산란·소멸 계수 (최초 0.05 의 40%)
  scatteringStrength: 1.0 * 0.66,  // 산란광 밝기 배율 (기존 0.6 대비 10% 증가)
  maxContribution: 0.165,          // 가산 혼합 최대 밝기 (기존 0.15 대비 10% 증가)
  edgeFade: [0.65, 1.0],           // 외곽 감쇠: 1 − smoothstep(0.65, 1.0, 반지름 비율)
  distanceExponent: 1.5,           // 거리 감쇠 1 / (1 + 10·(d/range)^1.5)
  endFade: [0.8, 1.0],             // 끝부분 fade-out: 전체 길이의 80~100%
  samples: 20,                     // Ray Marching 샘플 수 (셰이더의 SAMPLES 와 같아야 함)
  shadowMapSize: 1024,             // 탐조등 Shadow Map 해상도
  shadowNear: 0.2,                 // Shadow Map 투영 near
  shadowFovMarginDeg: 4,           // Shadow Map 시야각 = 2 × outer + 여유
  shadowBias: 0.15,                // 빛기둥 샘플의 그림자 비교 여유 (world unit)
  sceneDepthScale: 0.5,            // 카메라 Scene Depth 해상도 = 캔버스 × 0.5
  segments: 32,                    // 경계 원뿔 Mesh 둘레 분할 (실제 경계는 셰이더가 수식으로 계산)
  groundY: 0.0,                    // 지면·수면 높이. 수면은 깊이 패스에 없으므로 이 평면에서 빛기둥을 끝냄
  groundSoftness: 0.8,             // 지면 바로 위 이 높이 안에서 산란을 줄여 지면과 닿는 선을 없앰
  nearFade: [0.3, 2.5],            // 카메라에서 이 거리 사이의 산란을 줄임 (1인칭에서 렌즈 앞이 하얗게 차지 않게)
  farFade: [80, 300, 0.3],         // 카메라 거리 80→300 사이에서 세기를 100%→30%로 (가로등 빛기둥과 같은 기준)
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

// ---- 깊이 패스: Shadow Map + Scene Depth --------------------------------------
// 두 깊이 텍스처 모두 renderer.renderDepth(깊이 전용 셰이더 + Framebuffer)로 그립니다.
//   Shadow Map : 탐조등 위치에서 탐조등 방향을 보는 원근 카메라 (1024×1024)
//                drawCasters 의 불투명 메시가 빛을 가림. 드론 자신은 넣지 않음
//   Scene Depth: 현재 카메라 시점 (캔버스 × sceneDepthScale)
//                빛기둥이 카메라에서 본 물체 깊이까지만 산란광을 더하게 함
const spotlightDepthState = { shadow: null, scene: null };

function renderSpotlightDepth(renderer, spotlight, camera, drawCasters, drawOccluders) {
  spotlight.shadow = null;
  spotlight.sceneDepth = null;
  if (!spotlight.enabled || !renderer.depthSupported) return;
  const s = SPOTLIGHT_BEAM;
  const gl = renderer.gl;

  // Shadow Map: eye = 렌즈 중심, 시선 = 탐조등 축. 뷰 공간 z 가 곧 축 방향 거리라 셰이더가 같은 기준으로 비교
  const size = s.shadowMapSize;
  spotlightDepthState.shadow = renderer.createDepthTarget(size, size, spotlightDepthState.shadow);
  if (spotlightDepthState.shadow) {
    const p = spotlight.position;
    const d = spotlight.direction;
    const up = Math.abs(d[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0];
    const fov = 2 * spotlight.outerAngle + s.shadowFovMarginDeg * Math.PI / 180;
    const near = s.shadowNear;
    const far = spotlight.range + 1;
    const matrix = multiply(perspective(fov, 1, near, far), lookAt(p, p.map((v, i) => v + d[i]), up));
    renderer.renderDepth(spotlightDepthState.shadow, matrix, drawCasters, { polygonOffset: [2, 4] });
    spotlight.shadow = { texture: spotlightDepthState.shadow.texture, matrix, near, far, size };
  }

  // Scene Depth: 현재 카메라 시점의 불투명 물체 깊이
  const width = Math.max(1, Math.round(gl.drawingBufferWidth * s.sceneDepthScale));
  const height = Math.max(1, Math.round(gl.drawingBufferHeight * s.sceneDepthScale));
  spotlightDepthState.scene = renderer.createDepthTarget(width, height, spotlightDepthState.scene);
  if (spotlightDepthState.scene) {
    renderer.renderDepth(spotlightDepthState.scene, multiply(camera.projection, camera.view), drawOccluders);
    spotlight.sceneDepth = { texture: spotlightDepthState.scene.texture };
  }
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
//   2) t_out 을 지면(y = groundY)과 Scene Depth(카메라에서 본 가장 가까운 불투명 물체)에서 자름
//      → 빛기둥이 땅·건물 속으로 들어가지 않고, 물체 뒤쪽 공기의 빛이 물체 위에 더해지지 않음
//   3) 구간을 SAMPLES 개로 나눠 광선 진행(ray marching)
//        각 샘플: Shadow Map 으로 탐조등 빛이 닿는지 확인 (그림자 속 공기는 빛나지 않음)
//        밀도 프로파일 = 외곽 감쇠 (1 − smoothstep(0.65, 1, 반지름 비율))
//                      × 거리 감쇠 1/(1 + 10·f^1.5) × 끝부분 fade (1 − smoothstep(0.8, 1, f))   (f = d / range)
//                      × 지면 근처·카메라 근처 감쇠
//        산란: L += strength · σ · 프로파일 · T · Δt,   투과율 T *= exp(−σ · 프로파일 · Δt)
//      픽셀마다 시작 위치를 조금씩 흔들어(dither) 샘플 수가 적어도 줄무늬가 보이지 않게 합니다.
//   4) 가산 혼합(ONE, ONE). 화면에 더하는 밝기는 maxContribution(0.15) 이하로 제한합니다.
// Scene Depth 가 없으면(깊이 텍스처 미지원) 대신 시작점 깊이를 EXT_frag_depth 로 써서 앞쪽 물체가 가리게 합니다.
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
  #define SAMPLES ${SPOTLIGHT_BEAM.samples}
  uniform mat4 uViewProjection;
  uniform vec3 uEye;
  uniform vec3 uApex;
  uniform vec3 uAxis;
  uniform float uCosOuter;
  uniform float uTanOuter;
  uniform float uRange;
  uniform vec3 uColor;
  uniform float uDensity;
  uniform float uStrength;
  uniform float uMaxContribution;
  uniform vec2 uEdgeFade;
  uniform float uDistanceExponent;
  uniform vec2 uEndFade;
  uniform float uGroundY;
  uniform float uGroundSoftness;
  uniform vec2 uNearFade;
  uniform vec3 uFarFade;
  // 그림자 (common/shaders.js 의 SPOT_SHADOW_GLSL 공용)
  uniform bool uSpotShadowEnabled;
  uniform mat4 uSpotShadowMatrix;
  uniform float uShadowBias;
  ${SPOT_SHADOW_GLSL}
  // Scene Depth
  uniform bool uUseSceneDepth;
  uniform sampler2D uSceneDepth;
  uniform vec2 uViewportSize;
  uniform vec2 uCameraNearFar;
  uniform vec3 uCameraForward;
  varying vec3 vWorld;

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
      float t = -c / b;
      if (cd + t * vd >= 0.0) { if (vd > 0.0) tIn = max(tIn, t); else tOut = min(tOut, t); }
    } else if (disc < 0.0) {
      if (a < 0.0 || cd < 0.0) discard;
    } else {
      float s = sqrt(disc);
      float t1 = (-b - s) / (2.0 * a);
      float t2 = (-b + s) / (2.0 * a);
      if (t1 > t2) { float tmp = t1; t1 = t2; t2 = tmp; }
      if (a < 0.0) {
        if (cd + 0.5 * (t1 + t2) * vd < 0.0) discard;
        tIn = max(tIn, t1);
        tOut = min(tOut, t2);
      } else if (cd + t2 * vd >= 0.0) {
        tIn = max(tIn, t2);
      } else {
        tOut = min(tOut, t1);
      }
    }
    if (abs(vd) > 1e-6) {
      float tCap = (uRange - cd) / vd;
      if (vd > 0.0) tOut = min(tOut, tCap); else tIn = max(tIn, tCap);
    } else if (cd > uRange) discard;

    // ---- 2) 지면 · Scene Depth 에서 자르기 ----
    if (V.y < -1e-6) tOut = min(tOut, (uGroundY - uEye.y) / V.y);
    else if (uEye.y < uGroundY) discard;
    if (uUseSceneDepth) {
      float depth = texture2D(uSceneDepth, gl_FragCoord.xy / uViewportSize).r;
      if (depth < 1.0) {
        float n = uCameraNearFar.x, f = uCameraNearFar.y;
        float viewZ = 2.0 * n * f / (f + n - (depth * 2.0 - 1.0) * (f - n));   // 카메라 시선 방향 거리
        tOut = min(tOut, viewZ / max(dot(V, uCameraForward), 1e-3));
      }
    }
    if (tOut <= tIn) discard;

    // ---- 3) 광선 진행 ----
    float stepLength = (tOut - tIn) / float(SAMPLES);
    float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float radiance = 0.0;
    float transmittance = 1.0;
    for (int i = 0; i < SAMPLES; i++) {
      float t = tIn + (float(i) + jitter) * stepLength;
      vec3 p = uEye + V * t;
      vec3 fromApex = p - uApex;
      float axial = dot(fromApex, uAxis);
      float dist = length(fromApex);
      float radial = length(fromApex - uAxis * axial) / max(axial * uTanOuter, 1e-4);
      float f = clamp(dist / uRange, 0.0, 1.0);
      float profile = (1.0 - smoothstep(uEdgeFade.x, uEdgeFade.y, radial))
                    / (1.0 + 10.0 * pow(f, uDistanceExponent))
                    * (1.0 - smoothstep(uEndFade.x, uEndFade.y, f))
                    * smoothstep(uGroundY, uGroundY + uGroundSoftness, p.y)
                    * smoothstep(uNearFade.x, uNearFade.y, t);
      if (uSpotShadowEnabled && profile > 0.0) {
        profile *= spotShadow(uSpotShadowMatrix * vec4(p, 1.0), axial, uShadowBias, false);
      }
      float extinction = uDensity * profile * stepLength;
      radiance += uStrength * extinction * transmittance;
      transmittance *= exp(-extinction);
    }
    radiance *= mix(1.0, uFarFade.z, smoothstep(uFarFade.x, uFarFade.y, tIn));

    // ---- 시작점 깊이 (Scene Depth 가 없을 때의 대체 가림 처리) ----
    #ifdef GL_EXT_frag_depth
    vec4 clip = uViewProjection * vec4(uEye + V * max(tIn, 0.0), 1.0);
    gl_FragDepthEXT = clamp(clip.z / clip.w * 0.5 + 0.5, 0.0, 1.0);
    #endif

    // ---- 4) 가산 혼합으로 더할 빛 (최대 기여도 제한) ----
    gl_FragColor = vec4(uColor * min(radiance, uMaxContribution), 1.0);
  }
`;

const SPOTLIGHT_VOLUME_UNIFORMS = [
  'uModel', 'uViewProjection', 'uEye', 'uApex', 'uAxis', 'uCosOuter', 'uTanOuter', 'uRange', 'uColor',
  'uDensity', 'uStrength', 'uMaxContribution', 'uEdgeFade', 'uDistanceExponent', 'uEndFade',
  'uGroundY', 'uGroundSoftness', 'uNearFade', 'uFarFade',
  'uSpotShadowEnabled', 'uSpotShadowMatrix', 'uSpotShadowMap', 'uSpotShadowNearFar', 'uSpotShadowTexel', 'uShadowBias',
  'uUseSceneDepth', 'uSceneDepth', 'uViewportSize', 'uCameraNearFar', 'uCameraForward',
];
const SCENE_DEPTH_UNIT = 4;   // 텍스처 unit 4 (0: 재질, 0~2: 수면, 3: Shadow Map)

function initSpotlightVolume(renderer) {
  const gl = renderer.gl;
  const fragDepth = Boolean(gl.getExtension('EXT_frag_depth'));
  const program = renderer.createProgram(SPOTLIGHT_VOLUME_VERTEX_SHADER, SPOTLIGHT_VOLUME_FRAGMENT_SHADER);
  const uniforms = {};
  SPOTLIGHT_VOLUME_UNIFORMS.forEach((name) => { uniforms[name] = gl.getUniformLocation(program, name); });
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
  const s = SPOTLIGHT_BEAM;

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

  // 카메라 near/far 와 시선 방향 (Projection·View 행렬에서 복원)
  const P = camera.projection;
  const near = P[14] / (P[10] - 1);
  const far = P[14] / (P[10] + 1);
  const forward = [-camera.view[2], -camera.view[6], -camera.view[10]];
  const sceneDepth = spotlight.sceneDepth;

  const previous = {
    program: gl.getParameter(gl.CURRENT_PROGRAM),
    active: gl.getParameter(gl.ACTIVE_TEXTURE),
    blend: gl.isEnabled(gl.BLEND),
    cull: gl.isEnabled(gl.CULL_FACE),
    cullMode: gl.getParameter(gl.CULL_FACE_MODE),
    depthTest: gl.isEnabled(gl.DEPTH_TEST),
    depthWrite: gl.getParameter(gl.DEPTH_WRITEMASK),
    src: gl.getParameter(gl.BLEND_SRC_RGB), dst: gl.getParameter(gl.BLEND_DST_RGB),
    srcA: gl.getParameter(gl.BLEND_SRC_ALPHA), dstA: gl.getParameter(gl.BLEND_DST_ALPHA),
  };
  gl.activeTexture(gl.TEXTURE0 + SCENE_DEPTH_UNIT);
  const previousSceneTexture = gl.getParameter(gl.TEXTURE_BINDING_2D);
  try {
    gl.useProgram(volume.program);
    gl.uniformMatrix4fv(u.uModel, false, model);
    gl.uniformMatrix4fv(u.uViewProjection, false, multiply(camera.projection, camera.view));
    gl.uniform3fv(u.uEye, camera.eye);
    gl.uniform3fv(u.uApex, spotlight.position);
    gl.uniform3fv(u.uAxis, spotlight.direction);
    gl.uniform1f(u.uCosOuter, Math.cos(spotlight.outerAngle));
    gl.uniform1f(u.uTanOuter, Math.tan(spotlight.outerAngle));
    gl.uniform1f(u.uRange, spotlight.range);
    gl.uniform3fv(u.uColor, spotlight.color);
    gl.uniform1f(u.uDensity, s.scatteringDensity);
    gl.uniform1f(u.uStrength, s.scatteringStrength);
    gl.uniform1f(u.uMaxContribution, s.maxContribution);
    gl.uniform2fv(u.uEdgeFade, s.edgeFade);
    gl.uniform1f(u.uDistanceExponent, s.distanceExponent);
    gl.uniform2fv(u.uEndFade, s.endFade);
    gl.uniform1f(u.uGroundY, s.groundY);
    gl.uniform1f(u.uGroundSoftness, s.groundSoftness);
    gl.uniform2fv(u.uNearFade, s.nearFade);
    gl.uniform3fv(u.uFarFade, s.farFade);
    gl.uniform1i(u.uSpotShadowEnabled, spotlight.shadow ? 1 : 0);
    gl.uniform1f(u.uShadowBias, s.shadowBias);
    if (spotlight.shadow) renderer.bindSpotShadow(u, spotlight.shadow);
    gl.uniform1i(u.uUseSceneDepth, sceneDepth ? 1 : 0);
    gl.uniform1i(u.uSceneDepth, SCENE_DEPTH_UNIT);
    gl.activeTexture(gl.TEXTURE0 + SCENE_DEPTH_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, sceneDepth ? sceneDepth.texture : null);
    gl.uniform2f(u.uViewportSize, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.uniform2f(u.uCameraNearFar, near, far);
    gl.uniform3fv(u.uCameraForward, normalize(forward));

    gl.bindBuffer(gl.ARRAY_BUFFER, volume.mesh.position);
    gl.enableVertexAttribArray(volume.position);
    gl.vertexAttribPointer(volume.position, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, volume.mesh.index);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.depthMask(false);
    gl.enable(gl.CULL_FACE);
    if (sceneDepth) {
      // Scene Depth 로 물체 깊이에서 직접 자르므로 깊이 테스트 없이 뒷면을 그립니다.
      gl.disable(gl.DEPTH_TEST);
      gl.cullFace(gl.FRONT);
    } else {
      // 대체: EXT_frag_depth 가 있으면 뒷면 + 시작점 깊이, 없으면 앞면 + 기본 깊이 테스트
      gl.enable(gl.DEPTH_TEST);
      gl.cullFace(volume.fragDepth ? gl.FRONT : gl.BACK);
    }
    gl.drawElements(gl.TRIANGLES, volume.mesh.indexCount, gl.UNSIGNED_SHORT, 0);
  } finally {
    gl.activeTexture(gl.TEXTURE0 + SCENE_DEPTH_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, previousSceneTexture);
    gl.activeTexture(previous.active);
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
window.renderSpotlightDepth = renderSpotlightDepth;
window.drawSpotlightBeam = drawSpotlightBeam;
