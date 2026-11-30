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
  uniform vec3 uSkyAmbient;       // 반구 Ambient: 위쪽(하늘) 색
  uniform vec3 uGroundAmbient;    // 반구 Ambient: 아래쪽(땅 반사) 색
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

  // ---- 감마 보정 (C) ----
  // 모니터에 보이는 색(sRGB)은 밝기에 대해 비선형입니다. 값 0.5는 실제 빛 세기의 약 22%입니다.
  // 빛은 실제 세기(선형 공간)에서 더하고 곱해야 맞으므로
  //   입력 색: sRGB → 선형  (2.2 제곱)
  //   조명 계산: 선형 공간
  //   출력 색: 선형 → sRGB  (1/2.2 제곱)
  // 순서로 처리합니다. 어두운 시간대의 밝기 변화가 뭉개지지 않고 부드러워집니다.
  vec3 toLinear(vec3 c) { return pow(c, vec3(2.2)); }
  vec3 toSRGB(vec3 c) { return pow(c, vec3(1.0 / 2.2)); }

  // 정규화된 거리 전체에 걸쳐 밝기를 줄이고 끝부분은 부드럽게 소멸시킵니다.
  float spotDistanceFalloff(float fraction) {
    float d = clamp(fraction, 0.0, 1.0);
    float quadratic = 1.0 / (1.0 + 10.0 * d * d);
    return quadratic * (1.0 - smoothstep(0.8, 1.0, d));
  }

  void main() {
    if (uBeamMode) {
      float fade = spotDistanceFalloff(vTexCoord.y);
      gl_FragColor = vec4(uEmissive * fade,
                          uOpacity * fade);
      return;
    }

    vec3 albedo = uBaseColor;
    if (uUseTexture) {
      albedo *= texture2D(uTexture, vTexCoord).rgb;
    }
    albedo = toLinear(albedo);
    vec3 lightColor = toLinear(uLightColor);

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

    // 반구 Ambient: 법선이 위(N.y=1)를 향할수록 하늘색, 아래(N.y=-1)를 향할수록 땅 반사색.
    //   t = N.y × 0.5 + 0.5   (-1~1 → 0~1)
    // 같은 시각이라도 지붕·옆면·처마 밑의 색이 서로 달라져 물체가 입체적으로 보입니다.
    vec3 hemisphere = mix(toLinear(uGroundAmbient), toLinear(uSkyAmbient), N.y * 0.5 + 0.5);

    vec3 color = albedo * (hemisphere * ambient + lightColor * diffuse)
               + lightColor * specular;

    if (uSpotEnabled) {
      vec3 lightToSurface = vWorldPosition - uSpotPosition;
      float distanceToLight = length(lightToSurface);
      if (distanceToLight > 0.001 && distanceToLight < uSpotRange) {
        vec3 coneDirection = lightToSurface / distanceToLight;
        float cone = smoothstep(uSpotCosOuter, uSpotCosInner,
                                dot(normalize(uSpotDirection), coneDirection));
        float distanceFade = 2.0 * spotDistanceFalloff(distanceToLight / uSpotRange);
        vec3 spotL = -coneDirection;
        float spotDiffuse = uMatDiffuse * max(dot(N, spotL), 0.0);
        float spotSpecular = 0.0;
        if (spotDiffuse > 0.0) {
          vec3 spotR = reflect(-spotL, N);
          spotSpecular = uMatSpecular * pow(max(dot(spotR, V), 0.0), uShininess);
        }
        color += toLinear(uSpotColor) * cone * distanceFade *
                 (albedo * spotDiffuse + spotSpecular);
      }
    }

    color += toLinear(uEmissive);

    gl_FragColor = vec4(toSRGB(color), 1.0);
  }
`;

// ============================================================================
// 하늘 셰이더 (담당: C)
// 화면 전체를 덮는 삼각형 하나를 맵보다 먼저 그립니다.
// 각 픽셀이 바라보는 world 방향 d 를 구해서
//   - d.y(위쪽 정도)에 따라 지평선색 → 머리 위 색 그라데이션
//   - 해 방향과 가까울수록 노을빛 번짐(glow)과 해 원반
//   - 반대쪽에 달 원반, 밤에는 별
// 을 계산합니다. 별도 텍스처나 모델 없이 수식만으로 그립니다.
// ============================================================================

const SKY_VERTEX_SHADER = `
  attribute vec2 aPosition;   // 화면 전체 삼각형의 NDC 좌표 (-1~3)
  varying vec2 vNdc;

  void main() {
    vNdc = aPosition;
    gl_Position = vec4(aPosition, 0.0, 1.0);
  }
