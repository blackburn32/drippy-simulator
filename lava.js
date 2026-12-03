export const LAVA_PATTERN = 10;
export const LAVA_BODY_COUNT = 7;
const TAU = 2 * Math.PI;
const channels = [
  { from: -0.27, to: -0.12, radius: 0.17, sway: 0.105, frequency: 0.70, offset: 0.12 },
  { from: 0.34, to: 0.37, radius: 0.133, sway: -0.102, frequency: 0.58, offset: 0.57 },
  { from: -0.20, to: -0.11, radius: 0.087, sway: 0.16, frequency: 0.70, offset: 0.40 },
];

function ease(value) {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

// x, y, horizontal radius, vertical radius, in units of the tray height.
export function updateLavaBodies(bodies, time) {
  const breathe = Math.sin(time * 0.7);
  bodies.set([
    -0.27, -0.545, 0.28 + breathe * 0.012, 0.205,
    0.34, -0.57, 0.235 - breathe * 0.012, 0.182,
    -0.105, 0.592, 0.30, 0.199 + breathe * 0.009,
    0.39, 0.595, 0.247, 0.183 - breathe * 0.011,
  ]);

  channels.forEach(({ from, to, radius, sway, frequency, offset }, index) => {
    const turns = time * frequency / TAU + offset;
    const phase = turns - Math.floor(turns);
    const rise = phase - 0.075 * Math.sin(phase * TAU);
    const x = from + (to - from) * rise + sway * Math.sin(rise * TAU);
    const y = -0.56 + 1.17 * rise;
    const mass = radius * ease(phase / 0.11) * ease((1 - phase) / 0.12);
    const stretch = Math.sin(phase * Math.PI);
    bodies.set([x, y, mass * (1 - 0.13 * stretch), mass * (1 + 0.24 * stretch)], (index + 4) * 4);
  });
}
