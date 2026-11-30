'use strict';

// ============================================================================
// 조명 및 낮·밤 (담당: C) — 정오/자정 전환은 개인 자유 기능 (C)
//
// 계약:
//   getLightingAt(hours) → {
//     direction, color, ambient, diffuse, specular,   // Phong 주광원 (해 또는 달)
//     skyAmbient, groundAmbient,                       // 반구 Ambient 색
//     clearColor, lampEmissive, sunHeight,
//     sky: { zenith, horizon, glow, glowStrength, sunDirection, sunColor, starAlpha },
//   }
//   getLighting(isNight) → getLightingAt(isNight ? 0 : 12)   (기존 계약 유지)
//   isNightAt(hours)     → 해가 지평선 아래면 true
//   getTimeLabel(hours)  → '정오', '노을' 같은 시간대 이름
//   getLampLights(map.lamps, lighting) → 가로등 점광원 목록 (renderer.beginFrame 에 전달)
//
//   direction: 표면 → 광원 방향 (world, X=동, Y=위, Z=남)
//   lampEmissive: 0(꺼짐) ~ 1(완전 발광). 가로등 emissive 에 곱해서 사용
//
// 메인 기능은 N 키 정오(12시)/자정(0시) 즉시 전환입니다 (보간 없이 다음 프레임에 바로 바뀜).
// 확장 기능으로 화면의 시각 슬라이더로 임의 시각을 고르거나,
// ▶ 버튼으로 시간이 저절로 흐르게 해서 일출·노을 변화를 볼 수 있습니다 (main.js).
//
// 자연스러운 변화를 위해 색만 바꾸지 않고 아래 네 가지를 함께 바꿉니다.
//   1) 하늘 그라데이션: 머리 위(zenith)와 지평선(horizon) 색을 따로 둠
//   2) 해·달 원반과 해 주변 빛 번짐(glow): 해가 실제로 하늘을 가로질러 이동
//   3) 반구 Ambient: 위를 향한 면은 하늘빛, 아래를 향한 면은 땅에서 반사된 빛을 받음
//   4) 달빛: 밤에는 해 대신 달이 약한 주광원이 됨
// ============================================================================

// ---- 1. 시각별 기준값 (키프레임) ---------------------------------------------
// 몇 개 시각에서만 값을 정하고, 그 사이 시각은 아래 interpolateKeyframes 로 섞습니다.
// 0시와 12시의 ambient/diffuse/specular 는 계획서 5.5 표의 값과 같습니다.
//   zenith: 머리 위 하늘색, horizon: 지평선 하늘색
//   glow: 해 주변 빛 번짐 색, glowStrength: 해 쪽 하늘이 glow 색으로 물드는 정도(0~1)
//   light: 주광원 색, ambient/diffuse/specular: 세기 (diffuse/specular 는 태양광)
//   skyAmbient: 위를 향한 면이 받는 하늘빛 색, groundAmbient: 아래를 향한 면이 받는 땅 반사광 색
const NIGHT_KEY = {
  zenith: [0.01, 0.02, 0.07],   // 어두운 남색
  horizon: [0.04, 0.07, 0.16],
  glow: [0.0, 0.0, 0.0], glowStrength: 0.0,
  light: [0.6, 0.7, 1.0],       // 푸른 달빛 느낌
  skyAmbient: [0.35, 0.45, 0.75], groundAmbient: [0.1, 0.12, 0.18], // 감마 보정 후 밤이 너무 밝지 않게
  ambient: 0.12, diffuse: 0.0, specular: 0.0,
};
const NOON_KEY = {
  zenith: [0.25, 0.52, 0.92],   // 하늘색 (머리 위는 더 진함)
  horizon: [0.68, 0.84, 0.97],
  glow: [1.0, 1.0, 0.95], glowStrength: 0.25, // 해 주변이 하얗게 밝음
  light: [1.0, 1.0, 1.0],
  skyAmbient: [0.9, 0.95, 1.0], groundAmbient: [0.5, 0.47, 0.38], // 잔디·흙 반사
  ambient: 0.35, diffuse: 1.0, specular: 0.7,
};
const MORNING_KEY = {           // 오전·오후: 정오보다 약간 따뜻하고 약한 빛
  zenith: [0.28, 0.52, 0.88],
  horizon: [0.72, 0.83, 0.94],
  glow: [1.0, 0.9, 0.75], glowStrength: 0.3,
  light: [1.0, 0.95, 0.86],
  skyAmbient: [0.92, 0.94, 1.0], groundAmbient: [0.5, 0.45, 0.36],
  ambient: 0.3, diffuse: 0.9, specular: 0.55,
};
// 일출·노을: 지평선 주황, 머리 위는 아직 파랑.
// 해가 낮으면 수평한 지면의 dot(N, L)이 0.1 정도로 작아 Diffuse가 거의 0이 됩니다.
// 그래서 하늘에서 오는 빛(Ambient)을 정오에 가깝게 두어 지면이 너무 어두워지지 않게 합니다.
const GOLDEN_KEY = {
  zenith: [0.3, 0.42, 0.72],
  horizon: [0.98, 0.62, 0.4],
  glow: [1.0, 0.42, 0.12], glowStrength: 0.75, // 해 쪽 지평선이 진한 주황
  light: [1.0, 0.8, 0.62],
  skyAmbient: [0.88, 0.8, 0.88], groundAmbient: [0.55, 0.4, 0.3], // 위는 보랏빛, 아래는 붉은 반사
  ambient: 0.5, diffuse: 0.75, specular: 0.4,
};
const TWILIGHT_KEY = {          // 새벽·저녁 어스름: 해는 졌지만 지평선이 보랏빛
  zenith: [0.08, 0.09, 0.25],
  horizon: [0.42, 0.28, 0.42],
  glow: [0.78, 0.32, 0.26], glowStrength: 0.5,
  light: [0.72, 0.66, 0.92],
  skyAmbient: [0.7, 0.64, 0.92], groundAmbient: [0.28, 0.24, 0.34],
  ambient: 0.28, diffuse: 0.0, specular: 0.0,
};

