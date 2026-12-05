import { marbleFields } from "./marbling.js?v=10";
import { brushMap } from "./brush-map.js?v=15";
import { PHOTO_COLOR_COUNT } from "./setup.js?v=4";
import { minimumCoastSpeed } from "./stroke-motion.js?v=1";

const header = `#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D a, b, c, d, e, f, g;
uniform bool ribbons;
uniform vec4 liquid;
uniform float separation;
uniform float viscosity;
uniform vec2 currentFlow;
uniform bool carryMomentum;
uniform bool fullCanvas;
const vec2 east = vec2(1, 0), north = vec2(0, 1);
vec2 pixel() { return 1.0 / vec2(textureSize(a, 0)); }
vec4 sampleAt(sampler2D field, vec2 cell) { return texture(field, uv + cell * pixel()); }
vec4 cellAt(sampler2D field) { return texelFetch(field, ivec2(gl_FragCoord.xy), 0); }
float phase(vec4 first, float fifth) { return dot(first, vec4(1.0)) + fifth; }
void fillPigments(inout vec4 first, inout float fifth) {
  float total = phase(first, fifth);
  first.x += max(0.0, 1.0 - total);
  first /= max(1.0, total);
  fifth /= max(1.0, total);
}
float wax(vec2 cell) { return phase(sampleAt(a, cell), sampleAt(b, cell).r); }
float boundary(vec2 position, vec2 axis) { return float(dot(position, axis) < 1.0); }
float activation(float age) {
  return max(smoothstep(0.035, 0.30, age), smoothstep(0.0, 0.30, abs(currentFlow.y)));
}
float faceAge(sampler2D velocity, vec2 position, vec2 delta) {
  return min(sampleAt(velocity, position).w, sampleAt(velocity, position + delta).w);
}
float activeFace(sampler2D velocity, vec2 position, vec2 delta) {
  return activation(faceAge(velocity, position, delta));
}
float wakeFade(float age) {
  return smoothstep(0.035, 0.65, age);
}
float strokeFade(float age) {
  return carryMomentum && currentFlow.y == 0.0 ? wakeFade(age) : 1.0;
}
float paintGrip() {
  return smoothstep(0.45, 1.0, viscosity);
}
`;

// Catmull–Rom reconstruction combines the two center weights in one
// filtered fetch along each axis.
const cubicSampling = `
void cubicAxis(float position, out vec3 taps, out vec3 weights) {
  float center = floor(position - 0.5) + 0.5;
  float t = position - center;
  float t2 = t * t, t3 = t2 * t;
  float left = -0.5 * t + t2 - 0.5 * t3;
  float low = 1.0 - 2.5 * t2 + 1.5 * t3;
  float high = 0.5 * t + 2.0 * t2 - 1.5 * t3;
  float right = -0.5 * t2 + 0.5 * t3;
  taps = vec3(center - 1.0, center + high / (low + high), center + 2.0);
  weights = vec3(left, low + high, right);
}
void cubicCoordinates(vec2 point, out vec3 xs, out vec3 ys, out vec3 wx, out vec3 wy) {
  vec2 stepSize = pixel();
  cubicAxis(point.x / stepSize.x, xs, wx);
  cubicAxis(point.y / stepSize.y, ys, wy);
  xs *= stepSize.x;
  ys *= stepSize.y;
}
vec4 reconstruct(sampler2D ink, vec3 xs, vec3 ys, vec3 wx, vec3 wy) {
  vec4 result = vec4(0);
  for (int row = 0; row < 3; row++) {
    for (int col = 0; col < 3; col++) {
      result += texture(ink, vec2(xs[col], ys[row])) * wx[col] * wy[row];
    }
  }
  return clamp(result, 0.0, 1.0);
}
`;

const pigmentRanking = `
vec2 strongestTwo(vec2 strongest, float candidate) {
  return vec2(max(strongest.x, candidate), max(strongest.y, min(strongest.x, candidate)));
}
vec2 leadingPigments(vec4 first, float fifth) {
  vec2 strongest = vec2(max(first.x, first.y), min(first.x, first.y));
  strongest = strongestTwo(strongest, first.z);
  strongest = strongestTwo(strongest, first.w);
  return strongestTwo(strongest, fifth);
}
`;

export const seedShader = `${header}
layout(location = 0) out vec4 pigmentA;
layout(location = 1) out vec4 pigmentB;
layout(location = 2) out vec4 velocity;
${marbleFields}

float pool(vec2 p, vec2 center, vec2 radii) {
  return (length((p - center) / radii) - 1.0) * min(radii.x, radii.y);
}
float join(float x, float y) {
  float overlap = max(0.038 - abs(x - y), 0.0);
  return min(x, y) - overlap * overlap / 0.152;
}

void ribbonSeed(vec2 p) {
  vec2 q = p + 0.078 * vec2(sin(7.5 * p.y + 3.0 * p.x), sin(5.1 * p.x - 3.0 * p.y));
  float main = join(pool(q, vec2(-0.36, 0.14), vec2(0.41, 0.34)),
                    pool(q, vec2(0.36, -0.08), vec2(0.41, 0.37)));
  main = join(main, pool(q, vec2(0.00, -0.02), vec2(0.32, 0.15)));
  float bottom = pool(q, vec2(-0.34, -0.39), vec2(0.35, 0.12));
  float top = pool(q, vec2(0.39, 0.40), vec2(0.29, 0.095));
  float mass = fullCanvas ? 1.0 : 1.0 - smoothstep(-0.009, 0.009, min(main, min(top, bottom)));
  bands(veinPhase(p + vec2(-0.03, 0.015), 17.0, 0.83), pigmentA, pigmentB);
  pigmentA.x += max(0.0, 1.0 - phase(pigmentA, pigmentB.r));
  pigmentA *= mass;
  pigmentB *= mass;
  velocity = vec4(0, 0, 1.0 - uv.y, 0);
}

void main() {
  vec2 p = (uv - 0.5) * vec2(4.0 / 3.0, 1.0);
  if (ribbons) {
    ribbonSeed(p);
    return;
  }
  float plum = pool(p, vec2(-0.09, 0.23), vec2(0.125, 0.104));
  float purple = join(pool(p, vec2(-0.34, -0.40), vec2(0.195, 0.12)),
                      pool(p, vec2(-0.26, -0.26), vec2(0.107, 0.13)));
  float orange = join(pool(p, vec2(0.23, -0.43), vec2(0.24, 0.09)),
                      pool(p, vec2(0.18, -0.30), vec2(0.11, 0.13)));
  float cream = pool(p, vec2(0.34, 0.12), vec2(0.082, 0.09));
  float pink = join(pool(p, vec2(0.31, 0.40), vec2(0.168, 0.092)),
                    pool(p, vec2(0.21, 0.31), vec2(0.091, 0.066)));
  pigmentA = 1.0 - smoothstep(-0.010, 0.010, vec4(plum, purple, orange, cream));
  pigmentB = vec4(1.0 - smoothstep(-0.010, 0.010, pink), 0, 0, 0);
  float total = max(1.0, phase(pigmentA, pigmentB.r));
  pigmentA /= total;
  pigmentB /= total;
  if (fullCanvas) fillPigments(pigmentA, pigmentB.r);
  velocity = vec4(0, 0, 1.0 - uv.y, 0);
}`;

