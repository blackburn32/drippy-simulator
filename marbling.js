export const marbleFields = `
float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 fade = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), fade.x),
             mix(hash(i + vec2(0, 1)), hash(i + 1.0), fade.x), fade.y);
}

vec2 rotate(vec2 p, float angle) {
  float c = cos(angle), s = sin(angle);
  return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
}

void bands(float phase, out vec4 a, out vec4 b) {
  float t = fract(phase);
  float edge = clamp(fwidth(phase) * 0.65, 0.001, 0.045);
  float deep = smoothstep(0.10 - edge, 0.10 + edge, t) - smoothstep(0.28 - edge, 0.28 + edge, t);
  float violet = smoothstep(0.28 - edge, 0.28 + edge, t) - smoothstep(0.52 - edge, 0.52 + edge, t);
  float orange = smoothstep(0.52 - edge, 0.52 + edge, t) - smoothstep(0.625 - edge, 0.625 + edge, t);
  float cream = smoothstep(0.625 - edge, 0.625 + edge, t) - smoothstep(0.79 - edge, 0.79 + edge, t);
  float rose = smoothstep(0.79 - edge, 0.79 + edge, t) - smoothstep(0.95 - edge, 0.95 + edge, t);
  a = vec4(deep, violet, orange, cream);
  b = vec4(rose, 0, 0, 0);
}

float veinPhase(vec2 p, float seed, float frequency) {
  vec2 center = vec2(-0.22, 0.14);
  vec2 d = p - center;
  vec2 q = center + rotate(d, 3.1 * exp(-5.8 * dot(d, d)));
  center = vec2(0.38, -0.23);
  d = q - center;
  q = center + rotate(d, -3.8 * exp(-9.0 * dot(d, d)));
  vec2 offset = vec2(seed * 0.031, seed * 0.047);
  float folds = (noise(q * 3.0 + offset) - 0.5) * 2.9
              + (noise(q * 8.2 + offset + 8.0) - 0.5) * 0.6
              + (noise(q * 22.0 + offset + 13.0) - 0.5) * 0.11;
  float phase = (5.6 * q.y + 1.9 * q.x + 0.8 * sin(5.6 * q.x + 1.5 * q.y) + folds) * frequency;
  return phase + 0.16 * sin(phase * 7.0 + q.x * 10.0);
}
`;
