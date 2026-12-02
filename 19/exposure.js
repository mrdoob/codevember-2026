import { StorageBufferAttribute } from 'three/webgpu';
import { Fn, Loop, dot, exp, exp2, float, log2, max, mix, storage, texture, uniform, vec2, vec3 } from 'three/tsl';

// The camera's automatic exposure and white balance, as a photographer's
// camera meters each scene in the canyon.
//   exposure  the light runs from the sunlit rim at 100,000 lux down to
//             corners a thousand times darker, and the photographs are
//             exposed for the walls in view. The log-average luminance of
//             the lit pass (cd/m²), weighted towards the middle of the
//             frame, sets the EV100 that renders it as middle grey
//             (EV100 = log2(L · 100 / 12.5)).
//   balance   in there everything is red, and a camera balancing the frame
//             towards grey pulls the red back: what little skylight reaches
//             the shade comes out violet and magenta, as in the
//             photographs. Partial grey-world: the channels' log averages
//             are pulled `strength` of the way to their luminance.
// Both ease towards the metered values over a second or two. Measured on
// the GPU from a grid of points into a small buffer that the grade reads the
// next frame, so nothing waits on a readback.
const COLUMNS = 32, ROWS = 18, HEADROOM = 3.9;

export function createAutoExposure(sceneTexture, depthTexture = null) {
  // EV100, then the white balance gains (r, g, b).
  const buffer = new StorageBufferAttribute(new Float32Array([8, 1, 1, 1, 0, 0]), 1);
  const state = storage(buffer, 'float', 6);
  const dt = uniform(0), rate = uniform(1.2), compensation = uniform(0), reset = uniform(1), strength = uniform(.45);
  const meter = Fn(() => {
    const sum = vec3(0).toVar(), weight = float(0).toVar(), cubes = float(0).toVar();
    Loop(COLUMNS, ROWS, ({ i, j }) => {
      const at = vec2(float(i).add(.5).div(COLUMNS), float(j).add(.5).div(ROWS));
      const rgb = texture(sceneTexture, at).level(0).rgb.max(1e-3).min(4e3);
      // Centre-weighted; the sky through the crack and the hot spots of
      // sun on the sand count, but cannot drag the walls into darkness.
      const d = at.sub(.5).mul(vec2(1.1, 1.3));
      const w = exp(dot(d, d).negate());
      // (The sky through the crack, and the sunlit rock 30 m up round it,
      // weigh a fifth: the photographers let them go to white and expose
      // for the walls round them. The depth is perspective, near .05 m,
      // far 400 m.)
      const depthHere = depthTexture ? texture(depthTexture, at).level(0).r : float(0);
      const away = float(.05 * 400).div(float(400).sub(depthHere.mul(400 - .05)));
      const sky = away.smoothstep(18, 26).mul(-.8).add(1);
      sum.addAssign(log2(rgb).mul(w).mul(sky));
      weight.addAssign(w.mul(sky));
      const l = dot(rgb, vec3(.2126, .7152, .0722));
      // (Within 20 m or so only: the sunlit sand and the fins that catch the
      // sun are what the photographers expose for; the sky and the sunlit rim 30 m up the crack are let go to
      // white. The depth is perspective, near .05 m, far 400 m.)
      const z = depthTexture ? texture(depthTexture, at).level(0).r : float(0);
      const distance = float(.05 * 400).div(float(400).sub(z.mul(400 - .05)));
      const near = distance.smoothstep(12, 16).oneMinus().mul(z.lessThan(.99999).select(float(1), float(0)));
      const h = l.mul(near);
      cubes.addAssign(h.mul(h).mul(h).mul(w));
    });
    const logs = sum.div(weight).toVar();
    const mean = log2(dot(exp2(logs), vec3(.2126, .7152, .0722))).toVar();
    // Then the same, each sample held within two stops under and one over
    // that: a bright crack, a minority of the frame, pulls the exposure down
    // only so far, as a camera's matrix metering lets it (the photographers
    // let the crack go to white and expose for the walls round it).
    const clipped = float(0).toVar(), clippedWeight = float(0).toVar();
    Loop(COLUMNS, ROWS, ({ i, j }) => {
      const at = vec2(float(i).add(.5).div(COLUMNS), float(j).add(.5).div(ROWS));
      const l = log2(dot(texture(sceneTexture, at).level(0).rgb.max(1e-3).min(4e3), vec3(.2126, .7152, .0722)));
      const d = at.sub(.5).mul(vec2(1.1, 1.3)), w = exp(dot(d, d).negate());
      clipped.addAssign(l.clamp(mean.sub(1), mean.add(.4)).mul(w)); clippedWeight.addAssign(w);
    });
    const logL = clipped.div(clippedWeight);
    const highlights = log2(cubes.div(weight).max(1e-9)).div(3);
    state.element(4).assign(logL); state.element(5).assign(highlights);
    // And not so bright that the sunlit rock and sand (a cube mean of the
    // luminance: they weigh in, a wall in the shade hardly) stand more than
    // HEADROOM stops over the middle: exposed for the walls in the shade, a
    // frame with sunlit sand in it came out light and flat.
    const held = max(logL, highlights.sub(HEADROOM)).toVar();
    const target = held.add(Math.log2(100 / 12.5)).sub(compensation);
    const gains = exp2(logL.sub(logs).mul(strength)).toVar();
    gains.divAssign(dot(gains, vec3(.2126, .7152, .0722)));
    const k = reset.greaterThan(0).select(float(1), exp(dt.mul(rate).negate()).oneMinus());
    state.element(0).assign(mix(state.element(0), target, k));
    state.element(1).assign(mix(state.element(1), gains.x, k));
    state.element(2).assign(mix(state.element(2), gains.y, k));
    state.element(3).assign(mix(state.element(3), gains.z, k));
  })().compute(1);
  const read = storage(buffer, 'float', 6).toReadOnly();
  return {
    ev100: read.element(0),
    balance: vec3(read.element(1), read.element(2), read.element(3)),
    compensation, rate, strength, buffer,
    update(renderer, delta, snap = false) {
      dt.value = delta; reset.value = snap ? 1 : 0;
      renderer.compute(meter);
    }
  };
}