export const patternSeedShader = `${header}
layout(location = 0) out vec4 pigmentA;
layout(location = 1) out vec4 pigmentB;
layout(location = 2) out vec4 velocity;
uniform vec2 gridStep;
vec4 seedAverage(sampler2D ink) {
  vec2 delta = 0.25 * gridStep;
  return 0.25 * (texture(ink, uv + delta) + texture(ink, uv - delta)
       + texture(ink, uv + vec2(delta.x, -delta.y)) + texture(ink, uv + vec2(-delta.x, delta.y)));
}
void main() {
  vec4 first = seedAverage(a);
  float fifth = seedAverage(b).r;
  float total = max(1.0, phase(first, fifth));
  pigmentA = first / total;
  pigmentB = vec4(fifth / total, 0, 0, 0);
  if (fullCanvas) fillPigments(pigmentA, pigmentB.r);
  velocity = vec4(0, 0, 1.0 - uv.y, 0);
}`;

export const photoSeedShader = `${header}
out vec4 pigment;
uniform vec2 gridStep;
void main() {
  vec2 d = 0.25 * gridStep;
  pigment = 0.25 * (texture(a, uv + d) + texture(a, uv - d)
      + texture(a, uv + vec2(d.x, -d.y)) + texture(a, uv + vec2(-d.x, d.y)));
}`;

export const fillShader = `${header}
layout(location = 0) out vec4 pigmentA;
layout(location = 1) out vec4 pigmentB;
layout(location = 2) out vec4 velocity;
void main() {
  pigmentA = cellAt(a);
  pigmentB = vec4(cellAt(b).r, 0, 0, 0);
  fillPigments(pigmentA, pigmentB.r);
  velocity = cellAt(c);
}`;

export const geometryShader = `${header}
layout(location = 0) out vec4 geometry;
layout(location = 1) out vec4 colorStress;

struct Composition { vec4 first; float fifth; float volume; };
Composition composition(vec2 cell) {
  vec4 first = sampleAt(a, cell);
  float fifth = sampleAt(b, cell).r;
  float volume = phase(first, fifth);
  float scale = 1.0 / max(0.001, volume);
  return Composition(first * scale, fifth * scale, volume);
}

float slope(float first, float second, float firstVolume, float secondVolume) {
  return (second - first) * min(firstVolume, secondVolume);
}

// Tangential stress at a color boundary. At the clear bath all relative
// gradients vanish, leaving the separate wax/bath interface force in charge.
vec3 tangentialStress(vec2 gradient) {
  vec2 tangent = vec2(-gradient.y, gradient.x);
  return vec3(tangent.x * tangent.x, tangent.x * tangent.y, tangent.y * tangent.y)
      * inversesqrt(dot(gradient, gradient) + 0.0012);
}

void main() {
  Composition center = composition(vec2(0));
  Composition left = composition(-east), right = composition(east);
  Composition bottom = composition(-north), top = composition(north);
  vec2 gradient = vec2(right.volume - left.volume, top.volume - bottom.volume);
  vec2 normal = gradient * inversesqrt(dot(gradient, gradient) + 0.0012);
  geometry = vec4(normal, center.volume, 0);
  colorStress = vec4(0);
  if (separation > 0.0) {
    for (int i = 0; i < 4; i++) {
      float dx = slope(left.first[i], center.first[i], left.volume, center.volume)
               + slope(center.first[i], right.first[i], center.volume, right.volume);
      float dy = slope(bottom.first[i], center.first[i], bottom.volume, center.volume)
               + slope(center.first[i], top.first[i], center.volume, top.volume);
      colorStress.xyz += tangentialStress(0.5 * vec2(dx, dy));
    }
    float dx = slope(left.fifth, center.fifth, left.volume, center.volume)
             + slope(center.fifth, right.fifth, center.volume, right.volume);
    float dy = slope(bottom.fifth, center.fifth, bottom.volume, center.volume)
             + slope(center.fifth, top.fifth, center.volume, top.volume);
    colorStress.xyz += tangentialStress(0.5 * vec2(dx, dy));
    colorStress.xyz *= 0.5; // Each pair of pigments contributes from both sides.
  }
}`;

export const carryShader = `${header}
layout(location = 0) out vec4 result;
layout(location = 1) out vec4 vorticity;

float incoming(vec2 offset) {
  vec4 neighbor = sampleAt(a, offset);
  vec2 velocity = 0.5 * (neighbor.xy
      + vec2(sampleAt(a, offset - east).x, sampleAt(a, offset - north).y));
  float forward = max(0.0, dot(velocity, -offset));
  float reach = smoothstep(0.003, 0.075, forward + 0.58 * length(velocity));
  return mix(0.963, 0.47, paintGrip()) * neighbor.w * reach;
}

void main() {
  result = cellAt(a);
  vorticity = vec4(0);
  // Open the adjacent solver cells where existing momentum reaches them.
  // This pass transfers the active area without injecting any velocity.
  float fromNearby = max(max(incoming(-east), incoming(east)), max(incoming(-north), incoming(north)));
  result.w = max(result.w, fromNearby);
  float curl = 0.5 * (sampleAt(a, east).y - sampleAt(a, -east).y
                    - sampleAt(a, north).x + sampleAt(a, -north).x);
  vorticity.r = curl;
}`;

export const stopCarryShader = `${header}
layout(location = 0) out vec4 pigmentA;
layout(location = 1) out vec4 pigmentB;
layout(location = 2) out vec4 velocity;
void main() {
  pigmentA = cellAt(a);
  pigmentB = vec4(cellAt(b).rg, 0, 0);
  vec3 fluid = cellAt(c).xyz;
  velocity = vec4(currentFlow.y == 0.0 ? vec2(0) : fluid.xy, fluid.z, 0);
}`;

