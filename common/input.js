'use strict';

// ============================================================================
// 키보드 입력 (담당: B)
// 입력 이벤트 등록은 이 파일 한 곳에서만 수행합니다.
//   - 이동 키: keydown/keyup 상태를 keys(Set)에 저장 → 프레임마다 dt와 함께 처리
//   - 토글 키: event.repeat 무시, 누를 때 한 번만 state 변경
// 키 이름은 event.code 사용 (한/영 상태와 무관): 'KeyW', 'Space', 'ShiftLeft', 'Digit1' ...
// ============================================================================

function createInput(state, callbacks = {}) {
  const keys = new Set();

  // 브라우저 기본 동작(스크롤 등)을 막을 키
  const preventKeys = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

  window.addEventListener('keydown', (event) => {
    if (preventKeys.has(event.code)) event.preventDefault();
    keys.add(event.code);

    if (event.repeat) return;

    switch (event.code) {
      case 'Digit1': state.cameraMode = 'overview'; break;
      case 'Digit2': state.cameraMode = 'follow'; break;
      case 'Digit3': state.cameraMode = 'firstPerson'; break;
      case 'KeyN': state.isNight = !state.isNight; break;
      case 'KeyF': state.snowEnabled = !state.snowEnabled; break;
      case 'KeyL': state.spotlightEnabled = !state.spotlightEnabled; break;
      case 'KeyR': if (callbacks.onReset) callbacks.onReset(); break;
      default: break;
    }
  });

  window.addEventListener('keyup', (event) => {
    keys.delete(event.code);
  });

  // 창이 포커스를 잃으면 눌린 키가 남지 않도록 초기화
  window.addEventListener('blur', () => keys.clear());

  return { keys };
}

window.createInput = createInput;
