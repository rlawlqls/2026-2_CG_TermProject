'use strict';

const SHORELINE_SETTINGS = Object.freeze({
  // 육지 쪽 젖은 흙·자갈 띠
  width: 2.0, opacity: 0.9,
  wetColor: [0.31, 0.29, 0.22], dryColor: [0.59, 0.53, 0.39],

  // 경사면·수심 (수심 프로파일은 water.js의 lakeDepthProfile()이 공유)
  landY: -0.08,          // 기존 잔디 높이
  slopeWidth: 6,         // 외곽선에서 얕은 턱까지 경사면 폭
  shelfDepthRatio: 0.55, // 경사면이 끝나는 지점의 깊이 = maxDepth × 비율
  deepWidth: 30,         // 외곽선에서 최대 깊이에 도달하는 거리
  maxDepth: 1.6,         // 수면 기준 최대 깊이
  shallowBedColor: [0.38, 0.6, 0.55], deepBedColor: [0.07, 0.19, 0.32],

  // 자연석 경계
  rockVariants: 4,        // 기본 돌 Mesh 종류 수(1~4)
  rockMinRadius: 0.8,     // 돌 반경 범위(world unit)
  rockMaxRadius: 1.3,
  rockMinHeight: 0.55,    // 반경 대비 높이 비율 범위
  rockMaxHeight: 0.9,
  rockSpacing: 0.7,       // 이웃 돌 중심 간격 = 두 돌의 접선 방향 반경 합 × rockSpacing (1 미만이면 겹침)
  rockWaterShift: 0.55,   // 외곽선에서 수면 쪽으로 이동하는 최대 거리(반경 배율)
  rockLandShift: 0.45,    // 외곽선에서 잔디 쪽으로 이동하는 최대 거리(반경 배율)
  rockSinkDepth: 0.22,    // 지면·호수 바닥 아래로 묻히는 깊이(돌 높이 배율)
  rockFillerChance: 0.6,  // 두 돌 사이 틈에 작은 받침돌을 넣을 확률
  rockFillerScale: 0.55,  // 받침돌 반경 = 이웃 평균 반경 × 배율
  rockClearance: 0.35,    // 산책로·다리·건물·가로등과의 최소 여유 거리
  maxRocks: 1200,         // 경계석 총 개수 상한(받침돌 포함)
  rockColors: [[0.46, 0.45, 0.41], [0.39, 0.39, 0.37], [0.52, 0.49, 0.43]],

  // 잔디 쪽 작은 돌·갈대
  decorationDensity: 0.25, maxDecorations: 90,
});

// 외곽선의 모든 X좌표로 띠를 나눈 뒤 호수 밖 구간만 사각형으로 채웁니다.
// 복잡한 오목 polygon에도 호수 내부를 덮는 지면 삼각형이 생기지 않습니다.
function createGroundOutsideLake(bounds,rawRing) {
  const ring=rawRing.slice();
  if(ring[0][0]===ring[ring.length-1][0]&&ring[0][1]===ring[ring.length-1][1])ring.pop();
  const xs=[...new Set([bounds.minX,bounds.maxX,...ring.map(p=>p[0])])].sort((a,b)=>a-b);
  const positions=[],normals=[],uvs=[],indices=[];
  const zAt=(edge,x)=>edge===null ? null : edge[0][1]+(edge[1][1]-edge[0][1])*(x-edge[0][0])/(edge[1][0]-edge[0][0]);
  for(let k=1;k<xs.length;k++) {
    const left=xs[k-1],right=xs[k],mid=(left+right)/2;
    const edges=[];
    for(let i=0;i<ring.length;i++){
      const a=ring[i],b=ring[(i+1)%ring.length];
      if(mid>Math.min(a[0],b[0])&&mid<Math.max(a[0],b[0]))edges.push([a,b]);
    }
    edges.sort((a,b)=>zAt(a,mid)-zAt(b,mid));
    const boundaries=[null,...edges,null];
    for(let j=0;j<boundaries.length-1;j+=2) {
      const lo=boundaries[j],hi=boundaries[j+1];
      const z0=lo?zAt(lo,left):bounds.minZ,z1=lo?zAt(lo,right):bounds.minZ;
      const z2=hi?zAt(hi,right):bounds.maxZ,z3=hi?zAt(hi,left):bounds.maxZ;
      const base=positions.length/3;
      [[left,z0],[right,z1],[right,z2],[left,z3]].forEach(([x,z])=>{
        positions.push(x,SHORELINE_SETTINGS.landY,z);normals.push(0,1,0);
        uvs.push((x-bounds.minX)/(bounds.maxX-bounds.minX)*32,(bounds.maxZ-z)/(bounds.maxZ-bounds.minZ)*32);
      });
      const emit=(a,b,c)=>{
        const twiceArea=(positions[b*3]-positions[a*3])*(positions[c*3+2]-positions[a*3+2])-
          (positions[b*3+2]-positions[a*3+2])*(positions[c*3]-positions[a*3]);
        if(Math.abs(twiceArea)>1e-5)indices.push(a,b,c);
      };
      emit(base,base+2,base+1);emit(base,base+3,base+2);
    }
  }
  return {positions:new Float32Array(positions),normals:new Float32Array(normals),
    uvs:new Float32Array(uvs),indices:new Uint16Array(indices)};
}

