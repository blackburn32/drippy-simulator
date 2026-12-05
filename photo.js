import { PHOTO_COLOR_COUNT } from "./setup.js?v=4";

const width = 256;
const height = 192;
const maxBytes = 24 * 1024 * 1024;

async function downloadImage(url, signal) {
  let response;
  try {
    response = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer", signal });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new Error("Couldn't read this image. Use a direct HTTPS image link from a host that allows cross-origin access.");
  }
  if (!response.ok || !response.body) throw new Error("Couldn't open this image link.");
  const reader = response.body.getReader();
  const chunks = [];
  let bytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) throw new Error("Choose an image smaller than 24 MB.");
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return new Blob(chunks, { type: response.headers.get("content-type") ?? "" });
}

function distance(first, second) {
  return 0.30 * (first[0] - second[0]) ** 2
       + 0.59 * (first[1] - second[1]) ** 2
       + 0.11 * (first[2] - second[2]) ** 2;
}

function nearest(pixel, centers) {
  let closest = 0;
  let best = Infinity;
  for (let index = 0; index < centers.length; index++) {
    const error = distance(pixel, centers[index]);
    if (error < best) {
      best = error;
      closest = index;
    }
  }
  return closest;
}

function makeBucket(pixels) {
  const low = [255, 255, 255], high = [0, 0, 0];
  for (const pixel of pixels) {
    for (let channel = 0; channel < 3; channel++) {
      low[channel] = Math.min(low[channel], pixel[channel]);
      high[channel] = Math.max(high[channel], pixel[channel]);
    }
  }
  const spans = high.map((value, channel) => value - low[channel]);
  const channel = spans.indexOf(Math.max(...spans));
  return { pixels, channel, score: spans[channel] * Math.sqrt(pixels.length) };
}

function extractPalette(samples, count) {
  const buckets = [makeBucket(samples)];
  while (buckets.length < count) {
    buckets.sort((first, second) => second.score - first.score);
    const { pixels, channel } = buckets.shift();
    pixels.sort((first, second) => first[channel] - second[channel]);
    const middle = Math.ceil(pixels.length / 2);
    buckets.push(makeBucket(pixels.slice(0, middle)), makeBucket(pixels.slice(middle)));
  }
  const centers = buckets.map(({ pixels }) => {
    const sum = [0, 0, 0];
    for (const pixel of pixels) for (let channel = 0; channel < 3; channel++) sum[channel] += pixel[channel];
    return sum.map(value => value / pixels.length);
  });
  for (let pass = 0; pass < 4; pass++) {
    const totals = centers.map(() => [0, 0, 0, 0]);
    for (const sample of samples) {
      const total = totals[nearest(sample, centers)];
      for (let channel = 0; channel < 3; channel++) total[channel] += sample[channel];
      total[3]++;
    }
    totals.forEach(([red, green, blue, count], index) => {
      if (count) centers[index] = [red / count, green / count, blue / count];
    });
  }
  return centers;
}

export function photoPigments(data) {
  const samples = [];
  for (let offset = 0; offset < data.length; offset += 16) samples.push(data.slice(offset, offset + 3));
  const centers = extractPalette(samples, PHOTO_COLOR_COUNT);
  const colors = centers.map(color =>
    "#" + color.map(value => Math.round(value).toString(16).padStart(2, "0")).join(""));
  const first = new Uint8Array(data.length);
  const fifth = new Uint8Array(data.length);
  const layers = Array.from({ length: Math.ceil(PHOTO_COLOR_COUNT / 4) }, () => new Uint8Array(data.length));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const source = (y * width + x) * 4;
      const destination = ((height - 1 - y) * width + x) * 4;
      const ink = nearest(data.subarray(source, source + 3), centers);
      // The pressure solver uses the same five interface fields at every photo depth.
      const phase = ink % 5;
      if (phase === 4) fifth[destination] = 255;
      else first[destination + phase] = 255;
      layers[ink >> 2][destination + (ink % 4)] = 255;
    }
  }
  return { width, height, first, fifth, layers, colors };
}

export async function readPhoto(source, signal) {
  const file = typeof source === "string" ? await downloadImage(source, signal) : source;
  if (file.size > maxBytes) throw new Error("Choose an image smaller than 24 MB.");
  if (file.type === "image/svg+xml") throw new Error("Choose a photo in a raster format such as JPEG, PNG, or WebP.");
  let image;
  try {
    image = await createImageBitmap(file);
  } catch {
    throw new Error("Couldn't decode this photo. Try a JPEG, PNG, or WebP.");
  }
  try {
    signal.throwIfAborted();
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
    const scale = Math.max(width / image.width, height / image.height);
    const w = image.width * scale, h = image.height * scale;
    ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
    return ctx.getImageData(0, 0, width, height).data;
  } finally {
    image.close();
  }
}
