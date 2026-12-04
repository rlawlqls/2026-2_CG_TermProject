'use strict';

// ============================================================================
// 공통 렌더러 (담당: C)
// HW2 common/app.js 의 createShader / createProgram / createAttributeBuffer /
// createTexture / drawSphere 를 Mesh 단위로 재사용할 수 있게 정리했습니다.
//
// 계약 (deokjin_park_project_plan.md 7장):
//   renderer.createMesh(meshData)                 → GPU Mesh 핸들
//   renderer.loadTexture(url, options)            → Promise<Texture>
//   renderer.drawMesh(mesh, modelMatrix, material)
// ============================================================================

// 재질 기본값. drawMesh 에 넘기는 material 객체에서 필요한 값만 덮어씁니다.
const DEFAULT_MATERIAL = {
  baseColor: [1, 1, 1],
  texture: null,      // null 이면 baseColor 만 사용
  ambient: 1.0,
  diffuse: 1.0,
  specular: 0.2,      // 금속처럼 반짝이는 재질은 높게
  shininess: 16.0,
  emissive: [0, 0, 0],
  opacity: 1.0,
  beam: false,
  beamSoft: false,    // 가로등 빛 기둥 (C): beam 과 함께 true
  decalFade: [0, 0],  // 바닥 빛 판 거리 페이드 [시작, 끝] (C). [0, 0] 이면 사용 안 함
};