`;

const SKY_FRAGMENT_SHADER = `
  #ifdef GL_FRAGMENT_PRECISION_HIGH
  precision highp float;      // 별 해시 계산에 높은 정밀도가 필요
  #else
  precision mediump float;
  #endif

  uniform mat4 uInverseViewProjection;
  uniform vec3 uCameraPosition;
  uniform vec3 uZenithColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uSkyGlow;
  uniform float uSkyGlowStrength;
  uniform vec3 uSunDirection;
  uniform vec3 uSunColor;
  uniform float uStarAlpha;

  varying vec2 vNdc;

  // 방향 칸마다 0~1 의사 난수 (별 위치용)
  float hash(vec3 p) {
    return fract(sin(dot(p, vec3(12.9898, 78.233, 45.164))) * 43758.5453);
  }

  // 방향 dir 의 하늘색 (원반·별 제외): 지평선(dir.y=0)은 horizon, 위로 갈수록 zenith,
  // 해 쪽 지평선은 glow 색으로 물듦(노을). 지평선 아래 색(belowSky)도 이 함수로 수평선 색을 구합니다.
  vec3 skyGradient(vec3 dir, vec3 sunDir) {
    float up = clamp(dir.y, 0.0, 1.0);
    float horizonWeight = pow(1.0 - up, 3.0);
    vec3 color = mix(uZenithColor, uHorizonColor, horizonWeight);
    // pow 지수가 클수록 해 근처에만 좁게 나타납니다.
    float sunAmount = max(dot(dir, sunDir), 0.0);
    color = mix(color, uSkyGlow, pow(sunAmount, 6.0) * uSkyGlowStrength * horizonWeight);
    color += uSkyGlow * pow(sunAmount, 48.0) * 0.4 * uSkyGlowStrength;
    return color;
  }

  // 지평선 아래 = 맵 아래로 끝없이 이어지는 옅은 하늘 (맵이 하늘 한가운데 떠 있음)
  // 수평선 바로 아래는 위쪽 하늘의 수평선 색(노을 빛 번짐 포함)과 같아서 경계가 이어지고,
  // 아래로 내려다볼수록 머리 위보다 옅은 하늘색으로 바뀝니다.
  vec3 belowSky(vec3 d, vec3 sunDir) {
    vec3 haze = skyGradient(normalize(vec3(d.x, 0.0, d.z)), sunDir);
    vec3 deep = mix(uHorizonColor, uZenithColor, 0.45);
    float down = pow(clamp(-d.y, 0.0, 1.0), 0.55);   // 0.55 < 1: 수평선 근처에서 빨리 바뀌고 아래는 완만
    return mix(haze, deep, down);
  }

  void main() {
    // 1) 이 픽셀이 바라보는 world 방향
    //    NDC 의 먼 평면(z=1) 점을 (P×V)^-1 로 되돌리면 world 좌표가 됩니다.
    vec4 farPoint = uInverseViewProjection * vec4(vNdc, 1.0, 1.0);
    vec3 d = normalize(farPoint.xyz / farPoint.w - uCameraPosition);
    vec3 sunDir = normalize(uSunDirection);

    // 2) 지평선 위는 하늘 그라데이션(해 주변 빛 번짐 포함), 아래는 옅은 하늘
    vec3 color = d.y >= 0.0 ? skyGradient(d, sunDir) : belowSky(d, sunDir);

    // 3) 수평선 안개 띠: 수평선 위아래로 하얗게 번지는 대기. exp(-|d.y|·10) 은 수평선에서 1,
    //    멀어질수록 0. 낮에만 밝게 (밤에는 daylight ≈ 0 이라 거의 없음)
    float daylight = clamp(dot(uZenithColor, vec3(0.299, 0.587, 0.114)) * 2.2, 0.0, 1.0);
    color = mix(color, vec3(1.0), exp(-abs(d.y) * 10.0) * 0.22 * daylight);

    // 지평선 아래 방향은 해·달·별을 가립니다.
    float aboveHorizon = smoothstep(-0.01, 0.01, d.y);

    // 4) 해 원반 (반지름 약 2.2°). cos 값 비교로 각도를 판정합니다.
    float sunDisc = smoothstep(0.99905, 0.99935, dot(d, sunDir)) * aboveHorizon;
    color = mix(color, uSunColor, sunDisc);

    // 5) 달 원반: 해의 정반대 방향 (반지름 약 1.7°)
    vec3 moonDir = -sunDir;
    float moonDisc = smoothstep(0.99950, 0.99968, dot(d, moonDir)) * aboveHorizon;
    color += vec3(0.08, 0.09, 0.12) * pow(max(dot(d, moonDir), 0.0), 200.0) * uStarAlpha;
    color = mix(color, vec3(0.86, 0.89, 0.96), moonDisc);

    // 6) 별: 방향을 작은 칸으로 나눠 일부 칸만 밝힘. 밤에만(uStarAlpha) 보임
    vec3 cell = floor(d * 400.0);
    float star = step(0.9985, hash(cell));
    float starBrightness = 0.5 + 0.5 * hash(cell + 7.0);
    color += vec3(star * starBrightness * uStarAlpha * smoothstep(0.02, 0.2, d.y) * (1.0 - moonDisc));

    gl_FragColor = vec4(color, 1.0);
  }
`;