export const momentumShader = `${header}
out vec4 momentum;
uniform float toolFlow, wakeDecay;

float paintResponse() {
  return (viscosity - 0.45) / (viscosity < 0.45 ? 0.45 : 0.55);
}

float currentStream(vec2 position) {
  vec2 p = position - 0.5;
  vec2 wall = sin(3.14159265 * position);
  wall *= wall;
  // A narrower fast core pulls a strand through the slower liquid beside it.
  float response = paintResponse();
  vec2 profile = wall - 0.95 * response * wall * (1.0 - wall);
  int pattern = int(currentFlow.x);
  if (pattern == 1) return 0.32 * p.y * wall.x * profile.y;
  if (pattern == 2) return -0.42 * p.x * profile.x * wall.y;
  if (pattern == 4) return 0.35 * p.x * profile.x * wall.y;
  if (pattern != 3) return 0.0;

  // Let the center wind a strand faster than the surrounding liquid.
  float envelope = wall.x * wall.y;
  float rim = 1.0 - envelope;
  return -0.105 * envelope * (1.0 + 0.90 * response * rim * rim);
}

vec2 drivenCurrent() {
  // The discrete curl circulates inside the closed tray.
  vec2 h = pixel();
  vec2 corner = uv + h * 0.5;
  float stream = currentStream(corner);
  vec2 target = vec2(stream - currentStream(corner - h * north),
                     currentStream(corner - h * east) - stream) / h.y;
  float pull = 1.0 + 0.34 * paintResponse();
  return clamp(pull * currentFlow.y * target, vec2(-0.34), vec2(0.34));
}

float curvature(vec2 cell) {
  vec2 normal = sampleAt(b, cell).xy;
  vec2 tangent = vec2(-normal.y, normal.x) * inversesqrt(dot(normal, normal) + 0.01);
  vec2 changeX = sampleAt(b, cell + east).xy - sampleAt(b, cell - east).xy;
  vec2 changeY = sampleAt(b, cell + north).xy - sampleAt(b, cell - north).xy;
  return clamp(-0.5 * dot(tangent, tangent.x * changeX + tangent.y * changeY), -0.35, 0.35);
}

vec2 colorCapillaryForce() {
  vec3 here = texture(c, uv).xyz;
  vec3 left = sampleAt(c, -east).xyz, right = sampleAt(c, east).xyz;
  vec3 bottom = sampleAt(c, -north).xyz, top = sampleAt(c, north).xyz;
  float corner = sampleAt(c, east + north).y;
  float transverseX = top.y - bottom.y + corner - sampleAt(c, east - north).y;
  float transverseY = right.y - left.y + corner - sampleAt(c, north - east).y;
  return vec2(right.x - here.x, top.z - here.z) + 0.25 * vec2(transverseX, transverseY);
}

vec2 preserveVortices() {
  // Restore rotational detail lost by transport on the coarse grid.
  vec2 gradient = vec2(abs(sampleAt(d, east).r) - abs(sampleAt(d, -east).r),
                       abs(sampleAt(d, north).r) - abs(sampleAt(d, -north).r));
  vec2 normal = gradient * inversesqrt(dot(gradient, gradient) + 0.00016);
  float curl = cellAt(d).r;
  float strength = 0.10 * (1.10 - 2.0 * liquid.x);
  return clamp(strength * curl * vec2(normal.y, -normal.x), vec2(-0.018), vec2(0.018));
}

void main() {
  vec4 previous = cellAt(a);
  float wakeGrip = currentFlow.y == 0.0 ? paintGrip() : 0.0;
  float decay = mix(0.975, 0.984, toolFlow);
  // Each cell spends its own wake budget. A later stroke only refreshes the
  // cells it touches, and propagation can only pass on a weaker budget.
  float age = carryMomentum ? max(0.0, previous.w - wakeDecay) : previous.w * decay;
  if (age <= 0.035) age = 0.0;
  float coast = strokeFade(age);
  if (activation(age) <= 0.0) {
    momentum = vec4(0, 0, previous.z, 0);
    return;
  }
  vec3 state = previous.xyz;
  vec3 left = sampleAt(a, -east).rgb, right = sampleAt(a, east).rgb;
  vec3 bottom = sampleAt(a, -north).rgb, top = sampleAt(a, north).rgb;
  // Velocity components live on the right and top faces of each cell.
  vec2 center = vec2(state.x + left.x, state.y + bottom.y) * 0.5;
  vec2 v = texture(a, uv - center * pixel()).xy;
  vec3 laplacian = left + right + bottom + top - 4.0 * state;
  vec3 f = vec3(texture(b, uv).z, sampleAt(b, east).z, sampleAt(b, north).z);
  float combed = clamp(-cellAt(e).g, 0.0, 1.0);
  v += mix(mix(0.105, liquid.x, f.x), 0.225, combed) * laplacian.xy;
  // Couple nearby velocities while retaining the shear that draws strands.
  vec2 reach = vec2(textureSize(a, 0)) / 48.0;
  vec2 spread = 0.25 * (sampleAt(a, east * reach.x).xy + sampleAt(a, -east * reach.x).xy
                      + sampleAt(a, north * reach.y).xy + sampleAt(a, -north * reach.y).xy);
  v = mix(v, spread, 0.065 * viscosity * viscosity * (1.0 - 0.75 * combed));

  float k = curvature(vec2(0));
  vec2 faceCurvature = 0.5 * (k + vec2(curvature(east), curvature(north)));
  // Water-like liquid retracts quickly. Thick paint retains the shape it is pulled into.
  float retraction = mix(0.08, 3.4, pow(1.0 - viscosity, 2.1));
  float filmProtection = 0.96 * smoothstep(0.0, 0.55, viscosity) * combed;
  float tension = liquid.z * coast * retraction * (1.0 - filmProtection);
  v += tension * faceCurvature * (f.yz - f.x);
  if (separation > 0.0) {
    v += clamp(colorCapillaryForce(), vec2(-0.16), vec2(0.16)) * (0.64 * tension * separation);
  }
  float heat = texture(a, uv - center * pixel()).z + 0.10 * laplacian.z;
  float heater = exp(-23.0 * (uv.x - 0.55) * (uv.x - 0.55));
  float roomTemperature = 1.0 - uv.y;
  heat = clamp(mix(heat, roomTemperature, 0.003), 0.0, 1.0);
  heat = mix(heat, mix(0.48, 1.0, heater), (1.0 - smoothstep(0.0, 0.12, uv.y)) * 0.20);
  heat = mix(heat, 0.0, smoothstep(0.90, 1.0, uv.y) * 0.19);
  float wall = 1.0 - smoothstep(0.0, 0.10, min(uv.x, 1.0 - uv.x));
  heat = mix(heat, 0.20, 0.065 * wall);
  float verticalWax = 0.5 * (f.x + f.z);
  float faceHeat = 0.5 * (heat + top.z);
  // Subtract the hydrostatic baseline. The heater and cooled walls then
  // drive circulation in the bath as well as changing the wax buoyancy.
  v.y += liquid.w * coast * ((ribbons ? 0.013 : 0.009) * (faceHeat - roomTemperature)
       + 0.012 * verticalWax * (faceHeat - 0.48));

  if (carryMomentum) {
    v += preserveVortices() * wakeFade(age) * (1.0 - 0.85 * combed) * mix(1.0, 0.28, wakeGrip);
  }
  v *= carryMomentum ? mix(0.9988, 0.985, wakeGrip) : (ribbons ? 0.996 : 0.989);
  if (currentFlow.y != 0.0) v = mix(v, drivenCurrent(), 0.18);
  v = clamp(v, vec2(-0.39), vec2(0.39));
  vec2 nearby = vec2(sampleAt(a, east).w, sampleAt(a, north).w);
  nearby = carryMomentum ? max(vec2(0), nearby - wakeDecay) : nearby * decay;
  v.x *= boundary(uv + east * pixel(), east) * activation(min(age, nearby.x));
  v.y *= boundary(uv + north * pixel(), north) * activation(min(age, nearby.y));
  momentum = vec4(v, heat, age);
}`;

