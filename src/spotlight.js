'use strict';

// ============================================================================
// 드론 탐조등 데이터 (담당: B, shader 연동: C) — 개인 자유 기능 (B)
// 계약: getSpotlight(drone, enabled) → world position/direction, 각도, 강도
// shader 쪽 계산은 common/shaders.js 에 구현되어 있습니다.
// ============================================================================

function getSpotlight(drone, enabled) {
  const lamp = getDroneLampMatrix(drone);
  return {
    enabled: Boolean(enabled),
    // Visible lens center is at local y=-0.23 with radius 0.07.
    // Start the cone on its front surface, at local y=-0.30.
    position: transformPoint(lamp, [0, -0.30, 0]),
    direction: normalize(transformDirection(lamp, [0, -1, 0])),
    innerAngle: 20 * Math.PI / 180,
    outerAngle: 30 * Math.PI / 180,
    range: 35,
    color: [1.0, 0.95, 0.8],
  };
}

window.getSpotlight = getSpotlight;
