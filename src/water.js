'use strict';

// 수면만의 설정. 높이는 기존 호수 y=0.02를 기준으로 합니다.
const WATER_SETTINGS = Object.freeze({
  // 물결: 정점 변위와 법선은 같은 waterWave()에서 나오며, 세부 잔물결은 fragment shader에서만 더합니다.
  amplitude: 0.12, speed: 2.5, opacity: 0.44,
  waveFrequency: 2.5,      // waterWave() 공간 주파수 배율 (파장 약 5.6~11.4 unit)
  detailStrength: 0.09,    // fragment 세부 잔물결의 기울기 세기
  detailFadeStart: 25, detailFadeEnd: 140, // 이 거리 사이에서 세부 잔물결을 줄여 먼 곳의 깜빡임 방지
  maxSlope: 0.28,          // 합성 기울기 상한(약 15.6°). 과도한 굴곡 방지
  // 환경(하늘) 반사: 해 높이에 따라 낮 값 ↔ 밤 값으로 부드럽게 바뀝니다.
  dayReflection: 0.65, nightReflection: 0.42,
  // 주광원 Specular. 낮에는 해 원반 색(정오 흰색 → 일출·노을 주황), 밤에는 달빛 색을 씁니다.
  sunSpecular: 1.8, sunShininess: 110,
  moonSpecular: 0.7, moonShininess: 220, moonColor: [0.78, 0.86, 1.0],
  // 드론 탐조등 Specular: 전체 시점/기존 호출은 기본값, 추적·1인칭만 강화합니다.
  spotSpecular: 1.6, spotShininess: 110,
  spotProfiles: Object.freeze({
    follow: Object.freeze({ spotSpecular: 3.2, spotShininess: 60 }),
    firstPerson: Object.freeze({ spotSpecular: 4.0, spotShininess: 45 }),
  }),
  normalStrength: 0.08, textureScale: 0.09,
  surfaceY: 0.02,
  color: [0.05, 0.25, 0.48], // 호수 전체 수면 색(가장자리·중심부 동일)
  // 수심 불투명도: 정규화 수심(0=물가, 1=최대 깊이)을 smoothstep(start,end)로 보간합니다.
  depthOpacityStart: 0.04, depthOpacityEnd: 0.92,
  deepOpacity: 0.62, // 중심부 불투명도. 가장자리는 opacity, 그 사이는 위 구간으로 보간
  shoreOpacity: 0.13,
  shoreRippleStrength: 0.02,
  // 가로등: lampStrength는 수면을 밝히는 빛, lampSpecular는 수면에 비친 등불 반사(멀리까지 유지)
  lampStrength: 2.4, lampSpecular: 1.6, lampShininess: 70, lampHeight: 4.22, maxLamps: 8,
  subdivisions: 3,
  get shoreWidth() { return SHORELINE_SETTINGS.slopeWidth; },
});

// 외곽선 거리 → 정규화 수심(0: 물가, 1: 최대 깊이)과 거리 미분.
// 물가 slopeWidth 안에서 shelfDepthRatio까지 경사면으로 내려간 뒤,
// deepWidth까지 완만하게 최대 깊이로 이어집니다. 두 구간 모두 smoothstep 곡선입니다.
function lakeDepthProfile(distance) {
  const s=SHORELINE_SETTINGS;
  const smooth=(width)=>{
    const t=clampWater(distance/width);
    return [t*t*(3-2*t), t>0&&t<1 ? 6*t*(1-t)/width : 0];
  };
  const [slope,dSlope]=smooth(s.slopeWidth), [deep,dDeep]=smooth(s.deepWidth), k=s.shelfDepthRatio;
  return [k*slope+(1-k)*deep, k*dSlope+(1-k)*dDeep];
}

