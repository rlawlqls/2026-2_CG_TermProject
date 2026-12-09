'use strict';

// ============================================================================
// 가로등 빛 기둥 (담당: C)
//
// 주요 함수:
//   drawLampBeams(renderer, lampPlacements, lampEmissive, color)
//     lampPlacements: map.lamps ([x, z] 배열)
//     lampEmissive:   lighting.lampEmissive (0이면 그리지 않음)
//     color:          가로등 빛 색 (getLampLights(...).color 와 같은 값)
//
// 모양: 윗부분이 잘린 원뿔(원뿔대)의 옆면이다. 좁은 윗단 안에 가로등 유리구가 들어가고,
// 아래로 갈수록 넓어지며 지면 근처에서 완전히 투명해진다 (투명도는 shaders.js 의 uBeamSoft 분기에서 계산).
//
// 모든 빛 기둥을 world 좌표로 미리 합쳐 Mesh 하나로 만들고 drawMesh 한 번으로 그린다.
// (가산 혼합이라 그리는 순서와 상관없이 결과가 같다)
// ============================================================================

// map.js 가로등 크기 기준: 유리구 중심 4.22 (반지름 0.34), 등갓 4.5 (반지름 0.48)
// 가로등 높이를 바꾸면 topY 도 같이 맞춰야 한다.
const LAMP_BEAM = {
  topY: 4.45,          // 윗단: 등갓 바로 아래 (유리구가 윗단 안쪽에 들어감)
  bottomY: 0.05,       // 아랫단: 지면 바로 위
  topRadius: 0.42,     // 유리구(0.34)보다 넓고 등갓(0.48)보다 좁음 (위에서 보면 등갓에 가려짐)
  bottomRadius: 3.0,   // 지면에서의 반지름 (원뿔 반각 약 30°)
  segments: 20,        // 둘레 분할 수
  opacity: 0.5,       // 가장 진한 곳(윗부분 가운데)의 세기 (셰이더가 테두리·먼 거리에서 더 줄임)
};

let lampBeamMesh = null;
let lampBeamSource = null;   // 어떤 map.lamps 로 만든 Mesh 인지 (지도 로딩 후 한 번만 생성)

// 원뿔대 하나의 옆면을 배열에 덧붙인다.
//   위쪽 고리(y=topY, 반지름 r0)와 아래쪽 고리(y=bottomY, 반지름 r1)를 사각형 띠로 잇는다.
//   UV: u = 둘레 위치(0~1), v = 0(윗단) ~ 1(아랫단). 셰이더가 v 로 아래쪽을 투명하게 한다.
//   법선: 옆면에 수직이고, 아래로 넓어지는 원뿔이라 바깥쪽 + 약간 위쪽을 향한다.
//         n = normalize(h·cos a, r1 - r0, h·sin a)  (h = 높이)
function appendBeamFrustum(data, x, z) {
  const { topY, bottomY, topRadius, bottomRadius, segments } = LAMP_BEAM;
  const height = topY - bottomY;
  const base = data.positions.length / 3;

  for (let i = 0; i <= segments; i++) {
    const a = i / segments * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const n = normalize([height * c, bottomRadius - topRadius, height * s]);

    data.positions.push(x + topRadius * c, topY, z + topRadius * s);
    data.normals.push(...n);
    data.uvs.push(i / segments, 0);

    data.positions.push(x + bottomRadius * c, bottomY, z + bottomRadius * s);
    data.normals.push(...n);
    data.uvs.push(i / segments, 1);
  }

  for (let i = 0; i < segments; i++) {
    const top0 = base + i * 2;
    const bottom0 = top0 + 1;
    const top1 = top0 + 2;
    const bottom1 = top0 + 3;
    data.indices.push(top0, bottom0, top1, top1, bottom0, bottom1);
  }
}

function createLampBeamMeshData(lampPlacements) {
  const data = { positions: [], normals: [], uvs: [], indices: [] };
  lampPlacements.forEach(([x, z]) => appendBeamFrustum(data, x, z));
  return {
    positions: new Float32Array(data.positions),
    normals: new Float32Array(data.normals),
    uvs: new Float32Array(data.uvs),
    indices: new Uint16Array(data.indices),
  };
}

// 불투명 물체를 모두 그린 뒤 호출한다. (깊이 테스트만 하고 깊이는 쓰지 않아 건물 뒤에서는 가려짐)
function drawLampBeams(renderer, lampPlacements, lampEmissive, color) {
  if (lampEmissive <= 0 || lampPlacements.length === 0) return;
  if (lampBeamSource !== lampPlacements) {
    lampBeamMesh = renderer.createMesh(createLampBeamMeshData(lampPlacements));
    lampBeamSource = lampPlacements;
  }

  renderer.drawMesh(lampBeamMesh, identity(), {
    beam: true,
    beamSoft: true,
    emissive: color,
    // 해 질 녘에는 가로등이 켜지는 정도(lampEmissive)만큼 옅게
    opacity: LAMP_BEAM.opacity * lampEmissive,
  });
}

window.drawLampBeams = drawLampBeams;
