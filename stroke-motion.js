const sampleWindow = 64;
const recentWindow = 24;
export const minimumCoastSpeed = 0.12;

export function recordStrokePoint(samples, point, time) {
  const previous = samples.at(-1);
  if (time <= previous.time) {
    previous.point = point;
    return;
  }
  samples.push({ point, time });
  const cutoff = time - sampleWindow;
  // Keep one point before the window so the velocity is independent of event cadence.
  while (samples.length > 2 && samples[1].time <= cutoff) samples.shift();
}

function positionAt(samples, time) {
  const next = samples.findIndex(sample => sample.time >= time);
  if (next === 0) return samples[0].point;
  const start = samples[next - 1];
  const end = samples[next];
  const fraction = (time - start.time) / (end.time - start.time);
  return start.point.map((value, axis) => value + fraction * (end.point[axis] - value));
}

export function strokeReleaseVelocity(samples) {
  const { point, time } = samples.at(-1);
  const start = positionAt(samples, time - sampleWindow);
  const recent = positionAt(samples, time - recentWindow);
  return point.map((value, axis) => {
    const average = (value - start[axis]) / sampleWindow;
    const ending = (value - recent[axis]) / recentWindow;
    return (0.35 * average + 0.65 * ending) * 1000 * (axis === 0 ? 4 / 3 : 1);
  });
}
