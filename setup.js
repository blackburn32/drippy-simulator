export const themes = [
  ["#34176a", "#7948e9", "#fc7347", "#ffdab0", "#eca3dd", "#211430"],
  ["#1a5661", "#31aa91", "#f48160", "#ffe3a1", "#b3e4d8", "#16343e"],
  ["#45256f", "#b34882", "#ef4e59", "#ffb767", "#f9dfba", "#241a37"],
  ["#0f4355", "#3a68d4", "#ceef63", "#fcf2c7", "#78d5c6", "#192845"],
  ["#642d41", "#be5c6e", "#ce8139", "#ffe4c4", "#b5b4db", "#301e2b"],
];

export const patterns = { rings: 3, feather: 4, ribbons: 11, lava: 10 };
export const patternNames = { rings: "Rings", feather: "Feather", ribbons: "Ribbons", lava: "Lava Lamp" };
const brushNames = ["drop", "smudge", "swirl", "comb"];
const colorList = /^(?:[0-9a-f]{6}\.){4,19}[0-9a-f]{6}$/i;
export const photoColorCounts = [5, 10, 20];

export function shownPalette(colors, mono) {
  if (!mono) return colors;
  const pair = mono === 2 ? ["#ffffff", "#000000"] : ["#000000", "#ffffff"];
  return colors.map((_, index) => pair[index % 2]);
}

export function linearPalette(colors) {
  return new Float32Array(colors.flatMap(color =>
    [1, 3, 5].map(start => (Number.parseInt(color.slice(start, start + 2), 16) / 255) ** 2.2)
  ));
}

function numberParam(params, key, min, max, fallback) {
  const value = params.get(key);
  if (!value || !/^\d{1,3}$/.test(value)) return fallback;
  const number = Number(value);
  return number >= min && number <= max ? number : fallback;
}

export function hostedImageURL(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return undefined;
    url.hash = "";
    return url.href;
  } catch {
    return undefined;
  }
}

function decodeColors(value, counts) {
  if (!colorList.test(value)) return undefined;
  const colors = value.toLowerCase().split(".");
  if (counts.includes(colors.length)) return colors.map(color => "#" + color);
}

function encodeColors(colors) {
  return colors.map(color => color.slice(1)).join(".");
}

export function readSetup(url, defaultPlaying = true) {
  const params = url.searchParams;
  const [pathPattern, pathPalette] = url.pathname.match(/\/share\/([^/]+)\/([^/]+)(?:\/|$)/)?.slice(1) ?? [];
  const pattern = params.get("pattern") ?? pathPattern;
  const preset = Object.hasOwn(patterns, pattern) ? pattern : "ribbons";
  const pathTheme = /^palette-[1-5]$/.test(pathPalette) ? Number(pathPalette.at(-1)) - 1 : 0;
  const theme = numberParam(params, "palette", 1, themes.length, pathTheme + 1) - 1;
  const colors = decodeColors(params.get("colors"), [5]) ?? themes[theme].slice(0, 5);
  const image = hostedImageURL(params.get("image"));
  const photoColors = image && decodeColors(params.get("photoColors"), photoColorCounts);
  const mono = numberParam(params, "mono", 0, 2, pathPalette === "bw" ? 1 : pathPalette === "bw-inverted" ? 2 : 0);
  const tool = params.get("brush");
  return {
    pattern: patterns[preset], theme, colors: [...colors, themes[theme][5]], mono,
    image, photoColors,
    brush: brushNames.includes(tool) ? tool : "swirl",
    ink: numberParam(params, "ink", 1, photoColors?.length ?? 5, 1) - 1,
    size: numberParam(params, "size", 5, 100, 38),
    viscosity: numberParam(params, "viscosity", 0, 100, 45),
    current: numberParam(params, "current", 0, 4, preset === "lava" ? 2 : 0),
    intensity: numberParam(params, "intensity", 0, 100, 45),
    reversed: params.get("reverse") === "1",
    playing: numberParam(params, "motion", 0, 1, Number(defaultPlaying)) === 1,
  };
}

export function setupURL(base, setup) {
  const preset = Object.keys(patterns).find(key => patterns[key] === setup.pattern) ?? "ribbons";
  const theme = themes[setup.theme];
  const custom = setup.colors.slice(0, 5).some((color, index) => color !== theme[index]);
  const palette = setup.mono === 2 ? "bw-inverted" : setup.mono ? "bw" : `palette-${setup.theme + 1}`;
  const url = new URL(setup.image ? "./" : `share/${preset}/${palette}/`, base);
  if (setup.image) {
    url.searchParams.set("image", setup.image);
    url.searchParams.set("pattern", preset);
    if (setup.photoColors) url.searchParams.set("photoColors", encodeColors(setup.photoColors));
    if (setup.mono) url.searchParams.set("mono", setup.mono);
  }
  if (setup.image || setup.mono || custom) url.searchParams.set("palette", setup.theme + 1);
  if (custom) url.searchParams.set("colors", encodeColors(setup.colors.slice(0, 5)));
  const fields = {
    brush: setup.brush, ink: setup.ink + 1, size: setup.size, viscosity: setup.viscosity,
    current: setup.current, intensity: setup.intensity, reverse: Number(setup.reversed), motion: Number(setup.playing),
  };
  for (const [name, value] of Object.entries(fields)) url.searchParams.set(name, value);
  return url;
}