// 외곽선(육지 높이)에서 호수 바닥까지 내려가는 높이 차.
function shoreBedDrop() {
  return SHORELINE_SETTINGS.maxDepth-(WATER_SETTINGS.surfaceY-SHORELINE_SETTINGS.landY);
}

// 외곽선에서 distance만큼 호수 안쪽의 바닥 높이.
function shoreBedHeight(distance) {
  return SHORELINE_SETTINGS.landY-shoreBedDrop()*lakeDepthProfile(Math.max(0,distance))[0];
}

// 수면 세분화 메시를 그대로 내려 경사면·바닥을 만듭니다. 외곽 정점은 정규화 수심 0이므로
// 잔디 높이(landY)에 맞물리고, 안쪽으로 갈수록 lakeDepthProfile() 곡선을 따라 깊어집니다.
function createShoreSlopeData(surfaceData) {
  const positions=new Float32Array(surfaceData.positions),normals=[],uvs=[],drop=shoreBedDrop();
  for(let i=0,v=0;i<positions.length;i+=3,v++) {
    const depth=surfaceData.uvs[v*2];
    const gx=surfaceData.depthGradients[v*2],gz=surfaceData.depthGradients[v*2+1];
    positions[i+1]=SHORELINE_SETTINGS.landY-drop*depth;
    normals.push(...normalize([drop*gx,1,drop*gz]));
    uvs.push(0,-0.0001-depth);
  }
  return {positions,normals:new Float32Array(normals),uvs:new Float32Array(uvs),indices:surfaceData.indices};
}

// 결정적인 의사 난수: 새로고침 시에도 같은 위치를 사용합니다.
function shoreRandom(seed) {
  const n=Math.sin(seed*127.1+311.7)*43758.5453;
  return n-Math.floor(n);
}

function shoreSegmentDistance(point,a,b) {
  const dx=b[0]-a[0], dz=b[1]-a[1];
  const t=Math.max(0,Math.min(1,((point[0]-a[0])*dx+(point[1]-a[1])*dz)/(dx*dx+dz*dz||1)));
  return Math.hypot(point[0]-a[0]-t*dx,point[1]-a[1]-t*dz);
}

function shorePolylineDistance(point,points) {
  let distance=Infinity;
  for(let i=1;i<points.length;i++) distance=Math.min(distance,shoreSegmentDistance(point,points[i-1],points[i]));
  return distance;
}

function shoreCanDecorate(point,radius,data,ring,allowWater=false) {
  // 작은 오브젝트의 발자국 전체가 육지에 있도록 확인합니다.
  for(const [dx,dz] of [[0,0],[radius,0],[-radius,0],[0,radius],[0,-radius]]) {
    const p=[point[0]+dx,point[1]+dz];
    if(!allowWater&&isPointInsidePolygon(p,ring)) return false;
    if(data.parkBoundary?.length&&!isPointInsidePolygon(p,data.parkBoundary[0].coordinates[0])) return false;
  }
  for(const path of data.paths) {
    if(path.geometryType==='Polygon') {
      if(isPointInsidePolygon(point,path.coordinates[0])) return false;
      if(path.coordinates.some(line=>shorePolylineDistance(point,line)<radius+0.7)) return false;
    } else if(shorePolylineDistance(point,path.coordinates)<getPathWidth(path)*0.5+radius+0.8) return false;
  }
  for(const building of data.buildings) {
    if(building.geometryType!=='Polygon') continue;
    if(isPointInsidePolygon(point,building.coordinates[0])||
       shorePolylineDistance(point,building.coordinates[0])<radius+1.0) return false;
  }
  return true;
}

