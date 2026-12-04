"""Real-time CDP/WebGL checks and 6 time-of-day x 3 view FPS/throughput.

Run: python tests/run_sun_shadow.py
Uses installed Edge and websocket-client; no dependency is added to the WebGL app.
Headless SwiftShader results measure this test machine, not hardware GPU FPS.
"""
import base64
import functools
import http.server
import json
import os
from pathlib import Path
import socket
import statistics
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request

import websocket

ROOT = Path(__file__).resolve().parents[1]
EDGE = Path(os.environ.get('PROGRAMFILES(X86)', r'C:\Program Files (x86)')) / 'Microsoft/Edge/Application/msedge.exe'

class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass

def instrument_page():
    page = (ROOT / 'index.html').read_text(encoding='utf-8')
    page = page.replace('<head>', '''<head><script>
    window.realRequestAnimationFrame=window.requestAnimationFrame.bind(window);
    window.pendingFrame=null;window.requestAnimationFrame=cb=>{pendingFrame=cb};
    window.testErrors=[];window.addEventListener('error',e=>testErrors.push(e.message));
    </script>''')
    page = page.replace('<script src="common/main.js"></script>', '''<script>
    const originalMap=initMap;window.initMap=(...a)=>(window.testMap=originalMap(...a));
    const originalDrone=initDrone;window.initDrone=(...a)=>(window.testDrone=originalDrone(...a));
    const originalSnow=initSnow;window.initSnow=(...a)=>(window.testSnow=originalSnow(...a));
    const originalIsland=initIsland;window.initIsland=(...a)=>(window.testIsland=originalIsland(...a));
    const originalSun=initSunShadow;window.initSunShadow=(...a)=>(window.testSun=originalSun(...a));
    const originalLight=getLightingAt;window.getLightingAt=(...a)=>(window.testLighting=originalLight(...a));
    const originalCamera=getCamera;window.getCamera=(...a)=>(window.testCamera=originalCamera(...a));
    let inSunPass=false;window.sunCasterDraws=0;
    const originalRenderer=createRenderer;window.createRenderer=(...a)=>{
      const renderer=originalRenderer(...a),depth=renderer.renderDepth,draw=renderer.drawMesh;
      const mesh=renderer.createMesh;renderer.createMesh=data=>{const result=mesh(data);result.testPositions=data.positions;result.testData=data;return result};
      renderer.renderDepth=(target,...rest)=>{
        inSunPass=target===window.testSun?.target;
        if(inSunPass)window.sunCasterDraws=0;
        try{return depth(target,...rest)}finally{inSunPass=false}
      };
      renderer.drawMesh=(...args)=>{if(inSunPass)sunCasterDraws++;return draw(...args)};
      return window.testRenderer=renderer;
    };
    </script><script src="common/main.js"></script>
    <script src="tests/sun-shadow-probe.js"></script><script src="tests/water-shadow-probe.js"></script><script src="tests/sun-contact-probe.js"></script><script src="tests/grounding-probe.js"></script><script src="tests/lotus-shadow-probe.js"></script><script>
    window.advanceFrame=()=>{
      const cb=pendingFrame;pendingFrame=null;if(!cb)throw Error('no pending app frame');
      cb(performance.now());testRenderer.gl.finish();
    };
    window.selectCase=(hour,mode)=>{
      const slider=document.getElementById('timeSlider');slider.value=hour;slider.dispatchEvent(new Event('input'));
      for(const type of ['keydown','keyup'])window.dispatchEvent(new KeyboardEvent(type,{code:'Digit'+mode}));
    };
    window.benchCase=async(hour,mode)=>{
      selectCase(hour,mode);advanceFrame();advanceFrame();
      const passes=testSun.passes,frameMs=[],presentedFrameMs=[];
      let lastFrame=performance.now();
      for(let i=0;i<8;i++){
        await new Promise(resolve=>realRequestAnimationFrame(resolve));
        const begin=performance.now();advanceFrame();
        const end=performance.now();frameMs.push(end-begin);
        presentedFrameMs.push(end-lastFrame);lastFrame=end;
      }
      const gl=testRenderer.gl,shadow=testLighting.sunShadow;
      if(gl.getError()||testErrors.length)throw Error('WebGL/JS error: '+testErrors.join(';'));
      if(hour===0&&testSun.passes!==passes)throw Error('night sun pass not disabled');
      return {hour,mode,frameMs,presentedFrameMs,shadowEnabled:!!shadow,strength:shadow?.strength||0,
        shadowPasses:testSun.passes-passes,casterDraws:shadow?sunCasterDraws:0,
        size:shadow?.size||0,depthTexturesIndependent:!shadow||shadow.texture!==spotlightDepthState.shadow?.texture};
    };
    </script>''')
    return page

