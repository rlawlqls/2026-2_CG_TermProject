'use strict';

// ============================================================================
// GLSL 셰이더 (담당: C)
// HW2 app.js vertex shader + task2_lighting.js (Ambient + Diffuse) 를
// Phong Lighting (Ambient + Diffuse + Specular) 으로 확장한 버전입니다.
// WebGL 1 (GLSL ES 1.00) 기준.
// ============================================================================

// ---- 탐조등 그림자 조회 (C) ----------------------------------------------------
// 탐조등 위치에서 탐조등 방향으로 그린 깊이 텍스처(Shadow Map)를 지면·물체(Phong), 수면(water.js),
// 빛기둥(spotlight.js) 셰이더가 함께 씁니다. 깊이 텍스처 값은 원근 투영의 비선형 깊이이므로
// 탐조등 축 방향 거리(선형 깊이)로 되돌린 뒤, 조회하는 점의 축 방향 거리와 비교합니다.
//   lit = 1  : 그 점과 탐조등 사이에 가리는 물체가 없음
//   lit = 0  : 그림자
// clip 은 uSpotShadowMatrix(탐조등 View-Projection) × world 위치입니다.
const SPOT_SHADOW_GLSL = `
  #ifdef GL_FRAGMENT_PRECISION_HIGH
  uniform highp sampler2D uSpotShadowMap;
  #else
  uniform sampler2D uSpotShadowMap;
  #endif
  uniform vec2 uSpotShadowNearFar;
  uniform float uSpotShadowTexel;
  float spotShadowLinearDepth(float depth) {
    float n = uSpotShadowNearFar.x;
    float f = uSpotShadowNearFar.y;
    float z = depth * 2.0 - 1.0;
    return 2.0 * n * f / (f + n - z * (f - n));
  }
  float spotShadowTap(vec2 uv, float depth, float bias) {
    return step(depth - bias, spotShadowLinearDepth(texture2D(uSpotShadowMap, uv).r));
  }
  // soft = true 이면 2×2 PCF 로 그림자 경계를 부드럽게 (지면·물체용)
  float spotShadow(vec4 clip, float depth, float bias, bool soft) {
    if (clip.w <= 0.0) return 1.0;
    vec2 uv = clip.xy / clip.w * 0.5 + 0.5;
    if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return 1.0;
    if (!soft) return spotShadowTap(uv, depth, bias);
    float o = uSpotShadowTexel * 1.5;
    return 0.25 * (spotShadowTap(uv + vec2(-o, -o), depth, bias) + spotShadowTap(uv + vec2(o, -o), depth, bias)
                 + spotShadowTap(uv + vec2(-o, o), depth, bias) + spotShadowTap(uv + vec2(o, o), depth, bias));
  }
`;