// 경계석 발자국(반경 footprint)이 산책로·수상 다리·섬 기단·건물·가로등과 겹치지 않는지 검사합니다.
// 작은 장식용 검사보다 여유를 줄여, 물가를 따라 난 산책로 옆에서도 돌 줄이 끊기지 않게 합니다.
function shoreRockIsClear(point,footprint,data,avoidPoints) {
  const clearance=SHORELINE_SETTINGS.rockClearance;
  if(data.parkBoundary?.length&&!isPointInsidePolygon(point,data.parkBoundary[0].coordinates[0])) return false;
  for(const path of data.paths) {
    if(path.geometryType==='Polygon') {
      if(isPointInsidePolygon(point,path.coordinates[0])) return false;
      if(path.coordinates.some(line=>shorePolylineDistance(point,line)<footprint+clearance)) return false;
    } else if(shorePolylineDistance(point,path.coordinates)<getPathWidth(path)*0.5+footprint+clearance) return false;
  }
  for(const building of data.buildings) {
    if(building.geometryType!=='Polygon') continue;
    if(isPointInsidePolygon(point,building.coordinates[0])||
       shorePolylineDistance(point,building.coordinates[0])<footprint+clearance+0.5) return false;
  }
  return avoidPoints.every(([x,z])=>Math.hypot(point[0]-x,point[1]-z)>=footprint+clearance+0.3);
}

// ---- 자연석 기본 Mesh ----------------------------------------------------------
// 정이십면체(12정점·20면)의 정점 반경을 흔들고 윗면·밑면을 평면으로 깎아 각진 자연석을 만듭니다.
// 정규화: XZ 최대 반경 1, 높이 0(밑면)~1(윗면). 면마다 정점을 따로 두어 flat shading으로 그립니다.
const SHORE_ROCK_SHAPES=Object.freeze([
  {jitter:0.2, stretch:[1.0,1.0,0.9], top:0.62, bottom:-0.55, shear:0.0, height:1.0},   // 둥근 바위
  {jitter:0.16,stretch:[1.3,0.75,0.95],top:0.45, bottom:-0.6, shear:0.08,height:0.75},  // 넓적한 판석
  {jitter:0.26,stretch:[0.95,1.15,0.85],top:0.85,bottom:-0.5, shear:0.18,height:1.25},  // 높고 각진 돌
  {jitter:0.22,stretch:[1.15,0.95,1.0],top:0.55, bottom:-0.55,shear:-0.28,height:0.95}, // 한쪽이 기운 쐐기돌
]);

function createRockVariant(index) {
  const shape=SHORE_ROCK_SHAPES[index%SHORE_ROCK_SHAPES.length],t=(1+Math.sqrt(5))/2;
  const base=[[-1,t,0],[1,t,0],[-1,-t,0],[1,-t,0],[0,-1,t],[0,1,t],[0,-1,-t],[0,1,-t],
    [t,0,-1],[t,0,1],[-t,0,-1],[-t,0,1]];
  const faces=[[0,11,5],[0,5,1],[0,1,7],[0,7,10],[0,10,11],[1,5,9],[5,11,4],[11,10,2],[10,7,6],[7,1,8],
    [3,9,4],[3,4,2],[3,2,6],[3,6,8],[3,8,9],[4,9,5],[2,4,11],[6,2,10],[8,6,7],[9,8,1]];
  const vertices=base.map((v,i)=>{
    const n=normalize(v),r=1+(shoreRandom(index*31+i*7+1)-0.5)*2*shape.jitter;
    const x=n[0]*r*shape.stretch[0],z=n[2]*r*shape.stretch[2];
    const y=n[1]*r*shape.stretch[1]+x*shape.shear;
    return [x,Math.max(shape.bottom,Math.min(shape.top,y)),z];
  });
  const radius=Math.max(...vertices.map(([x,,z])=>Math.hypot(x,z)));
  const normalized=vertices.map(([x,y,z])=>[x/radius,(y-shape.bottom)/(shape.top-shape.bottom),z/radius]);
  const triangles=[];
  faces.forEach(face=>{
    let [a,b,c]=face.map(i=>normalized[i]);
    const center=[(a[0]+b[0]+c[0])/3,(a[1]+b[1]+c[1])/3-0.5,(a[2]+b[2]+c[2])/3];
    const normal=cross([b[0]-a[0],b[1]-a[1],b[2]-a[2]],[c[0]-a[0],c[1]-a[1],c[2]-a[2]]);
    if(Math.hypot(...normal)<1e-6) return;                 // 깎인 면에서 생긴 퇴화 삼각형 제외
    if(dot(normal,center)<0) [b,c]=[c,b];                   // 바깥을 향하도록 감기 방향 통일
    triangles.push(a,b,c);
  });
  return {triangles,height:shape.height};
}

