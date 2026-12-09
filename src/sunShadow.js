'use strict';

const SUN_SHADOW_SETTINGS = Object.freeze({
  size: 4096,
  pcfRadius: 0.5, // PCF 3×3 샘플 간격 (texel 단위)
  bias: 0.001, slopeBias: 0.003, // 정규화 깊이 [0,1] 단위
  contactBiasTexels: 0.05, // 수신면 깊이 보정 후 남기는 비교 여유 (texel 단위)
  minY: -10, maxY: 82, padding: 1, depthPadding: 0.5,
  fadeHeight: 0.16, // 낮은 태양 고도에서 그림자 대비를 부드럽게 줄임
});

function initSunShadow() {
  return { target: null, passes: 0 };
}

function getSunShadowSceneBounds(map) {
  const bounds={...map.bounds};
  // 섬 외곽선이 map bounds보다 넓으므로 외곽선까지 범위에 포함한다.
  for(const [x,z] of map.islandOutline||[]) {
    bounds.minX=Math.min(bounds.minX,x);bounds.maxX=Math.max(bounds.maxX,x);
    bounds.minZ=Math.min(bounds.minZ,z);bounds.maxZ=Math.max(bounds.maxZ,z);
  }
  return bounds;
}

// 태양 시점의 직교 투영 행렬. 카메라와 무관하게 공원 전체(높이 minY~maxY, 드론 비행 고도 포함)를 덮는다.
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
  // light-space 중심을 texel 격자에 맞춰 해가 움직일 때 그림자 가장자리가 떨리지 않게 한다.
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
  // 밤에는 direction이 달 방향이므로 sunHeight로 해가 떠 있는지 판정한다.
  if(!renderer.depthSupported||lighting.sunHeight<=0||lighting.diffuse<=0) return;
  const s=SUN_SHADOW_SETTINGS;
  const t=Math.min(1,lighting.sunHeight/s.fadeHeight);
  const strength=t*t*(3-2*t)*Math.min(1,lighting.diffuse);
  if(strength<0.0001) return;
  state.target=renderer.createDepthTarget(s.size,s.size,state.target);
  if(!state.target) return;
  const layout=getSunShadowMatrix(bounds,lighting.sky.sunDirection);
  // bias는 그림자를 받는 셰이더에서 처리하므로 polygonOffset은 쓰지 않는다.
  renderer.renderDepth(state.target,layout.matrix,drawCasters,{polygonOffset:[0,0],cullFace:false});
  state.passes++;
  lighting.sunShadow={texture:state.target.texture,matrix:layout.matrix,size:s.size,
    strength,pcfRadius:s.pcfRadius,bias:s.bias,slopeBias:s.slopeBias,
    // bias 상한 = contactBiasTexels × (texel 월드 크기) / (far - near)
    // 깊이 범위가 넓어 bias가 커지면 작은 돌 그림자가 사라지므로 상한을 둔다.
    biasLimit:s.contactBiasTexels*Math.max(...layout.worldTexel)/(layout.far-layout.near),...layout};
}

window.initSunShadow=initSunShadow;
window.renderSunShadow=renderSunShadow;
