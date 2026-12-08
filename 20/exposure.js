import { StorageBufferAttribute } from 'three/webgpu';
import { Fn, Loop, dot, exp, float, log2, max, mix, storage, texture, uniform, vec2, vec3 } from 'three/tsl';

// The camera's automatic exposure (as day 19's, without the white balance:
// leaves and sky would pull a grey-world balance magenta). The light runs
// from the sunlit cocoon, white silk at 60,000 lux, to the shade under the
// leaves, two hundred times darker; a photographer exposes for the cocoon and
// lets the shade go dark. So:
//   1. the log-average luminance of the lit pass (cd/m²), weighted towards
//      the middle of the frame, where the cocoon is;
//   2. the same again, each sample held within two stops under that and half
//      a stop over (a patch of sky between the leaves, or a sunlit leaf edge,
//      pulls it down only so far);
//   3. and no brighter than leaves the brightest (a cube mean of the
//      luminance, which the white silk in the sun dominates when it is in
//      view) HEADROOM stops over middle grey: the sunlit silk keeps its
//      threads, short of white.
// EV100 = log2(L · 100 / 12.5) renders L as middle grey. It eases towards the
// metered value over a second or two. Measured on the GPU from a grid of
// points into a small buffer that the grade reads the next frame, so nothing
// waits on a readback.
const COLUMNS = 32, ROWS = 18, HEADROOM = 2.3;

export function createAutoExposure(sceneTexture) {
  const buffer = new StorageBufferAttribute(new Float32Array([13, 0, 0]), 1);
  const state = storage(buffer, 'float', 3);
  const dt = uniform(0), rate = uniform(1.2), compensation = uniform(0), reset = uniform(1);
  const luminanceAt = at => dot(texture(sceneTexture, at).level(0).rgb.max(1e-3).min(1e5), vec3(.2126, .7152, .0722));
  const weightAt = at => { const d = at.sub(.5).mul(vec2(1.6, 2)); return exp(dot(d, d).negate()); };
  const meter = Fn(() => {
    const sum = float(0).toVar(), weight = float(0).toVar(), cubes = float(0).toVar();
    Loop(COLUMNS, ROWS, ({ i, j }) => {
      const at = vec2(float(i).add(.5).div(COLUMNS), float(j).add(.5).div(ROWS));
      const l = luminanceAt(at), w = weightAt(at);
      sum.addAssign(log2(l).mul(w)); weight.addAssign(w);
      cubes.addAssign(l.mul(l).mul(l).mul(w));
    });
    const mean = sum.div(weight).toVar();
    const clipped = float(0).toVar();
    Loop(COLUMNS, ROWS, ({ i, j }) => {
      const at = vec2(float(i).add(.5).div(COLUMNS), float(j).add(.5).div(ROWS));
      clipped.addAssign(log2(luminanceAt(at)).clamp(mean.sub(2), mean.add(.5)).mul(weightAt(at)));
    });
    const logL = clipped.div(weight);
    const highlights = log2(cubes.div(weight).max(1e-9)).div(3);
    state.element(1).assign(logL); state.element(2).assign(highlights);
    const target = max(logL, highlights.sub(HEADROOM)).add(Math.log2(100 / 12.5)).sub(compensation);
    const k = reset.greaterThan(0).select(float(1), exp(dt.mul(rate).negate()).oneMinus());
    state.element(0).assign(mix(state.element(0), target, k));
  })().compute(1);
  const read = storage(buffer, 'float', 3).toReadOnly();
  return {
    ev100: read.element(0), compensation, rate, buffer,
    update(renderer, delta, snap = false) {
      dt.value = delta; reset.value = snap ? 1 : 0;
      renderer.compute(meter);
    }
  };
}

// A colour temperature's white, as linear Rec. 709 of unit luminance (Kim et
// al.'s fit of the Planckian locus in CIE xy).
export function kelvinToLinear(kelvin, target) {
  const T = Math.max(1667, Math.min(25000, kelvin)), t = 1e3 / T, t2 = t * t, t3 = t2 * t;
  const x = T <= 4000 ? -.2661239 * t3 - .234358 * t2 + .8776956 * t + .17991 : -3.0258469 * t3 + 2.1070379 * t2 + .2226347 * t + .24039;
  const x2 = x * x, x3 = x2 * x;
  const y = T <= 2222 ? -1.1063814 * x3 - 1.3481102 * x2 + 2.18555832 * x - .20219683
    : T <= 4000 ? -.9549476 * x3 - 1.37418593 * x2 + 2.09137015 * x - .16748867
    : 3.081758 * x3 - 5.8733867 * x2 + 3.75112997 * x - .37001483;
  const X = x / y, Z = (1 - x - y) / y;
  const r = 3.2404542 * X - 1.5371385 - .4985314 * Z, g = -.969266 * X + 1.8760108 + .041556 * Z, b = .0556434 * X - .2040259 + 1.0572252 * Z;
  const luminance = .2126 * r + .7152 * g + .0722 * b;
  return target.setRGB(Math.max(0, r) / luminance, Math.max(0, g) / luminance, Math.max(0, b) / luminance);
}