// 동일한 삼각형의 중점을 공유하여 균열 없이 세분화합니다.
// 외곽의 XZ 좌표는 새로 추정하지 않고 원래 삼각형 내부에서만 보간합니다.
function createWaterMeshData(lake) {
  const points = [];
  for (let i = 0; i < lake.positions.length; i += 3) {
    points.push([lake.positions[i], lake.positions[i + 2]]);
  }
  const ring = points.map((p) => [...p]);
  let triangles = Array.from(lake.indices);
  for (let level = 0; level < WATER_SETTINGS.subdivisions; level++) {
    const cache = new Map();
    const middle = (a, b) => {
      const key = `${Math.min(a,b)}:${Math.max(a,b)}`;
      if (cache.has(key)) return cache.get(key);
      const index = points.length;
      points.push([(points[a][0]+points[b][0])/2, (points[a][1]+points[b][1])/2]);
      cache.set(key, index);
      return index;
    };
    const next = [];
    for (let i = 0; i < triangles.length; i += 3) {
      const [a,b,c] = triangles.slice(i,i+3);
      const ab=middle(a,b), bc=middle(b,c), ca=middle(c,a);
      next.push(a,ab,ca, ab,b,bc, ca,bc,c, ab,bc,ca);
    }
    triangles = next;
  }
  if (points.length > 65536) throw new Error('수면 세분화가 Uint16 정점 한계를 넘었습니다.');
  const positions=[], normals=[], uvs=[], depthGradients=[];
  points.forEach(([x,z]) => {
    let distance=Infinity, offset=[0,0];
    for (let i=0; i<ring.length; i++) {
      const a=ring[i], b=ring[(i+1)%ring.length];
      const dx=b[0]-a[0], dz=b[1]-a[1];
      const t=clampWater(((x-a[0])*dx+(z-a[1])*dz)/(dx*dx+dz*dz || 1));
      const ox=x-a[0]-t*dx, oz=z-a[1]-t*dz, d=Math.hypot(ox,oz);
      if(d<distance) { distance=d; offset=[ox,oz]; }
    }
    const t=clampWater(distance/WATER_SETTINGS.shoreWidth);
    const weight=t*t*(3-2*t);
    const derivative=6*t*(1-t)/WATER_SETTINGS.shoreWidth;
    // aNormal은 물가 감쇠와 그 편미분을 전달합니다. 법선은 vertex shader에서 계산합니다.
    normals.push(derivative*offset[0]/(distance||1), weight,
      derivative*offset[1]/(distance||1));
    positions.push(x,WATER_SETTINGS.surfaceY,z);
    // aTexCoord.x = 정규화 수심. 텍스처 UV는 vertex shader가 world XZ에서 계산합니다.
    const [depth,dDepth]=lakeDepthProfile(distance);
    uvs.push(depth,distance);
    depthGradients.push(dDepth*offset[0]/(distance||1),dDepth*offset[1]/(distance||1));
  });
  // depthGradients는 GPU로 보내지 않고 호수 바닥 경사면 법선 계산에만 사용합니다.
  return { positions:new Float32Array(positions), normals:new Float32Array(normals),
    uvs:new Float32Array(uvs), indices:new Uint16Array(triangles),
    depthGradients:new Float32Array(depthGradients) };
}

function clampWater(v) { return Math.max(0,Math.min(1,v)); }

// 두 shader가 같은 방향·주파수·시간과 편미분을 사용합니다. 반환값: 높이, dH/dX, dH/dZ.
// 파수 벡터 (kx, kz)를 한 곳에서 정의하고 위상과 편미분에 똑같이 써서, 주파수를 바꿔도 법선이 어긋나지 않습니다.
//   h = Σ w·sin(kx·x + kz·z + ω·t + φ),  ∂h/∂x = Σ w·kx·cos(…),  ∂h/∂z = Σ w·kz·cos(…)
const WATER_WAVE_GLSL = `
  uniform mediump float uWaveFrequency;
  vec3 waterWave(vec2 position, float time) {
    vec4 kx=vec4(0.19,-0.13,0.37,-0.29)*uWaveFrequency;
    vec4 kz=vec4(0.11,0.27,-0.21,-0.34)*uWaveFrequency;
    vec4 phase=kx*position.x+kz*position.y+time*vec4(0.83,-1.17,0.61,-1.43)+vec4(0.0,1.8,4.1,0.7);
    vec4 weights=vec4(0.5,0.3,0.17,0.1);
    vec4 c=cos(phase)*weights;
    return vec3(dot(sin(phase),weights),dot(c,kx),dot(c,kz));
  }
  vec3 waterSurface(vec2 position, float time, vec3 shore) {
    vec3 wave=waterWave(position,time);
    vec3 ripple=waterWave(position*2.7+vec2(7.1,-3.8),time*1.2);
    float edge=4.0*shore.y*(1.0-shore.y);
    float h=uAmplitude*shore.y*wave.x+uShoreRippleStrength*edge*ripple.x;
    vec2 slope=uAmplitude*(wave.yz*shore.y+wave.x*shore.xz)
      +uShoreRippleStrength*(2.7*ripple.yz*edge+4.0*(1.0-2.0*shore.y)*ripple.x*shore.xz);
    return vec3(h,slope);
  }
`;

const WATER_VERTEX_SHADER = `
  attribute vec3 aPosition;
  attribute vec3 aNormal;
  attribute vec2 aTexCoord;
  uniform mat4 uVP;
  uniform mediump float uTime;
  uniform mediump float uAmplitude;
  uniform mediump float uShoreRippleStrength;
  uniform float uTextureScale;
  varying vec3 vPosition;
  varying vec3 vShore;
  varying vec2 vUV;
  varying float vDepth;
  ${WATER_WAVE_GLSL}
  void main() {
    vec3 surface=waterSurface(aPosition.xz,uTime,aNormal);
    vPosition=aPosition+vec3(0.0,surface.x,0.0);
    vShore=aNormal;
    vUV=aPosition.xz*uTextureScale;
    vDepth=aTexCoord.x;
    gl_Position=uVP*vec4(vPosition,1.0);
  }
`;

