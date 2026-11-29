'use strict';

// ============================================================================
// GLSL 셰이더 (담당: C)
// HW2 app.js vertex shader + task2_lighting.js (Ambient + Diffuse) 를
// Phong Lighting (Ambient + Diffuse + Specular) 으로 확장한 버전입니다.
// WebGL 1 (GLSL ES 1.00) 기준.
// ============================================================================

const PHONG_VERTEX_SHADER = `
  attribute vec3 aPosition;
  attribute vec3 aNormal;
  attribute vec2 aTexCoord;

  uniform mat4 uModelMatrix;
  uniform mat4 uViewProjectionMatrix;
  uniform mat3 uNormalMatrix;   // Model Matrix 3×3의 역전치 (비균일 스케일 대응)

  varying vec3 vWorldPosition;
  varying vec3 vNormal;
  varying vec2 vTexCoord;

  void main() {
    vec4 worldPosition = uModelMatrix * vec4(aPosition, 1.0);
    vWorldPosition = worldPosition.xyz;
    vNormal = uNormalMatrix * aNormal;
    vTexCoord = aTexCoord;
    gl_Position = uViewProjectionMatrix * worldPosition;
  }
`;

const PHONG_FRAGMENT_SHADER = `
  precision mediump float;

  // ---- 카메라 / 태양광 (directional light) ----
  uniform vec3 uCameraPosition;
  uniform vec3 uLightDirection;    // 표면 → 태양 방향 (world, 단위 벡터)
  uniform vec3 uLightColor;
  uniform float uAmbientStrength;
  uniform float uDiffuseStrength;
  uniform float uSpecularStrength;

  // ---- 재질 (Material) ----
  uniform vec3 uBaseColor;
  uniform bool uUseTexture;
  uniform sampler2D uTexture;
  uniform float uMatAmbient;
  uniform float uMatDiffuse;
  uniform float uMatSpecular;
  uniform float uShininess;
  uniform vec3 uEmissive;

  // ---- 탐조등 (B·C 연동, TODO) ----
  uniform bool uSpotEnabled;
  uniform vec3 uSpotPosition;
  uniform vec3 uSpotDirection;
  uniform float uSpotCosInner;
  uniform float uSpotCosOuter;
  uniform float uSpotRange;
  uniform vec3 uSpotColor;

  varying vec3 vWorldPosition;
  varying vec3 vNormal;
  varying vec2 vTexCoord;

  void main() {
    vec3 albedo = uBaseColor;
    if (uUseTexture) {
      albedo *= texture2D(uTexture, vTexCoord).rgb;
    }

    vec3 N = normalize(vNormal);
    vec3 L = normalize(uLightDirection);
    vec3 V = normalize(uCameraPosition - vWorldPosition);
    vec3 R = reflect(-L, N);

    float ambient = uAmbientStrength * uMatAmbient;
    float diffuse = uDiffuseStrength * uMatDiffuse * max(dot(N, L), 0.0);
    float specular = 0.0;
    if (dot(N, L) > 0.0) {
      specular = uSpecularStrength * uMatSpecular * pow(max(dot(R, V), 0.0), uShininess);
    }

    vec3 color = albedo * uLightColor * (ambient + diffuse) + uLightColor * specular;

    // TODO(B, C): 탐조등 Diffuse/Specular 기여를 color에 더합니다.
    //   - 광원 방향과 (광원 → 표면) 방향의 내적으로 조사 범위 계산
    //   - smoothstep(uSpotCosOuter, uSpotCosInner, ...) 로 경계 처리
    //   - 거리 감쇠 (uSpotRange)
    if (uSpotEnabled) {
      // color += ...;
    }

    color += uEmissive;
    gl_FragColor = vec4(color, 1.0);
  }
`;
