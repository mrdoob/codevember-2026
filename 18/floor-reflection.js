import { HalfFloatType, Matrix4, NodeMaterial, QuadMesh, RenderTarget, RendererUtils, Vector2 } from 'three/webgpu';
import {
  Fn, If, float, vec2, vec3, vec4, uniform, texture, textureSize, uv, mix,
  normalViewGeometry, positionViewDirection, positionWorld, cameraProjectionMatrix,
  screenCoordinate, interleavedGradientNoise, cos, sin, getViewPosition
} from 'three/tsl';

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
// The legacy support is a reflected-ray angle of 2.6 * alpha. Reflection
// doubles microfacet slope angles, so the matching GGX slope limit is 1.3.
const LOBE_LIMIT = 1.3;

// A planar image only approximates rough reflection visibility. These filters
// integrate that image without changing the material's Fresnel/BRDF weighting.
// The baseline deliberately preserves the previous shader, including its
// screen-anchored rotation and constant distance factor, for A/B measurements.
export function createReflectionFootprint(reflection, { depthStrength = 0, useDepth = reflection.reflector.depth, legacyAxis = false } = {}) {
  const strength = uniform(depthStrength);
  const projectionInverse = uniform(new Matrix4());
  const cameraWorld = uniform(new Matrix4());
  const depth = useDepth ? reflection.getDepthNode() : null;
  return {
    depthStrength: strength,
    update(camera) {
      const virtual = reflection.reflector.getVirtualCamera(camera);
      // The reflector replaces the projection's depth row for oblique clipping;
      // near/far depth linearization is not valid for this projection.
      projectionInverse.value.copy(virtual.projectionMatrix).invert();
      cameraWorld.value.copy(virtual.matrixWorld);
    },
    get(rough) {
      const size = vec2(textureSize(reflection, 0));
      const centre = reflection.uvNode;
      let ratio = float(.6);
      if (depth) {
        const viewHit = getViewPosition(centre, depth.sample(centre).r, projectionInverse).toVar();
        const hit = cameraWorld.mul(vec4(viewHit, 1)).xyz;
        const distanceRatio = hit.sub(positionWorld).length().div(viewHit.length().max(.001)).clamp(0, 1);
        ratio = mix(ratio, distanceRatio, strength);
      }
      const radius = rough.mul(rough).mul(1.3).mul(ratio).mul(cameraProjectionMatrix.element(1).y).toVar();
      const cosine = normalViewGeometry.dot(positionViewDirection).clamp(.05, 1).toVar();
      const projectedNormal = normalViewGeometry.xy;
      // At normal incidence the footprint is circular and its axis arbitrary.
      const axis = (legacyAxis ? projectedNormal.div(projectedNormal.length().max(1e-4)) : projectedNormal.length().greaterThan(1e-4).select(projectedNormal.normalize(), vec2(0, 1))).toVar();
      const aspect = vec2(size.y.div(size.x), 1).mul(radius);
      const level = radius.mul(size.y).mul(cosine.pow(.75)).mul(.4).max(1).log2();
      return { size, centre, radius, cosine, axis, aspect, level };
    }
  };
}

function radialQuantile(u, distribution) {
  if (distribution === 'legacy') return u;
  // GGX slopes have CDF r² / (alpha² + r²). Truncate at the same
  // reflected-ray support as the legacy approximation and normalize its energy.
  const cdf = LOBE_LIMIT ** 2 / (1 + LOBE_LIMIT ** 2);
  return Math.sqrt(u * cdf / (1 - u * cdf)) / LOBE_LIMIT;
}