// ---- 자연석 배치 ---------------------------------------------------------------
// 외곽선을 둘레 거리로 걸으며 돌을 이어 놓습니다. 다음 돌까지의 거리는 두 돌의 접선 방향 반경 합에
// rockSpacing(<1)을 곱해 살짝 겹치게 하고, 막히면 수면 쪽으로 옮기거나 줄여서 다시 시도합니다.
function createRockBorder(ring,sign,data,avoidPoints) {
  const s=SHORELINE_SETTINGS,count=ring.length;
  const lengths=ring.map((p,i)=>Math.hypot(ring[(i+1)%count][0]-p[0],ring[(i+1)%count][1]-p[1]));
  const perimeter=lengths.reduce((a,b)=>a+b,0);
  let segment=0,segmentStart=0;
  const frameAt=(distance)=>{
    // distance는 증가만 하므로 구간 인덱스를 앞으로만 옮깁니다.
    while(segment<count-1&&segmentStart+lengths[segment]<distance){segmentStart+=lengths[segment];segment++;}
    const p=ring[segment],q=ring[(segment+1)%count],length=lengths[segment]||1;
    const t=Math.max(0,Math.min(1,(distance-segmentStart)/length));
    const tangent=[(q[0]-p[0])/length,(q[1]-p[1])/length];
    return {x:p[0]+(q[0]-p[0])*t,z:p[1]+(q[1]-p[1])*t,tangent,normal:[sign*tangent[1],-sign*tangent[0]]};
  };
  const makeRock=(seed,scale=1)=>{
    const r=(s.rockMinRadius+shoreRandom(seed)*(s.rockMaxRadius-s.rockMinRadius))*scale;
    const variant=Math.floor(shoreRandom(seed+1)*Math.max(1,Math.min(s.rockVariants,SHORE_ROCK_SHAPES.length)));
    return {radius:r,variant,tone:Math.floor(shoreRandom(seed+2)*s.rockColors.length),
      along:0.95+shoreRandom(seed+3)*0.3,across:0.78+shoreRandom(seed+4)*0.22,
      heightRatio:s.rockMinHeight+shoreRandom(seed+5)*(s.rockMaxHeight-s.rockMinHeight),
      yawJitter:(shoreRandom(seed+6)-0.5)*0.7,tilt:(shoreRandom(seed+7)-0.5)*0.3,roll:(shoreRandom(seed+8)-0.5)*0.3};
  };
  const footprint=(rock)=>rock.radius*Math.max(rock.along,rock.across);
  // 돌 중심이 외곽선에서 shift(+: 잔디 쪽, -: 수면 쪽)만큼 떨어졌을 때 받침면 높이에 맞춰 묻습니다.
  const settle=(rock,x,z,shift,yaw)=>{
    const height=rock.radius*rock.heightRatio*SHORE_ROCK_SHAPES[rock.variant].height;
    const ground=shift>=0 ? s.landY : shoreBedHeight(-shift);
    // 깊은 쪽 돌도 윗부분이 수면 위로 드러나도록 받침 높이를 제한합니다.
    const y=Math.max(ground-s.rockSinkDepth*height,WATER_SETTINGS.surfaceY+0.12-height);
    return {...rock,x,z,y,height,yaw:yaw+rock.yawJitter,shift};
  };
  const rocks=[];
  let distance=0,seed=905,previous=null,next=makeRock(seed);
  const end=perimeter-footprint(next)*s.rockSpacing;
  while(distance<end&&rocks.length<s.maxRocks) {
    const frame=frameAt(distance),rock=next;
    const yaw=Math.atan2(-frame.tangent[1],frame.tangent[0]);  // 긴 축(local X)을 외곽선 방향으로
    const shift=(-s.rockWaterShift+shoreRandom(seed+9)*(s.rockWaterShift+s.rockLandShift))*rock.radius;
    // 잔디 쪽이 막히면 수면 쪽으로 옮기고 크기를 줄여 산책로 옆에서도 경계가 이어지게 합니다.
    const options=[[shift,1],[-0.6*rock.radius,0.85],[-0.95*rock.radius,0.7]];
    let placed=null;
    for(const [offset,scale] of options) {
      const candidate={...rock,radius:rock.radius*scale};
      const x=frame.x+frame.normal[0]*offset,z=frame.z+frame.normal[1]*offset;
      if(shoreRockIsClear([x,z],footprint(candidate),data,avoidPoints)) {placed=settle(candidate,x,z,offset,yaw);break;}
    }
    seed+=19;next=makeRock(seed);
    if(!placed) {previous=null;distance+=0.5;continue;}  // 산책로·다리 구간은 조금씩 건너뜁니다.
    rocks.push(placed);
    // 이웃 두 돌 사이(두 중심의 중점)의 V자 틈을 작은 받침돌로 메웁니다. 잔디·수면 쪽으로 조금 비켜 놓습니다.
    if(previous&&rocks.length<s.maxRocks&&shoreRandom(seed+11)<s.rockFillerChance) {
      const filler=makeRock(seed+12);
      filler.radius=s.rockFillerScale*(previous.radius+placed.radius)*0.5*(0.85+0.3*shoreRandom(seed+14));
      const side=(shoreRandom(seed+13)-0.5)*placed.radius*0.8;
      const shift=(previous.shift+placed.shift)*0.5+side;
      const x=(previous.x+placed.x)*0.5+frame.normal[0]*side,z=(previous.z+placed.z)*0.5+frame.normal[1]*side;
      if(shoreRockIsClear([x,z],footprint(filler),data,avoidPoints)) {
        const settled=settle(filler,x,z,shift,yaw);
        settled.y+=settled.height*0.15;  // 큰 돌 사이에 얹힌 느낌으로 조금 띄웁니다.
        settled.filler=true;
        rocks.push(settled);
      }
    }
    // 긴 축(along)이 외곽선 방향이므로 접선 방향 반경 = radius × along
    distance+=(placed.radius*placed.along+next.radius*next.along)*s.rockSpacing;
    previous=placed;
  }
  return rocks;
}