const TIME_KEYFRAMES = [
  { hour: 0, ...NIGHT_KEY },       // 자정
  { hour: 4.5, ...NIGHT_KEY },
  { hour: 5.5, ...TWILIGHT_KEY },  // 새벽
  { hour: 6.5, ...GOLDEN_KEY },    // 일출
  { hour: 8.5, ...MORNING_KEY },
  { hour: 12, ...NOON_KEY },       // 정오
  { hour: 15.5, ...MORNING_KEY },
  { hour: 17.5, ...GOLDEN_KEY },   // 노을
  { hour: 18.5, ...TWILIGHT_KEY }, // 저녁
  { hour: 19.5, ...NIGHT_KEY },
  { hour: 24, ...NIGHT_KEY },      // 다음 날 자정 (0시와 같음)
];
const KEY_VECTORS = ['zenith', 'horizon', 'glow', 'light', 'skyAmbient', 'groundAmbient'];
const KEY_SCALARS = ['ambient', 'diffuse', 'specular', 'glowStrength'];

// 태양이 지나는 길이 수직에서 남쪽(+Z)으로 기운 각도.
// 덕진공원(전주) 위도 약 36°를 사용합니다. 계절 변화는 무시합니다.
const SUN_PATH_TILT = 36 * Math.PI / 180;

// 달빛: 태양광과 별도의 약한 주광원. (자정의 태양광 Diffuse/Specular 는 계획서대로 0)
// 밤 장면이 완전히 평평해 보이지 않도록 물체 윗면만 살짝 밝힙니다. 0으로 두면 끌 수 있습니다.
const MOON_DIFFUSE = 0.08;
const MOON_SPECULAR = 0.03;

// 해 원반 색: 지평선 근처에서는 붉은 주황, 높이 뜨면 흰색에 가까움
const SUN_COLOR_LOW = [1.0, 0.5, 0.2];
const SUN_COLOR_HIGH = [1.0, 0.97, 0.88];

// ---- 2. 보간 도우미 -----------------------------------------------------------
function lerp(a, b, s) {
  return a + (b - a) * s;
}

function lerpVec(a, b, s) {
  return a.map((value, i) => lerp(value, b[i], s));
}

