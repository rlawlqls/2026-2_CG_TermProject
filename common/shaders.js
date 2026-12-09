'use strict';

// ============================================================================
// GLSL 셰이더 (담당: C)
// HW2 app.js vertex shader + task2_lighting.js (Ambient + Diffuse) 를
// Phong Lighting (Ambient + Diffuse + Specular) 으로 확장
// WebGL 1 (GLSL ES 1.00)
// ============================================================================

// ---- 탐조등 그림자 조회 ----
// 탐조등 시점에서 그린 깊이 텍스처(Shadow Map)를 지면·물체, 수면, 빛기둥 셰이더가 같이 쓴다.
// 깊이 텍스처 값은 원근 투영이라 비선형이므로, 탐조등 축 방향 거리(선형)로 되돌려서
// 조회하는 점의 축 방향 거리와 비교한다.
//   lit = 1  : 그 점과 탐조등 사이에 가리는 물체가 없음
//   lit = 0  : 그림자
// clip = uSpotShadowMatrix(탐조등 View-Projection) × world 위치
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

// 태양 그림자 (직교 투영). 깊이가 선형이라 텍스처의 [0,1] 값과 바로 비교한다.
// bias 는 탐조등 그림자와 따로 관리
// 3×3 PCF 비교 결과를 bilinear 보간. 겹치는 texel 을 합쳐 4×4 = 16번만 조회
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
    // 미분은 분기 전에 계산해야 함. 물결 등으로 바뀐 법선이 아니라 실제 면 기준
    #ifdef SUN_SHADOW_DERIVATIVES
    vec3 a=dFdx(coord),b=dFdy(coord);
    #else
    // 미분 확장이 없을 때: 면의 두 접선을 그림자 행렬로 투영해서 대신 사용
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
    // bias 를 크게 주는 대신 texel 마다 받는 면의 깊이를 따로 계산
    bias=min(bias,uSunShadowBiasLimit/max(nDotL,0.1));
    float determinant=a.x*b.y-a.y*b.x;
    vec2 depthGradient=vec2(0.0);
    if(abs(determinant)>0.000000000001)
      depthGradient=clamp(vec2(a.z*b.y-a.y*b.z,a.x*b.z-a.z*b.x)/determinant,vec2(-8.0),vec2(8.0));
    // 깊이를 보간하면 가짜 그림자가 생겨서 비교 결과(0/1)를 보간
    // bilinear PCF 9번(36회 조회) = 4×4 texel 가중합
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

