'use strict';

const SHORELINE_SETTINGS = Object.freeze({
  width: 1.6, opacity: 0.9,
  wetColor: [0.31, 0.29, 0.22], dryColor: [0.59, 0.53, 0.39],
  shallowBedColor: [0.36, 0.56, 0.53], shallowBedOpacity: 0.65,
  decorationDensity: 0.25, maxDecorations: 90,
});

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

function shoreCanDecorate(point,radius,data,ring) {
  // 작은 오브젝트의 발자국 전체가 육지에 있도록 확인합니다.
  for(const [dx,dz] of [[0,0],[radius,0],[-radius,0],[0,radius],[0,-radius]]) {
    const p=[point[0]+dx,point[1]+dz];
    if(isPointInsidePolygon(p,ring)) return false;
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

function createShorelineData(rawRing,data) {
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
  const positions=[],normals=[],uvs=[],indices=[],decorations=[];
  const rows=[0,0.3,0.7,1];
  ring.forEach(([x,z],i)=>rows.forEach(t=>{
    positions.push(x+offsets[i][0]*t,0.014-0.089*t,z+offsets[i][1]*t);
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
    const p=ring[i],q=ring[j],length=Math.hypot(q[0]-p[0],q[1]-p[1]);
    for(let s=0;s<Math.ceil(length/3);s++) {
      const seed=i*113+s*17;
      if(shoreRandom(seed+10)>SHORELINE_SETTINGS.decorationDensity||decorations.length>=SHORELINE_SETTINGS.maxDecorations) continue;
      const t=(s+0.2+0.6*shoreRandom(seed+2))/Math.ceil(length/3);
      const radius=0.12+0.16*shoreRandom(seed+4);
      const x=p[0]+(q[0]-p[0])*t+(offsets[i][0]*(1-t)+offsets[j][0]*t)*0.65;
      const z=p[1]+(q[1]-p[1])*t+(offsets[i][1]*(1-t)+offsets[j][1]*t)*0.65;
      if(shoreCanDecorate([x,z],radius+0.15,data,ring)) decorations.push({x,z,radius,
        yaw:shoreRandom(seed+8)*Math.PI*2,reed:shoreRandom(seed+9)>0.6});
    }
  }
  // 얕은 바닥층은 원래 호수 안쪽에만 추가합니다. 기존 바닥 위/수면 아래에 놓고
  // 안쪽으로 갈수록 투명하게 하여 원래 바닥 색으로 이어집니다.
  const bedBase=positions.length/3;
  ring.forEach(([x,z],i)=>rows.forEach(t=>{
    const length=Math.hypot(...offsets[i])||1;
    const distance=t*WATER_SETTINGS.shoreWidth;
    positions.push(x-offsets[i][0]/length*distance,-0.026-0.007*t,z-offsets[i][1]/length*distance);
    normals.push(0,1,0);uvs.push(i,-Math.max(0.0001,t));
  }));
  for(let i=0;i<count;i++) for(let row=0;row<3;row++) {
    const a=bedBase+i*4+row,b=bedBase+((i+1)%count)*4+row;
    emit(a,b,b+1,true);emit(a,b+1,a+1,true);
  }
  return {mesh:{positions:new Float32Array(positions),normals:new Float32Array(normals),
    uvs:new Float32Array(uvs),indices:new Uint16Array(indices)},decorations,ring};
}

const SHORE_VERTEX_SHADER=`
  attribute vec3 aPosition;
  attribute vec2 aTexCoord;
  uniform mat4 uVP;
  varying vec3 vPosition;
  varying float vEdge;
  void main(){vPosition=aPosition;vEdge=aTexCoord.y;gl_Position=uVP*vec4(aPosition,1.0);}
`;
const SHORE_FRAGMENT_SHADER=`
  precision mediump float;
  uniform vec3 uWetColor;
  uniform vec3 uDryColor;
  uniform vec3 uLight;
  uniform float uOpacity;
  uniform vec3 uShallowBedColor;
  uniform float uShallowBedOpacity;
  varying vec3 vPosition;
  varying float vEdge;
  float hash(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*437.585);}
  void main(){
    float gravel=hash(floor(vPosition.xz*13.0));
    if(vEdge<0.0){
      float fade=1.0-smoothstep(0.0,1.0,-vEdge);
      vec3 color=uShallowBedColor*(0.98+0.04*gravel);
      gl_FragColor=vec4(pow(pow(color,vec3(2.2))*uLight,vec3(1.0/2.2)),uShallowBedOpacity*fade);
      return;
    }
    float t=smoothstep(0.05,0.9,vEdge);
    vec3 color=mix(uWetColor,uDryColor,t)*(0.92+gravel*0.16);
    float edge=1.0-smoothstep(0.58,1.0,vEdge+(gravel-0.5)*0.08);
    gl_FragColor=vec4(pow(pow(color,vec3(2.2))*uLight,vec3(1.0/2.2)),uOpacity*edge);
  }
`;

function initShoreline(renderer,ring,data) {
  const result=createShorelineData(ring,data),gl=renderer.gl;
  const program=renderer.createProgram(SHORE_VERTEX_SHADER,SHORE_FRAGMENT_SHADER),u={};
  ['uVP','uWetColor','uDryColor','uLight','uOpacity','uShallowBedColor','uShallowBedOpacity']
    .forEach(n=>u[n]=gl.getUniformLocation(program,n));
  return {mesh:renderer.createMesh(result.mesh),decorations:result.decorations,
    decorationMeshes:createShoreDecorationMeshes(renderer,result.decorations),program,u,
    position:gl.getAttribLocation(program,'aPosition'),uv:gl.getAttribLocation(program,'aTexCoord')};
}

// 같은 재질의 작은 소품을 한 Mesh로 합쳐 83개 소품도 draw call 3회로 처리합니다.
function createShoreDecorationMeshes(renderer,decorations) {
  const groups=[0,1,2].map(()=>({positions:[],normals:[],uvs:[],indices:[]}));
  const rock=createSphere(4,6),stem=createCylinder(5),tip=createSphere(4,5);
  const append=(group,mesh,matrix)=>{
    const g=groups[group],base=g.positions.length/3,n=normalMatrix(matrix);
    for(let i=0;i<mesh.positions.length;i+=3) {
      g.positions.push(...transformPoint(matrix,Array.from(mesh.positions.slice(i,i+3))));
      const [x,y,z]=mesh.normals.slice(i,i+3);
      g.normals.push(...normalize([n[0]*x+n[3]*y+n[6]*z,n[1]*x+n[4]*y+n[7]*z,n[2]*x+n[5]*y+n[8]*z]));
    }
    g.uvs.push(...mesh.uvs);mesh.indices.forEach(index=>g.indices.push(base+index));
  };
  decorations.forEach(p=>{
    const root=multiply(translation(p.x,-0.02,p.z),rotationY(p.yaw));
    if(!p.reed) {
      append(0,rock,multiplyAll(root,translation(0,p.radius*0.3,0),scaling(p.radius,p.radius*0.65,p.radius*0.8)));
    } else {
      for(let i=0;i<3;i++) {
        const h=0.42+i*0.12;
        append(1,stem,multiplyAll(root,translation((i-1)*0.07,h*0.5,0),rotationZ((i-1)*0.1),scaling(0.018,h*0.5,0.018)));
        append(2,tip,multiplyAll(root,translation((i-1)*0.1,h,0),scaling(0.035,0.09,0.035)));
      }
    }
  });
  const materials=[{baseColor:[0.43,0.44,0.39],specular:0.15,shininess:16},
    {baseColor:[0.3,0.38,0.16],specular:0.03},{baseColor:[0.4,0.29,0.15],specular:0.02}];
  return groups.map((g,i)=>g.indices.length ? {mesh:renderer.createMesh({
    positions:new Float32Array(g.positions),normals:new Float32Array(g.normals),
    uvs:new Float32Array(g.uvs),indices:new Uint16Array(g.indices)}),material:materials[i]} : null).filter(Boolean);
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
    [[s.position,s.mesh.position,3],[s.uv,s.mesh.uv,2]].forEach(([at,buffer,size])=>{
      gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.enableVertexAttribArray(at);gl.vertexAttribPointer(at,size,gl.FLOAT,false,0,0);
    });
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,s.mesh.index);
    gl.uniformMatrix4fv(s.u.uVP,false,multiply(camera.projection,camera.view));
    gl.uniform3fv(s.u.uWetColor,SHORELINE_SETTINGS.wetColor);gl.uniform3fv(s.u.uDryColor,SHORELINE_SETTINGS.dryColor);
    gl.uniform1f(s.u.uOpacity,SHORELINE_SETTINGS.opacity);
    gl.uniform3fv(s.u.uShallowBedColor,SHORELINE_SETTINGS.shallowBedColor);
    gl.uniform1f(s.u.uShallowBedOpacity,SHORELINE_SETTINGS.shallowBedOpacity);
    gl.uniform3fv(s.u.uLight,lighting.skyAmbient.map((v,i)=>
      Math.pow(v,2.2)*lighting.ambient+Math.pow(lighting.color[i],2.2)*lighting.diffuse*Math.max(0,lighting.direction[1])));
    gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);gl.depthMask(false);
    gl.drawElements(gl.TRIANGLES,s.mesh.indexCount,gl.UNSIGNED_SHORT,0);
  } finally {
    gl.depthMask(previous.depth);gl.blendFuncSeparate(previous.src,previous.dst,previous.srcA,previous.dstA);
    if(!previous.blend)gl.disable(gl.BLEND);gl.useProgram(previous.program);
  }
}

window.initShoreline=initShoreline;
window.drawShoreline=drawShoreline;
window.drawShoreDecorations=drawShoreDecorations;