function createShorelineData(rawRing,data,avoidPoints=[]) {
  const ring=rawRing.map(p=>[...p]);
  if(ring[0][0]===ring[ring.length-1][0]&&ring[0][1]===ring[ring.length-1][1]) ring.pop();
  const count=ring.length, sign=polygonSignedArea(ring)>0?1:-1;
  const offsets=ring.map((p,i)=>{
    const previous=ring[(i+count-1)%count],next=ring[(i+1)%count];
    const normal=(a,b)=>{const dx=b[0]-a[0],dz=b[1]-a[1],l=Math.hypot(dx,dz)||1;return [sign*dz/l,-sign*dx/l]};
    const a=normal(previous,p),b=normal(p,next);
    const length=Math.hypot(a[0]+b[0],a[1]+b[1])||1;
    const m=[(a[0]+b[0])/length,(a[1]+b[1])/length];
    const width=SHORELINE_SETTINGS.width*(0.8+0.35*shoreRandom(i+1));
    const scale=width/Math.max(0.55,m[0]*b[0]+m[1]*b[1]);
    let offset=[m[0]*scale,m[1]*scale];
    if(isPointInsidePolygon([p[0]+offset[0],p[1]+offset[1]],ring)) offset=b.map(v=>v*width);
    return offset;
  });
  const rocks=createRockBorder(ring,sign,data,avoidPoints);
  const positions=[],normals=[],uvs=[],indices=[],decorations=[];
  const rows=[0,0.3,0.7,1];
  ring.forEach(([x,z],i)=>rows.forEach(t=>{
    positions.push(x+offsets[i][0]*t,SHORELINE_SETTINGS.landY+0.004*(1-t),z+offsets[i][1]*t);
    normals.push(0,1,0);uvs.push(i,t);
  }));
  const emit=(a,b,c,inside=false)=>{
    const p=[(positions[a*3]+positions[b*3]+positions[c*3])/3,
      (positions[a*3+2]+positions[b*3+2]+positions[c*3+2])/3];
    if(isPointInsidePolygon(p,ring)!==inside) return;
    const cross=(positions[b*3]-positions[a*3])*(positions[c*3+2]-positions[a*3+2])-
      (positions[b*3+2]-positions[a*3+2])*(positions[c*3]-positions[a*3]);
    indices.push(a,...(cross>0?[c,b]:[b,c]));
  };
  for(let i=0;i<count;i++) {
    const j=(i+1)%count;
    for(let row=0;row<3;row++) {
      const a=i*4+row,b=j*4+row,c=b+1,d=a+1;
      emit(a,b,c);emit(a,c,d);
    }
    // 잔디 쪽 작은 돌·갈대는 경계석 바깥 가장자리에 둡니다.
    const p=ring[i],q=ring[j],length=Math.hypot(q[0]-p[0],q[1]-p[1]);
    for(let s=0;s<Math.ceil(length/3);s++) {
      const seed=i*113+s*17;
      if(shoreRandom(seed+10)>SHORELINE_SETTINGS.decorationDensity||decorations.length>=SHORELINE_SETTINGS.maxDecorations) continue;
      const t=(s+0.2+0.6*shoreRandom(seed+2))/Math.ceil(length/3);
      const radius=0.12+0.16*shoreRandom(seed+4);
      const reach=1.05+0.3*shoreRandom(seed+5);
      const x=p[0]+(q[0]-p[0])*t+(offsets[i][0]*(1-t)+offsets[j][0]*t)*reach;
      const z=p[1]+(q[1]-p[1])*t+(offsets[i][1]*(1-t)+offsets[j][1]*t)*reach;
      if(shoreCanDecorate([x,z],radius+0.15,data,ring)&&
        rocks.every(r=>Math.hypot(r.x-x,r.z-z)>r.radius*Math.max(r.along,r.across)+radius)) {
        decorations.push({x,z,radius,yaw:shoreRandom(seed+8)*Math.PI*2,reed:shoreRandom(seed+9)>0.6,
          variant:Math.floor(shoreRandom(seed+11)*SHORE_ROCK_SHAPES.length),tone:Math.floor(shoreRandom(seed+12)*3)});
      }
    }
  }
  return {mesh:{positions:new Float32Array(positions),normals:new Float32Array(normals),
    uvs:new Float32Array(uvs),indices:new Uint16Array(indices)},decorations,rocks,ring};
}

