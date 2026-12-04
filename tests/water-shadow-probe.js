'use strict';

window.drawWaterSceneCase=function(flags={}){
  const r=testRenderer,gl=r.gl,map=testMap,original=map.water;
  let vs=WATER_VERTEX_SHADER,fs=WATER_FRAGMENT_SHADER;
  if(flags.displacementOff)vs=vs.replace('vPosition=aPosition+vec3(0.0,surface.x,0.0);','vPosition=aPosition;');
  if(flags.normalOff)fs=fs.replace('*0.5*uNormalStrength','*0.0*uNormalStrength');
  if(flags.detailOff)fs=fs.replace('*uDetailStrength*','*0.0*uDetailStrength*');
  if(flags.legacy)fs=fs.replace('#ifdef SUN_SHADOW_DERIVATIVES','#if 0');
  const program=r.createProgram(vs,fs),uniforms={},attributes={};
  Object.keys(original.uniforms).forEach(n=>uniforms[n]=gl.getUniformLocation(program,n));
  Object.keys(original.attributes).forEach(n=>attributes[n]=gl.getAttribLocation(program,n));
  const lighting=getLightingAt(12),camera=getCamera('overview',testDrone,map.bounds,gl.canvas.width/gl.canvas.height,0,map.islandOutline);
  const sun=initSunShadow();
  renderSunShadow(r,sun,lighting,map.bounds,()=>{
    drawMap(r,map);r.drawMesh(map.shoreline.slopeMesh,identity());drawDrone(r,testDrone);
  });
  if(flags.shadowOff)lighting.sunShadow=null;
  gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,gl.canvas.width,gl.canvas.height);
  gl.clearColor(0.65,0.8,0.95,1);gl.depthMask(true);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
  r.beginFrame(camera,lighting,{enabled:false});drawMap(r,map);
  const shadow=lighting.sunShadow;
  if(flags.bedShadowOff)lighting.sunShadow=null;
  const shore=map.shoreline;
  if(flags.legacy){
    const p=r.createProgram(SHORE_VERTEX_SHADER,SHORE_FRAGMENT_SHADER.replace('#ifdef SUN_SHADOW_DERIVATIVES','#if 0')),u={};
    Object.keys(shore.u).forEach(n=>u[n]=gl.getUniformLocation(p,n));
    map.shoreline={...shore,program:p,u,position:gl.getAttribLocation(p,'aPosition'),normal:gl.getAttribLocation(p,'aNormal'),uv:gl.getAttribLocation(p,'aTexCoord')};
  }
  drawShoreline(r,map,camera,lighting);
  if(flags.legacy)gl.deleteProgram(map.shoreline.program);
  map.shoreline=shore;
  lighting.sunShadow=flags.waterShadowOff?null:shadow;
  map.water={...original,program,uniforms,attributes};
  drawWater(r,map,camera,lighting,{enabled:false},3.2);
  map.water=original;gl.finish();
  gl.deleteProgram(program);
  return {error:gl.getError()};
};

