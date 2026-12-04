'use strict';

// 브라우저 통합 테스트용. 앱에 testRenderer가 연결된 상태에서 실행합니다.
window.runSunShadowChecks = function () {
  const assert=(value,message)=>{if(!value)throw Error(message);};
  const renderer=window.testRenderer,gl=renderer.gl;
  assert(renderer.depthSupported,'WEBGL_depth_texture is required for this test');
  const state=initSunShadow(),bounds={minX:-12,maxX:12,minZ:-12,maxZ:12};
  const cube=renderer.createMesh(createCube()),plane=renderer.createMesh(createPlane());
  const cubeMatrix=multiply(translation(0,2,0),scaling(1,2,1));
  const light=getLightingAt(12);
  light.sky.sunDirection=normalize([0.6,0.8,0]);light.direction=light.sky.sunDirection;
  light.sunHeight=0.8;light.diffuse=1;light.specular=0;
  const drawCasters=()=>{
    renderer.drawMesh(plane,scaling(10),{});
    renderer.drawMesh(cube,cubeMatrix,{});
  };
  gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,128,128);
  gl.colorMask(true,true,true,true);gl.depthMask(true);
  renderSunShadow(renderer,state,light,bounds,drawCasters);
  const shadow=light.sunShadow;
  assert(shadow&&state.target.width===SUN_SHADOW_SETTINGS.size,'configured shadow target');
  // Orthographic 하드웨어 깊이를 직접 비교하는 3x3 PCF를 픽셀로 검증합니다.
  const program=renderer.createProgram(`
    attribute vec3 aPosition;varying vec3 vPosition;uniform int uInspectEdge;
    void main(){float zoom=uInspectEdge==2?0.05:0.005;
      vPosition=uInspectEdge>0?vec3((uInspectEdge==2?-1.0:-4.0)+aPosition.x*zoom,0.0,aPosition.z*zoom):aPosition;
      gl_Position=vec4(aPosition.x/10.0,aPosition.z/10.0,0.0,1.0);}
  `,`
    precision highp float;varying vec3 vPosition;
    ${SUN_SHADOW_GLSL}
    void main(){float v=sunShadowVisibility(vPosition,vec3(0,1,0),vec3(0.6,0.8,0));gl_FragColor=vec4(vec3(v),1);}
  `);
  const uniforms={};
  ['uSunShadowEnabled','uSunShadowMap','uSunShadowMatrix','uSunShadowTexel','uSunShadowStrength','uSunShadowBias','uSunShadowBiasLimit','uSunShadowRadius']
    .forEach(name=>uniforms[name]=gl.getUniformLocation(program,name));
  const at=gl.getAttribLocation(program,'aPosition'),buffer=gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-10,0,-10,10,0,-10,10,0,10,-10,0,-10,10,0,10,-10,0,10]),gl.STATIC_DRAW);
  gl.useProgram(program);renderer.bindSunShadow(uniforms,shadow);
  for(let i=0;i<8;i++)gl.disableVertexAttribArray(i);
  gl.enableVertexAttribArray(at);gl.vertexAttribPointer(at,3,gl.FLOAT,false,0,0);
  gl.disable(gl.DEPTH_TEST);gl.disable(gl.BLEND);gl.drawArrays(gl.TRIANGLES,0,6);
  const pixels=new Uint8Array(128*128*4);
  gl.readPixels(0,0,128,128,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
  const dark=pixels[(64*128+51)*4],lit=pixels[(96*128+96)*4];
  let pcfPixels=0;for(let i=0;i<pixels.length;i+=4)if(pixels[i]>0&&pixels[i]<255)pcfPixels++;
  assert(dark<30&&lit>240,'directional occlusion or normalized depth comparison failed: '+dark+','+lit);
  assert(pcfPixels>0,'3x3 PCF produced no intermediate samples');
  // Shadow texel보다 작은 간격으로 경계를 확대하여 보간된 밝기 단계를 검사합니다.
  gl.uniform1i(gl.getUniformLocation(program,'uInspectEdge'),1);
  gl.drawArrays(gl.TRIANGLES,0,6);
  gl.readPixels(0,0,128,128,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
  const pcfLevels=new Set();
  for(let i=0;i<pixels.length;i+=4)if(pixels[i]>0&&pixels[i]<255)pcfLevels.add(pixels[i]);
  assert(pcfLevels.size>9,'PCF comparisons are not interpolated between texels');
  // 전체 공원 투영에서도 낮은 물체(높이 0.25)의 접지 그림자가 bias로 사라지면 안 됩니다.
  renderSunShadow(renderer,state,light,testMap.bounds,()=>{
    renderer.drawMesh(plane,scaling(10),{});
    renderer.drawMesh(cube,multiply(translation(0,0.125,0),scaling(1,0.125,1)),{});
  });
  gl.useProgram(program);renderer.bindSunShadow(uniforms,light.sunShadow);
  gl.uniform1i(gl.getUniformLocation(program,'uInspectEdge'),2);
  gl.disable(gl.DEPTH_TEST);gl.drawArrays(gl.TRIANGLES,0,6);
  gl.readPixels(0,0,128,128,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
  const contactVisibility=pixels[(64*128+58)*4];
  // 0.25 높이는 전체 맵 PCF 폭보다 작으므로 약한 그림자도 유효합니다.
  assert(contactVisibility<240,'low caster contact shadow detached or disappeared: '+contactVisibility);
  renderSunShadow(renderer,state,light,bounds,drawCasters);

  const camera={eye:[0,14,10],view:lookAt([0,14,10],[0,0,0],[0,1,0]),
    projection:perspective(Math.PI/3,1,0.5,100)};
  const noSpot={enabled:false};
  const read=()=>{const p=new Uint8Array(128*128*4);gl.readPixels(0,0,128,128,gl.RGBA,gl.UNSIGNED_BYTE,p);return p;};
  const difference=(a,b)=>a.reduce((sum,value,i)=>sum+(i%4!==3?Math.abs(value-b[i]):0),0);
  const drawAmbient=(enabled)=>{
    light.sunShadow=enabled?shadow:null;
    gl.enable(gl.DEPTH_TEST);gl.clearColor(0,0,0,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    renderer.beginFrame(camera,light,noSpot);
    renderer.drawMesh(plane,scaling(10),{baseColor:[0.5,0.4,0.3],diffuse:0,specular:0,emissive:[0.1,0.03,0.02]});
    return read();
  };
  const ambientDifference=difference(drawAmbient(false),drawAmbient(true));
  assert(ambientDifference===0,'Ambient/Emissive changed in shadow');

  const lake=createLakeMeshData([[-10,-10],[10,-10],[10,10],[-10,10]]);
  const map={water:initWater(renderer,lake),lamps:[]};
  const drawWaterTest=(enabled)=>{
    light.sunShadow=enabled?shadow:null;
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    drawWater(renderer,map,camera,light,noSpot,0,'overview');
    return read();
  };
  const waterDifference=difference(drawWaterTest(false),drawWaterTest(true));
  assert(waterDifference>100,'water did not receive directional shadows');

  // 깊이 텍스처는 탐조등과 별개이며, 밤에는 pass callback도 실행하지 않습니다.
  const beforePasses=state.passes;
  let nightDraws=0;
  renderSunShadow(renderer,state,getLightingAt(0),bounds,()=>nightDraws++);
  assert(nightDraws===0&&beforePasses===state.passes,'night pass was not skipped');
  const before=Array.from(getSunShadowMatrix(bounds,light.direction).matrix);
  const after=Array.from(getSunShadowMatrix(bounds,light.direction).matrix);
  assert(before.every((v,i)=>v===after[i]),'camera-independent fit is unstable');
  const strengths=[],directions=[];
  for(const hour of [6.5,9,12,15,17.5,0]) {
    const l=getLightingAt(hour);renderSunShadow(renderer,state,l,bounds,drawCasters);
    strengths.push(l.sunShadow?.strength||0);
    if(l.sunHeight>0) {
      const d=l.sky.sunDirection;
      directions.push({hour,shadowOffset:[-4*d[0]/d[1],-4*d[2]/d[1]],length:4*Math.hypot(d[0],d[2])/d[1]});
      const layout=getSunShadowMatrix(testMap.bounds,d);
      for(const x of [testMap.bounds.minX,testMap.bounds.maxX])
        for(const y of [SUN_SHADOW_SETTINGS.minY,SUN_SHADOW_SETTINGS.maxY])
          for(const z of [testMap.bounds.minZ,testMap.bounds.maxZ]) {
            const p=transformPoint(layout.matrix,[x,y,z]);
            assert(p.every(v=>Math.abs(v)<=1.0001),'park caster bounds outside shadow frustum');
          }
    }
  }
  assert(strengths[0]<strengths[2]&&strengths[4]<strengths[2]&&strengths[5]===0,'sun altitude fade failed');
  assert(directions[1].shadowOffset[0]<0&&directions[3].shadowOffset[0]>0&&
    directions[0].length>directions[2].length&&directions[4].length>directions[2].length,'shadow direction/length failed');
  assert(gl.getError()===gl.NO_ERROR,'WebGL error in shadow checks');
  gl.deleteBuffer(buffer);gl.deleteProgram(program);
  return {passed:true,dark,lit,pcfPixels,pcfLevels:pcfLevels.size,contactVisibility,ambientDifference,waterDifference,strengths,directions,nightDraws};
};
