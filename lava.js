import {
  brushShader, carryShader, colorGuideShader, divergenceShader, fillShader, geometryShader, momentumShader, pressureShader,
  patternSeedShader, photoDisplayShader, photoSeedShader, projectShader, refineShader, releaseShader, seedShader, separateColorsShader, stopCarryShader,
  sumShader, transportShader, volumeShader, waxDisplayShader,
} from "./lava-shaders.js?v=38";

export const LAVA_PATTERN = 10;
export const RIBBONS_PATTERN = 11;
export const PHOTO_PATTERN = 13;
export const RELEASE_STROKE = 9;
export const isSeedPattern = pattern => Number.isInteger(pattern) && pattern >= 0 && pattern <= 4;
export const isFluidPattern = pattern => isSeedPattern(pattern) || pattern === LAVA_PATTERN
  || pattern === RIBBONS_PATTERN || pattern === PHOTO_PATTERN;
const colorDefaults = { viscosity: 45, mixing: 0 };
const patternDefaults = { ...colorDefaults, tension: 30, buoyancy: 29 };
export const liquidDefaults = {
  1: patternDefaults,
  2: patternDefaults,
  3: patternDefaults,
  4: patternDefaults,
  0: patternDefaults,
  [LAVA_PATTERN]: { ...colorDefaults, tension: 68, buoyancy: 50 },
  [RIBBONS_PATTERN]: { ...colorDefaults, tension: 23, buoyancy: 50 },
  [PHOTO_PATTERN]: patternDefaults,
};

const localSteps = 150;