const WATER_FRAGMENT_SHADER = `
  #ifdef GL_FRAGMENT_PRECISION_HIGH
  precision highp float;
  #else
  precision mediump float;
  #endif
  uniform sampler2D uRipple;
  uniform sampler2D uNormalMap;
  uniform samplerCube uEnvironment;
  uniform mediump float uTime;
  uniform mediump float uAmplitude;
  uniform mediump float uShoreRippleStrength;
  uniform float uNormalStrength;
  uniform float uDetailStrength;
  uniform vec2 uDetailFade;
  uniform float uMaxSlope;
  uniform float uOpacity;
  uniform float uReflection;
  uniform vec3 uKeyColor;
  uniform float uKeySpecular;
  uniform float uKeyShininess;
  uniform float uSpotSpecular;
  uniform float uSpotShininess;
  uniform vec3 uWaterColor;
  uniform float uShoreOpacity;
  uniform vec2 uDepthOpacityRange;
  uniform float uDeepOpacity;
  uniform vec3 uLampPositions[8];
  uniform int uLampCount;
  uniform float uLampStrength;
  uniform float uLampSpecular;
  uniform float uLampShininess;
  uniform vec3 uLampColor;
  // 다리 등갓 반사용 (bridge.js getBridgeLights 가 카메라에서 가까운 등갓을 골라 줌). w = 세기 (목록 끝일수록 0 에 가까움)
  uniform vec4 uBridgeLights[40];
  // 다리 등갓 라이트맵 (bridge.js createBridgeWaterLightMap): 641개 전부의 직접 조명·산란을 미리 구운 텍스처
  uniform sampler2D uBridgeLightMap;   // R = √(산란/최대), G = √(직접 조명/최대)
  uniform sampler2D uBridgeDeckMask;   // 1 = 상판 아래
  uniform vec4 uBridgeLightMapRect;    // xy: 텍스처가 덮는 최소 x, z / zw: 1/폭, 1/깊이
  uniform vec2 uBridgeLightMapMax;     // 산란·직접 조명 최대값 (√ 복원 뒤 곱함)
  uniform float uBridgeScatterStrength;
  uniform float uBridgeDeckTop;        // 상판 윗면 높이: 반사 가려짐 검사 지점
  uniform int uBridgeLightCount;
  uniform float uBridgeLightStrength;
  uniform float uBridgeLightSpecular;
  uniform float uBridgeLightShininess;
  uniform vec3 uBridgeLightColor;
  uniform vec3 uEye;
  uniform vec3 uLightDirection;
  uniform vec3 uLightColor;
  uniform vec3 uAmbient;
  uniform float uDiffuse;
  uniform bool uSpotEnabled;
  uniform vec3 uSpotPosition;
  uniform vec3 uSpotDirection;
  uniform vec3 uSpotColor;
  uniform float uSpotRange;
  uniform vec2 uSpotAngles;
  uniform bool uSpotShadowEnabled;   // 탐조등 그림자 (common/shaders.js 의 SPOT_SHADOW_GLSL 공용)
  uniform mat4 uSpotShadowMatrix;
  ${SPOT_SHADOW_GLSL}
  varying vec3 vPosition;
  varying vec3 vShore;
  varying vec2 vUV;
  varying float vDepth;
  ${WATER_WAVE_GLSL}
  vec3 linear(vec3 c) { return pow(max(c,vec3(0.0)),vec3(2.2)); }
  // 세부 잔물결 한 성분의 기울기. 진행 방향 d, 파수 k, 심해파 분산 ω = 0.4·√(g·k)로 짧은 파가 더 빨리 움직입니다.
  // 기울기 진폭(=높이 진폭×k)을 성분마다 같게 두어 짧은 파가 과하게 튀지 않게 합니다.
  vec2 rippleSlope(vec2 p,float t,float angle,float k,float offset) {
    vec2 d=vec2(cos(angle),sin(angle));
    return d*cos(k*dot(d,p)-0.4*sqrt(9.8*k)*t+offset);
  }
  // 바람 방향(약 20°) 주변 ±70°에 흩어진 서로 다른 파장(약 1.1~3.6 unit)의 평면파 7개.
  // 방향이 반대인 쌍과 같은 중심을 갖는 파를 쓰지 않아 정지파·원형 무늬가 생기지 않습니다.
  vec2 detailRipple(vec2 p,float t) {
    vec2 s=rippleSlope(p,t,0.35,1.74,0.0);
    s+=rippleSlope(p,t,-0.42,2.31,1.9);
    s+=rippleSlope(p,t,1.12,2.87,4.2);
    s+=rippleSlope(p,t,-0.95,3.66,2.7);
    s+=rippleSlope(p,t,0.71,4.43,5.6);
    s+=rippleSlope(p,t,-0.11,5.18,3.3);
    s+=rippleSlope(p,t,1.48,5.71,0.8);
    // 느리게 변하는 큰 무늬로 세기를 바꿔 잔물결이 균일하게 반복돼 보이지 않게 합니다.
    float gust=0.55+0.45*sin(dot(p,vec2(0.043,0.067))+t*0.21)*sin(dot(p,vec2(-0.058,0.031))-t*0.17);
    return s*gust/2.6;
  }
  // 반사 하이라이트: 좁고 강한 중심 + 넓고 약한 번짐(잔물결에 흩어진 반짝임)
  float glint(vec3 L,vec3 N,vec3 V,float shininess) {
    if(dot(N,L)<=0.0) return 0.0;
    float rv=max(dot(reflect(-L,N),V),0.0);
    return 0.3*pow(rv,shininess*0.3)+pow(rv,shininess);
  }
  void main() {
    // UV는 시간에 따라 움직이지 않습니다. 움직임은 공유 파형의 높이·법선에서만 발생합니다.
    vec2 warp=texture2D(uRipple,vUV*0.23).rg-vec2(0.5);
    vec2 uv1=vUV+warp*0.25;
    mat2 rotation=mat2(0.8,0.6,-0.6,0.8);
    vec2 uv2=rotation*vUV*1.73-warp*0.2;
    vec3 detail=texture2D(uNormalMap,uv1).xyz*2.0-1.0;
    vec3 detail2=texture2D(uNormalMap,uv2).xyz*2.0-1.0;
    // +X tangent, +Z bitangent, +Y surface normal. normal-map blue is up.
    // 동적 법선 = 정점과 같은 큰 파형·물가 잔물결의 기울기 + fragment 전용 세부 잔물결.
    // 세부 잔물결은 멀어질수록 줄여 화면 픽셀보다 짧은 파가 깜빡이지 않게 합니다.
    vec3 surface=waterSurface(vPosition.xz,uTime,vShore);
    float viewDistance=length(uEye-vPosition);
    float detailFade=1.0-smoothstep(uDetailFade.x,uDetailFade.y,viewDistance);
    vec2 slope=surface.yz+detailRipple(vPosition.xz,uTime)*uDetailStrength*detailFade*mix(0.4,1.0,vShore.y);
    float slopeLength=length(slope);
    if(slopeLength>uMaxSlope) slope*=uMaxSlope/slopeLength;
    vec3 waveNormal=normalize(vec3(-slope.x,1.0,-slope.y));
    vec3 T=normalize(vec3(waveNormal.y,-waveNormal.x,0.0));
    vec3 B=normalize(cross(T,waveNormal));
    vec2 bump=(detail.xy+mat2(0.8,-0.6,0.6,0.8)*detail2.xy)*0.5*uNormalStrength;
    vec3 N=normalize(waveNormal+T*bump.x+B*bump.y);
    vec3 V=normalize(uEye-vPosition);
    // depth: 물가 감쇠(수면 파형·반사·불투명도), deepness: 실제 수심에 따른 불투명도 보간.
    // 수면 색은 수심과 관계없이 하나로 통일합니다.
    float depth=smoothstep(0.0,1.0,vShore.y);
    float deepness=smoothstep(uDepthOpacityRange.x,uDepthOpacityRange.y,vDepth);
    vec3 albedo=linear(uWaterColor);
    vec3 L=normalize(uLightDirection);
    vec3 color=albedo*uAmbient;
    float nl=max(dot(N,L),0.0);
    color+=linear(uLightColor)*albedo*nl*uDiffuse*0.85;
    // Fresnel: 위에서 보면 바닥, 비스듬히 보면 밝은 하늘 반사를 더 많이 봅니다.
    float fresnel=0.02+0.98*pow(1.0-clamp(dot(N,V),0.0,1.0),5.0);
    vec3 environment=linear(textureCube(uEnvironment,reflect(-V,N)).rgb);
    color=mix(color,environment,uReflection*(0.12+0.88*fresnel)*mix(0.45,1.0,depth));
    // 햇빛·달빛 반사: 색·세기·날카로움은 drawWater()가 시각에 맞춰 넘깁니다.
    color+=linear(uKeyColor)*glint(L,N,V,uKeyShininess)*uKeySpecular;
    if(uSpotEnabled) {
      vec3 delta=vPosition-uSpotPosition;
      float d=length(delta);
      if(d>0.001 && d<uSpotRange) {
        vec3 ray=delta/d;
        float cone=smoothstep(uSpotAngles.y,uSpotAngles.x,dot(ray,normalize(uSpotDirection)));
        if(uSpotShadowEnabled && cone>0.0)
          cone*=spotShadow(uSpotShadowMatrix*vec4(vPosition,1.0),dot(delta,normalize(uSpotDirection)),0.12,true);
        float f=d/uSpotRange;
        float fade=2.0/(1.0+10.0*f*f)*(1.0-smoothstep(0.8,1.0,f));
        vec3 S=-ray;
        vec3 lit=albedo*max(dot(N,S),0.0)*0.65+vec3(glint(S,N,V,uSpotShininess)*uSpotSpecular);
        color+=linear(uSpotColor)*lit*cone*fade;
      }
    }
    for(int i=0;i<8;i++) {
      if(i<uLampCount) {
        vec3 delta=uLampPositions[i]-vPosition;
        float d=length(delta);
        vec3 lampL=delta/max(d,0.001);
        // 수면을 밝히는 빛은 빨리 감쇠하고, 수면에 비친 등불 상은 멀리서도 보이도록 천천히 감쇠합니다.
        float lit=max(dot(N,lampL),0.0)*0.65*uLampStrength/(1.0+0.09*d*d);
        float reflection=glint(lampL,N,V,uLampShininess)*uLampSpecular/(1.0+0.012*d*d);
        color+=linear(uLampColor)*(albedo*lit+vec3(reflection));
      }
    }
    // 다리 등갓 (C): 빛이 수면에 닿아 생기는 세 가지
    //   1) 수면 표면을 직접 밝힘(lit), 3) 산란(scatter): 보는 방향과 무관 → 라이트맵에서 읽기만 합니다.
    //      산란은 얕고 탁한 물속에서 흩어져 나오는 빛이라 물색(albedo)에 곱하지 않고, 수면을 빠져나오는 몫 (1 − fresnel) 만 보입니다.
    //      라이트맵은 mipmap 이 있어서 멀리 있는 수면은 미리 평균 낸 작은 텍스처를 읽음 → 무늬는 흐려지고 밝기는 같음.
    //   2) 반사(reflection): 물결 법선과 보는 방향으로 정해지므로 가까운 등갓만 매 프레임 계산합니다.
    //      Fresnel 에 따라 위에서 내려다보면 약하고(물은 수직으로 약 2% 반사) 스치듯 보면 강함 → mix(0.2, 1.0, fresnel)
    //      가려짐: 수면 점 P 에서 등 L 을 보는 선이 상판 윗면 높이에 닿는 곳 Q 가 상판 위라면, 그 아래를 지나온 것이므로
    //      상판에 막힘 → 반사를 지웁니다. P 자체가 상판 아래면 모든 등이 가려집니다.
    vec2 bridgeUV=(vPosition.xz-uBridgeLightMapRect.xy)*uBridgeLightMapRect.zw;
    if(uBridgeScatterStrength>0.0) {
      vec2 baked=texture2D(uBridgeLightMap,bridgeUV).rg;
      baked=baked*baked*uBridgeLightMapMax;
      color+=linear(uBridgeLightColor)*(albedo*baked.y*uBridgeLightStrength+vec3(baked.x*uBridgeScatterStrength*(1.0-fresnel)));
    }
    if(uBridgeLightCount>0 && texture2D(uBridgeDeckMask,bridgeUV).r<0.5) {
      for(int i=0;i<40;i++) {
        if(i<uBridgeLightCount) {
          vec4 bl=uBridgeLights[i];
          vec3 delta=bl.xyz-vPosition;
          float d=length(delta);
          vec3 bL=delta/max(d,0.001);
          // 작은 등이라 glint() 의 넓은 번짐 항 없이 좁은 반사만: 넓은 번짐 40개가 겹치면 수면이 얼룩덜룩 뿌옇게 됨
          float rv=max(dot(reflect(-bL,N),V),0.0);
          float reflection=(dot(N,bL)>0.0 ? pow(rv,uBridgeLightShininess) : 0.0)
            *uBridgeLightSpecular*bl.w/(1.0+0.02*d*d)*mix(0.2,1.0,fresnel);
          if(reflection>0.0005) {
            vec2 q=mix(vPosition.xz,bl.xz,clamp((uBridgeDeckTop-vPosition.y)/max(delta.y,0.01),0.0,1.0));
            reflection*=step(texture2D(uBridgeDeckMask,(q-uBridgeLightMapRect.xy)*uBridgeLightMapRect.zw).r,0.5);
          }
          color+=linear(uBridgeLightColor)*reflection;
        }
      }
    }
    gl_FragColor=vec4(pow(max(color,vec3(0.0)),vec3(1.0/2.2)),
      clamp(mix(mix(uShoreOpacity,mix(uOpacity,uDeepOpacity,deepness),depth),0.94,
        fresnel*mix(0.25,1.0,depth)),0.0,1.0));
  }
`;