function createRenderer(gl) {
  const shadowDerivatives=gl.getExtension('OES_standard_derivatives');
  // ---- HW2 app.js: createShader / createProgram ----------------------------
  function createShader(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);

    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const message = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(`Shader 컴파일 오류:\n${message}`);
    }

    return shader;
  }

  function createProgram(vertexSource, fragmentSource) {
    // 그림자 깊이 보정은 bump/보간 법선 대신 실제 rasterized triangle의 기울기를 씁니다.
    if(shadowDerivatives&&fragmentSource.includes('float sunShadowVisibility('))
      fragmentSource='#extension GL_OES_standard_derivatives : enable\n#define SUN_SHADOW_DERIVATIVES\n'+fragmentSource;
    const program = gl.createProgram();
    gl.attachShader(program, createShader(gl.VERTEX_SHADER, vertexSource));
    gl.attachShader(program, createShader(gl.FRAGMENT_SHADER, fragmentSource));
    gl.linkProgram(program);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(`Program 연결 오류:\n${gl.getProgramInfoLog(program)}`);
    }

    return program;
  }

  const program = createProgram(PHONG_VERTEX_SHADER, PHONG_FRAGMENT_SHADER);

  const attribs = {
    position: gl.getAttribLocation(program, 'aPosition'),
    normal: gl.getAttribLocation(program, 'aNormal'),
    texCoord: gl.getAttribLocation(program, 'aTexCoord'),
  };

  const uniformNames = [
    'uModelMatrix', 'uViewProjectionMatrix', 'uNormalMatrix',
    'uCameraPosition', 'uLightDirection', 'uLightColor',
    'uAmbientStrength', 'uDiffuseStrength', 'uSpecularStrength',
    'uSkyAmbient', 'uGroundAmbient',
    'uBaseColor', 'uUseTexture', 'uTexture',
    'uMatAmbient', 'uMatDiffuse', 'uMatSpecular', 'uShininess', 'uEmissive',
    'uBeamMode', 'uBeamSoft', 'uOpacity',
    'uSpotEnabled', 'uSpotPosition', 'uSpotDirection',
    'uSpotCosInner', 'uSpotCosOuter', 'uSpotRange', 'uSpotColor',
    'uSpotShadowEnabled', 'uSpotShadowMatrix', 'uSpotShadowMap', 'uSpotShadowNearFar', 'uSpotShadowTexel',
    'uSunShadowEnabled','uSunShadowMap','uSunShadowMatrix','uSunShadowTexel','uSunShadowStrength','uSunShadowBias',
    'uSunShadowBiasLimit',
    'uSunShadowRadius',
    'uLampCount', 'uLampPositions', 'uLampColor', 'uLampIntensity', 'uLampRadius', 'uLampRange',
    'uBridgeLightCount', 'uBridgeLights', 'uBridgeLightColor', 'uBridgeLightIntensity',
    'uBridgeLightRadius', 'uBridgeLightRange', 'uDecalFade',
  ];
  const u = {};
  uniformNames.forEach((name) => {
    u[name] = gl.getUniformLocation(program, name);
  });

  // ---- 깊이 패스 (C): 탐조등 Shadow Map · 카메라 Scene Depth 공용 ------------------
  // WEBGL_depth_texture 로 깊이를 텍스처에 그립니다. 지원하지 않으면 depthSupported = false 이고
  // 탐조등은 그림자·장면 깊이 없이 그립니다.
  const depthTextureExt = gl.getExtension('WEBGL_depth_texture');
  const depthProgram = createProgram(DEPTH_VERTEX_SHADER, DEPTH_FRAGMENT_SHADER);
  const depthAttrib = gl.getAttribLocation(depthProgram, 'aPosition');
  const depthUniforms = {
    model: gl.getUniformLocation(depthProgram, 'uModelMatrix'),
    viewProjection: gl.getUniformLocation(depthProgram, 'uViewProjectionMatrix'),
  };
  let depthMode = false;   // true 인 동안 drawMesh 는 불투명 메시의 깊이만 그림

  // 깊이 텍스처 + (호환용) 색 렌더버퍼를 붙인 Framebuffer. 크기가 같으면 기존 대상을 그대로 씁니다.
  function createDepthTarget(width, height, previous = null) {
    if (!depthTextureExt) return null;
    if (previous && previous.width === width && previous.height === height) return previous;
    if (previous) {
      gl.deleteFramebuffer(previous.framebuffer);
      gl.deleteTexture(previous.texture);
      gl.deleteRenderbuffer(previous.color);
    }
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT, width, height, 0,
      gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const color = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, color);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA4, width, height);
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, texture, 0);
    const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    if (!complete) {
      gl.deleteFramebuffer(framebuffer);
      gl.deleteTexture(texture);
      gl.deleteRenderbuffer(color);
      return null;
    }
    return { framebuffer, texture, color, width, height };
  }

  // target 에 viewProjection 시점의 깊이를 그립니다. drawScene() 안의 renderer.drawMesh 호출이
  // 깊이 전용 셰이더로 바뀌고, 투명·빛 효과 메시(opacity < 1, beam)는 건너뜁니다.
  // polygonOffset: Shadow Map 에서 표면이 자기 그림자를 받는 얼룩(shadow acne)을 줄입니다.
  function renderDepth(target, viewProjection, drawScene, options = {}) {
    if (!target) return;
    const viewport = gl.getParameter(gl.VIEWPORT);
    const program = gl.getParameter(gl.CURRENT_PROGRAM);
    const previous={framebuffer:gl.getParameter(gl.FRAMEBUFFER_BINDING),
      colorMask:gl.getParameter(gl.COLOR_WRITEMASK),depthWrite:gl.getParameter(gl.DEPTH_WRITEMASK),
      depthTest:gl.isEnabled(gl.DEPTH_TEST),polygonOffset:gl.isEnabled(gl.POLYGON_OFFSET_FILL),
      cull:gl.isEnabled(gl.CULL_FACE),cullMode:gl.getParameter(gl.CULL_FACE_MODE),
      factor:gl.getParameter(gl.POLYGON_OFFSET_FACTOR),units:gl.getParameter(gl.POLYGON_OFFSET_UNITS)};
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
    gl.viewport(0, 0, target.width, target.height);
    gl.colorMask(false, false, false, false);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    if (options.polygonOffset) {
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(options.polygonOffset[0], options.polygonOffset[1]);
    } else gl.disable(gl.POLYGON_OFFSET_FILL);
    if(options.cullFace===false)gl.disable(gl.CULL_FACE);
    gl.useProgram(depthProgram);
    gl.uniformMatrix4fv(depthUniforms.viewProjection, false, viewProjection);
    // 다른 셰이더가 켜 둔 normal·uv 배열이 남아 있으면 크기 검사에 걸릴 수 있어 위치 외에는 끕니다.
    for (let i = 0; i < 8; i++) if (i !== depthAttrib) gl.disableVertexAttribArray(i);
    depthMode = true;
    try {
      drawScene();
    } finally {
      depthMode = false;
      if(previous.cull)gl.enable(gl.CULL_FACE);else gl.disable(gl.CULL_FACE);
      gl.cullFace(previous.cullMode);
      if(previous.polygonOffset)gl.enable(gl.POLYGON_OFFSET_FILL);else gl.disable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(previous.factor,previous.units);
      gl.colorMask(...previous.colorMask);gl.depthMask(previous.depthWrite);
      if(previous.depthTest)gl.enable(gl.DEPTH_TEST);else gl.disable(gl.DEPTH_TEST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, previous.framebuffer);
      gl.viewport(viewport[0], viewport[1], viewport[2], viewport[3]);
      gl.useProgram(program);
    }
  }

  // ---- 하늘 (C): 화면 전체 삼각형 + 하늘 셰이더 -----------------------------
  // 사각형(삼각형 2개) 대신 화면을 넘치게 덮는 큰 삼각형 1개를 씁니다.
  const skyProgram = createProgram(SKY_VERTEX_SHADER, SKY_FRAGMENT_SHADER);
  const skyPositionLocation = gl.getAttribLocation(skyProgram, 'aPosition');
  const skyUniforms = {};
  [
    'uInverseViewProjection', 'uCameraPosition', 'uZenithColor', 'uHorizonColor',
    'uSkyGlow', 'uSkyGlowStrength', 'uSunDirection', 'uSunColor', 'uStarAlpha',
  ].forEach((name) => {
    skyUniforms[name] = gl.getUniformLocation(skyProgram, name);
  });
  const skyTriangle = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, skyTriangle);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);

  // ---- Mesh ----------------------------------------------------------------
  function createBuffer(target, data) {
    const buffer = gl.createBuffer();
    gl.bindBuffer(target, buffer);
    gl.bufferData(target, data, gl.STATIC_DRAW);
    return buffer;
  }

  function createMesh(meshData) {
    const vertexCount = meshData.positions.length / 3;
    if (vertexCount > 65536) {
      throw new Error(`Mesh 정점 수(${vertexCount})가 Uint16 범위를 넘습니다.`);
    }
    return {
      position: createBuffer(gl.ARRAY_BUFFER, meshData.positions),
      normal: createBuffer(gl.ARRAY_BUFFER, meshData.normals),
      uv: createBuffer(gl.ARRAY_BUFFER, meshData.uvs),
      index: createBuffer(gl.ELEMENT_ARRAY_BUFFER, meshData.indices),
      indexCount: meshData.indices.length,
    };
  }

  function bindAttribute(buffer, location, size) {
    if (location < 0) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0);
  }

  // ---- Texture (HW2 createTexture 기반) -------------------------------------
  function isPowerOf2(value) {
    return (value & (value - 1)) === 0;
  }

  // options.repeat: true 면 REPEAT + Mipmap (2의 거듭제곱 크기 이미지에서만)
  // 로딩 전에는 material.texture 를 null 로 두면 baseColor 로 그려집니다.
  function createTextureFromSource(source, options = {}) {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    // 텍스처 Y축 반전은 이 로더 한 곳에서만 적용합니다 (UV에서 중복 반전 금지).
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    applyTextureParameters(source.width, source.height, options);
    return texture;
  }

  function applyTextureParameters(width, height, options) {
    const pot = isPowerOf2(width) && isPowerOf2(height);
    if (options.repeat && pot) {
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    } else {
      if (options.repeat) {
        console.warn('REPEAT 텍스처는 2의 거듭제곱 크기여야 합니다. CLAMP로 대체합니다.');
      }
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
  }

  function loadTexture(url, options = {}) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(createTextureFromSource(image, options));
      image.onerror = () => reject(new Error(`텍스처 로딩 실패: ${url}`));
      image.src = url;
    });
  }

  // 이미지 파일이 준비되기 전 테스트용 체크무늬 텍스처 (canvas로 생성)
  function createCheckerTexture(colorA = '#6a9a4a', colorB = '#5a8a3e', size = 64, cells = 8) {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const cell = size / cells;
    for (let y = 0; y < cells; y++) {
      for (let x = 0; x < cells; x++) {
        ctx.fillStyle = (x + y) % 2 === 0 ? colorA : colorB;
        ctx.fillRect(x * cell, y * cell, cell, cell);
      }
    }
    return createTextureFromSource(canvas, { repeat: true });
  }

  // 코드로 그린 canvas 를 텍스처로 (섬 지층 등). REPEAT 를 쓰려면 2의 거듭제곱 크기
  function createCanvasTexture(canvas, options = {}) {
    return createTextureFromSource(canvas, options);
  }

  // ---- Frame ---------------------------------------------------------------
  let viewProjectionMatrix = identity();
  let frameLighting = null;   // 이번 프레임 조명. 가로등 등이 lampEmissive 를 읽어 감

  // clear 직후, 맵보다 먼저 한 번: 하늘 배경을 그립니다.
  // 깊이를 쓰지 않으므로 이후 그리는 모든 물체가 하늘 앞에 보입니다.
  function drawSky(camera, lighting) {
    const inverse = new Float32Array(16);
    glMatrix.mat4.invert(inverse, multiply(camera.projection, camera.view));

    gl.useProgram(skyProgram);
    gl.uniformMatrix4fv(skyUniforms.uInverseViewProjection, false, inverse);
    gl.uniform3fv(skyUniforms.uCameraPosition, camera.eye);
    gl.uniform3fv(skyUniforms.uZenithColor, lighting.sky.zenith);
    gl.uniform3fv(skyUniforms.uHorizonColor, lighting.sky.horizon);
    gl.uniform3fv(skyUniforms.uSkyGlow, lighting.sky.glow);
    gl.uniform1f(skyUniforms.uSkyGlowStrength, lighting.sky.glowStrength);
    gl.uniform3fv(skyUniforms.uSunDirection, lighting.sky.sunDirection);
    gl.uniform3fv(skyUniforms.uSunColor, lighting.sky.sunColor);
    gl.uniform1f(skyUniforms.uStarAlpha, lighting.sky.starAlpha);

    gl.bindBuffer(gl.ARRAY_BUFFER, skyTriangle);
    gl.enableVertexAttribArray(skyPositionLocation);
    gl.vertexAttribPointer(skyPositionLocation, 2, gl.FLOAT, false, 0, 0);

    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.depthMask(true);
    gl.enable(gl.DEPTH_TEST);
  }

  // 가로등 점광원 (C). 셰이더 배열 크기(MAX_LAMP_LIGHTS)를 넘으면 카메라에서 가까운 등만 보냅니다.
  const MAX_LAMP_LIGHTS = 64;
  function setLampLights(lamps, eye) {
    if (!lamps || lamps.count === 0 || lamps.intensity <= 0) {
      gl.uniform1i(u.uLampCount, 0);   // 낮: 셰이더가 반복 없이 건너뜀
      return;
    }
    let positions = lamps.positions;
    let count = lamps.count;
    if (count > MAX_LAMP_LIGHTS) {
      const order = Array.from({ length: count }, (_, i) => i);
      const distanceSq = (i) => (positions[i * 3] - eye[0]) ** 2 + (positions[i * 3 + 2] - eye[2]) ** 2;
      order.sort((a, b) => distanceSq(a) - distanceSq(b));
      const nearest = new Float32Array(MAX_LAMP_LIGHTS * 3);
      for (let k = 0; k < MAX_LAMP_LIGHTS; k++) {
        nearest.set(positions.subarray(order[k] * 3, order[k] * 3 + 3), k * 3);
      }
      positions = nearest;
      count = MAX_LAMP_LIGHTS;
    }
    gl.uniform1i(u.uLampCount, count);
    gl.uniform3fv(u.uLampPositions, positions);
    gl.uniform3fv(u.uLampColor, lamps.color);
    gl.uniform1f(u.uLampIntensity, lamps.intensity);
    gl.uniform1f(u.uLampRadius, lamps.radius);
    gl.uniform1f(u.uLampRange, lamps.range);
  }

  // 다리 등갓·발밑 조명 점광원 (C). bridge.js getBridgeLights 가 카메라에서 가까운 것만 골라 넘깁니다.
  function setBridgeLights(lights) {
    if (!lights || lights.count === 0) {
      gl.uniform1i(u.uBridgeLightCount, 0);
      return;
    }
    gl.uniform1i(u.uBridgeLightCount, lights.count);
    gl.uniform4fv(u.uBridgeLights, lights.positions);
    gl.uniform3fv(u.uBridgeLightColor, lights.color);
    gl.uniform1f(u.uBridgeLightIntensity, lights.intensity);
    gl.uniform1f(u.uBridgeLightRadius, lights.radius);
    gl.uniform1f(u.uBridgeLightRange, lights.range);
  }

  // 매 프레임 시작 시 한 번: 카메라·조명·탐조등·가로등·다리 등 uniform 설정
  function beginFrame(camera, lighting, spotlight, lampLights, bridgeLights = null) {
    frameLighting = lighting;
    gl.useProgram(program);
    viewProjectionMatrix = multiply(camera.projection, camera.view);
    gl.uniformMatrix4fv(u.uViewProjectionMatrix, false, viewProjectionMatrix);
    gl.uniform3fv(u.uCameraPosition, camera.eye);

    gl.uniform3fv(u.uLightDirection, normalize(lighting.direction));
    gl.uniform3fv(u.uLightColor, lighting.color);
    gl.uniform1f(u.uAmbientStrength, lighting.ambient);
    gl.uniform1f(u.uDiffuseStrength, lighting.diffuse);
    gl.uniform1f(u.uSpecularStrength, lighting.specular);
    gl.uniform3fv(u.uSkyAmbient, lighting.skyAmbient);
    gl.uniform3fv(u.uGroundAmbient, lighting.groundAmbient);

    gl.uniform1i(u.uSpotEnabled, spotlight.enabled ? 1 : 0);
    if (spotlight.enabled) {
      gl.uniform3fv(u.uSpotPosition, spotlight.position);
      gl.uniform3fv(u.uSpotDirection, spotlight.direction);
      gl.uniform1f(u.uSpotCosInner, Math.cos(spotlight.innerAngle));
      gl.uniform1f(u.uSpotCosOuter, Math.cos(spotlight.outerAngle));
      gl.uniform1f(u.uSpotRange, spotlight.range);
      gl.uniform3fv(u.uSpotColor, spotlight.color);
    }
    // 탐조등 그림자 (spotlight.shadow 는 src/spotlight.js 의 renderSpotlightDepth 가 채움)
    const shadow = spotlight.enabled ? spotlight.shadow : null;
    gl.uniform1i(u.uSpotShadowEnabled, shadow ? 1 : 0);
    if (shadow) bindSpotShadow(u, shadow);
    bindSunShadow(u,lighting.sunShadow);

    setLampLights(lampLights, camera.eye);
    setBridgeLights(bridgeLights);
  }

  // 탐조등 그림자 uniform 을 현재 program 에 설정합니다. Shadow Map 은 텍스처 unit 3 에 둡니다.
  // (unit 0 은 재질 텍스처, 0~2 는 수면이 사용) 수면·빛기둥 셰이더도 같은 함수로 설정합니다.
  const SPOT_SHADOW_UNIT = 3;
  function bindSpotShadow(uniforms, shadow) {
    gl.activeTexture(gl.TEXTURE0 + SPOT_SHADOW_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, shadow.texture);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(uniforms.uSpotShadowMap, SPOT_SHADOW_UNIT);
    gl.uniformMatrix4fv(uniforms.uSpotShadowMatrix, false, shadow.matrix);
    gl.uniform2f(uniforms.uSpotShadowNearFar, shadow.near, shadow.far);
    gl.uniform1f(uniforms.uSpotShadowTexel, 1 / shadow.size);
  }

  // 태양광 전용 unit 7. 수면/탐조등/정적 조명 지도(unit 0~6)와 독립입니다.
  function bindSunShadow(uniforms, shadow) {
    gl.uniform1i(uniforms.uSunShadowEnabled,shadow?1:0);
    if(!shadow) return;
    const previousUnit=gl.getParameter(gl.ACTIVE_TEXTURE);
    gl.activeTexture(gl.TEXTURE7);gl.bindTexture(gl.TEXTURE_2D,shadow.texture);
    gl.activeTexture(previousUnit);
    gl.uniform1i(uniforms.uSunShadowMap,7);
    gl.uniformMatrix4fv(uniforms.uSunShadowMatrix,false,shadow.matrix);
    gl.uniform1f(uniforms.uSunShadowTexel,1/shadow.size);
    gl.uniform1f(uniforms.uSunShadowStrength,shadow.strength);
    gl.uniform2f(uniforms.uSunShadowBias,shadow.bias,shadow.slopeBias);
    gl.uniform1f(uniforms.uSunShadowBiasLimit,shadow.biasLimit);
    gl.uniform1f(uniforms.uSunShadowRadius,shadow.pcfRadius??1);
  }

  function drawMesh(mesh, modelMatrix, material = {}) {
    if (depthMode) {
      // 깊이 패스: 불투명 메시의 위치만 그림 (투명·빛 효과는 빛을 가리지 않음)
      if ((material.opacity !== undefined && material.opacity < 1) || material.beam) return;
      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.position);
      gl.enableVertexAttribArray(depthAttrib);
      gl.vertexAttribPointer(depthAttrib, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.index);
      gl.uniformMatrix4fv(depthUniforms.model, false, modelMatrix);
      gl.drawElements(gl.TRIANGLES, mesh.indexCount, gl.UNSIGNED_SHORT, 0);
      return;
    }
    const m = { ...DEFAULT_MATERIAL, ...material };

    bindAttribute(mesh.position, attribs.position, 3);
    bindAttribute(mesh.normal, attribs.normal, 3);
    bindAttribute(mesh.uv, attribs.texCoord, 2);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.index);

    gl.uniformMatrix4fv(u.uModelMatrix, false, modelMatrix);
    gl.uniformMatrix3fv(u.uNormalMatrix, false, normalMatrix(modelMatrix));

    gl.uniform3fv(u.uBaseColor, m.baseColor);
    gl.uniform1i(u.uUseTexture, m.texture ? 1 : 0);
    if (m.texture) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, m.texture);
      gl.uniform1i(u.uTexture, 0);
    }
    gl.uniform1f(u.uMatAmbient, m.ambient);
    gl.uniform1f(u.uMatDiffuse, m.diffuse);
    gl.uniform1f(u.uMatSpecular, m.specular);
    gl.uniform1f(u.uShininess, m.shininess);
    gl.uniform3fv(u.uEmissive, m.emissive);
    gl.uniform1i(u.uBeamMode, m.beam ? 1 : 0);
    gl.uniform1i(u.uBeamSoft, m.beamSoft ? 1 : 0);
    gl.uniform1f(u.uOpacity, m.opacity);
    gl.uniform2fv(u.uDecalFade, m.decalFade);

    if (m.opacity < 1) {
      // 투명 메시를 불투명 지오메트리 뒤에 그리되 깊이 테스트는 유지합니다.
      const blendEnabled = gl.isEnabled(gl.BLEND);
      const depthWrite = gl.getParameter(gl.DEPTH_WRITEMASK);
      const srcRGB = gl.getParameter(gl.BLEND_SRC_RGB);
      const dstRGB = gl.getParameter(gl.BLEND_DST_RGB);
      const srcAlpha = gl.getParameter(gl.BLEND_SRC_ALPHA);
      const dstAlpha = gl.getParameter(gl.BLEND_DST_ALPHA);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, m.beam ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      try {
        gl.drawElements(gl.TRIANGLES, mesh.indexCount, gl.UNSIGNED_SHORT, 0);
      } finally {
        gl.depthMask(depthWrite);
        gl.blendFuncSeparate(srcRGB, dstRGB, srcAlpha, dstAlpha);
        if (!blendEnabled) gl.disable(gl.BLEND);
      }
    } else if(m.polygonOffset) {
      // 지면과 거의 같은 높이인 포장면의 Z-fighting만 처리합니다. 깊이 패스는 위에서 반환됩니다.
      const enabled=gl.isEnabled(gl.POLYGON_OFFSET_FILL);
      const factor=gl.getParameter(gl.POLYGON_OFFSET_FACTOR),units=gl.getParameter(gl.POLYGON_OFFSET_UNITS);
      gl.enable(gl.POLYGON_OFFSET_FILL);gl.polygonOffset(...m.polygonOffset);
      try {gl.drawElements(gl.TRIANGLES,mesh.indexCount,gl.UNSIGNED_SHORT,0);}
      finally {
        gl.polygonOffset(factor,units);if(!enabled)gl.disable(gl.POLYGON_OFFSET_FILL);
      }
    } else {
      gl.drawElements(gl.TRIANGLES, mesh.indexCount, gl.UNSIGNED_SHORT, 0);
    }
  }

  return {
    gl,
    program,
    createProgram,   // 눈 입자 등 별도 셰이더가 필요할 때 사용
    createMesh,
    loadTexture,
    createCheckerTexture,
    createCanvasTexture,
    drawSky,
    beginFrame,
    drawMesh,
    createDepthTarget,   // 탐조등 Shadow Map · Scene Depth 용 깊이 Framebuffer
    renderDepth,
    bindSpotShadow,
    bindSunShadow,
    depthSupported: Boolean(depthTextureExt),
    getViewProjectionMatrix: () => viewProjectionMatrix,
    // 가로등 예: emissive: LAMP_COLOR.map((c) => c * renderer.getLighting().lampEmissive)
    getLighting: () => frameLighting,
  };
}

window.createRenderer = createRenderer;