export const divergenceShader = `${header}
out vec4 result;
void main() {
  vec2 v = texture(a, uv).xy;
  float left = sampleAt(a, -east).x * float(uv.x >= pixel().x);
  float bottom = sampleAt(a, -north).y * float(uv.y >= pixel().y);
  result = vec4(v.x + v.y - left - bottom, 0, 0, 0);
}`;

export const pressureShader = `${header}
out vec4 result;
void main() {
  vec2 h = pixel();
  vec4 open = vec4(greaterThanEqual(uv, h), lessThan(uv + h, vec2(1.0)));
  open *= vec4(activeFace(c, vec2(0), -east), activeFace(c, vec2(0), -north),
               activeFace(c, vec2(0), east), activeFace(c, vec2(0), north));
  float connected = dot(open, vec4(1.0));
  float neighbors = dot(open, vec4(sampleAt(a, -east).r, sampleAt(a, -north).r,
                                  sampleAt(a, east).r, sampleAt(a, north).r));
  float target = (neighbors - texture(b, uv).r) / max(0.001, connected);
  result = vec4(connected > 0.001 ? mix(texture(a, uv).r, target, 0.8) : 0.0, 0, 0, 0);
}`;

export const projectShader = `${header}
out vec4 result;
void main() {
  vec4 v = cellAt(a);
  float pressure = texture(b, uv).r;
  vec2 open = vec2(activeFace(a, vec2(0), east), activeFace(a, vec2(0), north));
  v.xy -= open * (vec2(sampleAt(b, east).r, sampleAt(b, north).r) - pressure);
  v.xy = clamp(v.xy, vec2(-0.44), vec2(0.44));
  v.x *= boundary(uv + east * pixel(), east);
  v.y *= boundary(uv + north * pixel(), north);
  result = v;
}`;

export const transportShader = (photo = false) => `${header}
${photo ? "#define PHOTO_PIGMENTS" : ""}
layout(location = 0) out vec4 pigmentA;
layout(location = 1) out vec4 pigmentB;

struct Ink { vec4 a; float b; };
Ink at(vec2 offset) {
#ifdef PHOTO_PIGMENTS
  return Ink(sampleAt(a, offset), 0.0);
#else
  return Ink(sampleAt(a, offset), sampleAt(b, offset).r);
#endif
}
vec4 minmod(vec4 x, vec4 y) { return 0.5 * (sign(x) + sign(y)) * min(abs(x), abs(y)); }
float minmod(float x, float y) { return 0.5 * (sign(x) + sign(y)) * min(abs(x), abs(y)); }

vec2 faceMotion(vec2 cell, vec2 axis) {
  if (dot(uv + cell * pixel(), axis) < 0.0 || dot(uv + (cell + axis) * pixel(), axis) >= 1.0) {
    return vec2(0.0);
  }
  vec4 velocity = sampleAt(c, cell);
  float age = min(velocity.w, sampleAt(c, cell + axis).w);
  return vec2(strokeFade(age) * dot(velocity.xy, axis), activation(age));
}

// Each face uses one shared flux for its two cells. The limiter preserves
// small necks and keeps the transported pigment within its neighboring range.
Ink flux(vec2 cell, vec2 axis, vec2 flow) {
  float influence = flow.y;
  if (influence <= 0.0) return Ink(vec4(0), 0.0);
  float speed = flow.x;
  Ink left = at(cell), right = at(cell + axis);
  Ink upwind = left, across = right;
  if (speed < 0.0) {
    upwind = right;
    across = left;
  }
  Ink outside = at(speed >= 0.0 ? cell - axis : cell + 2.0 * axis);
  float correction = 0.5 * (1.0 - abs(speed));
  vec4 backA = upwind.a - outside.a, aheadA = across.a - upwind.a;
  float backB = upwind.b - outside.b, aheadB = across.b - upwind.b;
  // Sharper reconstruction and separate diffusion keep color boundaries inside the liquid.
  vec4 slopeA = minmod(backA, aheadA);
  float slopeB = minmod(backB, aheadB);
  float strand = smoothstep(0.35, 0.85, viscosity);
  float limiter = mix(1.0, 2.0, ribbons ? 1.0 : strand);
  slopeA = minmod(limiter * slopeA, 0.5 * (backA + aheadA));
  slopeB = minmod(limiter * slopeB, 0.5 * (backB + aheadB));
#ifdef PHOTO_PIGMENTS
  return Ink(speed * (upwind.a + correction * slopeA), 0.0);
#else
  float leftMass = phase(left.a, left.b), rightMass = phase(right.a, right.b);
  float combed = clamp(-min(sampleAt(b, cell).g, sampleAt(b, cell + axis).g), 0.0, 1.0);
  float diffusion = influence * (1.0 - 0.95 * combed);
  float volumeFlux = fullCanvas ? 0.0 : diffusion * (ribbons ? 0.046 : 0.055) * (leftMass - rightMass);
  Ink donor = left;
  if (volumeFlux < 0.0) donor = right;
  float transport = volumeFlux / max(0.001, phase(donor.a, donor.b));
  float mixing = diffusion * liquid.y * (1.0 - abs(speed)) * min(leftMass, rightMass);
  vec4 first = speed * (upwind.a + correction * slopeA) + transport * donor.a
      + mixing * (left.a / max(0.001, leftMass) - right.a / max(0.001, rightMass));
  float fifth = speed * (upwind.b + correction * slopeB) + transport * donor.b
      + mixing * (left.b / max(0.001, leftMass) - right.b / max(0.001, rightMass));
  return Ink(first, fifth);
#endif
}

void main() {
  if (activation(cellAt(c).w) <= 0.0) {
    pigmentA = cellAt(a);
    pigmentB = cellAt(b);
    return;
  }
  Ink here = at(vec2(0));
  vec2 rightFlow = faceMotion(vec2(0), east), leftFlow = faceMotion(-east, east);
  vec2 topFlow = faceMotion(vec2(0), north), bottomFlow = faceMotion(-north, north);
  Ink right = flux(vec2(0), east, rightFlow), left = flux(-east, east, leftFlow);
  Ink top = flux(vec2(0), north, topFlow), bottom = flux(-north, north, bottomFlow);
  vec2 outward = vec2(rightFlow.x, topFlow.x);
  float west = leftFlow.x, south = bottomFlow.x;
  // Remove the residual compression of a spatially uniform material.
  float volume = 1.0 + outward.x + outward.y - west - south;
  vec4 mass = max(vec4(0), here.a * volume - right.a + left.a - top.a + bottom.a);
#ifdef PHOTO_PIGMENTS
  pigmentA = mass;
#else
  float fifth = max(0.0, here.b * volume - right.b + left.b - top.b + bottom.b);
  float cap = max(1.0, phase(mass, fifth));
  pigmentA = mass / cap;
  vec2 center = vec2(outward.x + west, outward.y + south) * 0.5;
  float film = texture(b, uv - center * pixel()).g;
  if (film < 0.0) film *= 0.999;
  pigmentB = vec4(fifth / cap, film, 0, 0);
  if (fullCanvas) {
    float occupied = phase(pigmentA, pigmentB.r);
    if (occupied > 0.001) {
      pigmentA /= occupied;
      pigmentB.r /= occupied;
    } else {
      pigmentA.x = 1.0;
    }
  }
#endif
}`;