const SHORE_VERTEX_SHADER=`
  attribute vec3 aPosition;
  attribute vec2 aTexCoord;
  attribute vec3 aNormal;
  uniform mat4 uVP;
  varying vec3 vPosition;
  varying float vEdge;
  varying vec3 vNormal;
  void main(){vPosition=aPosition;vNormal=aNormal;vEdge=aTexCoord.y;gl_Position=uVP*vec4(aPosition,1.0);}
`;
const SHORE_FRAGMENT_SHADER=`
  precision mediump float;
  uniform vec3 uWetColor;
  uniform vec3 uDryColor;
  uniform vec3 uAmbient;
  uniform vec3 uSunLight;
  uniform vec3 uLightDirection;
  uniform float uOpacity;
  uniform vec3 uShallowBedColor;
  uniform vec3 uDeepBedColor;
  varying vec3 vPosition;
  varying float vEdge;
  varying vec3 vNormal;
  float hash(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*437.585);}
  void main(){
    float gravel=hash(floor(vPosition.xz*13.0));
    vec3 light=uAmbient+uSunLight*max(dot(normalize(vNormal),normalize(uLightDirection)),0.0);
    if(vEdge<0.0){
      // 호수 바닥: -vEdge는 정규화 수심(0=물가, 1=최대 깊이)
      vec3 color=mix(uShallowBedColor,uDeepBedColor,smoothstep(0.0,1.0,-vEdge-0.0001))*(0.98+0.04*gravel);
      gl_FragColor=vec4(pow(pow(color,vec3(2.2))*light,vec3(1.0/2.2)),1.0);
      return;
    }
    float t=smoothstep(0.05,0.9,vEdge);
    vec3 color=mix(uWetColor,uDryColor,t)*(0.92+gravel*0.16);
    float edge=1.0-smoothstep(0.58,1.0,vEdge+(gravel-0.5)*0.08);
    gl_FragColor=vec4(pow(pow(color,vec3(2.2))*light,vec3(1.0/2.2)),uOpacity*edge);
  }
`;