export function createLava(gl, compileProgram, displayWidth, displayHeight) {
  const width = displayWidth >= 1000 ? 256 : 192;
  const height = width * 3 / 4;
  const carrySteps = Math.round(780 * width / 192);
  const textureNames = ["a", "b", "c", "d", "e", "f", "g"];
  const seed = compileProgram(seedShader, ["ribbons", "fullCanvas"]);
  const seedPattern = compileProgram(patternSeedShader, ["a", "b", "gridStep", "fullCanvas"]);
  const fill = compileProgram(fillShader, ["a", "b", "c"]);
  const geometry = compileProgram(geometryShader, ["a", "b", "separation"]);
  const carry = compileProgram(carryShader, ["a", "viscosity"]);
  const stopCarry = compileProgram(stopCarryShader, ["a", "b", "c", "currentFlow"]);
  const forces = compileProgram(momentumShader, [
    "a", "b", "c", "d", "e", "ribbons", "liquid", "separation", "currentFlow", "carryMomentum", "wakeDecay", "toolFlow", "viscosity",
  ]);
  const divergence = compileProgram(divergenceShader, ["a"]);
  const pressure = compileProgram(pressureShader, ["a", "b", "c", "currentFlow"]);
  const project = compileProgram(projectShader, ["a", "b", "currentFlow"]);
  const transportUniforms = [
    "a", "b", "c", "ribbons", "liquid", "currentFlow", "fullCanvas", "carryMomentum", "viscosity",
  ];
  const transport = compileProgram(transportShader(), transportUniforms);
  const colorGuide = compileProgram(colorGuideShader, ["a", "b"]);
  const separateColors = compileProgram(separateColorsShader, [
    "a", "b", "c", "d", "e", "separation", "currentFlow", "carryMomentum",
  ]);
  const measure = compileProgram(volumeShader, ["a", "b", "c", "ribbons", "separation", "currentFlow"]);
  const reduce = compileProgram(sumShader, ["a"]);
  const refine = compileProgram(refineShader, [...textureNames, "separation", "currentFlow"]);
  const brushUniforms = [
    "a", "b", "c", "point", "motion", "radius", "strength", "tool", "ink", "currentFlow", "fullCanvas",
    "toolFlow", "separation", "viscosity", "smudgeStep", "addWake",
  ];
  const brushProgram = compileProgram(brushShader(), brushUniforms);
  const release = compileProgram(releaseShader, ["a", "point", "motion", "radius", "currentFlow", "viscosity"]);
  const display = compileProgram(waxDisplayShader, ["a", "b", "palette[0]", "ribbons", "separation", "fullCanvas"]);
  const seedPhoto = compileProgram(photoSeedShader, ["a", "gridStep"]);
  const transportPhoto = compileProgram(transportShader(true), transportUniforms);
  const brushPhoto = compileProgram(brushShader(true), brushUniforms);
  const displayPhoto = compileProgram(photoDisplayShader, [...textureNames.slice(0, 5), "palette[0]", "inkCount"]);

  let current = state();
  let next = state();
  let pressureFront = field();
  let pressureBack = field();
  const interfaceField = field();
  const colorStressField = field();
  const interfaceFrame = framebuffer([interfaceField.texture, colorStressField.texture]);
  const guideFields = [field(), field()];
  const guideFrame = framebuffer(guideFields.map(layer => layer.texture));
  const provisionalVelocity = field();
  const carriedVelocity = field();
  const vorticity = field();
  const carryFrame = framebuffer([carriedVelocity.texture, vorticity.texture]);
  const divergenceField = field();
  const volumeLayers = [field()];
  const filmState = field();
  const volumeFrame = framebuffer([volumeLayers[0].texture, filmState.texture]);
  while (volumeLayers.at(-1).width > 1 || volumeLayers.at(-1).height > 1) {
    const previous = volumeLayers.at(-1);
    volumeLayers.push(field(Math.ceil(previous.width / 2), Math.ceil(previous.height / 2)));
  }
  const waxGoal = field(1, 1);
  const spare = [];
  const photoSpare = [];
  let photoInk = [];
  let photoScratch = [];
  let inkCount = 0;
  let accumulator = 0;
  let remainingSteps = 0;
  let wakeDuration = carrySteps;
  let waxAdded = false;
  let refineNext = false;
  let ribbons = false;
  let separation = 0;
  let toolFlow = 0;
  let viscosityAmount = 0;
  let paintGrip = 0;
  let carryMomentum = false;
  let carryRunning = false;
  let fullCanvas = false;
  const liquid = new Float32Array(4);
  const currentFlow = new Float32Array(2);
  configure(liquidDefaults[LAVA_PATTERN]);

  function configure({ viscosity, mixing, tension, buoyancy }) {
    viscosityAmount = viscosity / 100;
    const thick = Math.max(0, (viscosityAmount - 0.45) / 0.55);
    paintGrip = thick * thick * (3 - 2 * thick);
    const newDuration = Math.round(carrySteps * (1 - 0.71 * paintGrip));
    if (carryRunning) remainingSteps = Math.ceil(remainingSteps * newDuration / wakeDuration);
    wakeDuration = newDuration;
    const paint = Math.min(1, viscosity / 60);
    toolFlow = 1 - paint * paint * (3 - 2 * paint);
    // Keep explicit diffusion within the grid solver's stable range.
    const miscibility = Math.min(1, mixing / 65);
    separation = 1 - miscibility * miscibility * (3 - 2 * miscibility);
    const diffusion = 0.00075 * mixing;
    liquid.set([0.025 + 0.205 * Math.sqrt(viscosityAmount), diffusion, 0.0038 * tension, 0.02 * buoyancy]);
  }

  function configureCurrent(pattern, strength) {
    currentFlow[0] = pattern;
    currentFlow[1] = pattern === 0 ? 0 : strength;
  }

  function configureMomentum(enabled) {
    if (carryMomentum === enabled) return;
    carryMomentum = enabled;
    if (enabled && remainingSteps > 0) {
      startCarry();
    } else if (!enabled && carryRunning) {
      stopStrokeMotion();
    }
  }

  function startCarry() {
    // This bound schedules frames. It does not control the strength of a wake.
    remainingSteps = wakeDuration;
    carryRunning = true;
  }

  function configureFill(enabled, applyToArtwork) {
    if (fullCanvas === enabled) return;
    fullCanvas = enabled;
    if (!applyToArtwork) return;
    if (enabled) {
      run(fill, next.all, current.fields);
      [current, next] = [next, current];
    } else {
      updateGoal();
      refineNext = false;
    }
  }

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

  function field(targetWidth = width, targetHeight = height) {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, targetWidth, targetHeight);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return { texture, frame: framebuffer([texture]), width: targetWidth, height: targetHeight };
  }

  function state() {
    const fields = [field(), field(), field()];
    return {
      fields,
      all: framebuffer(fields.map(f => f.texture)),
      ink: framebuffer(fields.slice(0, 2).map(f => f.texture)),
    };
  }

  function run(program, target, sources, setUniforms, size) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.viewport(0, 0, size?.width ?? (target ? width : displayWidth), size?.height ?? (target ? height : displayHeight));
    gl.useProgram(program.handle);
    if (program.uniforms.ribbons) gl.uniform1i(program.uniforms.ribbons, Number(ribbons));
    if (program.uniforms.liquid) gl.uniform4fv(program.uniforms.liquid, liquid);
    if (program.uniforms.separation) gl.uniform1f(program.uniforms.separation, separation);
    if (program.uniforms.toolFlow) gl.uniform1f(program.uniforms.toolFlow, toolFlow);
    if (program.uniforms.viscosity) gl.uniform1f(program.uniforms.viscosity, viscosityAmount);
    if (program.uniforms.currentFlow) gl.uniform2fv(program.uniforms.currentFlow, currentFlow);
    if (program.uniforms.carryMomentum) gl.uniform1i(program.uniforms.carryMomentum, Number(carryRunning));
    if (program.uniforms.wakeDecay) gl.uniform1f(program.uniforms.wakeDecay, 1.05 / wakeDuration);
    if (program.uniforms.fullCanvas) gl.uniform1i(program.uniforms.fullCanvas, Number(fullCanvas));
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

  function copyField(source, target) {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, source.frame);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, target.frame);
    gl.blitFramebuffer(0, 0, source.width, source.height, 0, 0, target.width, target.height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
  }

  function stopStrokeMotion() {
    run(stopCarry, next.all, current.fields);
    [current, next] = [next, current];
    clearPressure();
    remainingSteps = 0;
    carryRunning = false;
  }

  function photoFields(count) {
    return Array.from({ length: count }, () => photoSpare.pop() ?? field());
  }

  function reset(pattern, sourceTextures, photoCount = 0) {
    ribbons = pattern === RIBBONS_PATTERN || pattern === PHOTO_PATTERN || isSeedPattern(pattern);
    photoSpare.push(...photoInk, ...photoScratch);
    inkCount = photoCount;
    photoInk = photoFields(Math.ceil(inkCount / 4));
    photoScratch = photoFields(photoInk.length);
    const seedGrid = u => gl.uniform2f(u.gridStep, 1 / width, 1 / height);
    if (sourceTextures) {
      const sources = sourceTextures.map(texture => ({ texture }));
      run(seedPattern, current.all, sources.slice(0, 2), seedGrid);
      photoInk.forEach((layer, index) => run(seedPhoto, layer.frame, [sources[index + 2]], seedGrid));
    } else {
      run(seed, current.all, []);
    }
    clearPressure();
    if (!fullCanvas) updateGoal();
    else waxAdded = false;
    refineNext = false;
    remainingSteps = 0;
    carryRunning = false;
  }

  function measureVolume() {
    run(measure, volumeFrame, current.fields);
    for (let index = 1; index < volumeLayers.length; index++) {
      const level = volumeLayers[index];
      run(reduce, level.frame, [volumeLayers[index - 1]], undefined, level);
    }
    return volumeLayers.at(-1);
  }

  function updateGoal() {
    const measured = measureVolume();
    copyField(measured, waxGoal);
    waxAdded = false;
  }

  function step() {
    if (waxAdded) updateGoal();
    const [inkA, inkB, velocity] = current.fields;
    const projected = next.fields[2];
    let sourceVelocity = velocity;
    if (carryRunning) {
      run(carry, carryFrame, [velocity]);
      sourceVelocity = carriedVelocity;
    }
    run(geometry, interfaceFrame, [inkA, inkB]);
    run(forces, provisionalVelocity.frame, [sourceVelocity, interfaceField, colorStressField, vorticity, inkB]);
    run(divergence, divergenceField.frame, [provisionalVelocity]);
    for (let i = 0; i < 18; i++) {
      run(pressure, pressureBack.frame, [pressureFront, divergenceField, provisionalVelocity]);
      [pressureFront, pressureBack] = [pressureBack, pressureFront];
    }
    run(project, projected.frame, [provisionalVelocity, pressureFront]);
    run(transport, next.ink, [inkA, inkB, projected]);
    if (inkCount) {
      photoInk.forEach((layer, index) => run(transportPhoto, photoScratch[index].frame, [layer, inkB, projected]));
      [photoInk, photoScratch] = [photoScratch, photoInk];
    }
    [current, next] = [next, current];
    if (separation > 0) {
      run(colorGuide, guideFrame, current.fields.slice(0, 2));
      run(separateColors, next.all, [...current.fields, ...guideFields]);
      [current, next] = [next, current];
    }
    if (!fullCanvas && refineNext) {
      const volume = measureVolume();
      const [first, second, motion] = current.fields;
      run(refine, next.all, [first, second, volume, waxGoal, motion, volumeLayers[0], filmState]);
      [current, next] = [next, current];
    }
    refineNext = !refineNext;
  }

  function advance(seconds, amount) {
    const circulating = currentFlow[1] !== 0;
    if (!remainingSteps && !circulating) return;
    const stepsPerSecond = (width / 192) * (22 + 83 * amount);
    accumulator = Math.min(4, accumulator + seconds * stepsPerSecond);
    while (accumulator >= 1 && (remainingSteps > 0 || circulating)) {
      step();
      accumulator -= 1;
      if (remainingSteps > 0) remainingSteps -= 1;
      if (!remainingSteps && carryRunning) stopStrokeMotion();
    }
  }

  function brush(mode, point, motion, radius, strength, ink) {
    if (mode === RELEASE_STROKE) {
      if (!carryMomentum) return;
      startCarry();
      const velocity = current.fields[2];
      run(release, provisionalVelocity.frame, [velocity], u => {
        gl.uniform2fv(u.point, point);
        gl.uniform2fv(u.motion, motion);
        gl.uniform1f(u.radius, radius);
      });
      copyField(provisionalVelocity, velocity);
      return;
    }
    if (mode !== 8 || motion[0] !== 0 || motion[1] !== 0) {
      if (carryMomentum) startCarry();
      else remainingSteps = localSteps + Math.round(85 * toolFlow);
    }
    // Keep direct Smudge transport within the conservative stencil's speed limit.
    const travel = mode === 6 ? Math.hypot(...motion) * height * 1.6 * strength * (1 + 0.65 * paintGrip) : 0;
    const passes = Math.max(1, Math.ceil(travel / 0.30));
    for (let pass = 0; pass < passes; pass++) {
      const stamp = (u, selectedInk) => {
        gl.uniform2fv(u.point, point);
        gl.uniform2fv(u.motion, motion);
        gl.uniform1f(u.radius, radius);
        gl.uniform1f(u.strength, strength);
        gl.uniform1i(u.tool, mode);
        gl.uniform1i(u.ink, selectedInk);
        gl.uniform1f(u.smudgeStep, 1 / passes);
        gl.uniform1i(u.addWake, Number(pass === passes - 1));
      };
      run(brushProgram, next.all, current.fields, u => stamp(u, ink % 5));
      if (inkCount) {
        const [, film, velocity] = current.fields;
        photoInk.forEach((layer, index) => run(brushPhoto, photoScratch[index].frame,
          [layer, film, velocity], u => stamp(u, ink - 4 * index)));
        [photoInk, photoScratch] = [photoScratch, photoInk];
      }
      [current, next] = [next, current];
    }
    if (mode === 5 && !fullCanvas) waxAdded = true;
  }

  function snapshot() {
    const saved = spare.pop() ?? state();
    current.fields.forEach((source, i) => copyField(source, saved.fields[i]));
    const savedPhoto = photoFields(photoInk.length);
    photoInk.forEach((source, index) => copyField(source, savedPhoto[index]));
    return { state: saved, photoInk: savedPhoto, inkCount, ribbons, remainingSteps, carryRunning, wakeDuration, fullCanvas };
  }

  function restore(saved) {
    spare.push(current);
    current = saved.state;
    photoSpare.push(...photoInk, ...photoScratch);
    photoInk = saved.photoInk;
    photoScratch = photoFields(photoInk.length);
    inkCount = saved.inkCount;
    ribbons = saved.ribbons;
    fullCanvas = saved.fullCanvas;
    clearPressure();
    if (!fullCanvas) updateGoal();
    else waxAdded = false;
    refineNext = false;
    carryRunning = carryMomentum && saved.remainingSteps > 0;
    remainingSteps = saved.remainingSteps;
    if (carryRunning) {
      if (saved.carryRunning) remainingSteps = Math.ceil(remainingSteps * wakeDuration / saved.wakeDuration);
      else startCarry();
    }
    if (saved.carryRunning && !carryMomentum) stopStrokeMotion();
  }

  return {
    reset, advance, brush, snapshot, restore, configure, configureCurrent, configureMomentum, configureFill,
    get moving() { return remainingSteps > 0 || currentFlow[1] !== 0; },
    settleBrush: () => { for (let i = 0; i < 4; i++) step(); },
    recycle: saved => {
      spare.push(saved.state);
      photoSpare.push(...saved.photoInk);
    },
    render: colors => {
      if (!inkCount) {
        run(display, null, current.fields.slice(0, 2), u => gl.uniform3fv(u["palette[0]"], colors));
        return;
      }
      const sources = Array.from({ length: 5 }, (_, index) => photoInk[index] ?? photoInk[0]);
      run(displayPhoto, null, sources, u => {
        gl.uniform3fv(u["palette[0]"], colors);
        gl.uniform1i(u.inkCount, inkCount);
      });
    },
  };
}