export const colorGuideShader = `${header}
layout(location = 0) out vec4 guideA;
layout(location = 1) out vec4 guideB;
vec4 smoothField(sampler2D field) {
  vec2 delta = 0.72 * pixel();
  return 0.25 * (texture(field, uv + delta) + texture(field, uv - delta)
       + texture(field, uv + vec2(delta.x, -delta.y)) + texture(field, uv + vec2(-delta.x, delta.y)));
}
void main() {
  guideA = smoothField(a);
  guideB = smoothField(b);
}`;

export const separateColorsShader = `${header}
layout(location = 0) out vec4 pigmentA;
layout(location = 1) out vec4 pigmentB;
layout(location = 2) out vec4 velocity;

struct Ink { vec4 first; float fifth; };
Ink inkAt(sampler2D first, sampler2D fifth, vec2 cell) {
  return Ink(sampleAt(first, cell), sampleAt(fifth, cell).r);
}

// Swap equal amounts through a shared face, sending each pigment toward its
// own phase. The per-face budget keeps the update nonnegative without clipping.
Ink exchange(Ink left, Ink right, Ink leftGuide, Ink rightGuide, float influence) {
  if (influence <= 0.0) return Ink(vec4(0), 0.0);
  float leftVolume = phase(leftGuide.first, leftGuide.fifth);
  float rightVolume = phase(rightGuide.first, rightGuide.fifth);
  if (min(leftVolume, rightVolume) < 0.001) return Ink(vec4(0), 0.0);
  vec4 preference = rightGuide.first / rightVolume - leftGuide.first / leftVolume;
  float preferenceFifth = rightGuide.fifth / rightVolume - leftGuide.fifth / leftVolume;
  vec4 fromLeft = left.first * smoothstep(vec4(0.024), vec4(0.22), preference);
  vec4 fromRight = right.first * smoothstep(vec4(0.024), vec4(0.22), -preference);
  float fifthLeft = left.fifth * smoothstep(0.024, 0.22, preferenceFifth);
  float fifthRight = right.fifth * smoothstep(0.024, 0.22, -preferenceFifth);
  float totalLeft = phase(fromLeft, fifthLeft);
  float totalRight = phase(fromRight, fifthRight);
  float exchangeable = min(totalLeft, totalRight);
  if (exchangeable < 0.00001) return Ink(vec4(0), 0.0);
  float amount = 0.24 * separation * influence * exchangeable;
  float leftScale = amount / totalLeft;
  float rightScale = amount / totalRight;
  return Ink(leftScale * fromLeft - rightScale * fromRight, leftScale * fifthLeft - rightScale * fifthRight);
}

float exchangeInfluence(vec2 axis) {
  float age = faceAge(c, vec2(0), axis);
  return activation(age) * strokeFade(age);
}

void main() {
  velocity = cellAt(c);
  if (activation(velocity.w) <= 0.0) {
    pigmentA = cellAt(a);
    pigmentB = cellAt(b);
    return;
  }
  Ink center = inkAt(a, b, vec2(0));
  Ink guide = inkAt(d, e, vec2(0));
  Ink left = exchange(inkAt(a, b, -east), center, inkAt(d, e, -east), guide, exchangeInfluence(-east));
  Ink right = exchange(center, inkAt(a, b, east), guide, inkAt(d, e, east), exchangeInfluence(east));
  Ink bottom = exchange(inkAt(a, b, -north), center, inkAt(d, e, -north), guide, exchangeInfluence(-north));
  Ink top = exchange(center, inkAt(a, b, north), guide, inkAt(d, e, north), exchangeInfluence(north));
  pigmentA = center.first + left.first - right.first + bottom.first - top.first;
  pigmentB = vec4(center.fifth + left.fifth - right.fifth + bottom.fifth - top.fifth, cellAt(b).g, 0, 0);
}`;

export const volumeShader = `${header}
layout(location = 0) out vec4 result;
layout(location = 1) out vec4 filmState;

float separatingContact(vec2 axis) {
  vec4 minus = sampleAt(a, -axis), plus = sampleAt(a, axis);
  float fifthMinus = sampleAt(b, -axis).r, fifthPlus = sampleAt(b, axis).r;
  float unlike = phase(minus, fifthMinus) * phase(plus, fifthPlus) - dot(minus, plus) - fifthMinus * fifthPlus;
  vec2 flowDelta = sampleAt(c, axis).xy - sampleAt(c, -axis).xy;
  vec2 normal = normalize(axis);
  float stretch = dot(flowDelta, normal);
  float slip = abs(dot(flowDelta, vec2(-normal.y, normal.x)));
  float pulling = max(0.0, stretch + 0.32 * slip);
  return smoothstep(0.08, 0.64, unlike) * smoothstep(0.035, 0.21, pulling);
}

void main() {
  vec4 fifth = cellAt(b);
  float mass = clamp(phase(cellAt(a), fifth.r), 0.0, 1.0);
  float influence = activation(cellAt(c).w);
  if (influence <= 0.0) {
    result = vec4(mass, 0, 0, 0);
    filmState = vec4(0);
    return;
  }
  float combed = clamp(-fifth.g, 0.0, 1.0);
  float mobility = influence * mass * (1.0 - mass) * (1.0 - 0.90 * combed);
  float opening = 0.0;
  float wetting = smoothstep(0.48, 0.96, separation);
  if (wetting > 0.0) {
    // Clear liquid enters as unlike colors pull past or away from each other.
    // A resting or compressing contact stays flush.
    float straight = max(separatingContact(1.47 * east), separatingContact(1.47 * north));
    float diagonal = max(separatingContact(vec2(1.04, 1.04)), separatingContact(vec2(1.04, -1.04)));
    opening = wetting * max(straight, diagonal);
  }
  // Remember whether a gap is opening so a one-frame change in strain
  // cannot repeatedly toggle the visible edge.
  float strain = mix(max(0.0, fifth.g), opening, opening > fifth.g ? 0.15 : 0.055);
  float film = wetting * smoothstep(0.22, 0.67, strain);
  float credit = mobility * (1.0 - 0.98 * film);
  float reaction = ribbons ? 0.36 : 0.42;
  float regularization = reaction * mobility * (2.0 * mass - 1.0) * (1.0 - 0.72 * film);
  float drainage = 0.29 * influence * film * mass * (1.0 - combed);
  filmState = vec4(fifth.g < 0.0 ? fifth.g : strain, 0, 0, 0);
  result = vec4(mass, credit, regularization, drainage);
}`;

export const sumShader = `${header}
out vec4 result;
void main() {
  ivec2 origin = ivec2(gl_FragCoord.xy) * 2;
  ivec2 size = textureSize(a, 0);
  result = vec4(0);
  for (int y = 0; y < 2; y++) {
    for (int x = 0; x < 2; x++) {
      ivec2 tile = origin + ivec2(x, y);
      if (all(lessThan(tile, size))) result += texelFetch(a, tile, 0);
    }
  }
}`;