// options.avoidPoints: 경계석이 피해야 할 추가 지점(가로등 등) [[x,z], ...]
function initShoreline(renderer,ring,data,surfaceData,options={}) {
  const result=createShorelineData(ring,data,options.avoidPoints||[]),gl=renderer.gl;
  const program=renderer.createProgram(SHORE_VERTEX_SHADER,SHORE_FRAGMENT_SHADER),u={};
  ['uVP','uWetColor','uDryColor','uAmbient','uSunLight','uLightDirection','uOpacity','uShallowBedColor','uDeepBedColor']
    .forEach(n=>u[n]=gl.getUniformLocation(program,n));
  return {mesh:renderer.createMesh(result.mesh),slopeMesh:renderer.createMesh(createShoreSlopeData(surfaceData)),
    decorations:result.decorations,rocks:result.rocks,
    decorationMeshes:createShoreDecorationMeshes(renderer,result.rocks,result.decorations),program,u,
    position:gl.getAttribLocation(program,'aPosition'),normal:gl.getAttribLocation(program,'aNormal'),uv:gl.getAttribLocation(program,'aTexCoord')};
}

// 같은 재질의 돌·갈대를 Mesh 하나로 합칩니다. 돌은 색조 3종 + 갈대 2재질 = draw call 약 5회.
// 한 Mesh가 Uint16 정점 한계를 넘으면 같은 재질로 다음 Mesh를 시작합니다.
function createShoreDecorationMeshes(renderer,rocks,decorations) {
  const s=SHORELINE_SETTINGS,limit=65000;
  const materials=[...s.rockColors.map(color=>({baseColor:color,specular:0.12,shininess:14})),
    {baseColor:[0.3,0.38,0.16],specular:0.03},{baseColor:[0.4,0.29,0.15],specular:0.02}];
  const batches=materials.map(()=>[]);
  const target=(material,vertexCount)=>{
    const list=batches[material];
    let batch=list[list.length-1];
    if(!batch||batch.positions.length/3+vertexCount>limit) {
      batch={positions:[],normals:[],uvs:[],indices:[]};list.push(batch);
    }
    return batch;
  };
  const variants=SHORE_ROCK_SHAPES.map((_,i)=>createRockVariant(i));
  // 돌: 변환한 세 꼭짓점으로 면 법선을 다시 계산해 각진 low-poly 음영을 유지합니다.
  const appendRock=(material,variant,matrix)=>{
    const triangles=variants[variant].triangles,g=target(material,triangles.length);
    for(let i=0;i<triangles.length;i+=3) {
      const [a,b,c]=[0,1,2].map(k=>transformPoint(matrix,triangles[i+k]));
      const n=normalize(cross([b[0]-a[0],b[1]-a[1],b[2]-a[2]],[c[0]-a[0],c[1]-a[1],c[2]-a[2]]));
      [a,b,c].forEach(p=>{g.indices.push(g.positions.length/3);g.positions.push(...p);g.normals.push(...n);g.uvs.push(0,0);});
    }
  };
  const appendMesh=(material,mesh,matrix)=>{
    const g=target(material,mesh.positions.length/3),base=g.positions.length/3,n=normalMatrix(matrix);
    for(let i=0;i<mesh.positions.length;i+=3) {
      g.positions.push(...transformPoint(matrix,Array.from(mesh.positions.slice(i,i+3))));
      const [x,y,z]=mesh.normals.slice(i,i+3);
      g.normals.push(...normalize([n[0]*x+n[3]*y+n[6]*z,n[1]*x+n[4]*y+n[7]*z,n[2]*x+n[5]*y+n[8]*z]));
    }
    g.uvs.push(...mesh.uvs);mesh.indices.forEach(index=>g.indices.push(base+index));
  };
  // 기본 Mesh는 높이 0~1로 정규화되어 있으므로 Y 배율 = 실제 돌 높이입니다.
  rocks.forEach(r=>appendRock(r.tone,r.variant,multiplyAll(translation(r.x,r.y,r.z),rotationY(r.yaw),
    rotationX(r.tilt),rotationZ(r.roll),scaling(r.radius*r.along,r.height,r.radius*r.across))));
  const stem=createCylinder(5),tip=createSphere(4,5),reedStem=s.rockColors.length,reedTip=reedStem+1;
  decorations.forEach(p=>{
    const root=multiply(translation(p.x,SHORELINE_SETTINGS.landY,p.z),rotationY(p.yaw));
    if(!p.reed) {
      appendRock(p.tone%s.rockColors.length,p.variant,multiplyAll(root,translation(0,-p.radius*0.15,0),
        scaling(p.radius*1.2,p.radius*0.8,p.radius)));
    } else {
      for(let i=0;i<3;i++) {
        const h=0.42+i*0.12;
        appendMesh(reedStem,stem,multiplyAll(root,translation((i-1)*0.07,h*0.5,0),rotationZ((i-1)*0.1),scaling(0.018,h*0.5,0.018)));
        appendMesh(reedTip,tip,multiplyAll(root,translation((i-1)*0.1,h,0),scaling(0.035,0.09,0.035)));
      }
    }
  });
  return batches.flatMap((list,i)=>list.filter(g=>g.indices.length).map(g=>({mesh:renderer.createMesh({
    positions:new Float32Array(g.positions),normals:new Float32Array(g.normals),
    uvs:new Float32Array(g.uvs),indices:new Uint16Array(g.indices)}),material:materials[i]})));
}