// GLSL smoothstep 과 같은 식. edge0~edge1 사이를 0~1로 부드럽게 바꿉니다.
// edge0 > edge1 이면 반대 방향(1→0)으로 바뀝니다.
function smoothstepJS(edge0, edge1, x) {
  const t = Math.min(Math.max((x - edge0) / (edge1 - edge0), 0), 1);
  return t * t * (3 - 2 * t);
}

// 0~24 범위로 맞춥니다. (예: 25시 → 1시, -1시 → 23시)
function wrapHours(hours) {
  return ((hours % 24) + 24) % 24;
}

// 시각 h가 들어 있는 두 키프레임 k0, k1을 찾아 섞습니다.
//   s = (h - k0.hour) / (k1.hour - k0.hour)   … 0이면 k0, 1이면 k1
//   값 = k0 + (k1 - k0) × smoothstep(s)        … 키프레임 근처에서 변화가 부드러움
function interpolateKeyframes(hours) {
  const h = wrapHours(hours);
  for (let i = 0; i < TIME_KEYFRAMES.length - 1; i++) {
    const k0 = TIME_KEYFRAMES[i];
    const k1 = TIME_KEYFRAMES[i + 1];
    if (h >= k0.hour && h <= k1.hour) {
      const linear = (h - k0.hour) / (k1.hour - k0.hour);
      const s = linear * linear * (3 - 2 * linear);
      const result = {};
      KEY_VECTORS.forEach((name) => { result[name] = lerpVec(k0[name], k1[name], s); });
      KEY_SCALARS.forEach((name) => { result[name] = lerp(k0[name], k1[name], s); });
      return result;
    }
  }
  return { ...NOON_KEY }; // 도달하지 않음 (h는 항상 0~24)
}

// ---- 3. 해·달 방향 --------------------------------------------------------------
// 하루 24시간을 태양의 회전 각도로 바꿉니다.
//   θ = (h - 6) / 12 × π
//   6시 → θ=0 (동쪽 지평선), 12시 → θ=π/2 (가장 높음), 18시 → θ=π (서쪽 지평선)
// 태양은 남쪽으로 기운 원을 따라 돕니다.
//   direction = [cos θ, sin θ·cos(tilt), sin θ·sin(tilt)]
// direction.y(=sunHeight)가 음수면 해가 지평선 아래에 있다는 뜻입니다.
// 달은 항상 해의 정반대(-direction)에 있다고 단순화합니다.
function getSunDirection(hours) {
  const theta = (wrapHours(hours) - 6) / 12 * Math.PI;
  return [
    Math.cos(theta),
    Math.sin(theta) * Math.cos(SUN_PATH_TILT),
    Math.sin(theta) * Math.sin(SUN_PATH_TILT),
  ];
}

// ---- 4. 공개 함수 -------------------------------------------------------------
function getLightingAt(hours) {
  const key = interpolateKeyframes(hours);
  const sunDirection = getSunDirection(hours);
  const moonDirection = sunDirection.map((v) => -v);
  const sunHeight = sunDirection[1];

  // 해/달이 지평선 위 0~0.1 높이에서 직사광이 서서히 켜집니다.
  // 두 값이 지평선(높이 0)에서 동시에 0이 되므로, 주광원을 해→달로 바꿔도 화면이 튀지 않습니다.
  const sunFade = smoothstepJS(0.0, 0.1, sunHeight);
  const moonFade = smoothstepJS(0.0, 0.1, -sunHeight);
  const sunIsMain = sunHeight >= 0;

  // 가로등: 해가 지평선(높이 0.1)보다 낮아지면 켜지기 시작해 해가 지면 완전히 켜집니다.
  const lampEmissive = 1 - smoothstepJS(-0.05, 0.1, sunHeight);

  // 별: 해가 지평선 아래로 충분히 내려가야 보입니다.
  const starAlpha = 1 - smoothstepJS(-0.25, -0.02, sunHeight);

  return {
    direction: sunIsMain ? sunDirection : moonDirection,
    color: key.light,
    ambient: key.ambient,
    skyAmbient: key.skyAmbient,
    groundAmbient: key.groundAmbient,
    diffuse: key.diffuse * sunFade + MOON_DIFFUSE * moonFade,
    specular: key.specular * sunFade + MOON_SPECULAR * moonFade,
    clearColor: [...key.horizon, 1.0],
    lampEmissive,
    sunHeight,
    sky: {
      zenith: key.zenith,
      horizon: key.horizon,
      glow: key.glow,
      glowStrength: key.glowStrength,
      sunDirection,
      sunColor: lerpVec(SUN_COLOR_LOW, SUN_COLOR_HIGH, smoothstepJS(0.0, 0.35, sunHeight)),
      starAlpha,
    },
  };
}