export const refineShader = `${header}
layout(location = 0) out vec4 pigmentA;
layout(location = 1) out vec4 pigmentB;
layout(location = 2) out vec4 velocity;
void main() {
  vec4 first = cellAt(a);
  vec4 second = cellAt(b);
  float fifth = second.r;
  float mass = phase(first, fifth);
  vec4 local = cellAt(f);
  velocity = cellAt(e);
  if (activation(velocity.w) <= 0.0) {
    pigmentA = first;
    pigmentB = second;
    return;
  }
  vec4 totals = texelFetch(c, ivec2(0), 0);
  float goal = texelFetch(d, ivec2(0), 0).r;
  // Redistribute wax displaced by the bath film onto free surfaces,
  // keeping the global volume constraint out of the contact line.
  float response = 0.85 * (goal - totals.x) - totals.z + totals.w;
  float limit = mix(0.35, 0.78, smoothstep(0.48, 0.96, separation));
  float correction = clamp(response / max(totals.y, 0.0001), -0.35, limit);
  float amount = clamp(mass + local.z - local.w + correction * local.y, 0.0, 1.0);
  float ratio = amount / max(mass, 0.00001);
  pigmentA = first * ratio;
  pigmentB = vec4(fifth * ratio, cellAt(g).r, 0, 0);
}`;

export const brushShader = (photo = false) => `${header}
${photo ? "#define PHOTO_PIGMENTS" : ""}
layout(location = 0) out vec4 pigmentA;
layout(location = 1) out vec4 pigmentB;
layout(location = 2) out vec4 velocity;
uniform vec2 point, motion;
uniform float radius, strength, toolFlow, smudgeStep;
uniform bool addWake;
uniform int tool, ink;
${brushMap}
${cubicSampling}
${pigmentRanking}

void pullPigments(vec2 point) {
  vec3 xs, ys, wx, wy;
  cubicCoordinates(point, xs, ys, wx, wy);
  pigmentA = reconstruct(a, xs, ys, wx, wy);
#ifndef PHOTO_PIGMENTS
  pigmentB.r = reconstruct(b, xs, ys, wx, wy).r;
  float total = phase(pigmentA, pigmentB.r);
  float divisor = fullCanvas && total > 0.001 ? total : max(1.0, total);
  pigmentA /= divisor;
  pigmentB.r /= divisor;
  if (fullCanvas && total <= 0.001) fillPigments(pigmentA, pigmentB.r);
#endif
}

void resolveCombPigments() {
  float total = phase(pigmentA, pigmentB.r);
  vec2 leaders = leadingPigments(pigmentA, pigmentB.r) / max(total, 0.001);
  // Repeated remapping can accumulate traces of several inks in one cell.
  // Compress that mixture while leaving two-color boundaries alone.
  float crowding = smoothstep(0.055, 0.19, 1.0 - leaders.x - leaders.y);
  float confidence = smoothstep(0.02, 0.20, leaders.x - leaders.y);
  float amount = 0.36 * separation * crowding * confidence;
  vec4 firstSquared = pigmentA * pigmentA;
  float fifthSquared = pigmentB.r * pigmentB.r;
  float mass = total / max(0.000001, phase(firstSquared, fifthSquared));
  pigmentA = mix(pigmentA, firstSquared * mass, amount);
  pigmentB.r = mix(pigmentB.r, fifthSquared * mass, amount);
}

struct SmudgeInk { vec4 first; float fifth; };

float smudgeStream(vec2 corner, vec2 scale, vec2 direction) {
  vec2 offset = (corner - point) * scale;
  vec2 wall = min(corner, 1.0 - corner) * scale;
  float taper = smoothstep(0.0, radius, min(wall.x, wall.y));
  float falloff = max(0.0, 1.0 - dot(offset, offset) / (radius * radius));
  return dot(offset, direction) * taper * falloff * falloff;
}

SmudgeInk smudgeFlux(vec2 cell, vec2 axis, vec2 scale, vec2 direction) {
  vec2 corner = uv + (cell + 0.5) * pixel();
  vec2 tangent = vec2(1.0 - axis.x, 1.0 - axis.y);
  float speed = (axis.x - axis.y) * (smudgeStream(corner, scale, direction)
              - smudgeStream(corner - tangent * pixel(), scale, direction));
  speed *= smudgeStep / (pixel().y * pixel().y);
  vec2 upwind = speed >= 0.0 ? cell : cell + axis;
  vec2 downwind = speed >= 0.0 ? cell + axis : cell;
  vec2 outside = 2.0 * upwind - downwind;
  vec4 from = sampleAt(a, upwind), back = from - sampleAt(a, outside).rgba;
  vec4 forward = sampleAt(a, downwind) - from;
  float fifth = sampleAt(b, upwind).r;
  float backFifth = fifth - sampleAt(b, outside).r;
  float forwardFifth = sampleAt(b, downwind).r - fifth;
  float correction = 0.5 * (1.0 - abs(speed));
  vec4 slope = 0.5 * (sign(back) + sign(forward)) * min(abs(back), abs(forward));
  float slopeFifth = 0.5 * (sign(backFifth) + sign(forwardFifth)) * min(abs(backFifth), abs(forwardFifth));
  vec4 first = from + correction * slope;
  fifth += correction * slopeFifth;
  float total = 1.0;
#ifndef PHOTO_PIGMENTS
  if (fullCanvas) total = max(0.001, phase(first, fifth));
#endif
  return SmudgeInk(speed * first / total, speed * fifth / total);
}

void smudgePigments(vec2 scale, vec2 displacement) {
  vec2 direction = vec2(-displacement.y, displacement.x);
  SmudgeInk right = smudgeFlux(vec2(0), east, scale, direction);
  SmudgeInk left = smudgeFlux(-east, east, scale, direction);
  SmudgeInk top = smudgeFlux(vec2(0), north, scale, direction);
  SmudgeInk bottom = smudgeFlux(-north, north, scale, direction);
  pigmentA += left.first - right.first + bottom.first - top.first;
  pigmentB.r += left.fifth - right.fifth + bottom.fifth - top.fifth;
}

void main() {
  vec2 scale = vec2(4.0 / 3.0, 1.0);
  vec2 offset = (uv - point) * scale;
  float r = length(offset);
  float weight = 1.0 - smoothstep(0.0, radius, r);
  pigmentA = cellAt(a);
  pigmentB = cellAt(b);
  velocity = cellAt(c);
  bool stirring = tool != 8 || dot(motion, motion) > 0.0;
  float wake = stirring ? toolFlow : 0.0;
  float reach = radius * mix(1.16, 1.65, wake);
  if (tool == 6) reach = max(reach, radius + pixel().y);
  if (r >= reach) return;
  float history = velocity.w;
  float grip = paintGrip();
  if (tool == 6) {
    smudgePigments(scale, motion * (1.6 * strength * mix(1.0, 1.65, grip)));
    if (!addWake) return;
  }
  if (activation(history) <= 0.0) velocity.xy = vec2(0.0);
  if (tool == 5) {
    float drop = radius * mix(0.30, 0.74, strength);
    float coverage = 1.0 - smoothstep(drop - pixel().y, drop + pixel().y, r);
    vec4 chosen = vec4(float(ink == 0), float(ink == 1), float(ink == 2), float(ink == 3));
    pigmentA = mix(pigmentA, chosen, coverage);
    pigmentB.r = mix(pigmentB.r, float(ink == 4), coverage);
    pigmentB.g *= 1.0 - coverage;
    velocity.xy += offset * weight * mix(1.8, 3.0, wake) * strength;
  } else if (tool == 8 && weight > 0.0 && dot(motion, motion) > 0.0) {
    vec2 axis = normalize(motion);
    float along = dot(offset, axis) / radius;
    float across = dot(offset, vec2(-axis.y, axis.x)) / radius;
    float tooth = smoothstep(0.36, 0.91, 0.5 + 0.5 * cos(across * 15.70796325));
    float edge = (1.0 - smoothstep(0.52, 0.99, abs(along)))
               * (1.0 - smoothstep(0.52, 0.99, abs(across)))
               * (1.0 - smoothstep(0.83, 1.0, r / radius));
    vec2 shift = motion * strength * (mix(4.2 + 1.5 * grip, 2.1, wake) * tooth * edge);
    if (dot(shift, shift) > 0.00000001) {
      pullPigments(uv - shift / scale);
#ifndef PHOTO_PIGMENTS
      resolveCombPigments();
#endif
      pigmentB.g = mix(min(pigmentB.g, -0.98 * edge), max(0.0, pigmentB.g), wake);
      velocity.xy *= 1.0 - 0.92 * edge * (1.0 - wake);
      velocity.xy += shift * (2.8 * grip);
    }
  } else if (weight > 0.0 && tool != 8) {
    float stretch = tool == 6 ? 1.65 : 1.28;
    float gripFalloff = mix(1.0, weight, 0.65 * grip);
    vec2 source = brushSource(tool, offset, motion, radius, strength * mix(1.0, stretch, grip) * gripFalloff, weight);
    vec2 displaced = point + source / scale;
    if (tool != 6) pullPigments(displaced);
    pigmentB.g = texture(b, displaced).g;
    pigmentB.g = mix(pigmentB.g, max(0.0, pigmentB.g), min(1.0, 4.0 * weight));
    velocity = texture(c, displaced);
    if (activation(velocity.w) <= 0.0) velocity.xy = vec2(0.0);
    // Pull the pigment immediately while imparting only a small wake in thick paint.
    velocity.xy += (offset - source) * mix(mix(23.0, 32.0, wake), 3.5, grip);
  }
  if (wake > 0.0) {
    // The teeth shape the stroke, while this broader impulse stirs the surrounding liquid.
    float falloff = 1.0 - smoothstep(0.0, reach, r);
    vec2 impulse = 12.0 * motion;
    if (tool == 5) impulse = 3.0 * offset;
    if (tool == 7) impulse = 4.0 * vec2(offset.y, -offset.x);
    velocity.xy += impulse * (strength * wake * falloff);
  }
  float contact = 1.0 - smoothstep(mix(0.70, 0.42, grip) * radius, mix(reach, 0.94 * radius, grip), r);
  float activationWeight = tool == 8 ? max(wake, float(stirring) * grip * 0.55) : mix(1.0, 0.64, grip);
  velocity.w = max(history, contact * activationWeight);
  velocity.xy = clamp(velocity.xy, vec2(-0.44), vec2(0.44));
}`;