// Orthographic 태양광 그림자. 깊이를 선형화하지 않고 texture의 [0,1] 값과 직접 비교합니다.
// 탐조등의 원근 깊이/월드 거리 bias와 섞지 않습니다.
// 3×3 PCF의 비교 결과를 bilinear 보간합니다. 중복 texel을 합쳐 16회 조회합니다.
const SUN_SHADOW_GLSL = `
  uniform bool uSunShadowEnabled;
  #ifdef GL_FRAGMENT_PRECISION_HIGH
  uniform highp sampler2D uSunShadowMap;
  uniform highp mat4 uSunShadowMatrix;
  #else
  uniform sampler2D uSunShadowMap;
  uniform mat4 uSunShadowMatrix;
  #endif
  uniform float uSunShadowTexel;
  uniform float uSunShadowStrength;
  uniform vec2 uSunShadowBias;
  uniform float uSunShadowBiasLimit;
  uniform float uSunShadowRadius;
  float sunPCFWeight(float index,float phase) {
    return max(1.0-abs(index-phase+uSunShadowRadius),0.0)
      +max(1.0-abs(index-phase),0.0)+max(1.0-abs(index-phase-uSunShadowRadius),0.0);
  }
  float sunShadowVisibility(vec3 position,vec3 normal,vec3 toSun) {
    vec4 clip=uSunShadowMatrix*vec4(position,1.0);
    vec3 coord=clip.xyz/clip.w*0.5+0.5;
    // 미분은 분기 전에 계산합니다. shading normal(물결/normal map)은 실제 깊이 평면이 아닙니다.
    #ifdef SUN_SHADOW_DERIVATIVES
    vec3 a=dFdx(coord),b=dFdy(coord);
    #else
    // 확장 미지원 환경: 그림자 투영 행렬에 평면의 두 접선을 투영합니다.
    vec3 normalUnit=normalize(normal);
    vec3 tangent=normalize(cross(normalUnit,abs(normalUnit.y)<0.99?vec3(0,1,0):vec3(1,0,0)));
    vec3 bitangent=cross(normalUnit,tangent);
    vec3 a=(uSunShadowMatrix*vec4(tangent,0.0)).xyz;
    vec3 b=(uSunShadowMatrix*vec4(bitangent,0.0)).xyz;
    #endif
    if(!uSunShadowEnabled) return 1.0;
    if(coord.x<0.0||coord.x>1.0||coord.y<0.0||coord.y>1.0||coord.z<0.0||coord.z>1.0) return 1.0;
    float nDotL=max(dot(normalize(normal),normalize(toSun)),0.0);
    float bias=uSunShadowBias.x+uSunShadowBias.y*(1.0-nDotL);
    // 필터 전체를 큰 bias로 밀지 않고 각 texel의 수신 평면 깊이를 계산합니다.
    bias=min(bias,uSunShadowBiasLimit/max(nDotL,0.1));
    float determinant=a.x*b.y-a.y*b.x;
    vec2 depthGradient=vec2(0.0);
    if(abs(determinant)>0.000000000001)
      depthGradient=clamp(vec2(a.z*b.y-a.y*b.z,a.x*b.z-a.z*b.x)/determinant,vec2(-8.0),vec2(8.0));
    // 깊이를 먼저 보간하면 가짜 차폐가 생기므로 비교 결과(0/1)를 보간합니다.
    // 9개 bilinear PCF tap(36회 조회)은 4×4 texel의 가중합과 같습니다.
    vec2 grid=coord.xy/uSunShadowTexel-0.5;
    vec2 fraction=fract(grid);
    vec2 base=(floor(grid)-1.0+0.5)*uSunShadowTexel;
    float sum=0.0;
    for(int y=0;y<4;y++)for(int x=0;x<4;x++) {
      float wx=sunPCFWeight(float(x)-1.0,fraction.x);
      float wy=sunPCFWeight(float(y)-1.0,fraction.y);
      vec2 uv=base+vec2(float(x),float(y))*uSunShadowTexel;
      float lit=1.0;
      if(uv.x>=0.0&&uv.x<=1.0&&uv.y>=0.0&&uv.y<=1.0)
        lit=step(coord.z+dot(depthGradient,uv-coord.xy)-bias,texture2D(uSunShadowMap,uv).r);
      sum+=lit*wx*wy;
    }
    return mix(1.0,sum/9.0,uSunShadowStrength);
  }
`;

// ---- 깊이 전용 셰이더 (C) --------------------------------------------------------
// 탐조등 Shadow Map 과 카메라 Scene Depth 를 만들 때 renderer.renderDepth 가 씁니다. 색은 쓰지 않습니다.
const DEPTH_VERTEX_SHADER = `
  attribute vec3 aPosition;
  uniform mat4 uModelMatrix;
  uniform mat4 uViewProjectionMatrix;
  void main() {
    gl_Position = uViewProjectionMatrix * uModelMatrix * vec4(aPosition, 1.0);
  }
`;
const DEPTH_FRAGMENT_SHADER = `
  precision mediump float;
  void main() {
    gl_FragColor = vec4(1.0);
  }
`;

const PHONG_VERTEX_SHADER = `
  attribute vec3 aPosition;
  attribute vec3 aNormal;
  attribute vec2 aTexCoord;

  uniform mat4 uModelMatrix;
  uniform mat4 uViewProjectionMatrix;
  uniform mat3 uNormalMatrix;   // Model Matrix 3×3의 역전치 (비균일 스케일 대응)
  uniform mat4 uSpotShadowMatrix;   // 탐조등 View-Projection (그림자 조회용)

  varying vec3 vWorldPosition;
  varying vec3 vNormal;
  varying vec2 vTexCoord;
  varying vec4 vSpotShadowCoord;

  void main() {
    vec4 worldPosition = uModelMatrix * vec4(aPosition, 1.0);
    vWorldPosition = worldPosition.xyz;
    vSpotShadowCoord = uSpotShadowMatrix * worldPosition;
    vNormal = uNormalMatrix * aNormal;
    vTexCoord = aTexCoord;
    gl_Position = uViewProjectionMatrix * worldPosition;
  }
`;