def main():
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(QuietHandler, directory=str(ROOT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        debug_port = sock.getsockname()[1]
    page_path = ROOT / f'.sun-check-{os.getpid()}.html'
    page_path.write_text(instrument_page(), encoding='utf-8')
    profile = tempfile.TemporaryDirectory(prefix='cg-sun-shadow-', ignore_cleanup_errors=True)
    hardware='--hardware' in sys.argv
    gpu_flags=['--use-angle=d3d11'] if hardware else ['--disable-gpu','--enable-unsafe-swiftshader','--use-angle=swiftshader']
    process = subprocess.Popen([
        str(EDGE), '--headless=new', '--no-sandbox', '--disable-gpu-sandbox', '--in-process-gpu',
        *gpu_flags, '--no-first-run', '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows',
        '--disable-extensions', '--remote-allow-origins=*', f'--remote-debugging-port={debug_port}',
        f'--user-data-dir={profile.name}', f'http://127.0.0.1:{server.server_port}/{page_path.name}'
    ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)
    ws = None
    try:
        targets = []
        for _ in range(200):
            try:
                targets = json.load(urllib.request.urlopen(f'http://127.0.0.1:{debug_port}/json', timeout=1))
                if any(target['type'] == 'page' for target in targets):
                    break
            except OSError:
                pass
            time.sleep(0.1)
        target = next(t for t in targets if t['type'] == 'page')
        ws = websocket.create_connection(target['webSocketDebuggerUrl'], timeout=180)
        sequence = 0
        def call(method, params=None):
            nonlocal sequence
            sequence += 1
            ws.send(json.dumps({'id': sequence, 'method': method, 'params': params or {}}))
            while True:
                result = json.loads(ws.recv())
                if result.get('id') == sequence:
                    if 'error' in result:
                        raise RuntimeError(result['error'])
                    return result['result']
        def evaluate(expression):
            result = call('Runtime.evaluate', {'expression': expression, 'returnByValue': True, 'awaitPromise': True})
            if 'exceptionDetails' in result:
                raise RuntimeError(result['exceptionDetails'])
            return result['result'].get('value')
        call('Page.bringToFront')
        for _ in range(300):
            if evaluate('!!window.testMap?.dataLoaded'):
                break
            error = evaluate('window.testMap?.loadError?.message || window.testErrors?.join(";")')
            if error:
                raise RuntimeError(error)
            time.sleep(0.1)
        else:
            raise RuntimeError('Map initialization timed out')
        evaluate('advanceFrame()')
        if '--lotus-check' in sys.argv:
            result=evaluate('runLotusShadowChecks()')
            (ROOT / 'tests' / 'lotus-shadow-results.json').write_text(json.dumps(result,indent=2),encoding='utf-8')
            print(json.dumps(result),flush=True)
            call('Browser.close')
            return
        if '--snow-check' in sys.argv:
            result=evaluate('''(()=>{
              const r=testRenderer,gl=r.gl,s=testSnow;
              s.count=1;s.positions.set([0,8,0]);gl.bindBuffer(gl.ARRAY_BUFFER,s.positionBuffer);gl.bufferSubData(gl.ARRAY_BUFFER,0,s.positions);
              const view=lookAt([0,8,10],[0,8,0],[0,1,0]),projection=perspective(Math.PI/4,1,0.5,100);
              const sample=lights=>{
                gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,64,64);gl.clearColor(0,0,0,1);gl.depthMask(true);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
                drawSnow(r,s,view,projection,getLightingAt(0),lights);
                const p=new Uint8Array(64*64*4);gl.readPixels(0,0,64,64,gl.RGBA,gl.UNSIGNED_BYTE,p);
                return p.reduce((sum,v,i)=>sum+(i%4===3?0:v),0);
              };
              const base=sample({}),brightness=gl.getUniform(s.program,s.uniforms.uBrightness),point=Array.from(gl.getUniform(s.program,s.uniforms.uPoint));
              const lamp=sample({lampLights:{positions:new Float32Array([0,8,1]),count:1,color:[1,0.72,0.4],intensity:1,radius:3,range:10}});
              const bridge=sample({bridgeLights:{positions:new Float32Array([0,8,1,1]),count:1,color:[1,0.72,0.4],intensity:1,radius:3,range:10}});
              const spot={enabled:true,position:[0,10,0],direction:[0,-1,0],range:50,innerAngle:0.2,outerAngle:0.3,color:[1,0.72,0.4]};
              const inside=sample({spotlight:spot}),outside=sample({spotlight:{...spot,direction:[0,1,0]}}),off=sample({spotlight:{...spot,enabled:false}});
              if(!(base>0&&lamp>base&&bridge>base&&inside>base&&outside===base&&off===base))throw Error('Snow light response failed');
              if(Math.abs(brightness-0.495)>0.00001||point.some((v,i)=>Math.abs(v-[88,2,6.4][i])>0.00001))throw Error('Snow size/brightness settings');
              if(gl.getError())throw Error('Snow WebGL error');
              return {passed:true,base,lamp,bridge,spotInside:inside,spotOutside:outside,spotOff:off,brightness,point};
            })()''')
            print(json.dumps(result),flush=True)
            call('Browser.close')
            return
        if '--grounding-audit' in sys.argv:
            result=evaluate('runGroundingAudit()')
            name='grounding-before.json' if '--before' in sys.argv else 'grounding-after.json'
            (ROOT / 'tests' / name).write_text(json.dumps(result,indent=2),encoding='utf-8')
            print(json.dumps(result),flush=True)
            call('Browser.close')
            return
        if '--contact-diagnosis' in sys.argv:
            result=evaluate('runSunContactDiagnosis()')
            (ROOT / 'tests' / 'sun-contact-diagnosis.json').write_text(json.dumps(result,indent=2),encoding='utf-8')
            print(json.dumps(result),flush=True)
            call('Browser.close')
            return
        if '--water-scene' in sys.argv:
            for label,flags in [('baseline',{}),('shadow-off',{'shadowOff':True}),('displacement-off',{'displacementOff':True}),('normal-off',{'normalOff':True}),('detail-off',{'detailOff':True}),('lod-off',{'lodOff':True}),('bed-shadow-off',{'bedShadowOff':True}),('water-shadow-off',{'waterShadowOff':True})]:
                print(label,evaluate('drawWaterSceneCase('+json.dumps(flags)+')'),flush=True)
                shot=call('Page.captureScreenshot', {'format':'png'})
                (ROOT / ('.water-'+label+'.png')).write_bytes(base64.b64decode(shot['data']))
            call('Browser.close')
            return
        if '--water-diagnosis' in sys.argv:
            result=evaluate('runWaterShadowDiagnosis()')
            (ROOT / 'tests' / 'water-shadow-diagnosis.json').write_text(json.dumps(result,indent=2),encoding='utf-8')
            print(json.dumps(result),flush=True)
            call('Browser.close')
            return
        checks = evaluate('runSunShadowChecks()')
        print('CHECKS ' + json.dumps(checks), flush=True)
        renderer = evaluate('''(()=>{const gl=testRenderer.gl,e=gl.getExtension('WEBGL_debug_renderer_info');
          return {renderer:e?gl.getParameter(e.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER),
          canvas:[gl.drawingBufferWidth,gl.drawingBufferHeight],depthTexture:testRenderer.depthSupported}})()''')
        print('ENVIRONMENT '+json.dumps(renderer),flush=True)
        if '--probe-only' in sys.argv:
            call('Browser.close')
            return
        rows = []
        # Fixed time and initial drone position; L/F are off for the comparable FPS table.
        for hour in [6.5, 9, 12, 15, 17.5, 0]:
            for mode in [1, 2, 3]:
                row = evaluate(f'benchCase({hour},{mode})')
                row['fps'] = round(1000 / statistics.mean(row['presentedFrameMs']), 2)
                row['renderThroughput'] = round(1000 / statistics.mean(row['frameMs']), 2)
                rows.append(row)
                print(f"FPS hour={hour} view={mode}: {row['fps']} shadow={row['shadowEnabled']}", flush=True)
        day_draws = {r['casterDraws'] for r in rows if r['shadowEnabled']}
        if len(day_draws) != 1 or not all(r['depthTexturesIndependent'] for r in rows):
            raise RuntimeError('View-dependent shadow caster LOD or shared depth texture')
        # Concurrent spotlight, scene depth, snow and directional shadow.
        integration = evaluate('''(()=>{
          selectCase(12,2);
          for(const code of ['KeyL','KeyF'])for(const type of ['keydown','keyup'])window.dispatchEvent(new KeyboardEvent(type,{code}));
          advanceFrame();
          const gl=testRenderer.gl,enabled=testLighting.sunShadow;
          if(!enabled||!spotlightDepthState.shadow||enabled.texture===spotlightDepthState.shadow.texture)throw Error('independent maps');
          if(gl.getError()||testErrors.length)throw Error('integration GL/JS error');
          return {passed:true,sunSize:enabled.size,spotSize:spotlightDepthState.shadow.width,sceneWidth:spotlightDepthState.scene.width};
        })()''')
        evaluate('''selectCase(12,1);
          for(const code of ['KeyL','KeyF'])for(const type of ['keydown','keyup'])window.dispatchEvent(new KeyboardEvent(type,{code}));
          advanceFrame()''')
        shot = call('Page.captureScreenshot', {'format': 'png'})
        (ROOT / '.sun-noon.png').write_bytes(base64.b64decode(shot['data']))
        result = {'environment': renderer, 'measurement': 'Headless Edge; 2 warmup + 8 native requestAnimationFrame/gl.finish frames per case; L/F off. FPS includes frame scheduling. renderThroughput excludes idle time. Refer to renderer field for hardware/software backend.',
                  'checks': checks, 'integration': integration, 'results': rows}
        name='sun-shadow-hardware-results.json' if hardware else 'sun-shadow-results.json'
        (ROOT / 'tests' / name).write_text(json.dumps(result, indent=2), encoding='utf-8')
        print('PASSED ' + json.dumps(integration), flush=True)
        call('Browser.close')
    finally:
        if ws:
            ws.close()
        try:
            process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            process.terminate()
        server.shutdown()
        page_path.unlink(missing_ok=True)
        profile.cleanup()

if __name__ == '__main__':
    main()
