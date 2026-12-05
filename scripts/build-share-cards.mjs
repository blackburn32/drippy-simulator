import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { patternNames, themes } from "../setup.js";

const site = new URL("https://blackburn32.github.io/drippy-simulator/");
const root = fileURLToPath(new URL("../", import.meta.url));
const browser = process.argv[2] ?? (process.platform === "win32"
  ? join(process.env["ProgramFiles(x86)"], "Microsoft/Edge/Application/msedge.exe")
  : "chromium");
const profile = await mkdtemp(join(tmpdir(), "drippysim-cards-"));
const palettes = [...themes.map((_, index) => `palette-${index + 1}`), "bw", "bw-inverted"];
const expected = new Set(Object.keys(patternNames).flatMap(pattern =>
  palettes.map(palette => `${pattern}/${palette}`)));

function card(pattern, palette) {
  const path = `share/${pattern}/${palette}/`;
  const title = `${patternNames[pattern]} · DrippySim`;
  const description = "Open this liquid marbling setup in DrippySim.";
  const app = new URL(`../../../?pattern=${pattern}`, new URL(path, site));
  if (palette === "bw" || palette === "bw-inverted") {
    app.searchParams.set("mono", palette === "bw" ? "1" : "2");
  } else {
    app.searchParams.set("palette", palette.at(-1));
  }
  const defaults = JSON.stringify([...app.searchParams]);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${title}</title>
  <meta property="og:type" content="website">
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${description}">
  <meta property="og:image" content="${new URL(path + "preview.png", site)}">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="Starting artwork for ${patternNames[pattern]}">
  <meta name="twitter:card" content="summary_large_image">
  <script>
    const url = new URL("../../../", location.href);
    url.search = location.search;
    for (const [key, value] of ${defaults}) if (!url.searchParams.has(key)) url.searchParams.set(key, value);
    location.replace(url);
  </script>
</head>
<body><a href="../../../${app.search.replaceAll("&", "&amp;")}">Open ${patternNames[pattern]} in DrippySim</a></body>
</html>
`;
}

const renderer = `<!doctype html><script type="module">
import { createEngine } from "/engine.js";
import { liquidDefaults } from "/lava.js";
import { patterns, themes, shownPalette, linearPalette } from "/setup.js";
try {
  const canvas = document.createElement("canvas");
  const engine = createEngine(canvas, 1200);
  if (!engine.supportsLava) throw new Error("The rendering browser needs floating-point WebGL.");
  engine.configureFill(true, false);
  const card = document.createElement("canvas");
  card.width = 1200;
  card.height = 630;
  const ctx = card.getContext("2d");
  for (const [name, pattern] of Object.entries(patterns)) {
    engine.configureLiquid(liquidDefaults[pattern]);
    engine.preset(pattern, 17);
    for (const palette of ${JSON.stringify(palettes)}) {
      const mono = palette === "bw" ? 1 : palette === "bw-inverted" ? 2 : 0;
      engine.render(linearPalette(shownPalette(themes[mono ? 0 : Number(palette.at(-1)) - 1], mono)), 0, 0);
      ctx.drawImage(canvas, 0, 135, 1200, 630, 0, 0, 1200, 630);
      const image = await new Promise(resolve => card.toBlob(resolve, "image/png"));
      const response = await fetch("/capture/" + name + "/" + palette, { method: "POST", body: image });
      if (!response.ok) throw new Error("Could not save " + name + "/" + palette);
    }
  }
} catch (error) {
  await fetch("/failed", {method:"POST", body:String(error)});
}
</script>`;

let resolveBuild;
let rejectBuild;
const done = new Promise((resolve, reject) => { resolveBuild = resolve; rejectBuild = reject; });
const server = createServer(async (request, response) => {
  try {
    const path = new URL(request.url, "http://localhost").pathname;
    if (request.method === "GET" && path === "/") {
      response.writeHead(200, { "content-type": "text/html" }).end(renderer);
    } else if (request.method === "GET" && /^\/[\w-]+\.js$/.test(path)) {
      const source = await readFile(join(root, path.slice(1)));
      response.writeHead(200, { "content-type": "text/javascript" }).end(source);
    } else if (request.method === "POST" && path === "/failed") {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      response.writeHead(200).end();
      rejectBuild(new Error(Buffer.concat(chunks).toString()));
    } else if (request.method === "POST" && expected.has(path.slice(9)) && path.startsWith("/capture/")) {
      const key = path.slice(9);
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const png = Buffer.concat(chunks);
      if (png.readUInt32BE(0) !== 0x89504e47 || png.readUInt32BE(16) !== 1200 || png.readUInt32BE(20) !== 630) {
        throw new Error("Unexpected preview image format for " + key);
      }
      const directory = join(root, "share", key);
      await mkdir(directory, { recursive: true });
      await writeFile(join(directory, "preview.png"), png);
      await writeFile(join(directory, "index.html"), card(...key.split("/")));
      expected.delete(key);
      response.writeHead(200).end();
      if (!expected.size) resolveBuild();
    } else {
      response.writeHead(404).end();
    }
  } catch (error) {
    response.writeHead(500).end();
    rejectBuild(error);
  }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const child = spawn(browser, [
  "--headless=new", "--no-first-run", "--disable-extensions", "--disable-background-networking",
  "--use-angle=swiftshader", "--enable-unsafe-swiftshader",
  `--user-data-dir=${profile}`, `http://127.0.0.1:${server.address().port}/`,
], { stdio: ["ignore", "ignore", "inherit"], windowsHide: true });
child.once("error", rejectBuild);
child.once("exit", code => rejectBuild(new Error(`Renderer exited with code ${code}`)));
const timeout = setTimeout(() => rejectBuild(new Error("Timed out while rendering share cards.")), 60000);
try {
  await done;
  console.log("Rendered all 28 share cards.");
} finally {
  clearTimeout(timeout);
  child.kill();
  server.close();
}