// ---- 5. 가로등 점광원 ------------------------------------------------------------
// 가로등 위치(map.lamps, A)는 [x, z] 만 있으므로 빛이 나오는 높이를 여기서 붙입니다.
// height 는 map.js 의 유리구 중심 높이(4.22)보다 조금 낮게 둡니다.
//   → 등갓 안쪽과 땅은 밝아지고, 유리구 자신은 안쪽에서 비춰져 영향을 받지 않음
// map.js 에서 가로등 높이를 바꾸면 이 값도 맞춰야 합니다.
//   color: 호박색(앰버, sRGB). 실제 덕진공원 야경의 주황빛 가로등에 맞춤.
//          선형 공간에서 2.2 제곱되면 [1.0, 0.55, 0.18] 로 더 진한 주황이 되므로
//          세기를 낮추고 넓게 퍼뜨려야 잔디가 연두색 원판처럼 튀지 않음
//   intensity: 다 켜졌을 때 세기. 가로등 바로 아래가 하얗게 타지 않을 정도
//   radius: 이 거리에서 빛이 절반. 크게 잡아 바로 아래와 둘레의 밝기 차이를 줄임
//   range: 이 거리 밖은 0. 가로등 간격(20~28)보다 커서 옆 등의 빛과 겹쳐
//          산책로를 따라 빛이 끊기지 않고 이어짐 (사진처럼 "길이 밝은" 느낌)
const LAMP_LIGHT = {
  height: 4.1,
  color: [1.0, 0.76, 0.46],
  intensity: 1.45,
  radius: 7.0,
  range: 24.0,
};

let cachedLampPlacements = null;
let cachedLampPositions = new Float32Array(0);

// 반환: { positions(Float32Array, x·y·z 반복), count, color, intensity, radius, range }
// intensity 에 lampEmissive 를 곱해서, 유리구가 밝아지는 정도와 주변 조명이 함께 켜지고 꺼집니다.
function getLampLights(lampPlacements, lighting) {
  if (lampPlacements !== cachedLampPlacements) {
    cachedLampPlacements = lampPlacements;
    cachedLampPositions = new Float32Array(lampPlacements.length * 3);
    lampPlacements.forEach(([x, z], i) => {
      cachedLampPositions.set([x, LAMP_LIGHT.height, z], i * 3);
    });
  }
  return {
    positions: cachedLampPositions,
    count: lampPlacements.length,
    color: LAMP_LIGHT.color,
    intensity: LAMP_LIGHT.intensity * lighting.lampEmissive,
    radius: LAMP_LIGHT.radius,
    range: LAMP_LIGHT.range,
  };
}

function isNightAt(hours) {
  return getSunDirection(hours)[1] < 0;
}

// 기존 계약 유지: N 키의 정오/자정 두 상태
function getLighting(isNight) {
  return getLightingAt(isNight ? 0 : 12);
}

function getTimeLabel(hours) {
  const h = wrapHours(hours);
  if (h < 0.5 || h >= 23.5) return '자정';
  if (h < 4.5) return '밤';
  if (h < 6) return '새벽';
  if (h < 7.5) return '일출';
  if (h < 11.5) return '오전';
  if (h < 12.5) return '정오';
  if (h < 17) return '오후';
  if (h < 18.5) return '노을';
  if (h < 20) return '저녁';
  return '밤';
}

// 12.5 → '12:30'
function formatHours(hours) {
  const totalMinutes = Math.round(wrapHours(hours) * 60) % (24 * 60);
  const hh = String(Math.floor(totalMinutes / 60)).padStart(2, '0');
  const mm = String(totalMinutes % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

window.getLighting = getLighting;
window.getLightingAt = getLightingAt;
window.isNightAt = isNightAt;
window.getLampLights = getLampLights;
window.getTimeLabel = getTimeLabel;
window.formatHours = formatHours;