// 고정 UV로 사용하는 약한 미세 굴곡. 여러 방향·주파수의 사인파로 RGB normal map 생성.
// 이미지/외부 모델 다운로드 없이 WebGL image texturing을 사용합니다.
function createWaterTextures(gl) {
  const size=256, ripple=new Uint8Array(size*size*4), normal=new Uint8Array(size*size*4);
  const waves=[[2,3,0.36,0.3],[4,-2,0.32,2.1],[-3,5,0.3,4.3],
    [7,1,0.27,1.7],[1,-8,0.24,3.8],[-6,-5,0.22,5.2],[9,-7,0.2,0.9],
    [-11,4,0.13,2.9],[5,9,0.1,4.8],[3,-12,0.07,1.1]];
  const height=(u,v)=>waves.reduce((sum,[kx,kz,a,phase])=>
    sum+a*Math.sin(kx*u+kz*v+phase),0)/2.21;
  for(let y=0;y<size;y++) for(let x=0;x<size;x++) {
    const u=x/size*2*Math.PI, v=y/size*2*Math.PI, i=(y*size+x)*4;
    const h=height(u,v), eps=2*Math.PI/size;
    const dx=(height(u+eps,v)-height(u-eps,v))/(2*eps)*0.24;
    const dz=(height(u,v+eps)-height(u,v-eps))/(2*eps)*0.24;
    const n=normalize([-dx,-dz,1]);
    for(let c=0;c<3;c++) {
      ripple[i+c]=Math.round(128+10*(c===1 ? height(u+1.3,v+2.7) : h));
      normal[i+c]=Math.round((n[c]*0.5+0.5)*255);
    }
    ripple[i+3]=normal[i+3]=255;
  }
  return [ripple,normal].map((pixels)=>{
    const texture=gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,texture);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,size,size,0,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.REPEAT);
    return texture;
  });
}

