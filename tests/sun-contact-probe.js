'use strict';
window.runSunContactDiagnosis=function(){
  const r=testRenderer,gl=r.gl,groundY=SHORELINE_SETTINGS.landY;
  const shape=createCylinder(10),pole=r.createMesh(shape),plane=r.createMesh(createPlane());
  const records=[];
  drawMap({...r,drawMesh:(mesh,model,material)=>records.push({mesh,model,material})},testMap);
  const trunks=records.filter(v=>v.mesh===testMap.meshes.treeTrunk);
  const bottoms=trunks.map(v=>transformPoint(v.model,[0,-1,0])[1]);
  if(bottoms.slice(0,testMap.trees.length).some(y=>Math.abs(y-groundY)>0.00001))throw Error('Tree base not grounded');
  const audit={groundY,treeCount:testMap.trees.length,lampCount:testMap.lamps.length,
    cylinderDraws:trunks.length,treeBottoms:bottoms.slice(0,testMap.trees.length),
    lampBaseBottoms:bottoms.slice(testMap.trees.length).filter((_,i)=>i%2===0),
    geometryLOD:false,initialCull:gl.isEnabled(gl.CULL_FACE)};
  if(audit.cylinderDraws!==audit.treeCount+2*audit.lampCount)throw Error('Missing trunk or lamp caster');
  if(audit.lampBaseBottoms.some(y=>Math.abs(y-groundY)>0.00001))throw Error('Lamp base not grounded');
  const rows=[],size=256;
  const configs=[{name:'2048 PCF radius 1',size:2048,radius:1},
    {name:'4096 PCF radius 1',size:4096,radius:1},
    {name:'4096 PCF off',size:4096,hard:true,radius:1},
    {name:'4096 PCF radius 0.5',size:4096,radius:0.5},
    {name:'4096 radius 0.5 offset(0,0)',size:4096,radius:0.5,offset:[0,0]},
    {name:'4096 radius 0.5 back culling',size:4096,radius:0.5,cull:true},
    {name:'4096 radius 0.5 grounded',size:4096,radius:0.5,grounded:true},
    {name:'4096 radius 0.5 grounded optimized fit',size:4096,radius:0.5,grounded:true,fit:true}];
  for(const hour of [6.5,9,12])for(const c of configs){
    const light=getLightingAt(hour),L=light.direction;
    const s={...SUN_SHADOW_SETTINGS,...(c.fit?{}:{minY:-12,maxY:90,padding:6,depthPadding:6}),size:c.size};
    const layout=getSunShadowMatrix(c.fit?getSunShadowSceneBounds(testMap):testMap.bounds,L,s),target=r.createDepthTarget(c.size,c.size);
    const bottom=c.grounded?groundY:0,top=2.6;
    const poleModel=multiply(translation(0,(top+bottom)/2,0),scaling(0.25,(top-bottom)/2,0.25));
    gl.disable(gl.CULL_FACE);if(c.cull){gl.enable(gl.CULL_FACE);gl.cullFace(gl.BACK);}
    r.renderDepth(target,layout.matrix,()=>{
      r.drawMesh(plane,multiply(translation(0,groundY,0),scaling(100)),{});r.drawMesh(pole,poleModel,{});
    },{polygonOffset:c.offset});
    const passCull=gl.isEnabled(gl.CULL_FACE);gl.disable(gl.CULL_FACE);
    let helper=SUN_SHADOW_GLSL;
    // Legacy kernel versus the proposed half-texel kernel; compare on the same depth texture.
    if(c.hard)helper=helper.replace('return mix(1.0,sum/9.0,uSunShadowStrength);',
      'return mix(1.0,step(coord.z-bias,texture2D(uSunShadowMap,coord.xy).r),uSunShadowStrength);');
    const program=r.createProgram(`attribute vec3 aPosition;varying vec3 vPosition;
      void main(){vPosition=vec3(aPosition.x,${groundY.toFixed(3)},aPosition.z);gl_Position=vec4(aPosition.x/2.0,aPosition.z/2.0,0,1);}`,`
      precision highp float;varying vec3 vPosition;${helper}
      void main(){float v=sunShadowVisibility(vPosition,vec3(0,1,0),vec3(${L.join(',')}));gl_FragColor=vec4(vec3(v),1);}`);
    gl.useProgram(program);const u={};
    for(const name of ['uSunShadowEnabled','uSunShadowMap','uSunShadowMatrix','uSunShadowTexel','uSunShadowStrength','uSunShadowBias','uSunShadowBiasLimit','uSunShadowRadius'])u[name]=gl.getUniformLocation(program,name);
    r.bindSunShadow(u,{texture:target.texture,size:c.size,strength:1,bias:s.bias,slopeBias:s.slopeBias,
      pcfRadius:c.radius,biasLimit:s.contactBiasTexels*Math.max(...layout.worldTexel)/(layout.far-layout.near),...layout});
    const buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-2,0,-2,2,0,-2,2,0,2,-2,0,-2,2,0,2,-2,0,2]),gl.STATIC_DRAW);
    const at=gl.getAttribLocation(program,'aPosition');for(let i=0;i<8;i++)gl.disableVertexAttribArray(i);
    gl.enableVertexAttribArray(at);gl.vertexAttribPointer(at,3,gl.FLOAT,false,0,0);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,size,size);gl.disable(gl.DEPTH_TEST);gl.disable(gl.BLEND);
    gl.drawArrays(gl.TRIANGLES,0,6);
    const pixels=new Uint8Array(size*size*4);gl.readPixels(0,0,size,size,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    const d=normalize([-L[0],0,-L[2]]);
    let support=0;for(let i=0;i<shape.positions.length;i+=3)support=Math.max(support,0.25*(shape.positions[i]*d[0]+shape.positions[i+2]*d[2]));
    let gap=null,contact=255;
    for(let i=0;i<=80;i++){
      const distance=support+0.01+i*0.01,x=Math.floor((d[0]*distance/2+1)*size/2),y=Math.floor((d[2]*distance/2+1)*size/2);
      const value=pixels[(y*size+x)*4];if(i<10)contact=Math.min(contact,value);
      if(value<235&&gap===null)gap=i*0.01;
    }
    rows.push({hour,test:c.name,worldTexel:layout.worldTexel,near:layout.near,far:layout.far,contactVisibility:contact,gap,passCull});
    if(c.grounded&&(gap!==0||contact>40))throw Error('Grounded cylinder contact shadow regression');
    const error=gl.getError();if(error)throw Error('Contact probe WebGL error '+error+' '+c.name+' '+hour);
    gl.useProgram(null);gl.deleteBuffer(buffer);gl.deleteProgram(program);gl.deleteFramebuffer(target.framebuffer);gl.deleteTexture(target.texture);gl.deleteRenderbuffer(target.color);
  }
  const all=[...records],recorder={...r,drawMesh:(mesh,model,material={})=>all.push({mesh,model,material})};
  drawIsland(recorder,testIsland,testMap);drawDrone(recorder,testDrone);
  all.push({mesh:testMap.shoreline.slopeMesh,model:identity(),material:{}});
  audit.frustum=[];
  for(const hour of [6.5,9,12,15,17.5]){
    const layout=getSunShadowMatrix(getSunShadowSceneBounds(testMap),getLightingAt(hour).direction);let outside=0,maxClip=0;
    for(const v of all){
      if(v.material.opacity<1||v.material.beam)continue;
      const matrix=multiply(layout.matrix,v.model),p=v.mesh.testPositions;
      if(!p)throw Error('Missing mesh bounds in contact test');
      for(let i=0;i<p.length;i+=3){const q=transformPoint(matrix,[p[i],p[i+1],p[i+2]]);const m=Math.max(...q.map(Math.abs));maxClip=Math.max(maxClip,m);if(m>1.0001)outside++;}
    }
    audit.frustum.push({hour,outside,maxClip});
    if(outside)throw Error('Caster clipped by optimized sun frustum: '+hour+' '+outside);
  }
  return {audit,rows};
};
