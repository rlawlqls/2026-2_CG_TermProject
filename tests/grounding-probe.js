'use strict';
window.runGroundingAudit=function(){
  const r=testRenderer,map=testMap,rows=[];
  const capture=(draw)=>{
    const parts=[];
    draw({...r,drawMesh:(mesh,model,material={})=>{
      if(material.opacity<1||material.beam)return;
      const p=mesh.testData.positions,points=[];
      for(let i=0;i<p.length;i+=3)points.push(transformPoint(model,[p[i],p[i+1],p[i+2]]));
      parts.push({mesh,model,material,points,min:Math.min(...points.map(p=>p[1])),max:Math.max(...points.map(p=>p[1]))});
    }});return parts;
  };
  const row=(name,parts,surface,extra={})=>{
    const bottom=Math.min(...parts.map(p=>p.min)),top=Math.max(...parts.map(p=>p.max));
    rows.push({name,bottom,top,surface,gap:bottom-surface,...extra});
  };
  const all=capture(fake=>drawMap(fake,map));
  const yAt=(x,z)=>map.surfaceHeightAt?map.surfaceHeightAt(x,z):SHORELINE_SETTINGS.landY;
  row('grass',all.filter(p=>p.mesh===map.meshes.ground),SHORELINE_SETTINGS.landY);
  row('paths',all.filter(p=>p.mesh===map.meshes.paths),SHORELINE_SETTINGS.landY);
  for(const b of map.meshes.buildings){
    const points=b.feature.coordinates[0],surface=Math.min(...points.map(([x,z])=>yAt(x,z)));
    const parts=all.filter(p=>p.mesh===b.mesh),contacts=parts.flatMap(p=>p.points).filter(p=>p[1]<0.2);
    row('building/'+b.feature.id,parts,surface,{maxContactGap:Math.max(...contacts.map(p=>Math.abs(p[1]-yAt(p[0],p[2]))))});
  }
  map.benches.placements.forEach((b,i)=>{
    const parts=capture(fake=>drawBenches(fake,{...map.benches,placements:[b]}));
    row('bench/'+i,parts,yAt(b.x,b.z));
    for(const j of [13,14,19,20]){
      const part=parts[j],x=part.model[12],z=part.model[14];
      row('bench-foot/'+i+'/'+j,[part],yAt(x,z));
    }
  });
  const poles=all.filter(p=>p.mesh===map.meshes.treeTrunk);
  poles.slice(0,map.trees.length).forEach((p,i)=>row('tree/'+i,[p],SHORELINE_SETTINGS.landY));
  poles.slice(map.trees.length).filter((_,i)=>i%2===0).forEach((p,i)=>row('lamp-base/'+i,[p],SHORELINE_SETTINGS.landY));
  for(const [i,item]of map.pavilions.entries()){
    row('water-pavilion-platform/'+i,all.filter(p=>p.mesh===item.top),PAVILION_SETTINGS.platformTop,{intentional:true});
    if(item.pavilion)row('water-pavilion-walls/'+i,all.filter(p=>p.mesh===item.pavilion.walls),PAVILION_SETTINGS.platformTop+PAVILION_SETTINGS.plinthHeight);
    row('water-pavilion-railing/'+i,all.filter(p=>item.rails.frame?.includes(p.mesh)),PAVILION_SETTINGS.platformTop,{intentional:true});
  }
  if(map.library){
    for(const key of ['plinth','walls','timber']){
      const mesh=map.library.building[key];
      const surface=key==='plinth'?PAVILION_SETTINGS.platformTop:PAVILION_SETTINGS.platformTop+LIBRARY_SETTINGS.plinthHeight;
      row('library/'+key,all.filter(p=>p.mesh===mesh),surface);
    }
    row('library/courtyard-wall-base',all.filter(p=>p.mesh===map.library.walls.base),PAVILION_SETTINGS.platformTop);
  }
  row('library/gate-posts',all.filter(p=>p.mesh===map.meshes.gateCube&&Math.abs(p.max-p.min-2.84)<0.001),PAVILION_SETTINGS.platformTop);
  const preserved={bridge:BRIDGE_SETTINGS.deckTop,ramp:BRIDGE_SETTINGS.rampBottomY,
    water:WATER_SETTINGS.surfaceY,waterAmplitude:WATER_SETTINGS.amplitude,waterSpeed:WATER_SETTINGS.speed,
    platform:PAVILION_SETTINGS.platformTop,rockCount:map.shoreline.rocks.length,
    standaloneSigns:0,shadowSize:SUN_SHADOW_SETTINGS.size,shadowRadius:SUN_SHADOW_SETTINGS.pcfRadius,
    bias:SUN_SHADOW_SETTINGS.bias,slopeBias:SUN_SHADOW_SETTINGS.slopeBias,contactBias:SUN_SHADOW_SETTINGS.contactBiasTexels};
  const retainedStructures=[];
  const summarize=(name,meshes)=>{
    const selected=all.filter(p=>meshes.includes(p.mesh));if(!selected.length)return;
    retainedStructures.push({name,parts:selected.length,bottom:Math.min(...selected.map(p=>p.min)),top:Math.max(...selected.map(p=>p.max))});
  };
  summarize('bridge',Object.values(map.bridge).flat().filter(v=>v?.position));
  summarize('shore-rocks',map.shoreline.rockMeshes.map(v=>v.mesh));
  summarize('building-windows',map.meshes.windows);
  summarize('hanok-roofs',map.meshes.hanokRoofs.map(v=>v.mesh));
  summarize('gate-roofs',map.meshes.gateRoofs);
  summarize('water-pavilion-rock',map.pavilions.map(v=>v.rock));
  if(map.library)summarize('library-platform-rock',[map.library.site.rock]);
  const checks={};
  if(map.surfaceHeightAt){
    for(const item of rows){
      const expected=item.name==='paths'?SURFACE_HEIGHTS.pathOffset:0;
      if(Math.abs(item.gap-expected)>0.00001)throw Error('Grounding gap: '+JSON.stringify(item));
      if(item.maxContactGap>0.00001)throw Error('Foundation vertex does not match its surface');
    }
    // 같은 drawMap을 실제 깊이 패스에서도 호출해 Mesh와 Model Matrix를 비교합니다.
    const depth=[],draw=r.drawMesh,target=r.createDepthTarget(64,64);
    r.drawMesh=(mesh,model,material={})=>{
      if(!(material.opacity<1)&&!material.beam)depth.push({mesh,model:Array.from(model)});
      return draw(mesh,model,material);
    };
    try{r.renderDepth(target,identity(),()=>drawMap(r,map));}finally{r.drawMesh=draw;}
    if(depth.length!==all.length||depth.some((v,i)=>v.mesh!==all[i].mesh||v.model.some((n,j)=>n!==all[i].model[j])))
      throw Error('Render/shadow caster mismatch');
    checks.identicalCasterDraws=depth.length;
    // 실제 설치 면 조회가 잔디·산책로·기단을 구분하는지 확인합니다.
    const synthetic=createSurfaceHeightQuery([{positions:new Float32Array([0,2,0,2,2,0,0,2,2]),indices:new Uint16Array([0,1,2])}]);
    if(synthetic(0.25,0.25)!==2||synthetic(5,5)!==SURFACE_HEIGHTS.grass)throw Error('Surface query regression');
    checks.surfaceQuery=true;
    const gl=r.gl,plane=r.createMesh(createPlane());checks.pathDepth=[];
    const saved={on:gl.isEnabled(gl.POLYGON_OFFSET_FILL),factor:gl.getParameter(gl.POLYGON_OFFSET_FACTOR),units:gl.getParameter(gl.POLYGON_OFFSET_UNITS)};
    gl.polygonOffset(7,11);gl.disable(gl.POLYGON_OFFSET_FILL);
    for(const distance of [50,300,600]){
      const camera={eye:[0,distance,distance*0.4],view:lookAt([0,distance,distance*0.4],[0,0,0],[0,1,0]),projection:perspective(Math.PI/4,1,0.5,1000)};
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,64,64);gl.depthMask(true);gl.enable(gl.DEPTH_TEST);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      r.beginFrame(camera,getLightingAt(12),{enabled:false});
      const material={ambient:0,diffuse:0,specular:0};
      r.drawMesh(plane,multiply(translation(0,SURFACE_HEIGHTS.grass,0),scaling(100)),{...material,emissive:[0,1,0]});
      r.drawMesh(plane,multiply(translation(0,getPathSurfaceHeight(),0),scaling(100)),{...material,emissive:[1,0,0],polygonOffset:[-1,-1]});
      const p=new Uint8Array(8*8*4);gl.readPixels(28,28,8,8,gl.RGBA,gl.UNSIGNED_BYTE,p);
      for(let i=0;i<p.length;i+=4)if(p[i]<250||p[i+1]>1)throw Error('Path depth flicker at distance '+distance);
      if(gl.isEnabled(gl.POLYGON_OFFSET_FILL)||gl.getParameter(gl.POLYGON_OFFSET_FACTOR)!==7||gl.getParameter(gl.POLYGON_OFFSET_UNITS)!==11)throw Error('Polygon offset leaked');
      checks.pathDepth.push({distance,coveredPixels:64});
    }
    gl.polygonOffset(saved.factor,saved.units);if(saved.on)gl.enable(gl.POLYGON_OFFSET_FILL);else gl.disable(gl.POLYGON_OFFSET_FILL);
    if(gl.getError())throw Error('Grounding test WebGL error');
  }
  return {rows,preserved,retainedStructures,checks};
};
