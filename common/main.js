'use strict';

// ============================================================================
// 초기화 및 프레임 루프 (담당: C)
// HW2 common/app.js 의 animate 구조를 바탕으로 작성
//
// 한 프레임 순서:
//   입력 → dt 계산 → 드론 갱신 → 카메라·조명·탐조등 계산 → clear
//   → 맵·드론 그리기 → 눈(ON일 때) → HUD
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
    // 앱 상태. 토글 값은 input.js 에서 바꾼다
    const state = {
      cameraMode: 'overview',
      isNight: false,
      timeOfDay: 12,          // 현재 시각 (0~24)
      timePlaying: false,     // ▶ 버튼으로 시간이 흐르는 중인지
      snowEnabled: false,
      spotlightEnabled: false,
    };

    // 정오/자정 전환 + 시각 슬라이더 (개인 자유 기능)
    // - N 키: input.js 는 isNight 만 뒤집고, 프레임 루프에서 그 변화를 보고 0시/12시로 바로 이동
    // - 슬라이더: 원하는 시각 선택. isNight 도 같이 맞춰서 다음 N 키가 반대쪽으로 가게 함
    // - ▶ 버튼: 시간 자동 진행 (하루 = DAY_LENGTH_SECONDS 초)
    const timeSlider = document.getElementById('timeSlider');
    const timeValue = document.getElementById('timeValue');
    const timePlay = document.getElementById('timePlay');
    const DAY_LENGTH_SECONDS = 48;   // 하루 48초 (1초 = 0.5시간)
    let lastIsNight = state.isNight;

    function syncTimeUI() {
      timeSlider.value = String(state.timeOfDay);
      timeValue.textContent = `${formatHours(state.timeOfDay)} ${getTimeLabel(state.timeOfDay)}`;
      timePlay.textContent = state.timePlaying ? '❚❚' : '▶';
      timePlay.title = state.timePlaying ? '시간 흐름 멈춤' : '시간 흐름 재생';
    }

    // 시각 변경 + isNight 갱신
    // lastIsNight 도 같이 바꿔야 N 키 입력으로 착각하지 않음
    function setTimeOfDay(hours) {
      state.timeOfDay = ((hours % 24) + 24) % 24;
      state.isNight = isNightAt(state.timeOfDay);
      lastIsNight = state.isNight;
      syncTimeUI();
    }

    timeSlider.addEventListener('input', () => {
      state.timePlaying = false;     // 직접 고르면 자동 진행 멈춤
      setTimeOfDay(Number(timeSlider.value));
    });
    // 조작이 끝나면 포커스 해제 (안 하면 키 입력이 슬라이더로 들어감)
    timeSlider.addEventListener('change', () => timeSlider.blur());
    timeSlider.addEventListener('pointerup', () => timeSlider.blur());

    timePlay.addEventListener('click', () => {
      state.timePlaying = !state.timePlaying;
      syncTimeUI();
      timePlay.blur();   // 포커스가 남아 있으면 Space(상승)가 버튼을 또 누름
    });
    syncTimeUI();

    const renderer = createRenderer(gl);
    const map = initMap(renderer);
    const island = initIsland(renderer);   // 맵 아래 섬 몸체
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

    let islandInside = null;         // (x, z) => 섬 안쪽 여부
    let islandInsideSource = null;
    let lastMs = performance.now();
    let waterTime = 0;
    let fps = 0;

    function frame(nowMs) {
      const dt = Math.min((nowMs - lastMs) / 1000, 0.1); // 탭 전환 후 큰 dt 방지
      lastMs = nowMs;
      waterTime += dt;
      fps = fps * 0.9 + (dt > 0 ? 1 / dt : 0) * 0.1;

      // N 키: isNight 가 바뀌면 정오/자정으로 바로 이동
      if (state.isNight !== lastIsNight) {
        state.timePlaying = false;
        state.timeOfDay = state.isNight ? 0 : 12;
        lastIsNight = state.isNight;
        syncTimeUI();
      } else if (state.timePlaying) {
        // 자동 진행: dt 만큼 시각을 앞으로
        setTimeOfDay(state.timeOfDay + dt * 24 / DAY_LENGTH_SECONDS);
      }

      // 갱신
      updateDrone(drone,input.keys,dt,map.bounds,state.cameraMode);
      // 눈은 섬 안쪽에만 내림. 섬 외곽선이 생기면 안쪽 판정 격자를 한 번 만든다
      if (map.islandOutline && islandInsideSource !== map.islandOutline) {
        islandInside = createIslandMask(map.islandOutline);
        islandInsideSource = map.islandOutline;
      }
      if (state.snowEnabled) updateSnow(snow, dt, map.bounds, islandInside);
      updateCameraZoom(input.keys, state.cameraMode, dt);   // + / - 키 줌

      const camera = getCamera(state.cameraMode, drone, map.bounds, canvas.width / canvas.height, dt,
        map.islandOutline);   // 전체 시점 구도는 섬 외곽선 기준
      const lighting = getLightingAt(state.timeOfDay);
      const spotlight = getSpotlight(drone, state.spotlightEnabled);
      const lampLights = getLampLights(map.lamps, lighting);   // 가로등 점광원

      // 렌더링
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.enable(gl.DEPTH_TEST);
      gl.clearColor(...lighting.clearColor);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

      renderer.drawSky(camera, lighting);   // 하늘 그라데이션, 해·달·별

      // 지도 데이터 로딩이 끝나기 전에는 하늘만 그림 (임시 사각형 지면이 보이지 않게)
      if (!map.dataLoaded) {
        status.textContent = map.loadError
          ? `지도 데이터를 불러오지 못했습니다: ${map.loadError.message}`
          : '지도 불러오는 중…';
        requestAnimationFrame(frame);
        return;
      }

      // 태양 그림자 맵: 시점과 상관없이 공원 전체의 불투명 메시를 그림
      // 1인칭에서 드론이 화면에 안 보여도 그림자는 생기도록 드론도 포함
      sunShadow.sceneBounds ||= getSunShadowSceneBounds(map);
      renderSunShadow(renderer,sunShadow,lighting,sunShadow.sceneBounds,()=>{
        drawMap(renderer,map);
        drawIsland(renderer,island,map);
        if(map.shoreline)renderer.drawMesh(map.shoreline.slopeMesh,identity());
        drawLotus(renderer,map.lotus,waterTime);
        drawDrone(renderer,drone);
      });

      // 탐조등이 켜져 있으면 깊이 패스 두 개를 먼저 그림 (spotlight.js)
      //   Shadow Map : 탐조등 시점의 불투명 물체 (드론 자신은 제외)
      //   Scene Depth: 카메라 시점의 불투명 물체 (빛기둥이 물체 앞에서 끊기게)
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

      // 다리 등 중 카메라에서 가까운 것만 점광원으로 사용
      const bridgeLights = getBridgeLights(getBridgeLightGroups(map), lighting, camera);
      renderer.beginFrame(camera, lighting, spotlight, lampLights, bridgeLights);
      drawMap(renderer, map);
      drawIsland(renderer, island, map);
      // 1인칭에서는 드론 몸체가 화면을 가려서 그리지 않음
      if (state.cameraMode !== 'firstPerson') drawDrone(renderer, drone);
      drawShoreline(renderer, map, camera, lighting);
      drawWater(renderer, map, camera, lighting, spotlight, waterTime, state.cameraMode);
      drawLotus(renderer, map.lotus, waterTime);
      // 난간 등갓 빛. 수면에 가려지지 않게 물 다음에 그림
      drawBridgeLights(renderer, [map.bridge, ...(map.pavilions || []).map((item) => item.rails)]);
      drawLampBeams(renderer, map.lamps, lighting.lampEmissive, lampLights.color);   // 가로등 빛 기둥
      drawSpotlightBeam(renderer, drone, spotlight, camera);   // 탐조등 빛기둥 (Volumetric)
      // 눈: 카메라 주변 눈과 등 빛 계산에 카메라 위치·점광원이 필요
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
