// The renderer and brushes share this mapping from tray coordinates to pigment.
const horizontal = [
  [0.058, 6.2, 0.90, 0.49],
  [0.025, 12.4, -0.68, 0.61],
];
const vertical = [
  [0.071, 5.5, -0.82, 0.56],
  [0.022, 13.4, 0.94, 0.45],
];
const eddies = [
  { center: [-0.25, 0.11], turn: 0.72, speed: 0.77, decay: 6.5 },
  { center: [0.30, -0.18], turn: -0.53, speed: 0.96, decay: 8.2 },
];

const wave = (terms, position, time) => terms.reduce((sum, [size, frequency, speed, pulse]) =>
  sum + size * Math.sin(frequency * position + speed * time) * Math.sin(pulse * time), 0);

export function flowPoint(point, time, amount) {
  const [u, v] = point;
  const x = (u - 0.5) * 4 / 3;
  const y = v - 0.5;
  let px = x + amount * wave(horizontal, y, time);
  let py = y + amount * wave(vertical, px, time);
  for (const { center: [cx, cy], turn, speed, decay } of eddies) {
    const dx = px - cx;
    const dy = py - cy;
    const angle = amount * turn * Math.sin(speed * time) * Math.exp(-decay * (dx * dx + dy * dy));
    px = cx + Math.cos(angle) * dx - Math.sin(angle) * dy;
    py = cy + Math.sin(angle) * dx + Math.cos(angle) * dy;
  }
  const edge = Math.min(1, Math.max(0, Math.min(u, 1 - u, v, 1 - v) / 0.16));
  const fade = edge * edge * (3 - 2 * edge);
  return [u + (px - x) * 3 / 4 * fade, v + (py - y) * fade];
}

const shaderNumber = value => value.toFixed(4);
function shaderWave(terms, component) {
  return terms.map(([size, frequency, speed, pulse]) =>
    `${shaderNumber(size)} * sin(${shaderNumber(frequency)} * ${component} + (${shaderNumber(speed)}) * flowTime) * sin(${shaderNumber(pulse)} * flowTime)`
  ).join(" + ");
}

export const flowShader = `
uniform float flowTime;
uniform float flowAmount;

vec2 flowPoint(vec2 uv) {
  vec2 scale = vec2(4.0 / 3.0, 1.0);
  vec2 original = (uv - 0.5) * scale;
  vec2 p = original;
  p.x += flowAmount * (${shaderWave(horizontal, "p.y")});
  p.y += flowAmount * (${shaderWave(vertical, "p.x")});
  ${eddies.map(({ center, turn, speed, decay }) => `{
    vec2 center = vec2(${center.map(shaderNumber).join(", ")});
    vec2 d = p - center;
    float angle = flowAmount * ${shaderNumber(turn)} * sin(${shaderNumber(speed)} * flowTime)
                  * exp(-${shaderNumber(decay)} * dot(d, d));
    float c = cos(angle), s = sin(angle);
    p = center + vec2(c * d.x - s * d.y, s * d.x + c * d.y);
  }`).join("\n  ")}
  float edge = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
  return uv + (p - original) / scale * smoothstep(0.0, 0.16, edge);
}`;