// 저해상도 큐브맵: 실제 장면의 하늘 팔레트와 태양/달 방향, 수목 실루엣을 근사합니다.
// 주변 객체의 실시간 반사는 생략하고 색/방향이 충분히 변했을 때만 갱신합니다.
function updateWaterEnvironment(gl,water,lighting) {
  const sky=lighting.sky;
  const key=[...sky.zenith,...sky.horizon,...sky.sunDirection,...sky.glow,sky.starAlpha]
    .map(v=>Math.round(v*50)).join(',');
  if(key===water.environmentKey) return;
  water.environmentKey=key;
  gl.bindTexture(gl.TEXTURE_CUBE_MAP,water.environment);
  const size=64;
  for(let face=0;face<6;face++) {
    const pixels=new Uint8Array(size*size*4);
    for(let y=0;y<size;y++) for(let x=0;x<size;x++) {
      const s=2*(x+0.5)/size-1,t=2*(y+0.5)/size-1;
      const d=normalize([[1,-t,-s],[-1,-t,s],[s,1,t],[s,-1,-t],[s,-t,1],[-s,-t,-1]][face]);
      const up=clampWater(d[1]), horizon=Math.pow(1-up,3);
      const azimuth=Math.atan2(d[2],d[0]);
      const treeLine=0.025+0.018*Math.sin(azimuth*17)+0.012*Math.sin(azimuth*31);
      const sun=Math.pow(Math.max(0,dot(d,sky.sunDirection)),128)*sky.glowStrength;
      const moon=Math.pow(Math.max(0,-dot(d,sky.sunDirection)),180)*sky.starAlpha;
      for(let c=0;c<3;c++) {
        let color=sky.zenith[c]*(1-horizon)+sky.horizon[c]*horizon;
        color+=sky.glow[c]*sun+0.65*moon;
        const edge=clampWater((d[1]-treeLine+0.035)/0.07);
        const skyWeight=edge*edge*(3-2*edge);
        const trees=[0.06,0.12,0.08][c]*(0.1+lighting.diffuse*0.6);
        color=trees*(1-skyWeight)+color*skyWeight;
        pixels[(y*size+x)*4+c]=Math.round(clampWater(color)*255);
      }
      pixels[(y*size+x)*4+3]=255;
    }
    gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X+face,0,gl.RGBA,size,size,0,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
  }
  gl.texParameteri(gl.TEXTURE_CUBE_MAP,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_CUBE_MAP,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_CUBE_MAP,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_CUBE_MAP,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
}

function waterSmoothstep(edge0,edge1,x) {
  const t=clampWater((x-edge0)/(edge1-edge0));
  return t*t*(3-2*t);
}

// 시각에 따른 수면 반사 설정.
//   주광원: 해가 떠 있으면 해 원반 색(lighting.sky.sunColor), 지면 달빛 색. lighting.direction과 같은 기준으로
//           바뀌고, 두 세기가 지평선(해 높이 0)에서 함께 0이 되므로 해→달 전환이 튀지 않습니다.
//   환경 반사: 해 높이 -0.1(어스름)~0.3(오전) 사이에서 밤 값 → 낮 값으로 보간합니다.
function getWaterReflection(lighting) {
  const s=WATER_SETTINGS,h=lighting.sunHeight;
  const sunUp=h>=0,fade=waterSmoothstep(0,0.1,Math.abs(h));
  const daylight=waterSmoothstep(-0.1,0.3,h);
  return {
    keyColor:sunUp ? lighting.sky.sunColor : s.moonColor,
    keySpecular:(sunUp ? s.sunSpecular : s.moonSpecular)*fade,
    keyShininess:sunUp ? s.sunShininess : s.moonShininess,
    environment:s.nightReflection+(s.dayReflection-s.nightReflection)*daylight,
  };
}

function initWater(renderer,lakeData,surfaceData=null) {
  const gl=renderer.gl, program=renderer.createProgram(WATER_VERTEX_SHADER,WATER_FRAGMENT_SHADER);
  const attributes={};
  ['aPosition','aNormal','aTexCoord'].forEach(name=>attributes[name]=gl.getAttribLocation(program,name));
  const uniforms={};
  ['uVP','uTime','uAmplitude','uWaveFrequency','uShoreRippleStrength','uNormalStrength',
    'uDetailStrength','uDetailFade','uMaxSlope','uOpacity','uReflection',
    'uKeyColor','uKeySpecular','uKeyShininess','uSpotSpecular','uSpotShininess',
    'uLampSpecular','uLampShininess','uLampColor',
    'uShoreOpacity','uTextureScale','uDepthOpacityRange','uDeepOpacity',
    'uWaterColor','uLampPositions[0]','uLampCount','uLampStrength',
    'uEye','uLightDirection','uLightColor','uAmbient','uDiffuse',
    'uSpotEnabled','uSpotPosition','uSpotDirection','uSpotColor','uSpotRange','uSpotAngles',
    'uSpotShadowEnabled','uSpotShadowMatrix','uSpotShadowMap','uSpotShadowNearFar','uSpotShadowTexel',
    'uRipple','uNormalMap','uEnvironment',
    'uBridgeLights[0]','uBridgeLightCount','uBridgeLightStrength','uBridgeLightSpecular','uBridgeLightShininess',
    'uBridgeLightColor','uBridgeLightMap','uBridgeDeckMask','uBridgeLightMapRect','uBridgeLightMapMax',
    'uBridgeScatterStrength','uBridgeDeckTop'].forEach(name=>uniforms[name]=gl.getUniformLocation(program,name));
  return {program,attributes,uniforms,mesh:renderer.createMesh(surfaceData||createWaterMeshData(lakeData)),
    textures:createWaterTextures(gl),environment:gl.createTexture(),environmentKey:null};
}

function drawWater(renderer,map,camera,lighting,spotlight,time,cameraMode='overview') {
  if(!map.water) return;
  const water=map.water, gl=renderer.gl, u=water.uniforms;
  const previous={program:gl.getParameter(gl.CURRENT_PROGRAM),active:gl.getParameter(gl.ACTIVE_TEXTURE),
    blend:gl.isEnabled(gl.BLEND),depth:gl.getParameter(gl.DEPTH_WRITEMASK),
    src:gl.getParameter(gl.BLEND_SRC_RGB),dst:gl.getParameter(gl.BLEND_DST_RGB),
    srcA:gl.getParameter(gl.BLEND_SRC_ALPHA),dstA:gl.getParameter(gl.BLEND_DST_ALPHA)};
  // 텍스처 unit과 program을 복원해 뒤에 그리는 탐조등/눈에 영향을 주지 않습니다.
  // unit 0~2: 수면 텍스처, 3: 탐조등 Shadow Map(renderer), 4~5: 다리 등갓 라이트맵·상판 마스크
  const saved=[];
  try {
    for(let i=0;i<6;i++) {
      gl.activeTexture(gl.TEXTURE0+i);
      saved.push([gl.getParameter(gl.TEXTURE_BINDING_2D),gl.getParameter(gl.TEXTURE_BINDING_CUBE_MAP)]);
    }
    updateWaterEnvironment(gl,water,lighting);
    gl.useProgram(water.program);
    const bind=(name,buffer,size)=>{
      const at=water.attributes[name]; gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
      gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at,size,gl.FLOAT,false,0,0);
    };
    bind('aPosition',water.mesh.position,3); bind('aNormal',water.mesh.normal,3); bind('aTexCoord',water.mesh.uv,2);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,water.mesh.index);
    gl.uniformMatrix4fv(u.uVP,false,multiply(camera.projection,camera.view));
    const reflection=getWaterReflection(lighting);
    const spotReflection=WATER_SETTINGS.spotProfiles[cameraMode] || WATER_SETTINGS;
    const floats={uTime:time*WATER_SETTINGS.speed,uAmplitude:WATER_SETTINGS.amplitude,
      uWaveFrequency:WATER_SETTINGS.waveFrequency,uDetailStrength:WATER_SETTINGS.detailStrength,
      uMaxSlope:WATER_SETTINGS.maxSlope,
      uShoreRippleStrength:WATER_SETTINGS.shoreRippleStrength,uShoreOpacity:WATER_SETTINGS.shoreOpacity,
      uNormalStrength:WATER_SETTINGS.normalStrength,uOpacity:WATER_SETTINGS.opacity,
      uReflection:reflection.environment,uKeySpecular:reflection.keySpecular,uKeyShininess:reflection.keyShininess,
      uSpotSpecular:spotReflection.spotSpecular,uSpotShininess:spotReflection.spotShininess,
      uLampSpecular:WATER_SETTINGS.lampSpecular*lighting.lampEmissive,uLampShininess:WATER_SETTINGS.lampShininess,
      uTextureScale:WATER_SETTINGS.textureScale,
      uDeepOpacity:WATER_SETTINGS.deepOpacity,uDiffuse:lighting.diffuse};
    Object.entries(floats).forEach(([name,value])=>gl.uniform1f(u[name],value));
    gl.uniform3fv(u.uWaterColor,WATER_SETTINGS.color);
    gl.uniform3fv(u.uKeyColor,reflection.keyColor);
    gl.uniform3fv(u.uLampColor,typeof getLampLights==='function'
      ? getLampLights(map.lamps||[],lighting).color : [1.0,0.76,0.46]);
    gl.uniform2f(u.uDetailFade,WATER_SETTINGS.detailFadeStart,WATER_SETTINGS.detailFadeEnd);
    gl.uniform2f(u.uDepthOpacityRange,WATER_SETTINGS.depthOpacityStart,WATER_SETTINGS.depthOpacityEnd);
    const lamps=[...(map.lamps || [])].sort((a,b)=>
      Math.hypot(a[0]-camera.eye[0],a[1]-camera.eye[2])-
      Math.hypot(b[0]-camera.eye[0],b[1]-camera.eye[2])).slice(0,Math.min(8,WATER_SETTINGS.maxLamps));
    gl.uniform1i(u.uLampCount,lamps.length);
    gl.uniform1f(u.uLampStrength,WATER_SETTINGS.lampStrength*lighting.lampEmissive);
    if(lamps.length) gl.uniform3fv(u['uLampPositions[0]'],new Float32Array(lamps.flatMap(([x,z])=>[x,WATER_SETTINGS.lampHeight,z])));
    // 다리 등갓 (C, bridge.js)
    //   직접 조명·산란: 지도 로딩 뒤 처음 그릴 때 라이트맵을 한 번 굽고(등갓 641개 전부, 상판 가려짐 포함) 계속 씀
    //   반사: 카메라에서 가까운 등갓 waterLights 개
    const bridgeGroups=typeof getBridgeLightGroups==='function' ? getBridgeLightGroups(map) : [];
    if(water.bridgeLightMap===undefined && map.bridge)
      water.bridgeLightMap=createBridgeWaterLightMap(gl,bridgeGroups,WATER_SETTINGS.surfaceY);
    const bridgeMap=water.bridgeLightMap || null;
    const bridgeLights=bridgeMap
      ? getBridgeLights(bridgeGroups,lighting,camera,BRIDGE_SETTINGS.waterLights,true) : {count:0};
    const bridgeOn=bridgeMap ? lighting.lampEmissive : 0;
    gl.uniform1i(u.uBridgeLightCount,bridgeLights.count);
    if(bridgeLights.count) gl.uniform4fv(u['uBridgeLights[0]'],bridgeLights.positions);
    gl.uniform1f(u.uBridgeScatterStrength,BRIDGE_SETTINGS.waterScatterStrength*bridgeOn);
    gl.uniform1f(u.uBridgeLightStrength,BRIDGE_SETTINGS.waterLightStrength*bridgeOn);
    if(bridgeMap) {
      gl.uniform3fv(u.uBridgeLightColor,BRIDGE_SETTINGS.lightColor);
      gl.uniform1f(u.uBridgeLightSpecular,BRIDGE_SETTINGS.waterLightSpecular*lighting.lampEmissive);
      gl.uniform1f(u.uBridgeLightShininess,BRIDGE_SETTINGS.waterLightShininess);
      gl.uniform4fv(u.uBridgeLightMapRect,bridgeMap.rect);
      gl.uniform2fv(u.uBridgeLightMapMax,bridgeMap.max);
      gl.uniform1f(u.uBridgeDeckTop,BRIDGE_SETTINGS.deckTop);
      gl.activeTexture(gl.TEXTURE4);gl.bindTexture(gl.TEXTURE_2D,bridgeMap.lightMap);
      gl.activeTexture(gl.TEXTURE5);gl.bindTexture(gl.TEXTURE_2D,bridgeMap.deckMask);
    }
    gl.uniform1i(u.uBridgeLightMap,4);gl.uniform1i(u.uBridgeDeckMask,5);
    gl.uniform3fv(u.uEye,camera.eye); gl.uniform3fv(u.uLightDirection,lighting.direction);
    gl.uniform3fv(u.uLightColor,lighting.color);
    gl.uniform3fv(u.uAmbient,lighting.skyAmbient.map(v=>Math.pow(v,2.2)*lighting.ambient));
    gl.uniform1i(u.uSpotEnabled,spotlight.enabled?1:0);
    // 탐조등 그림자: Shadow Map 은 unit 3 (수면 텍스처 unit 0~2 보다 먼저 묶음)
    const spotShadow=spotlight.enabled?spotlight.shadow:null;
    gl.uniform1i(u.uSpotShadowEnabled,spotShadow?1:0);
    if(spotShadow) renderer.bindSpotShadow(u,spotShadow);
    if(spotlight.enabled) {
      gl.uniform3fv(u.uSpotPosition,spotlight.position); gl.uniform3fv(u.uSpotDirection,spotlight.direction);
      gl.uniform3fv(u.uSpotColor,spotlight.color); gl.uniform1f(u.uSpotRange,spotlight.range);
      gl.uniform2f(u.uSpotAngles,Math.cos(spotlight.innerAngle),Math.cos(spotlight.outerAngle));
    }
    water.textures.forEach((texture,i)=>{gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,texture);});
    gl.activeTexture(gl.TEXTURE2);gl.bindTexture(gl.TEXTURE_CUBE_MAP,water.environment);
    gl.uniform1i(u.uRipple,0);gl.uniform1i(u.uNormalMap,1);gl.uniform1i(u.uEnvironment,2);
    gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);gl.depthMask(false);
    gl.drawElements(gl.TRIANGLES,water.mesh.indexCount,gl.UNSIGNED_SHORT,0);
  } finally {
    gl.depthMask(previous.depth);gl.blendFuncSeparate(previous.src,previous.dst,previous.srcA,previous.dstA);
    if(!previous.blend) gl.disable(gl.BLEND);
    saved.forEach(([texture,cube],i)=>{gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,texture);gl.bindTexture(gl.TEXTURE_CUBE_MAP,cube);});
    gl.activeTexture(previous.active);gl.useProgram(previous.program);
  }
}

window.initWater=initWater;
window.lakeDepthProfile=lakeDepthProfile;
window.drawWater=drawWater;
