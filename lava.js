import {
  brushShader, divergenceShader, geometryShader, momentumShader, pressureShader,
  projectShader, seedShader, transportShader, waxDisplayShader,
} from "./lava-shaders.js?v=4";

export const LAVA_PATTERN = 10;

export function createLava(gl, compileProgram, displayWidth, displayHeight) {
  const width = displayWidth >= 1000 ? 192 : 144;
  const height = width * 3 / 4;
  const textureNames = ["a", "b", "c", "d"];
  const seed = compileProgram(seedShader, []);
  const geometry = compileProgram(geometryShader, ["a", "b"]);
  const forces = compileProgram(momentumShader, ["a", "b"]);
  const divergence = compileProgram(divergenceShader, ["a"]);
  const pressure = compileProgram(pressureShader, ["a", "b"]);
  const project = compileProgram(projectShader, ["a", "b"]);
  const transport = compileProgram(transportShader, textureNames);
  const brushProgram = compileProgram(brushShader, ["a", "b", "c", "point", "motion", "radius", "strength", "tool", "ink"]);
  const display = compileProgram(waxDisplayShader, ["a", "b", "palette[0]"]);

  let current = state();
  let next = state();
  let pressureFront = field();
  let pressureBack = field();
  const interfaceField = field();
  const provisionalVelocity = field();
  const divergenceField = field();
  const spare = [];
  let accumulator = 0;

  function framebuffer(textures) {
    const frame = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    const attachments = textures.map((texture, i) => {
      const attachment = gl.COLOR_ATTACHMENT0 + i;
      gl.framebufferTexture2D(gl.FRAMEBUFFER, attachment, gl.TEXTURE_2D, texture, 0);
      return attachment;
    });
    gl.drawBuffers(attachments);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error("Could not allocate the floating-point fluid buffers.");
    }
    return frame;
  }

  function field() {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, width, height);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return { texture, frame: framebuffer([texture]) };
  }

  function state() {
    const fields = [field(), field(), field()];
    return {
      fields,
      all: framebuffer(fields.map(f => f.texture)),
      ink: framebuffer(fields.slice(0, 2).map(f => f.texture)),
    };
  }

  function run(program, target, sources, setUniforms) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.viewport(0, 0, target ? width : displayWidth, target ? height : displayHeight);
    gl.useProgram(program.handle);
    sources.forEach((source, i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, source.texture);
      gl.uniform1i(program.uniforms[textureNames[i]], i);
    });
    setUniforms?.(program.uniforms);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function clearPressure() {
    gl.bindFramebuffer(gl.FRAMEBUFFER, pressureFront.frame);
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
    accumulator = 0;
  }

  function reset() {
    run(seed, current.all, []);
    clearPressure();
  }

  function step() {
    const [inkA, inkB, velocity] = current.fields;
    const projected = next.fields[2];
    run(geometry, interfaceField.frame, [inkA, inkB]);
    run(forces, provisionalVelocity.frame, [velocity, interfaceField]);
    run(divergence, divergenceField.frame, [provisionalVelocity]);
    for (let i = 0; i < 14; i++) {
      run(pressure, pressureBack.frame, [pressureFront, divergenceField]);
      [pressureFront, pressureBack] = [pressureBack, pressureFront];
    }
    run(project, projected.frame, [provisionalVelocity, pressureFront]);
    run(transport, next.ink, [inkA, inkB, projected, interfaceField]);
    [current, next] = [next, current];
  }

  function advance(seconds, amount) {
    const stepsPerSecond = (width / 192) * (22 + 83 * amount);
    accumulator = Math.min(4, accumulator + seconds * stepsPerSecond);
    while (accumulator >= 1) {
      step();
      accumulator -= 1;
    }
  }

  function brush(mode, point, motion, radius, strength, ink) {
    run(brushProgram, next.all, current.fields, u => {
      gl.uniform2fv(u.point, point);
      gl.uniform2fv(u.motion, motion);
      gl.uniform1f(u.radius, radius);
      gl.uniform1f(u.strength, strength);
      gl.uniform1i(u.tool, mode);
      gl.uniform1i(u.ink, ink);
    });
    [current, next] = [next, current];
  }

  function snapshot() {
    const saved = spare.pop() ?? state();
    current.fields.forEach((source, i) => {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, source.frame);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, saved.fields[i].frame);
      gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    });
    return saved;
  }

  function restore(saved) {
    spare.push(current);
    current = saved;
    clearPressure();
  }

  return {
    reset, advance, brush, snapshot, restore,
    settleBrush: () => { for (let i = 0; i < 4; i++) step(); },
    recycle: saved => spare.push(saved),
    render: colors => run(display, null, current.fields.slice(0, 2), u => gl.uniform3fv(u["palette[0]"], colors)),
  };
}
