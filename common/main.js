'use strict';

// ============================================================================
// 초기화 및 프레임 루프 (담당: C) — HW2 common/app.js 의 animate 구조 기반
//
// 프레임 순서 (계획서 7장):
//   입력 처리 → dt 계산 → 드론 갱신 → 카메라·조명·탐조등 계산 → clear
//   → 맵·드론 렌더링 → 눈 렌더링(ON일 때) → HUD 갱신
// ============================================================================

(function startProject() {
  const canvas = document.getElementById('glCanvas');
  const status = document.getElementById('status');
  const gl = canvas.getContext('webgl');

  if (!gl) {
    status.textContent = '오류: 이 브라우저는 WebGL을 지원하지 않습니다.';
    return;
  }

  try {
    // AppState: 토글 상태는 input.js 가 변경합니다.
    const state = {
      cameraMode: 'overview',
      isNight: false,
      timeOfDay: 12,          // 0~24시. 조명은 이 값으로 계산합니다 (lighting.js)
      timePlaying: false,     // ▶ 버튼: 시간이 저절로 흐르는지
      snowEnabled: false,
      spotlightEnabled: false,
    };

    // ---- 정오/자정 전환 + 시각 슬라이더 (C 자유 기능) ----
    // N 키는 input.js 가 state.isNight 만 뒤집습니다. 여기서 그 변화를 감지해
    // 시각을 0시(자정) 또는 12시(정오)로 즉시 옮깁니다.
    // 슬라이더는 임의 시각을 고르는 보조 기능이며, 고른 시각이 밤인지에 따라
    // isNight 를 맞춰 두어 다음 N 키가 반대쪽(정오↔자정)으로 가게 합니다.
    // ▶ 버튼은 시간이 저절로 흐르게 합니다 (하루 = DAY_LENGTH_SECONDS 초).
    const timeSlider = document.getElementById('timeSlider');
    const timeValue = document.getElementById('timeValue');
    const timePlay = document.getElementById('timePlay');
    const DAY_LENGTH_SECONDS = 48;   // 하루 24시간을 48초에 → 1초에 0.5시간
    let lastIsNight = state.isNight;

    function syncTimeUI() {
      timeSlider.value = String(state.timeOfDay);
      timeValue.textContent = `${formatHours(state.timeOfDay)} ${getTimeLabel(state.timeOfDay)}`;
      timePlay.textContent = state.timePlaying ? '❚❚' : '▶';
      timePlay.title = state.timePlaying ? '시간 흐름 멈춤' : '시간 흐름 재생';
    }

    // 시각을 바꾸고, 그 시각이 밤인지에 맞춰 isNight 도 갱신합니다.
    // (lastIsNight 도 같이 맞춰서 N 키 처리로 오인하지 않게 함)
    function setTimeOfDay(hours) {
      state.timeOfDay = ((hours % 24) + 24) % 24;
      state.isNight = isNightAt(state.timeOfDay);
      lastIsNight = state.isNight;
      syncTimeUI();
    }

    timeSlider.addEventListener('input', () => {
      state.timePlaying = false;     // 직접 고르면 자동 흐름은 멈춤
      setTimeOfDay(Number(timeSlider.value));
    });
    // 슬라이더를 놓으면 포커스를 돌려줍니다. (포커스가 남으면 키 입력이 슬라이더로 감)
    timeSlider.addEventListener('change', () => timeSlider.blur());
    timeSlider.addEventListener('pointerup', () => timeSlider.blur());

    timePlay.addEventListener('click', () => {
      state.timePlaying = !state.timePlaying;
      syncTimeUI();
      timePlay.blur();   // 포커스가 남으면 Space(상승 키)가 버튼을 다시 누름
    });
    syncTimeUI();

    const renderer = createRenderer(gl);
    const map = initMap(renderer);
    const island = initIsland(renderer);   // 맵 아래 두께 (C)
    const sunShadow = initSunShadow();
    const drone = initDrone(renderer);
    const snow = initSnow(renderer, map.bounds);
    const input = createInput(state, {
      onReset: () => {
        resetDrone(drone);
        resetCameraSmoothing();
        resetCameraZoom();
      },
    });

    let islandInside = null;         // (x, z) => 섬 안쪽인지 (island.js createIslandMask)
    let islandInsideSource = null;
    let lastMs = performance.now();
    let waterTime = 0;
    let fps = 0;

    function frame(nowMs) {
      const dt = Math.min((nowMs - lastMs) / 1000, 0.1); // 탭 전환 후 큰 dt 방지
      lastMs = nowMs;
      waterTime += dt;
      fps = fps * 0.9 + (dt > 0 ? 1 / dt : 0) * 0.1;

      // N 키 처리: isNight 가 바뀌었으면 정오/자정으로 즉시 이동 (자동 흐름은 멈춤)
      if (state.isNight !== lastIsNight) {
        state.timePlaying = false;
        state.timeOfDay = state.isNight ? 0 : 12;
        lastIsNight = state.isNight;
        syncTimeUI();
      } else if (state.timePlaying) {
        // 자동 흐름: 프레임 시간 dt 에 비례해 시각을 앞으로 진행
        setTimeOfDay(state.timeOfDay + dt * 24 / DAY_LENGTH_SECONDS);
      }

      // 갱신
      updateDrone(drone,input.keys,dt,map.bounds,state.cameraMode);
      // 눈은 섬 안쪽에서만 내림 (C): 지도가 로드되어 섬 외곽선이 생기면 안쪽 판정 격자를 한 번 만듦
      if (map.islandOutline && islandInsideSource !== map.islandOutline) {
        islandInside = createIslandMask(map.islandOutline);
        islandInsideSource = map.islandOutline;
      }
      if (state.snowEnabled) updateSnow(snow, dt, map.bounds, islandInside);
      updateCameraZoom(input.keys, state.cameraMode, dt);   // + / - 키 줌 (C)

      const camera = getCamera(state.cameraMode, drone, map.bounds, canvas.width / canvas.height, dt,
        map.islandOutline);   // 전체 시점은 섬 외곽선에 맞춰 구도를 잡음 (로딩 전에는 맵 범위 사용)
      const lighting = getLightingAt(state.timeOfDay);
      const spotlight = getSpotlight(drone, state.spotlightEnabled);
      const lampLights = getLampLights(map.lamps, lighting);   // 가로등 점광원 (C)

      // 렌더링
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.enable(gl.DEPTH_TEST);
      gl.clearColor(...lighting.clearColor);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

      renderer.drawSky(camera, lighting);   // 하늘 그라데이션·해·달·별, 지평선 아래 옅은 하늘 (C)

      // 지도 데이터(JSON)는 fetch 로 비동기 로딩되고, 도착 후 섬·물·건물 메시를 만드는 데 시간이 걸립니다.
      // 그 전에는 map.js 의 직사각형 임시 지면밖에 없어 F5 직후 네모난 땅이 잠깐 보였으므로,
      // 로딩이 끝날 때까지(map.dataLoaded) 하늘만 그리고 HUD 에 안내를 띄웁니다. (C)
      if (!map.dataLoaded) {
        status.textContent = map.loadError
          ? `지도 데이터를 불러오지 못했습니다: ${map.loadError.message}`
          : '지도 불러오는 중…';
        requestAnimationFrame(frame);
        return;
      }

      // 전체 공원/같은 불투명 메시로 태양 그림자를 그림: 시점·빛 판 LOD와 무관합니다.
      // 1인칭에서 몸체가 화면에 안 보여도 실제 드론은 태양광을 가립니다.
      sunShadow.sceneBounds ||= getSunShadowSceneBounds(map);
      renderSunShadow(renderer,sunShadow,lighting,sunShadow.sceneBounds,()=>{
        drawMap(renderer,map);
        drawIsland(renderer,island,map);
        if(map.shoreline)renderer.drawMesh(map.shoreline.slopeMesh,identity());
        drawLotus(renderer,map.lotus,waterTime);
        drawDrone(renderer,drone);
      });

      // 탐조등이 켜져 있으면 먼저 깊이 패스 두 개를 그립니다 (B·C, src/spotlight.js)
      //   Shadow Map : 탐조등 시점의 불투명 물체 (드론 자신은 제외)
      //   Scene Depth: 카메라 시점의 불투명 물체 (빛기둥이 물체 깊이까지만 산란광을 더함)
      renderSpotlightDepth(renderer, spotlight, camera,
        () => {
          drawMap(renderer,map);drawIsland(renderer,island,map);
          drawLotus(renderer,map.lotus,waterTime);
        },
        () => {
          drawMap(renderer, map);
          drawIsland(renderer, island, map);
          drawLotus(renderer,map.lotus,waterTime);
          if (state.cameraMode !== 'firstPerson') drawDrone(renderer, drone);
        });

      // 다리 등갓·발밑 조명 중 카메라에서 가까운 것을 실제 점광원으로 (C, bridge.js)
      const bridgeLights = getBridgeLights(getBridgeLightGroups(map), lighting, camera);
      renderer.beginFrame(camera, lighting, spotlight, lampLights, bridgeLights);
      drawMap(renderer, map);
      drawIsland(renderer, island, map);   // 떠 있는 섬 몸체 (C)
      // 1인칭 시점에서는 카메라가 드론 코 앞에 있어 몸체·로터가 화면을 가리므로 드론을 그리지 않음 (C)
      if (state.cameraMode !== 'firstPerson') drawDrone(renderer, drone);
      drawShoreline(renderer, map, camera, lighting);
      drawWater(renderer, map, camera, lighting, spotlight, waterTime, state.cameraMode);
      drawLotus(renderer, map.lotus, waterTime);
      // 다리·정자 섬 난간 등갓의 빛(상판·수면 빛, 빛 번짐). 수면에 가려지지 않게 물 다음에 그림 (C)
      drawBridgeLights(renderer, [map.bridge, ...(map.pavilions || []).map((item) => item.rails)]);
      drawLampBeams(renderer, map.lamps, lighting.lampEmissive, lampLights.color);   // 가로등 빛 기둥 (C)
      drawSpotlightBeam(renderer, drone, spotlight, camera);   // 탐조등 빛기둥 (Volumetric, B·C)
      // 눈: 카메라 주변 층과 가로등·다리 등 빛을 받기 위해 카메라 위치와 점광원을 넘김 (C)
      if (state.snowEnabled) {
        drawSnow(renderer, snow, camera.view, camera.projection, lighting, { eye: camera.eye, lampLights, bridgeLights, spotlight });
      }

      // HUD
      const p = drone.position.map((v) => v.toFixed(1)).join(', ');
      status.textContent =
        `FPS ${fps.toFixed(0)} | 시점: ${state.cameraMode} (줌 x${getCameraZoom(state.cameraMode).toFixed(1)}) | ` +
        `${formatHours(state.timeOfDay)} ${getTimeLabel(state.timeOfDay)} | 눈: ${state.snowEnabled ? 'ON' : 'OFF'} | ` +
        `탐조등: ${state.spotlightEnabled ? 'ON' : 'OFF'} | 드론: (${p})`;

      requestAnimationFrame(frame);
    }

    requestAnimationFrame(frame);
  } catch (error) {
    console.error(error);
    status.textContent = error.message;
  }
})();
