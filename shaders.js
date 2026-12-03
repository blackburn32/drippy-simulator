import { flowShader } from "./flow.js?v=2";

export const vertexShader = `#version 300 es
out vec2 uv;
void main() {
  uv = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
}`;

export const pigmentShader = `#version 300 es
precision highp float;
in vec2 uv;
layout(location = 0) out vec4 inkA;
layout(location = 1) out vec4 inkB;
uniform sampler2D previousA;
uniform sampler2D previousB;
uniform vec2 scale;
uniform vec2 point;
uniform vec2 direction;
uniform float radius;
uniform float strength;
uniform float seed;
uniform int selectedInk;
uniform int mode;

const float tau = 6.2831853;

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

void pigment(int index, out vec4 a, out vec4 b) {
  a = vec4(float(index == 0), float(index == 1), float(index == 2), float(index == 3));
  b = vec4(float(index == 4), 0.0, 0.0, 0.0);
}

void sampleInk(vec2 p, out vec4 a, out vec4 b) {
  a = texture(previousA, p);
  b = texture(previousB, p);
}

// These uneven bands keep broad pools of color alongside hairline veins.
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

void preset() {
  vec2 p = (uv - 0.5) * scale;
  if (mode == 0) {
    pigment(-1, inkA, inkB);
  } else if (mode == 1) {
    vec2 q = p;
    vec2 d = q - vec2(-0.22, 0.14);
    q = vec2(-0.22, 0.14) + rotate(d, 3.1 * exp(-5.8 * dot(d, d)));
    d = q - vec2(0.38, -0.23);
    q = vec2(0.38, -0.23) + rotate(d, -3.8 * exp(-9.0 * dot(d, d)));
    vec2 offset = vec2(seed * 0.031, seed * 0.047);
    float folds = (noise(q * 3.0 + offset) - 0.5) * 2.9
                + (noise(q * 8.2 + offset + 8.0) - 0.5) * 0.6
                + (noise(q * 22.0 + offset + 13.0) - 0.5) * 0.11;
    float phase = 5.6 * q.y + 1.9 * q.x + 0.8 * sin(5.6 * q.x + 1.5 * q.y) + folds;
    bands(phase + 0.16 * sin(phase * 7.0 + q.x * 10.0), inkA, inkB);
  } else if (mode == 2) {
    pigment(-1, inkA, inkB);
    for (int i = 0; i < 27; i++) {
      vec2 id = vec2(float(i), seed);
      vec2 center = (vec2(hash(id), hash(id + 13.7)) - 0.5) * scale;
      float r = mix(0.027, 0.16, pow(hash(id + 3.1), 1.4));
      vec2 d = p - center;
      float distanceFromCenter = length(d) + 0.024 * (noise(d * 19.0 + float(i)) - 0.5);
      float coverage = 1.0 - smoothstep(r - 0.002, r + 0.002, distanceFromCenter);
      vec4 a, b;
      pigment((i + 1) % 5, a, b);
      inkA = mix(inkA, a, coverage);
      inkB = mix(inkB, b, coverage);
    }
  } else if (mode == 3) {
    float phase = (length(p - vec2(-0.13, 0.06)) + 0.011 * sin(25.0 * p.y) + 0.008 * sin(18.0 * p.x)) * 9.0;
    bands(phase, inkA, inkB);
  } else {
    float tine = cos(tau * (p.x * 4.4 + 0.17 * sin(p.y * 7.0)));
    float phase = 8.0 * (p.y + 0.12 * tine + 0.09 * sin(p.x * 8.0));
    bands(phase, inkA, inkB);
  }
}

void main() {
  if (mode <= 4) {
    preset();
    return;
  }

  vec2 d = (uv - point) * scale;
  float distanceFromBrush = length(d);
  float falloff = 1.0 - smoothstep(0.0, radius, distanceFromBrush);
  vec2 source = d;

  if (mode == 5) {
    // Pre-existing pigment moves outward to make room for the drop.
    float dropRadius = radius * mix(0.26, 0.69, strength);
    float displaced = sqrt(max(0.0, distanceFromBrush * distanceFromBrush - dropRadius * dropRadius));
    float reach = 1.0 - smoothstep(radius, radius * 2.2, distanceFromBrush);
    source *= mix(1.0, displaced / max(distanceFromBrush, 0.00001), reach);
    sampleInk(point + source / scale, inkA, inkB);
    vec4 a, b;
    pigment(selectedInk, a, b);
    float coverage = 1.0 - smoothstep(dropRadius - 0.001, dropRadius + 0.001, distanceFromBrush);
    inkA = mix(inkA, a, coverage);
    inkB = mix(inkB, b, coverage);
    return;
  }
  if (mode == 6) {
    source -= direction * strength * 1.6 * falloff;
  } else if (mode == 7) {
    source = rotate(source, strength * falloff * falloff);
  } else if (mode == 8) {
    vec2 axis = normalize(direction + vec2(0.000001, 0));
    float across = dot(d, vec2(-axis.y, axis.x)) / radius;
    float tooth = pow(0.5 + 0.5 * cos(across * tau * 2.5), 3.0);
    source -= direction * strength * falloff * tooth * 2.6;
  }
  sampleInk(point + source / scale, inkA, inkB);

  if (mode == 9 && falloff > 0.0) {
    vec4 averageA = vec4(0), averageB = vec4(0);
    for (int i = 0; i < 8; i++) {
      float a = float(i) * tau / 8.0;
      vec4 neighborA, neighborB;
      sampleInk(uv + vec2(cos(a), sin(a)) * radius * 0.17 / scale, neighborA, neighborB);
      averageA += neighborA;
      averageB += neighborB;
    }
    float amount = 0.68 * strength * falloff;
    inkA = mix(inkA, averageA * 0.125, amount);
    inkB = mix(inkB, averageB * 0.125, amount);
  }
}`;

export const displayShader = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 color;
uniform sampler2D previousA;
uniform sampler2D previousB;
uniform vec3 palette[6];
${flowShader}

void main() {
  vec2 source = flowPoint(uv);
  vec4 a = texture(previousA, source);
  float b = texture(previousB, source).r;
  float total = dot(a, vec4(1.0)) + b;
  vec3 ink = palette[0] * a.x + palette[1] * a.y + palette[2] * a.z + palette[3] * a.w
           + palette[4] * b + palette[5] * max(0.0, 1.0 - total);
  color = vec4(pow(clamp(ink / max(1.0, total), 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
}`;