export const sampleReflection = (reflection, rough, footprint, {
  samples = 16, distribution = 'legacy', random = false, frameSeed = null,
  // A nonzero mip footprint is essential: deterministic sparse point samples
  // trade random shimmer for repeated silhouettes if their supports have gaps.
  mipScale = 1
} = {}) => Fn(() => {
  const f = footprint.get(rough);
  const level = f.level.add(Math.log2(mipScale));
  const mirror = reflection.level(level.max(0));
  const sum = vec3(0).toVar();
  const spin = random ? interleavedGradientNoise(screenCoordinate.xy.add(frameSeed || 0)).mul(Math.PI * 2) : float(0);
  for (let i = 0; i < samples; i++) {
    // Antipodal pairs make the deterministic kernel symmetric at any budget.
    const pair = Math.floor(i / 2), count = Math.ceil(samples / 2);
    const angle = random ? spin.add(i * GOLDEN_ANGLE) : float(pair * GOLDEN_ANGLE + (i % 2) * Math.PI);
    const distance = radialQuantile(random ? (i + .5) / samples : (pair + .5) / count, distribution);
    const offset = f.axis.mul(cos(angle)).add(vec2(f.axis.y.negate(), f.axis.x).mul(sin(angle).mul(f.cosine)));
    sum.addAssign(mirror.sample(f.centre.add(offset.mul(f.aspect).mul(distance))).rgb);
  }
  return sum.div(samples);
})();

