'use strict';

// ============================================================================
// 조명 및 낮·밤 (담당: C) — 정오/자정 전환은 개인 자유 기능 (C)
// 계약: getLighting(isNight) → { direction, color, ambient, diffuse, specular, clearColor }
//   direction: 표면 → 태양 방향 (world)
// ============================================================================

const DAY_LIGHTING = {
  direction: [0.4, 1.0, 0.3],
  color: [1.0, 1.0, 1.0],
  ambient: 0.35,
  diffuse: 1.0,
  specular: 0.7,
  clearColor: [0.53, 0.78, 0.95, 1.0], // 하늘색
};

function getLighting(isNight) {
  if (isNight) {
    // TODO(C): 자정 값 (계획서 5.5 표: Ambient 0.12, Diffuse 0, Specular 0, 어두운 남색 배경)
    //          가로등 발광(Emissive) 연동
  }
  return DAY_LIGHTING;
}

window.getLighting = getLighting;
