'use strict';

const SUN_SHADOW_SETTINGS = Object.freeze({
  size: 4096,
  pcfRadius: 0.5, // 3×3 sample offsets, texel units (bilinear 비교 보간 유지)
  bias: 0.001, slopeBias: 0.003, // orthographic depth texture의 정규화된 [0,1] 깊이 단위
  contactBiasTexels: 0.05, // 수신 평면 깊이 보정 후 남겨둘 작은 비교 여유
  minY: -10, maxY: 82, padding: 1, depthPadding: 0.5,
  fadeHeight: 0.16, // 낮은 태양 고도에서 그림자 대비를 부드럽게 줄임
});

function initSunShadow() {
  return { target: null, passes: 0 };
}

function getSunShadowSceneBounds(map) {
  const bounds={...map.bounds};
  // 지면 외곽은 원본 map bounds보다 넓어집니다. 투영 여유 대신 실제 외곽을 포함합니다.
  for(const [x,z] of map.islandOutline||[]) {
    bounds.minX=Math.min(bounds.minX,x);bounds.maxX=Math.max(bounds.maxX,x);
    bounds.minZ=Math.min(bounds.minZ,z);bounds.maxZ=Math.max(bounds.maxZ,z);
  }
  return bounds;
}

// 카메라와 무관한 전체 공원 범위. 고도 제한(80)과 드론 부품/호버링을 포함합니다.
// 그림자 패스는 동일한 불투명 메시를 사용하고 빛 판 등의 거리 LOD는 제외합니다.
function getSunShadowMatrix(bounds,direction,s=SUN_SHADOW_SETTINGS) {
  const center=[(bounds.minX+bounds.maxX)/2,(s.minY+s.maxY)/2,(bounds.minZ+bounds.maxZ)/2];
  const radius=Math.hypot(bounds.maxX-bounds.minX,bounds.maxZ-bounds.minZ,s.maxY-s.minY);
  const L=normalize(direction),eye=center.map((v,i)=>v+L[i]*radius);
  const up=Math.abs(L[1])>0.98?[0,0,1]:[0,1,0];
  const view=lookAt(eye,center,up);
  const low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity];
  for(const x of [bounds.minX,bounds.maxX])for(const y of [s.minY,s.maxY])for(const z of [bounds.minZ,bounds.maxZ]) {
    const p=transformPoint(view,[x,y,z]);
    for(let i=0;i<3;i++){low[i]=Math.min(low[i],p[i]);high[i]=Math.max(high[i],p[i]);}
  }
  const width=high[0]-low[0]+2*s.padding,height=high[1]-low[1]+2*s.padding;
  // light-space 중심을 texel 격자에 맞춰 미세한 투영 이동을 완화합니다.
  const texelX=width/s.size,texelY=height/s.size;
  const cx=Math.round((low[0]+high[0])/2/texelX)*texelX;
  const cy=Math.round((low[1]+high[1])/2/texelY)*texelY;
  const near=Math.max(0.1,-high[2]-s.depthPadding),far=-low[2]+s.depthPadding;
  const projection=new Float32Array(16);
  glMatrix.mat4.ortho(projection,cx-width/2,cx+width/2,cy-height/2,cy+height/2,near,far);
  return {matrix:multiply(projection,view),near,far,worldTexel:[texelX,texelY]};
}

function renderSunShadow(renderer,state,lighting,bounds,drawCasters) {
  lighting.sunShadow=null;
  // 야간의 direction은 달 방향이므로 sunHeight로 태양만 판정합니다.
  if(!renderer.depthSupported||lighting.sunHeight<=0||lighting.diffuse<=0) return;
  const s=SUN_SHADOW_SETTINGS;
  const t=Math.min(1,lighting.sunHeight/s.fadeHeight);
  const strength=t*t*(3-2*t)*Math.min(1,lighting.diffuse);
  if(strength<0.0001) return;
  state.target=renderer.createDepthTarget(s.size,s.size,state.target);
  if(!state.target) return;
  const layout=getSunShadowMatrix(bounds,lighting.sky.sunDirection);
  // 태양광의 정규화 깊이는 수신 셰이더에서 bias 처리합니다. 탐조등 polygonOffset과 독립적입니다.
  renderer.renderDepth(state.target,layout.matrix,drawCasters,{polygonOffset:[0,0],cullFace:false});
  state.passes++;
  lighting.sunShadow={texture:state.target.texture,matrix:layout.matrix,size:s.size,
    strength,pcfRadius:s.pcfRadius,bias:s.bias,slopeBias:s.slopeBias,
    // 넓은 공원에서 고정 normalized bias가 수십 cm로 커져 작은 돌 그림자를 없애지 않도록
    // texel의 월드 크기를 깊이 범위로 나눈 상한을 함께 전달합니다.
    // PCF tap마다 수신 평면 깊이를 보정하므로 필터 반경만큼 bias를 늘리지 않습니다.
    biasLimit:s.contactBiasTexels*Math.max(...layout.worldTexel)/(layout.far-layout.near),...layout};
}

window.initSunShadow=initSunShadow;
window.renderSunShadow=renderSunShadow;
