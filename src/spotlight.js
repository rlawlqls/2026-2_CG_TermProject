'use strict';

// ============================================================================
// 드론 탐조등 데이터 (담당: B, shader 연동: C) — 개인 자유 기능 (B)
// 계약: getSpotlight(drone, enabled) → world position/direction, 각도, 강도
// shader 쪽 계산은 common/shaders.js 의 TODO(B, C) 부분에 작성합니다.
// ============================================================================

function getSpotlight(drone, enabled) {
  // TODO(B): 드론 Root Model Matrix 로 광원 위치(transformPoint)와
  //          방향(transformDirection)을 world 좌표로 변환
  //   const root = getDroneRootMatrix(drone);
  //   position = transformPoint(root, [0, -0.4, -0.8]);
  //   direction = normalize(transformDirection(root, [0, -0.6, -1]));
  return {
    enabled: false && enabled, // 구현 후 enabled 로 변경
    position: [0, 0, 0],
    direction: [0, -1, 0],
    innerAngle: 20 * Math.PI / 180,
    outerAngle: 30 * Math.PI / 180,
    range: 35,
    color: [1.0, 0.95, 0.8],
  };
}

window.getSpotlight = getSpotlight;
