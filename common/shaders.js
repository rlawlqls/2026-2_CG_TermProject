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
  uniform bool uBeamMode;
  uniform float uOpacity;

  // ---- 탐조등 (B·C 연동) ----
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
    if (uBeamMode) {
      float fade = clamp(1.0 - vTexCoord.y, 0.0, 1.0);
      gl_FragColor = vec4(uEmissive * fade,
                          uOpacity * fade * fade);
      return;
    }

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

    if (uSpotEnabled) {
      vec3 lightToSurface = vWorldPosition - uSpotPosition;
      float distanceToLight = length(lightToSurface);
      if (distanceToLight > 0.001 && distanceToLight < uSpotRange) {
        vec3 coneDirection = lightToSurface / distanceToLight;
        float cone = smoothstep(uSpotCosOuter, uSpotCosInner,
                                dot(normalize(uSpotDirection), coneDirection));
        float rangeFade = 1.0 - smoothstep(uSpotRange * 0.7, uSpotRange, distanceToLight);
        vec3 spotL = -coneDirection;
        float spotDiffuse = uMatDiffuse * max(dot(N, spotL), 0.0);
        float spotSpecular = 0.0;
        if (spotDiffuse > 0.0) {
          vec3 spotR = reflect(-spotL, N);
          spotSpecular = uMatSpecular * pow(max(dot(spotR, V), 0.0), uShininess);
        }
        color += uSpotColor * cone * rangeFade *
                 (albedo * spotDiffuse + spotSpecular);
      }
    }

    color += uEmissive;
    gl_FragColor = vec4(color, 1.0);
  }
`;
