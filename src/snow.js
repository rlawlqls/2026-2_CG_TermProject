'use strict';

// ============================================================================
// 눈 내림 효과 (담당: A) — 개인 자유 기능 (A)
// 계약: initSnow(renderer) → snow
//       updateSnow(snow, dt, eye)
//       drawSnow(renderer, snow, view, projection)
//
// 구현 방향 (계획서 5.6):
//   - 카메라 주변 제한된 공간에 입자 300~800개
//   - 매 프레임 아래로 이동, 바닥에 닿으면 위쪽에서 재생성
//   - GL_POINTS + 별도의 간단한 shader (renderer.createProgram 사용)
//   - 하나의 동적 Buffer (gl.DYNAMIC_DRAW + bufferSubData)
//   - drawSnow 후에는 renderer.beginFrame 이 다음 프레임에 기본 program 을 다시 설정합니다.
// ============================================================================

function initSnow(renderer) {
  // TODO(A): 입자 위치 배열, 동적 Buffer, point shader 생성
  return { count: 0 };
}

function updateSnow(snow, dt, eye) {
  // TODO(A): 입자 낙하 및 재배치
}

function drawSnow(renderer, snow, view, projection) {
  // TODO(A): gl.useProgram(snowProgram) → gl.drawArrays(gl.POINTS, 0, snow.count)
}

window.initSnow = initSnow;
window.updateSnow = updateSnow;
window.drawSnow = drawSnow;