const PHONG_FRAGMENT_SHADER = `
  #ifdef GL_FRAGMENT_PRECISION_HIGH
  precision highp float;
  #else
  precision mediump float;
  #endif
  ${SUN_SHADOW_GLSL}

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
  uniform bool uBeamSoft;      // 가로등 빛 기둥 (C): 옆 테두리·윗단을 부드럽게
                               // (탐조등 빛기둥은 src/spotlight.js 의 Volumetric 셰이더가 따로 그림)
  uniform float uOpacity;

  // ---- 탐조등 (B·C 연동) ----
  uniform bool uSpotEnabled;
  uniform vec3 uSpotPosition;
  uniform vec3 uSpotDirection;
  uniform float uSpotCosInner;
  uniform float uSpotCosOuter;
  uniform float uSpotRange;
  uniform vec3 uSpotColor;
  uniform bool uSpotShadowEnabled;
  ${SPOT_SHADOW_GLSL}

  // ---- 가로등 점광원 (C) ----
  // 가로등마다 유리구 위치에서 사방으로 빛이 퍼지는 점광원(Point Light)입니다.
  // GLSL ES 1.00 의 for 문은 반복 횟수가 상수여야 하므로 최대 개수(64)만큼 배열을 잡고,
  // 실제 개수(uLampCount)에 도달하면 break 합니다.
  #define MAX_LAMP_LIGHTS 64
  uniform int uLampCount;                          // 0 이면 낮 (반복 없이 건너뜀)
  uniform vec3 uLampPositions[MAX_LAMP_LIGHTS];    // world 좌표
  uniform vec3 uLampColor;                         // sRGB
  uniform float uLampIntensity;                    // 세기 × 켜진 정도(lampEmissive)
  uniform float uLampRadius;                       // 기준 거리: 이 거리에서 빛이 절반
  uniform float uLampRange;                        // 이 거리 밖은 빛이 0

  // ---- 다리 등갓·발밑 조명 점광원 (C) ----
  // 등은 수백 개라 카메라에서 가까운 것만(renderer.js 가 골라 보냄) 실제 조명으로 계산합니다.
  // 가로등과 같은 감쇠식을 쓰되, 작은 등이라 radius·range 가 짧습니다. w = 등마다 세기 배율(발밑 조명은 약하게).
  #define MAX_BRIDGE_LIGHTS 48
  uniform int uBridgeLightCount;
  uniform vec4 uBridgeLights[MAX_BRIDGE_LIGHTS];   // xyz: world 위치, w: 세기 배율
  uniform vec3 uBridgeLightColor;
  uniform float uBridgeLightIntensity;
  uniform float uBridgeLightRadius;
  uniform float uBridgeLightRange;

  // 바닥 빛 판(가산 혼합)의 거리 페이드: 카메라 거리 x 이하 0 → y 이상 1. y = 0 이면 사용 안 함.
  // 가까운 곳은 점광원이 실제로 비추므로 가짜 빛 판과 겹치지 않게 합니다.
  uniform vec2 uDecalFade;

  varying vec3 vWorldPosition;
  varying vec3 vNormal;
  varying vec2 vTexCoord;
  varying vec4 vSpotShadowCoord;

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

  // ---- 가로등 빛 (C) ----
  // 태양(방향광)은 모든 곳에 같은 방향·세기로 오지만, 점광원은 위치마다
  //   1) 방향 L = normalize(광원 위치 − 표면 위치)   … 표면마다 다름
  //   2) 거리 감쇠: 멀수록 어두워짐
  // 이 달라집니다. 감쇠는 실제 빛의 역제곱 법칙(1/d²)을 바탕으로
  //   falloff = 1 / (1 + (d / radius)²)                 … +1: 광원 바로 옆에서 무한대가 되지 않게
  //   fade    = 1 − smoothstep(range × 0.3, range, d)   … 탐조등처럼 끝부분을 smoothstep 으로 소멸
  // 을 곱해서 씁니다. fade 는 range 의 30% 지점부터 길게 서서히 줄어 range 에서 0이 되므로
  // 빛 웅덩이의 테두리가 보이지 않고 주변 어둠에 녹아듭니다. (range 밖 등은 계산 생략)
  // 점광원 하나의 빛 (색·세기 곱하기 전). 가로등·다리 등 공용.
  vec3 pointLight(vec3 toLight, vec3 N, vec3 V, vec3 albedo, float radius, float range) {
    // 수평 거리만으로 먼저 걸러서, 먼 등은 length() 계산도 하지 않습니다.
    if (abs(toLight.x) > range || abs(toLight.z) > range) return vec3(0.0);
    float dist = length(toLight);
    if (dist >= range || dist < 0.001) return vec3(0.0);

    vec3 L = toLight / dist;
    float nDotL = max(dot(N, L), 0.0);
    if (nDotL <= 0.0) return vec3(0.0);   // 빛을 등진 면

    float ratio = dist / radius;
    float falloff = 1.0 / (1.0 + ratio * ratio);
    float fade = 1.0 - smoothstep(range * 0.3, range, dist);

    vec3 R = reflect(-L, N);
    float specular = uMatSpecular * pow(max(dot(R, V), 0.0), uShininess);
    return falloff * fade * (albedo * uMatDiffuse * nDotL + specular);
  }

  vec3 lampLighting(vec3 N, vec3 V, vec3 albedo) {
    vec3 sum = vec3(0.0);
    for (int i = 0; i < MAX_LAMP_LIGHTS; i++) {
      if (i >= uLampCount) break;
      sum += pointLight(uLampPositions[i] - vWorldPosition, N, V, albedo, uLampRadius, uLampRange);
    }
    return sum * toLinear(uLampColor) * uLampIntensity;
  }

  vec3 bridgeLighting(vec3 N, vec3 V, vec3 albedo) {
    vec3 sum = vec3(0.0);
    for (int i = 0; i < MAX_BRIDGE_LIGHTS; i++) {
      if (i >= uBridgeLightCount) break;
      vec4 light = uBridgeLights[i];
      sum += light.w * pointLight(light.xyz - vWorldPosition, N, V, albedo, uBridgeLightRadius, uBridgeLightRange);
    }
    return sum * toLinear(uBridgeLightColor) * uBridgeLightIntensity;
  }

  void main() {
    if (uBeamMode && uBeamSoft) {
      // ---- 가로등 빛 기둥 (C) ----
      // 윗부분이 잘린 원뿔의 옆면만 그립니다. v(=vTexCoord.y)는 윗단 0 → 지면 1.
      //   1) 아래로 갈수록 투명: (1 − v)²  … 지면(v=1)에서 0이라 땅과 닿는 선이 안 보임
      //   2) 윗단이 잘린 테두리가 보이지 않게 맨 위 15%에서 서서히 나타남
      //   3) 옆 테두리: 원뿔 면을 비스듬히(스치듯) 보는 곳은 |N·V| 가 0에 가까움 → 투명.
      //      |N·V| 0.1~1 전체에 걸쳐 서서히 진해지게 해서(제곱으로 한 번 더 완만하게)
      //      옆 경계선이 보이지 않고, 가운데만 은은하게 진한 빛의 부피처럼 보입니다.
      //   4) 멀리서 보면 옅게: 빛 기둥은 공기 중 먼지·습기에 빛이 흩어져 보이는 것이라
      //      가까이서만 잘 보입니다. 카메라 거리 80 → 300 사이에서 세기를 100% → 30%로 줄여
      //      전체 시점(카메라가 가로등에서 약 360~550)에서 가로등 자리만 튀지 않게 합니다.
      //      추적·1인칭 시점에서 보는 거리(약 20~100)는 거의 그대로입니다.
      float v = clamp(vTexCoord.y, 0.0, 1.0);
      float fade = (1.0 - v) * (1.0 - v);
      fade *= smoothstep(0.0, 0.15, v);
      vec3 beamN = normalize(vNormal);
      vec3 beamV = normalize(uCameraPosition - vWorldPosition);
      float side = smoothstep(0.1, 1.0, abs(dot(beamN, beamV)));
      fade *= side * side;
      float viewDistance = length(uCameraPosition - vWorldPosition);
      fade *= mix(1.0, 0.3, smoothstep(80.0, 300.0, viewDistance));
      // 가산 혼합(SRC_ALPHA, ONE): 화면에 더해지는 빛 = 색 × 알파 = uEmissive × uOpacity × fade
      gl_FragColor = vec4(uEmissive, uOpacity * fade);
      return;
    }

    if (uBeamMode && uUseTexture) {
      // ---- 바닥 빛 웅덩이 데칼 (C, 다리 난간 등갓) ----
      // 바닥 위에 살짝 띄운 판에 그리며, 빛 모양(가운데 진하고 가장자리 0)은 텍스처 알파가 정합니다.
      // 가산 혼합(SRC_ALPHA, ONE)이라 화면에 더해지는 빛 = uEmissive × uOpacity × 알파.
      // 점광원 수 제한(MAX_LAMP_LIGHTS) 없이 등갓 수백 개의 바닥 빛을 한 번에 그릴 수 있습니다.
      float decalFade = 1.0;
      if (uDecalFade.y > 0.0) {
        decalFade = smoothstep(uDecalFade.x, uDecalFade.y, length(uCameraPosition - vWorldPosition));
      }
      gl_FragColor = vec4(uEmissive, uOpacity * decalFade * texture2D(uTexture, vTexCoord).a);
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

    float sunVisibility=sunShadowVisibility(vWorldPosition,N,L);
    diffuse*=sunVisibility;
    specular*=sunVisibility;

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
        // 탐조등 그림자: 탐조등 축 방향 거리로 Shadow Map 과 비교 (빛을 비스듬히 받는 면일수록 bias 를 키움)
        if (uSpotShadowEnabled && cone > 0.0) {
          float lightDepth = dot(lightToSurface, normalize(uSpotDirection));
          float bias = 0.05 + 0.004 * lightDepth + 0.2 * (1.0 - max(dot(N, spotL), 0.0));
          cone *= spotShadow(vSpotShadowCoord, lightDepth, bias, true);
        }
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

    if (uLampCount > 0) {
      color += lampLighting(N, V, albedo);
    }
    if (uBridgeLightCount > 0) {
      color += bridgeLighting(N, V, albedo);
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