function createPyramid(reflection, footprint, { distribution, levels = 6 }) {
  const quad = new QuadMesh(), state = {};
  const source = texture(reflection.value);
  const targets = [], maps = [], materials = [];
  const invSize = uniform(new Vector2());
  // Five bilinear taps implement a nine-tap Gaussian, sigma about 1.69 output
  // pixels. Every subsequent level has half the preceding dimensions.
  const weights = [0.227027027, 0.3162162162, 0.0702702703];
  const offsets = [0, 1.3846153846, 3.2307692308];
  const blur = (map, direction) => Fn(() => {
    const p = uv(), sum = map.sample(p).mul(weights[0]).toVar();
    for (let i = 1; i < 3; i++) {
      const delta = invSize.mul(direction).mul(offsets[i]);
      sum.addAssign(map.sample(p.add(delta)).add(map.sample(p.sub(delta))).mul(weights[i]));
    }
    return sum;
  })();
  let input = source;
  for (let i = 0; i < levels; i++) {
    const horizontal = new RenderTarget(1, 1, { depthBuffer: false, type: HalfFloatType });
    const vertical = new RenderTarget(1, 1, { depthBuffer: false, type: HalfFloatType });
    horizontal.texture.name = `Floor reflection pyramid ${i + 1} horizontal`;
    vertical.texture.name = `Floor reflection pyramid ${i + 1}`;
    const h = new NodeMaterial(), v = new NodeMaterial();
    h.fragmentNode = blur(input, vec2(1, 0));
    v.fragmentNode = blur(texture(horizontal.texture), vec2(0, 1));
    h.name = `Reflection pyramid ${i + 1} horizontal`;
    v.name = `Reflection pyramid ${i + 1} vertical`;
    targets.push([horizontal, vertical]);
    materials.push([h, v]);
    input = texture(vertical.texture);
    maps.push(input);
  }
  // A bilinear tap is a weighted pair of integer texels, not a point at its
  // fractional offset. Include that pair's variance in the Gaussian width.
  // Downsampling and final bilinear reconstruction add a small, phase-dependent
  // footprint, so these widths are an approximation rather than a calibration.
  const tapSecondMoment = offset => {
    const lo = Math.floor(offset), fraction = offset - lo;
    return (1 - fraction) * lo ** 2 + fraction * (lo + 1) ** 2;
  };
  const gaussianSigma = Math.sqrt(2 * (weights[1] * tapSecondMoment(offsets[1]) + weights[2] * tapSecondMoment(offsets[2])));
  const sigmas = [0, ...maps.map((_, i) => gaussianSigma * Math.sqrt((4 ** (i + 1) - 1) * 4 / 3))];
  const sampleBlur = Fn(([p, sigma]) => {
    const color = vec3(0).toVar();
    const all = [reflection.level(0), ...maps];
    let branch;
    for (let i = 0; i < all.length - 1; i++) {
      const condition = sigma.lessThan(sigmas[i + 1]);
      const body = () => {
        // Mixtures interpolate second moments; linear sigma interpolation
        // overblurs the intermediate roughness values.
        const blend = sigma.mul(sigma).sub(sigmas[i] ** 2).div(sigmas[i + 1] ** 2 - sigmas[i] ** 2).clamp(0, 1);
        color.assign(mix(all[i].sample(p).rgb, all[i + 1].sample(p).rgb, blend));
      };
      branch = i === 0 ? If(condition, body) : branch.ElseIf(condition, body);
    }
    branch.Else(() => { color.assign(all.at(-1).sample(p).rgb); });
    return color;
  });
  const cdf = LOBE_LIMIT ** 2 / (1 + LOBE_LIMIT ** 2);
  const radialVariance = distribution === 'legacy' ? 1 / 3 : (Math.log(1 + LOBE_LIMIT ** 2) + 1 / (1 + LOBE_LIMIT ** 2) - 1) / (cdf * LOBE_LIMIT ** 2);
  return {
    radiance: rough => Fn(() => {
      const f = footprint.get(rough);
      const majorSigma = f.radius.mul(f.size.y).mul(Math.sqrt(radialVariance / 2));
      const minorSigma = majorSigma.mul(f.cosine);
      const extraSigma = majorSigma.mul(float(1).sub(f.cosine.mul(f.cosine)).max(0).sqrt());
      const step = f.axis.mul(vec2(float(1).div(f.size.x), float(1).div(f.size.y))).mul(extraSigma);
      const sum = vec3(0).toVar();
      const w = [1, 4, 6, 4, 1];
      for (let i = 0; i < 5; i++) sum.addAssign(sampleBlur(f.centre.add(step.mul(i - 2)), minorSigma).mul(w[i] / 16));
      return sum;
    })(),
    update(renderer) {
      source.value = reflection.value;
      const image = reflection.value.image;
      RendererUtils.resetRendererState(renderer, state);
      try {
        let width = image.width, height = image.height;
        for (let i = 0; i < targets.length; i++) {
          width = Math.max(1, Math.round(width / 2)); height = Math.max(1, Math.round(height / 2));
          invSize.value.set(1 / width, 1 / height);
          for (let pass = 0; pass < 2; pass++) {
            targets[i][pass].setSize(width, height);
            renderer.setRenderTarget(targets[i][pass]);
            quad.material = materials[i][pass];
            quad.name = materials[i][pass].name;
            quad.render(renderer);
          }
        }
      } finally { RendererUtils.restoreRendererState(renderer, state); }
    },
    dispose() {
      for (const pair of targets) for (const target of pair) target.dispose();
      for (const pair of materials) for (const material of pair) material.dispose();
    }
  };
}

export function createFloorReflection(reflection, {
  mode = 'fixed', depthStrength = 0, distribution = 'legacy', samples,
  mipScale = 1, levels = 6
} = {}) {
  const footprint = createReflectionFootprint(reflection, { depthStrength, useDepth: mode !== 'baseline' && reflection.reflector.depth, legacyAxis: mode === 'baseline' });
  const pyramid = mode === 'pyramid' ? createPyramid(reflection, footprint, { distribution, levels }) : null;
  if (!['baseline', 'fixed', 'pyramid', 'reference'].includes(mode)) throw new Error(`Unknown floor reflection mode: ${mode}`);
  return {
    mode, distribution, depthStrength: footprint.depthStrength,
    radiance(rough) {
      if (pyramid) return pyramid.radiance(rough);
      return sampleReflection(reflection, rough, footprint, {
        samples: samples ?? (mode === 'reference' ? 256 : 16),
        distribution, random: mode === 'baseline', mipScale
      });
    },
    update(renderer, camera) { footprint.update(camera); pyramid?.update(renderer); },
    dispose() { pyramid?.dispose(); }
  };
}
