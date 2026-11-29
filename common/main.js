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
      snowEnabled: false,
      spotlightEnabled: false,
    };

    const renderer = createRenderer(gl);
    const map = initMap(renderer);
    const drone = initDrone(renderer);
    const snow = initSnow(renderer);
    const input = createInput(state, {
      onReset: () => {
        resetDrone(drone);
        resetCameraSmoothing();
      },
    });

    let lastMs = performance.now();
    let fps = 0;

    function frame(nowMs) {
      const dt = Math.min((nowMs - lastMs) / 1000, 0.1); // 탭 전환 후 큰 dt 방지
      lastMs = nowMs;
      fps = fps * 0.9 + (dt > 0 ? 1 / dt : 0) * 0.1;

      // 갱신
      updateDrone(drone, input.keys, dt, map.bounds);
      if (state.snowEnabled) updateSnow(snow, dt, drone.position);

      const camera = getCamera(state.cameraMode, drone, map.bounds, canvas.width / canvas.height, dt);
      const lighting = getLighting(state.isNight);
      const spotlight = getSpotlight(drone, state.spotlightEnabled);

      // 렌더링
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.enable(gl.DEPTH_TEST);
      gl.clearColor(...lighting.clearColor);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

      renderer.beginFrame(camera, lighting, spotlight);
      drawMap(renderer, map);
      drawDrone(renderer, drone);
      drawSpotlightBeam(renderer, drone, spotlight);
      if (state.snowEnabled) drawSnow(renderer, snow, camera.view, camera.projection);

      // HUD
      const p = drone.position.map((v) => v.toFixed(1)).join(', ');
      status.textContent =
        `FPS ${fps.toFixed(0)} | 시점: ${state.cameraMode} | ` +
        `${state.isNight ? '자정' : '정오'} | 눈: ${state.snowEnabled ? 'ON' : 'OFF'} | ` +
        `탐조등: ${state.spotlightEnabled ? 'ON' : 'OFF'} | 드론: (${p})`;

      requestAnimationFrame(frame);
    }

    requestAnimationFrame(frame);
  } catch (error) {
    console.error(error);
    status.textContent = error.message;
  }
})();