function drawShoreDecorations(renderer,map) {
  if(!map.shoreline) return;
  map.shoreline.decorationMeshes.forEach(({mesh,material})=>renderer.drawMesh(mesh,identity(),material));
}

function drawShoreline(renderer,map,camera,lighting) {
  if(!map.shoreline) return;
  const s=map.shoreline,gl=renderer.gl;
  const previous={program:gl.getParameter(gl.CURRENT_PROGRAM),depth:gl.getParameter(gl.DEPTH_WRITEMASK),
    blend:gl.isEnabled(gl.BLEND),src:gl.getParameter(gl.BLEND_SRC_RGB),dst:gl.getParameter(gl.BLEND_DST_RGB),
    srcA:gl.getParameter(gl.BLEND_SRC_ALPHA),dstA:gl.getParameter(gl.BLEND_DST_ALPHA)};
  try {
    gl.useProgram(s.program);
    const bind=(mesh)=>{
      [[s.position,mesh.position,3],[s.normal,mesh.normal,3],[s.uv,mesh.uv,2]].forEach(([at,buffer,size])=>{
        gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.enableVertexAttribArray(at);gl.vertexAttribPointer(at,size,gl.FLOAT,false,0,0);
      });
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,mesh.index);
    };
    gl.uniformMatrix4fv(s.u.uVP,false,multiply(camera.projection,camera.view));
    gl.uniform3fv(s.u.uWetColor,SHORELINE_SETTINGS.wetColor);gl.uniform3fv(s.u.uDryColor,SHORELINE_SETTINGS.dryColor);
    gl.uniform1f(s.u.uOpacity,SHORELINE_SETTINGS.opacity);
    gl.uniform3fv(s.u.uShallowBedColor,SHORELINE_SETTINGS.shallowBedColor);
    gl.uniform3fv(s.u.uDeepBedColor,SHORELINE_SETTINGS.deepBedColor);
    gl.uniform3fv(s.u.uAmbient,lighting.skyAmbient.map(v=>Math.pow(v,2.2)*lighting.ambient));
    gl.uniform3fv(s.u.uSunLight,lighting.color.map(v=>Math.pow(v,2.2)*lighting.diffuse));
    gl.uniform3fv(s.u.uLightDirection,lighting.direction);
    // 실제 경사면은 불투명 지형으로 깊이를 기록합니다. 시설물은 이미 기록된 깊이로 가려집니다.
    gl.disable(gl.BLEND);gl.depthMask(true);bind(s.slopeMesh);
    gl.drawElements(gl.TRIANGLES,s.slopeMesh.indexCount,gl.UNSIGNED_SHORT,0);
    bind(s.mesh);
    gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);gl.depthMask(false);
    gl.drawElements(gl.TRIANGLES,s.mesh.indexCount,gl.UNSIGNED_SHORT,0);
  } finally {
    gl.depthMask(previous.depth);gl.blendFuncSeparate(previous.src,previous.dst,previous.srcA,previous.dstA);
    if(previous.blend)gl.enable(gl.BLEND);else gl.disable(gl.BLEND);gl.useProgram(previous.program);
  }
}

window.initShoreline=initShoreline;
window.drawShoreline=drawShoreline;
window.drawShoreDecorations=drawShoreDecorations;
