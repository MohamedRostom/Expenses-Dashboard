/** GLSL ES 3.00 sources for the Event horizon background (spec 007, R1 to R7, R11).
 * Units: Schwarzschild radius = 1; observer 8 degrees above the disc plane. */
import { B_CRIT, CLUMPS, LENS, TURN_S } from './lens';

export const VERT = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const FRAG = `#version 300 es
precision highp float;
uniform sampler2D uLens;
uniform vec2 uRes;
uniform float uUnitsPerPx;
uniform vec3 uTint;
uniform vec2 uPhase;
uniform vec2 uWeight;
uniform vec2 uOffset;
uniform vec3 uClump;
out vec4 outColor;

const float PI = 3.14159265358979;
const float B_MAX = ${LENS.bMax.toFixed(1)};
const float B_CRIT = ${B_CRIT.toFixed(6)};
const float SIN_I = 0.13917310;
const float COS_I = 0.99026807;
const float FLUX_PEAK = 0.0021;

float pattern(float r, float a) {
  float lr = log(r);
  return 0.6 + 0.4 * (0.45 * sin(3.0 * a + 7.0 * lr + 1.3)
                    + 0.35 * sin(5.0 * a - 11.0 * lr + 0.4)
                    + 0.2 * sin(9.0 * a + 17.0 * lr + 2.1));
}

const float CLUMP_R[3] = float[3](${CLUMPS.map((c) => c.r.toFixed(1)).join(', ')});

// Soft bright spots riding round at their own radius's speed (angles from clumpAngles in lens.ts).
float clumps(float r, float phi) {
  float s = 0.0;
  for (int i = 0; i < 3; i++) {
    float d = mod(phi - uClump[i] + PI, 2.0 * PI) - PI;
    float dr = (r - CLUMP_R[i]) / 0.4;
    float da = d * CLUMP_R[i] / 0.6;
    s += exp(-(dr * dr + da * da));
  }
  return 0.8 * s;
}

void main() {
  vec2 p = (gl_FragCoord.xy - vec2(0.5, 0.58) * uRes) * uUnitsPerPx;
  float b = length(p);
  if (b > B_MAX) { outColor = vec4(0.0); return; }
  vec2 e = p / max(b, 1e-6);
  float psi0 = atan(SIN_I, -e.y * COS_I);
  for (int k = 0; k < 3; k++) {
    float psi = psi0 + float(k) * PI;
    float u = texture(uLens, vec2(b / B_MAX, psi / (3.0 * PI))).r;
    if (u >= 0.999) { outColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
    if (u >= 1.0 / 12.0 && u <= 1.0 / 3.0) {
      float r = 1.0 / u;
      vec3 P = cos(psi) * vec3(0.0, 0.0, 1.0) + sin(psi) * vec3(e, 0.0);
      float phi = atan(dot(P, vec3(0.0, SIN_I, -COS_I)), P.x);
      float ut = 1.0 / sqrt(1.0 - 1.5 / r);
      float omega = sqrt(0.5 / (r * r * r));
      float L = -b * e.x * COS_I;
      float g = 1.0 / (ut * (1.0 - omega * L));
      float flux = max(0.0, (1.0 - sqrt(3.0 / r)) / (r * r * r)) / FLUX_PEAK;
      float w = (2.0 * PI / ${TURN_S.toFixed(1)}) * pow(3.0 / r, 1.5);
      float pat = uWeight.x * pattern(r, phi - w * uPhase.x * 20.0 + uOffset.x)
                + uWeight.y * pattern(r, phi - w * uPhase.y * 20.0 + uOffset.y)
                + clumps(r, phi);
      float I = g * g * g * g * flux * pat;
      float a = (1.0 - exp(-1.6 * I)) * smoothstep(12.0, 11.0, r);
      vec3 col = mix(vec3(1.0, 0.97, 0.92), uTint, smoothstep(3.5, 11.0, r));
      col = mix(col, vec3(1.0), 0.25 * clamp(g - 1.0, 0.0, 1.0));
      outColor = vec4(col * a, a);
      return;
    }
  }
  float px = uUnitsPerPx;
  float a = 1.0 - smoothstep(B_CRIT - px, B_CRIT + px, b);
  outColor = vec4(0.0, 0.0, 0.0, a);
}
`;