export const releaseShader = `${header}
out vec4 velocity;
uniform vec2 point, motion;
uniform float radius;
uniform bool smudge;

const vec2 scale = vec2(4.0 / 3.0, 1.0);

vec2 jetCoordinates(vec2 position, vec2 axis, vec2 extent, float lead) {
  vec2 offset = (position - point) * scale - axis * lead;
  return vec2(dot(offset, axis), dot(offset, vec2(-axis.y, axis.x))) / extent;
}

float stream(vec2 position, vec2 axis, vec2 extent, float lead) {
  vec2 jet = jetCoordinates(position, axis, extent, lead);
  float taper = max(0.0, 1.0 - dot(jet, jet));
  vec2 wall = min(position, 1.0 - position) * scale;
  return jet.y * extent.y * taper * taper * smoothstep(0.0, extent.y, min(wall.x, wall.y));
}

void main() {
  velocity = cellAt(a);
  float speed = length(motion);
  float power = smoothstep(${minimumCoastSpeed}, 0.64, speed);
  if (power <= 0.0) return;
  vec2 axis = motion / speed;
  float grip = paintGrip();
  // Extend the forward jet on fast flicks without raising the solver's
  // velocity limit. The added reach fades out as the liquid gets thicker.
  float fluidity = smudge ? pow(1.0 - viscosity, 1.45) : 0.0;
  float flick = smoothstep(0.45, 1.10, speed) * (1.0 - smoothstep(0.05, 0.60, viscosity));
  flick *= smudge ? 1.0 : 0.65;
  float wake = power * (2.0 - power);
  vec2 baseExtent = radius * (mix(vec2(1.20, 0.74), vec2(0.73, 0.48), grip) * mix(0.60, 1.0, wake)
                              + fluidity * wake * vec2(1.55, 0.48));
  vec2 extraExtent = min(radius, 0.11) * flick * vec2(1.85, 0.66);
  vec2 extent = baseExtent + extraExtent;
  float lead = (0.24 + 0.13 * fluidity * wake) * baseExtent.x + 0.72 * extraExtent.x;
  vec2 h = pixel();
  vec2 corner = uv + 0.5 * h;
  float here = stream(corner, axis, extent, lead);
  vec2 jet = vec2(here - stream(corner - h * north, axis, extent, lead),
                  stream(corner - h * east, axis, extent, lead) - here) / h.y;
  float weight = 1.0 - smoothstep(0.56, 1.10, length(jetCoordinates(uv, axis, extent, lead)));
  if (weight <= 0.0) return;
  if (activation(velocity.w) <= 0.0) velocity.xy = vec2(0.0);
  float impulse = mix(0.40, 0.23, grip) + 0.76 * fluidity + 0.86 * flick;
  velocity.xy = clamp(velocity.xy + jet * power * impulse, vec2(-0.44), vec2(0.44));
  velocity.w = max(velocity.w, weight * (mix(0.93, 0.66, grip) + 0.07 * fluidity) * wake);
}`;