// 물보다 낮은 바닥만 있는 통제 장면: 정상이라면 수면에 그림자가 생기지 않습니다.
window.runWaterShadowDiagnosis=function(){
  const renderer=testRenderer,gl=renderer.gl,size=256;
  const lake=createLakeMeshData([[-40,-40],[40,-40],[40,40],[-40,40]]);
  const original=initWater(renderer,lake),plane=renderer.createMesh(createPlane());
  const projection=new Float32Array(16);
  glMatrix.mat4.ortho(projection,-25,25,-25,25,0.1,100);
  const camera={eye:[0,45,0],view:lookAt([0,45,0],[0,0,0],[0,0,-1]),projection};
  const rows=[];
  const variants=[{}, {shadowOff:true},{displacementOff:true},{normalOff:true},
    {detailOff:true},{lodOff:true}, {normalOff:true,detailOff:true}];
  for(const legacy of [true,false])for(const hour of [6.5,9,12,17.5])for(const flags of variants){
    let vertex=WATER_VERTEX_SHADER,fragment=WATER_FRAGMENT_SHADER;
    if(legacy)fragment=fragment.replace('#ifdef SUN_SHADOW_DERIVATIVES','#if 0');
    if(flags.displacementOff)vertex=vertex.replace('vPosition=aPosition+vec3(0.0,surface.x,0.0);','vPosition=aPosition;');
    if(flags.normalOff)fragment=fragment.replace('*0.5*uNormalStrength','*0.0*uNormalStrength');
    if(flags.detailOff)fragment=fragment.replace('*uDetailStrength*','*0.0*uDetailStrength*');
    // Keep all original attributes live while displaying almost pure shadow visibility.
    fragment=fragment.replace(/\n  }\s*$/, '\n gl_FragColor.rgb=mix(gl_FragColor.rgb,vec3(sunVisibility),0.999);gl_FragColor.a=1.0;\n }');
    const program=renderer.createProgram(vertex,fragment),uniforms={},attributes={};
    Object.keys(original.uniforms).forEach(n=>uniforms[n]=gl.getUniformLocation(program,n));
    Object.keys(original.attributes).forEach(n=>attributes[n]=gl.getAttribLocation(program,n));
    const water={...original,program,uniforms,attributes};
    const lighting=getLightingAt(hour),state=initSunShadow();
    renderSunShadow(renderer,state,lighting,testMap.bounds,()=>
      renderer.drawMesh(plane,multiply(translation(0,-0.5,0),scaling(100)),{}));
    if(flags.shadowOff)lighting.sunShadow=null;
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,size,size);
    gl.depthMask(true);gl.clearColor(0,0,0,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    // No opaque geometry is drawn in this pass, excluding Z-fighting as an explanation.
    drawWater(renderer,{water,lamps:[]},camera,lighting,{enabled:false},3.2);
    const pixels=new Uint8Array(size*size*4);gl.readPixels(0,0,size,size,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    let dark=0,min=255,total=0;
    for(let i=0;i<pixels.length;i+=4){if(pixels[i]<245)dark++;min=Math.min(min,pixels[i]);total+=pixels[i];}
    rows.push({legacy,hour,flags,darkPixels:dark,minVisibility:min,meanVisibility:total/(size*size)});
    if(!legacy&&min<254)throw Error('False shadow on unoccluded displaced water');
    if(gl.getError())throw Error('water diagnosis WebGL error');
    gl.deleteProgram(program);
    if(state.target){gl.deleteFramebuffer(state.target.framebuffer);gl.deleteTexture(state.target.texture);gl.deleteRenderbuffer(state.target.color);}
  }
  const bedRows=[];
  gl.getExtension('OES_standard_derivatives');
  // 굴곡진 실제 바닥에는 정상적인 자기 차폐도 있으므로 같은 메시를 평평하게 만들어 Acne를 분리합니다.
  const flatData={...testMap.shoreline.slopeMesh.testData};
  flatData.positions=new Float32Array(flatData.positions);
  for(let i=1;i<flatData.positions.length;i+=3)flatData.positions[i]=-0.5;
  const flatMesh=renderer.createMesh(flatData);
  for(const flat of [false,true])for(const legacy of [true,false]){
    const mesh=flat?flatMesh:testMap.shoreline.slopeMesh;
    const lighting=getLightingAt(12),state=initSunShadow();
    renderSunShadow(renderer,state,lighting,testMap.bounds,()=>renderer.drawMesh(mesh,identity()));
    lighting.sunShadow.strength=1;
    const helper=legacy?SUN_SHADOW_GLSL.replace('#ifdef SUN_SHADOW_DERIVATIVES','#if 0'):SUN_SHADOW_GLSL;
    const program=renderer.createProgram(SHORE_VERTEX_SHADER,`
      precision highp float;
      varying vec3 vPosition;varying vec3 vNormal;varying float vEdge;
      ${helper}
      void main(){
        vec3 n=normalize(vNormal);
        if(n.y<0.0)n=-n;
        float visibility=sunShadowVisibility(vPosition,n,vec3(${lighting.direction.join(',')}));
        gl_FragColor=vec4(vec3(visibility),vEdge < -0.8 ? 1.0 : 0.5);
      }`);
    const u={};Object.keys(testMap.shoreline.u).forEach(n=>u[n]=gl.getUniformLocation(program,n));
    gl.useProgram(program);renderer.bindSunShadow(u,lighting.sunShadow);
    const bounds=testMap.bounds,cx=(bounds.minX+bounds.maxX)/2,cz=(bounds.minZ+bounds.maxZ)/2;
    const proj=new Float32Array(16);glMatrix.mat4.ortho(proj,bounds.minX-cx,bounds.maxX-cx,bounds.minZ-cz,bounds.maxZ-cz,0.1,200);
    gl.uniformMatrix4fv(u.uVP,false,multiply(proj,lookAt([cx,100,cz],[cx,0,cz],[0,0,-1])));
    for(const [name,buffer,components]of [['aPosition',mesh.position,3],['aNormal',mesh.normal,3],['aTexCoord',mesh.uv,2]]){
      const at=gl.getAttribLocation(program,name);if(at<0)continue;
      gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.enableVertexAttribArray(at);gl.vertexAttribPointer(at,components,gl.FLOAT,false,0,0);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,size,size);gl.clearColor(0,0,0,0);gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);gl.disable(gl.BLEND);gl.disable(gl.DEPTH_TEST);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,mesh.index);gl.drawElements(gl.TRIANGLES,mesh.indexCount,gl.UNSIGNED_SHORT,0);
    const p=new Uint8Array(size*size*4);gl.readPixels(0,0,size,size,gl.RGBA,gl.UNSIGNED_BYTE,p);
    let dark=0,count=0,deepCount=0,deepDark=0,black=0;
    for(let i=0;i<p.length;i+=4)if(p[i+3]){count++;if(p[i]<245)dark++;if(p[i]<64)black++;if(p[i+3]>200){deepCount++;if(p[i]<245)deepDark++;}}
    bedRows.push({flat,legacy,coveredPixels:count,darkPixels:dark,blackPixels:black,deepPixels:deepCount,deepDark});
    const error=gl.getError();if(error)throw Error('Bed probe GL error '+error+' '+flat+' '+legacy);
    // 외곽의 가는 삼각형/PCF footprint 경계는 따로 집계하고, 내부 Acne와 검은 빗금을 검증합니다.
    if(flat&&!legacy&&(deepDark!==0||black!==0))throw Error('Receiver plane acne on unoccluded flat bed: '+JSON.stringify(bedRows));
    gl.useProgram(null);gl.deleteProgram(program);
  }
  return {scene:'Only flat bed y=-0.5 casts; water stays above it; no opaque receiver draw or water LOD',rows,bedRows};
};
