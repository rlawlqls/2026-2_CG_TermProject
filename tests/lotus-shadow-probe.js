'use strict';
window.runLotusShadowChecks=function(){
  const r=testRenderer,gl=r.gl,meshSet=new Set(Object.values(testMap.lotus.meshes));
  const draw=r.drawMesh,depth=r.renderDepth;let phase='color',records={};
  r.renderDepth=(target,...args)=>{
    const previous=phase;
    phase=target===testSun.target?'sun':target===spotlightDepthState.shadow?'spot':'scene';
    try{return depth(target,...args);}finally{phase=previous;}
  };
  r.drawMesh=(mesh,model,...args)=>{
    if(meshSet.has(mesh)){
      if(!records[phase])records[phase]=[];
      records[phase].push({mesh,model:Array.from(model)});
    }
    return draw(mesh,model,...args);
  };
  const frames=[];
  for(const type of ['keydown','keyup'])window.dispatchEvent(new KeyboardEvent(type,{code:'KeyL'}));
  try{
    for(const hour of [12,0])for(const mode of [1,2,3]){
      selectCase(hour,mode);records={};advanceFrame();
      const color=records.color||[];
      if(!color.length)throw Error('No lotus color draws');
      for(const pass of ['sun','spot','scene']){
        const actual=records[pass]||[];
        if(pass==='sun'&&hour===0){if(actual.length)throw Error('Night sun pass');continue;}
        if(actual.length!==color.length||actual.some((v,i)=>v.mesh!==color[i].mesh||v.model.some((n,j)=>n!==color[i].model[j])))
          throw Error('Lotus animation transform mismatch in '+pass);
      }
      const sun=gl.getUniform(r.program,gl.getUniformLocation(r.program,'uSunShadowEnabled'));
      const spot=gl.getUniform(r.program,gl.getUniformLocation(r.program,'uSpotShadowEnabled'));
      if(Boolean(sun)!==(hour===12)||!spot)throw Error('Lotus receiver uniforms');
      frames.push({hour,mode,draws:color.length,sunDraws:records.sun?.length||0,spotDraws:records.spot.length,sceneDraws:records.scene.length});
    }
  }finally{r.drawMesh=draw;r.renderDepth=depth;}

  const bounds={minX:-5,maxX:5,minZ:-5,maxZ:5};
  const projection=new Float32Array(16);glMatrix.mat4.ortho(projection,-4,4,-4,4,0.1,30);
  const camera={eye:[0,10,0],view:lookAt([0,10,0],[0,0,0],[0,0,-1]),projection};
  const leaf={x:0,z:0,size:2,stemHeight:0,phase:0,rotation:0,tiltX:0,tiltZ:0,color:0};
  const lower={meshes:testMap.lotus.meshes,leaves:[leaf],flowers:[]};
  const lowerFlower={meshes:lower.meshes,leaves:[],flowers:[{x:0,z:0,height:0.2,size:0.8,phase:0,rotation:0,variant:'pink',isFloating:true}]};
  const occluders=[
    {name:'leaf',meshes:lower.meshes,leaves:[{...leaf,size:1.3,stemHeight:1.2}],flowers:[]},
    {name:'flower',meshes:lower.meshes,leaves:[],flowers:[{x:0,z:0,height:2,size:1.5,phase:0,rotation:0,variant:'pink',isFloating:true}]}
  ];
  const light=getLightingAt(12);light.direction=normalize([0.1,1,0.1]);light.sky.sunDirection=light.direction;
  const water={water:initWater(r,createLakeMeshData([[-4,-4],[4,-4],[4,4],[-4,4]])),lamps:[]};
  const read=()=>{const p=new Uint8Array(128*128*4);gl.readPixels(0,0,128,128,gl.RGBA,gl.UNSIGNED_BYTE,p);return p;};
  const render=(kind,lighting,spot)=>{
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,128,128);gl.enable(gl.DEPTH_TEST);gl.depthMask(true);
    gl.clearColor(0,0,0,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);r.beginFrame(camera,lighting,spot);
    if(kind==='water')drawWater(r,water,camera,lighting,spot,0);else drawLotus(r,kind==='flower'?lowerFlower:lower,0);
    return read();
  };
  const difference=(a,b)=>a.reduce((sum,v,i)=>sum+(i%4===3?0:Math.abs(v-b[i])),0);
  const pixels=[];
  for(const caster of occluders){
    const state=initSunShadow();renderSunShadow(r,state,light,bounds,()=>drawLotus(r,caster,0));
    const shadow=light.sunShadow;
    for(const receiver of ['leaf','flower','water']){
      light.sunShadow=null;const off=render(receiver,light,{enabled:false});
      light.sunShadow=shadow;const on=render(receiver,light,{enabled:false});
      const delta=difference(off,on);if(delta<100)throw Error(caster.name+' did not shadow '+receiver);
      pixels.push({caster:caster.name,receiver,light:'sun',difference:delta});
    }
    const spot={enabled:true,position:[0,6,0],direction:[0,-1,0],innerAngle:0.5,outerAngle:0.6,range:20,color:[1,1,1]};
    renderSpotlightDepth(r,spot,camera,()=>drawLotus(r,caster,0),()=>{});
    const spotShadow=spot.shadow,night={...light,sunShadow:null,diffuse:0,specular:0};
    for(const receiver of ['leaf','flower']){
      spot.shadow=null;const off=render(receiver,night,spot);spot.shadow=spotShadow;const on=render(receiver,night,spot);
      const delta=difference(off,on);if(delta<100)throw Error(caster.name+' spotlight shadow missing');
      pixels.push({caster:caster.name,receiver,light:'spot',difference:delta});
    }
  }
  if(gl.getError())throw Error('Lotus shadow WebGL error');
  return {passed:true,leaves:testMap.lotus.leaves.length,flowers:testMap.lotus.flowers.length,frames,pixels};
};