// ---- 깊이 전용 셰이더 ----
// 탐조등 Shadow Map, 카메라 Scene Depth 를 만들 때 사용 (색은 안 씀)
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
  uniform bool uBeamSoft;      // 가로등 빛 기둥: 옆 테두리·윗단을 부드럽게
                               // (탐조등 빛기둥은 spotlight.js 에서 따로 그림)
  uniform float uOpacity;

  // ---- 탐조등 ----
  uniform bool uSpotEnabled;
  uniform vec3 uSpotPosition;
  uniform vec3 uSpotDirection;
  uniform float uSpotCosInner;
  uniform float uSpotCosOuter;
  uniform float uSpotRange;
  uniform vec3 uSpotColor;
  uniform bool uSpotShadowEnabled;
  ${SPOT_SHADOW_GLSL}

  // ---- 가로등 점광원 ----
  // 가로등 유리구 위치에서 사방으로 퍼지는 점광원(Point Light)
  // GLSL ES 1.00 은 for 반복 횟수가 상수여야 해서 최대 개수(64)로 배열을 잡고
  // 실제 개수(uLampCount)에서 break
  #define MAX_LAMP_LIGHTS 64
  uniform int uLampCount;                          // 0 이면 낮
  uniform vec3 uLampPositions[MAX_LAMP_LIGHTS];    // world 좌표
  uniform vec3 uLampColor;                         // sRGB
  uniform float uLampIntensity;                    // 세기 × 켜진 정도(lampEmissive)
  uniform float uLampRadius;                       // 기준 거리: 이 거리에서 빛이 절반
  uniform float uLampRange;                        // 이 거리 밖은 빛이 0

  // ---- 다리 등갓·발밑 조명 점광원 ----
  // 등이 수백 개라 카메라에서 가까운 것만 조명 계산에 사용
  // 감쇠식은 가로등과 같고 radius·range 만 짧게. w = 등마다 세기 배율
  #define MAX_BRIDGE_LIGHTS 48
  uniform int uBridgeLightCount;
  uniform vec4 uBridgeLights[MAX_BRIDGE_LIGHTS];   // xyz: world 위치, w: 세기 배율
  uniform vec3 uBridgeLightColor;
  uniform float uBridgeLightIntensity;
  uniform float uBridgeLightRadius;
  uniform float uBridgeLightRange;

  // 바닥 빛 판(가산 혼합)의 거리 페이드: 카메라 거리 x 이하 0, y 이상 1 (y = 0 이면 끔)
  // 가까운 곳은 점광원이 비추므로 빛 판과 겹치지 않게
  uniform vec2 uDecalFade;

  varying vec3 vWorldPosition;
  varying vec3 vNormal;
  varying vec2 vTexCoord;
  varying vec4 vSpotShadowCoord;

  // ---- 감마 보정 ----
  // 화면 색(sRGB)은 밝기에 대해 비선형이다. 값 0.5 는 실제 빛 세기의 약 22%
  // 빛은 실제 세기(선형 공간)에서 더하고 곱해야 맞으므로
  //   입력 색: sRGB → 선형  (2.2 제곱)
  //   조명 계산: 선형 공간
  //   출력 색: 선형 → sRGB  (1/2.2 제곱)
  // 순서로 처리한다. 어두운 시간대의 밝기 변화가 덜 뭉개짐
  vec3 toLinear(vec3 c) { return pow(c, vec3(2.2)); }
  vec3 toSRGB(vec3 c) { return pow(c, vec3(1.0 / 2.2)); }

  // 정규화 거리 전체에서 밝기를 줄이고 끝부분은 부드럽게 0으로
  float spotDistanceFalloff(float fraction) {
    float d = clamp(fraction, 0.0, 1.0);
    float quadratic = 1.0 / (1.0 + 10.0 * d * d);
    return quadratic * (1.0 - smoothstep(0.8, 1.0, d));
  }

  // ---- 가로등 빛 ----
  // 태양(방향광)은 어디서나 방향·세기가 같지만, 점광원은 위치마다
  //   1) 방향 L = normalize(광원 위치 - 표면 위치)   … 표면마다 다름
  //   2) 거리 감쇠: 멀수록 어두워짐
  // 이 달라진다. 감쇠는 역제곱 법칙(1/d²)을 바탕으로
  //   falloff = 1 / (1 + (d / radius)²)                 … +1: 광원 바로 옆에서 무한대가 되지 않게
  //   fade    = 1 - smoothstep(range × 0.3, range, d)   … 탐조등처럼 끝부분을 smoothstep 으로 소멸
  // 을 곱한다. fade 는 range 의 30% 부터 서서히 줄어 range 에서 0 → 빛 테두리가 안 보임
  // (range 밖 등은 계산 생략)
  // 점광원 하나의 빛 (색·세기 곱하기 전). 가로등·다리 등 공용.
  vec3 pointLight(vec3 toLight, vec3 N, vec3 V, vec3 albedo, float radius, float range) {
    // 수평 거리로 먼저 걸러서 먼 등은 length() 도 계산 안 함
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
      // ---- 가로등 빛 기둥 ----
      // 윗부분이 잘린 원뿔의 옆면만 그림. v(=vTexCoord.y)는 윗단 0, 지면 1
      //   1) 아래로 갈수록 투명: (1 - v)²  … 지면(v=1)에서 0이라 땅과 닿는 선이 안 보임
      //   2) 윗단이 잘린 테두리가 보이지 않게 맨 위 15%에서 서서히 나타남
      //   3) 옆 테두리: 면을 스치듯 보는 곳은 |N·V| 가 0에 가까우므로 투명하게
      //      |N·V| 0.1~1 에서 서서히 진해지게(제곱) 해서 경계선이 안 보이게 함
      //   4) 멀리서는 옅게: 카메라 거리 80~300 에서 세기를 100% → 30%
      //      (전체 시점에서 가로등 자리만 튀어 보이지 않게)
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
      // ---- 바닥 빛 웅덩이 데칼 (다리 난간 등갓) ----
      // 바닥 위에 살짝 띄운 판. 빛 모양(가운데 진하고 가장자리 0)은 텍스처 알파로 정함
      // 가산 혼합(SRC_ALPHA, ONE): 더해지는 빛 = uEmissive × uOpacity × 알파
      // 점광원 개수 제한 없이 등갓 수백 개의 바닥 빛을 그릴 수 있음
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

    // 반구 Ambient: 법선이 위(N.y=1)일수록 하늘색, 아래(N.y=-1)일수록 땅 반사색
    //   t = N.y × 0.5 + 0.5   (-1~1 → 0~1)
    // 지붕·옆면·처마 밑의 색이 달라져서 입체감이 생김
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
        // 탐조등 그림자: 축 방향 거리로 Shadow Map 과 비교 (비스듬한 면일수록 bias 크게)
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
// 화면 전체를 덮는 삼각형 하나를 맵보다 먼저 그린다.
// 각 픽셀이 바라보는 world 방향 d 를 구해서
//   - d.y(위쪽 정도)에 따라 지평선색 → 머리 위 색 그라데이션
//   - 해 방향과 가까울수록 노을빛 번짐(glow)과 해 원반
//   - 반대쪽에 달 원반, 밤에는 별
// 을 계산한다. 텍스처·모델 없이 수식으로만 그림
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
  // 해 쪽 지평선은 glow 색(노을). belowSky 도 수평선 색을 여기서 가져감
  vec3 skyGradient(vec3 dir, vec3 sunDir) {
    float up = clamp(dir.y, 0.0, 1.0);
    float horizonWeight = pow(1.0 - up, 3.0);
    vec3 color = mix(uZenithColor, uHorizonColor, horizonWeight);
    // pow 지수가 클수록 해 근처에만 좁게
    float sunAmount = max(dot(dir, sunDir), 0.0);
    color = mix(color, uSkyGlow, pow(sunAmount, 6.0) * uSkyGlowStrength * horizonWeight);
    color += uSkyGlow * pow(sunAmount, 48.0) * 0.4 * uSkyGlowStrength;
    return color;
  }

  // 지평선 아래: 맵 아래로 이어지는 옅은 하늘 (섬이 하늘에 떠 있는 느낌)
  // 수평선 바로 아래는 위쪽 수평선 색과 같게 해서 경계가 이어지고, 아래로 갈수록 옅어짐
  vec3 belowSky(vec3 d, vec3 sunDir) {
    vec3 haze = skyGradient(normalize(vec3(d.x, 0.0, d.z)), sunDir);
    vec3 deep = mix(uHorizonColor, uZenithColor, 0.45);
    float down = pow(clamp(-d.y, 0.0, 1.0), 0.55);   // 지수 < 1: 수평선 근처에서 빨리 바뀌고 아래는 완만
    return mix(haze, deep, down);
  }

  void main() {
    // 1) 이 픽셀이 바라보는 world 방향
    //    NDC 먼 평면(z=1)의 점에 (P×V)^-1 을 곱하면 world 좌표
    vec4 farPoint = uInverseViewProjection * vec4(vNdc, 1.0, 1.0);
    vec3 d = normalize(farPoint.xyz / farPoint.w - uCameraPosition);
    vec3 sunDir = normalize(uSunDirection);

    // 2) 지평선 위는 하늘 그라데이션(해 주변 빛 번짐 포함), 아래는 옅은 하늘
    vec3 color = d.y >= 0.0 ? skyGradient(d, sunDir) : belowSky(d, sunDir);

    // 3) 수평선 안개 띠: exp(-|d.y|·10) 은 수평선에서 1, 멀어질수록 0
    //    낮에만 보임 (밤에는 daylight ≈ 0)
    float daylight = clamp(dot(uZenithColor, vec3(0.299, 0.587, 0.114)) * 2.2, 0.0, 1.0);
    color = mix(color, vec3(1.0), exp(-abs(d.y) * 10.0) * 0.22 * daylight);

    // 지평선 아래는 해·달·별을 가림
    float aboveHorizon = smoothstep(-0.01, 0.01, d.y);

    // 4) 해 원반 (반지름 약 2.2°). cos 값으로 각도 비교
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