export const photoDisplayShader = `${header}
const int inkCount = ${PHOTO_COLOR_COUNT};
uniform vec3 palette[inkCount];
out vec4 color;
void main() {
  vec4 groups[3] = vec4[3](texture(a, uv), texture(b, uv), texture(c, uv));
  float amounts[inkCount];
  vec2 leaders = vec2(0.0);
  ivec2 leadingInks = ivec2(-1);
  for (int ink = 0; ink < inkCount; ink++) {
    float amount = groups[ink / 4][ink % 4] + float(ink) * 0.00007;
    amounts[ink] = amount;
    if (amount > leaders.x) {
      leaders = vec2(amount, leaders.x);
      leadingInks = ivec2(ink, leadingInks.x);
    } else if (amount > leaders.y) {
      leaders.y = amount;
      leadingInks.y = ink;
    }
  }
  vec3 material = vec3(0.0);
  float coverage = 0.0;
  for (int ink = 0; ink < inkCount; ink++) {
    float margin = amounts[ink] - 0.5 * (leaders.x + leaders.y);
    float edge = max(0.00015, 0.8 * fwidth(margin));
    float weight = smoothstep(-edge, edge, margin);
    if (ink != leadingInks.x && ink != leadingInks.y) weight = 0.0;
    coverage += weight;
    material += weight * palette[ink];
  }
  color = vec4(pow(clamp(material / max(coverage, 0.001), 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
}`;

export const waxDisplayShader = `${header}
uniform vec3 palette[6];
out vec4 color;
${cubicSampling}
${pigmentRanking}

// At tight bends and ridges, the second difference measures how much the
// pigment changes inside a grid cell. Give those details fractional coverage.
vec4 ridgeWidth(sampler2D field, vec4 center) {
  vec4 across = sampleAt(field, -east) + sampleAt(field, east) - 2.0 * center;
  vec4 along = sampleAt(field, -north) + sampleAt(field, north) - 2.0 * center;
  return 0.28 * max(abs(across), abs(along));
}

void sharpenBoundary(vec4 first, float fifth, vec4 ridge, float ridgeFifth,
                     out vec4 coverage, out float coverageFifth) {
  vec2 strongest = leadingPigments(first, fifth);
  float midpoint = 0.5 * (strongest.x + strongest.y);
  vec4 margin = first - midpoint;
  float marginFifth = fifth - midpoint;

  // Resolve broad contours at output-pixel scale and smooth cell-sized ridges.
  vec4 aa = max(vec4(0.001), 0.85 * fwidth(margin) + ridge);
  float aaFifth = max(0.001, 0.85 * fwidth(marginFifth) + ridgeFifth);
  vec4 edge = smoothstep(-aa, aa, margin);
  float edgeFifth = smoothstep(-aaFifth, aaFifth, marginFifth);

  vec4 rates = fwidth(first);
  float rate = max(max(max(rates.x, rates.y), max(rates.z, rates.w)), fwidth(fifth));
  vec2 gridPerPixel = fwidth(uv) * vec2(textureSize(a, 0));
  float slope = rate / max(0.001, max(gridPerPixel.x, gridPerPixel.y));
  float sharpness = 0.97 * separation * smoothstep(0.065, 0.28, slope);
  float exponent = 1.0 + 1.40 * separation;
  // Keep weaker pigments from tinting a stronger phase. The edge coverage
  // still resolves both colors at a narrow contact.
  float floorWeight = strongest.x - 0.24;
  vec4 primary = smoothstep(vec4(floorWeight), vec4(strongest.x), first);
  float primaryFifth = smoothstep(floorWeight, strongest.x, fifth);
  coverage = mix(pow(first, vec4(exponent)) * mix(vec4(1.0), primary, 0.94 * separation), edge, sharpness);
  coverageFifth = mix(pow(fifth, exponent) * mix(1.0, primaryFifth, 0.94 * separation), edgeFifth, sharpness);

  // Use the leading phase in crowded or diffuse mixtures, with a narrow
  // transition where phases trade places. A small fixed bias resolves ties.
  float crowded = smoothstep(0.055, 0.18, 1.0 - strongest.x - strongest.y);
  float diffuse = smoothstep(0.10, 0.32, strongest.y) * (1.0 - smoothstep(0.06, 0.19, slope));
  float resolve = separation * max(crowded, diffuse);
  vec4 biasedFirst = first + vec4(0.0, 0.0012, 0.0024, 0.0036);
  float biasedFifth = fifth + 0.0048;
  vec2 leaders = leadingPigments(biasedFirst, biasedFifth);
  float divider = 0.5 * (leaders.x + leaders.y);
  vec4 narrow = max(vec4(0.00035), 0.9 * fwidth(margin) + min(0.13 * ridge, 0.018));
  float narrowFifth = max(0.00035, 0.9 * fwidth(marginFifth) + min(0.018, 0.13 * ridgeFifth));
  vec4 resolved = smoothstep(-narrow, narrow, biasedFirst - divider);
  float resolvedFifth = smoothstep(-narrowFifth, narrowFifth, biasedFifth - divider);
  // Match the scale of the original coverage before mixing the two.
  float originalMass = phase(coverage, coverageFifth);
  float resolvedScale = originalMass / max(0.001, phase(resolved, resolvedFifth));
  coverage = mix(coverage, resolved * resolvedScale, resolve);
  coverageFifth = mix(coverageFifth, resolvedFifth * resolvedScale, resolve);
}

void main() {
  vec4 first = texture(a, uv);
  float fifth = texture(b, uv).r;
  float total = phase(first, fifth);
  float dominant = max(max(first.x, first.y), max(max(first.z, first.w), fifth));
  vec4 ridge = vec4(0.0);
  float ridgeFifth = 0.0;
  if (total > 0.002 && (total < 0.998 || dominant < total - 0.002)) {
    if (separation > 0.0 && dominant < total - 0.002) {
      ridge = ridgeWidth(a, first);
      ridgeFifth = ridgeWidth(b, vec4(fifth, 0, 0, 0)).r;
    }
    vec3 xs, ys, wx, wy;
    cubicCoordinates(uv, xs, ys, wx, wy);
    first = reconstruct(a, xs, ys, wx, wy);
    fifth = reconstruct(b, xs, ys, wx, wy).r;
    total = phase(first, fifth);
  }
  vec4 crisp;
  float crispFifth;
  float occupied = max(0.001, total);
  sharpenBoundary(max(first, vec4(0.0)) / occupied, max(0.0, fifth) / occupied,
                  ridge / occupied, ridgeFifth / occupied, crisp, crispFifth);
  vec3 material = (palette[0] * crisp.x + palette[1] * crisp.y + palette[2] * crisp.z
                 + palette[3] * crisp.w + palette[4] * crispFifth) / max(phase(crisp, crispFifth), 0.001);
  if (fullCanvas) {
    color = vec4(pow(clamp(material, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
    return;
  }
  vec2 gradient = vec2(wax(east) - wax(-east), wax(north) - wax(-north));
  float rim = clamp(length(gradient), 0.0, 1.0);
  float light = dot(gradient, vec2(0.38, -0.66));
  vec3 bath = palette[5];
  vec3 waxColor = material * ((ribbons ? 0.99 : 0.91) + light * 0.36)
      + vec3((ribbons ? 0.009 : 0.035) + rim * 0.075 + max(0.0, light) * 0.12);
  float edge = clamp(0.68 * fwidth(total), 0.045, 0.12);
  float coverage = smoothstep(0.50 - edge, 0.50 + edge, total);
  color = vec4(pow(clamp(mix(bath, waxColor, coverage), 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
}`;
