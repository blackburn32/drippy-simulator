import { vertexShader, pigmentShader, displayShader } from "./shaders.js?v=16";
import { createLava, isFluidPattern, isSeedPattern, PHOTO_PATTERN } from "./lava.js?v=44";

export function createEngine(canvas, width) {
  canvas.width = width;
  canvas.height = width * 3 / 4;
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false });
  if (!gl) throw new Error("WebGL 2 is unavailable.");

  const height = canvas.height;
  const scale = [width / height, 1];
  const attachments = [gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1];
  const vertex = compile(gl.VERTEX_SHADER, vertexShader);
  const pigment = program(pigmentShader, ["previousA", "previousB", "scale", "point", "direction", "radius", "strength", "seed", "selectedInk", "mode"]);
  const display = program(displayShader, ["previousA", "previousB", "palette[0]", "flowTime", "flowAmount"]);
  let lava;
  if (gl.getExtension("EXT_color_buffer_float")) {
    try {
      lava = createLava(gl, program, width, height);
    } catch (error) {
      console.warn("The floating-point lava simulation could not start.", error);
    }
  }
  let usingLava = false;
  gl.deleteShader(vertex);
  gl.viewport(0, 0, width, height);

  let current = buffer();
  const scratch = buffer();
  const reusable = [];

  function compile(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(shader));
    }
    return shader;
  }

  function program(source, names) {
    const fragment = compile(gl.FRAGMENT_SHADER, source);
    const handle = gl.createProgram();
    gl.attachShader(handle, vertex);
    gl.attachShader(handle, fragment);
    gl.linkProgram(handle);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(handle));
    }
    const uniforms = Object.fromEntries(names.map(name => [name, gl.getUniformLocation(handle, name)]));
    gl.useProgram(handle);
    gl.uniform1i(uniforms.previousA, 0);
    gl.uniform1i(uniforms.previousB, 1);
    return { handle, uniforms };
  }

  function buffer() {
    const frame = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    const textures = attachments.map(attachment => {
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, attachment, gl.TEXTURE_2D, texture, 0);
      return texture;
    });
    gl.drawBuffers(attachments);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error("Could not allocate the pigment buffers.");
    }
    return { frame, textures };
  }

  function bindTextures(textures) {
    textures.forEach((texture, unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
    });
  }

  function copy(from, to, x, y, right, top) {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from.frame);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to.frame);
    for (const attachment of attachments) {
      gl.readBuffer(attachment);
      // WebGL requires inactive entries to preserve the attachment's index.
      const outputs = attachments.map(output => output === attachment ? output : gl.NONE);
      gl.drawBuffers(outputs);
      gl.blitFramebuffer(x, y, right, top, x, y, right, top, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    }
    gl.drawBuffers(attachments);
  }

  function preset(mode, seed) {
    usingLava = Boolean(lava) && isFluidPattern(mode);
    if (usingLava && !isSeedPattern(mode)) {
      lava.reset(mode);
      return;
    }
    gl.viewport(0, 0, width, height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, current.frame);
    bindTextures(scratch.textures);
    gl.useProgram(pigment.handle);
    gl.uniform2fv(pigment.uniforms.scale, scale);
    gl.uniform1i(pigment.uniforms.mode, mode);
    gl.uniform1f(pigment.uniforms.seed, seed);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (usingLava) lava.reset(mode, current.textures);
  }

  function importPhoto(image) {
    const textures = [image.first, image.fifth, ...image.layers].map(data => {
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, image.width, image.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return texture;
    });
    try {
      lava.reset(PHOTO_PATTERN, textures);
      usingLava = true;
    } finally {
      textures.forEach(texture => gl.deleteTexture(texture));
    }
  }

  function brush(mode, point, direction, radius, strength, ink) {
    if (usingLava) {
      lava.brush(mode, point, direction, radius, strength, ink);
      return;
    }
    const reach = radius * height * (mode === 5 ? 2.2 : 1) + 2;
    const x = Math.max(0, Math.floor(point[0] * width - reach));
    const y = Math.max(0, Math.floor(point[1] * height - reach));
    const right = Math.min(width, Math.ceil(point[0] * width + reach));
    const top = Math.min(height, Math.ceil(point[1] * height + reach));
    if (x >= right || y >= top) return;

    gl.viewport(0, 0, width, height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, scratch.frame);
    bindTextures(current.textures);
    gl.useProgram(pigment.handle);
    const u = pigment.uniforms;
    gl.uniform1i(u.mode, mode);
    gl.uniform2fv(u.point, point);
    gl.uniform2fv(u.direction, direction);
    gl.uniform1f(u.radius, radius);
    gl.uniform1f(u.strength, strength);
    gl.uniform1i(u.selectedInk, ink);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(x, y, right - x, top - y);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.SCISSOR_TEST);
    copy(scratch, current, x, y, right, top);
  }

  function render(colors, time, amount) {
    if (usingLava) {
      lava.render(colors);
      return;
    }
    gl.viewport(0, 0, width, height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    bindTextures(current.textures);
    gl.useProgram(display.handle);
    gl.uniform3fv(display.uniforms["palette[0]"], colors);
    gl.uniform1f(display.uniforms.flowTime, time);
    gl.uniform1f(display.uniforms.flowAmount, amount);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function snapshot() {
    if (usingLava) return { lava: true, frame: lava.snapshot() };
    const saved = reusable.pop() ?? buffer();
    copy(current, saved, 0, 0, width, height);
    return { lava: false, frame: saved };
  }

  function restore(saved) {
    usingLava = saved.lava;
    if (usingLava) {
      lava.restore(saved.frame);
      return;
    }
    reusable.push(current);
    current = saved.frame;
  }

  function recycle(saved) {
    if (saved.lava) lava.recycle(saved.frame);
    else reusable.push(saved.frame);
  }

  return {
    preset, importPhoto, brush, render, snapshot, restore, recycle,
    supportsLava: Boolean(lava),
    get moving() { return !usingLava || lava.moving; },
    configureLiquid: settings => lava?.configure(settings),
    configureCurrent: (pattern, strength) => lava?.configureCurrent(pattern, strength),
    configureMomentum: enabled => lava?.configureMomentum(enabled),
    configureFill: (enabled, applyToArtwork) => lava?.configureFill(enabled, applyToArtwork),
    releaseStroke: (point, motion, radius, smudge) => { if (usingLava) lava.releaseStroke(point, motion, radius, smudge); },
    advance: (seconds, amount) => { if (usingLava) lava.advance(seconds, amount); },
    settleBrush: () => { if (usingLava) lava.settleBrush(); },
  };
}
