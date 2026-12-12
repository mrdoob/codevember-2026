import { Matrix4 } from 'three/webgpu';
import {
  Fn, float, vec2, vec3, vec4, uniform, textureSize, mix,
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

export function createFloorReflection(reflection, {
  mode = 'fixed', depthStrength = 0, distribution = 'legacy', samples,
  mipScale = 1
} = {}) {
  const footprint = createReflectionFootprint(reflection, { depthStrength, useDepth: mode !== 'baseline' && reflection.reflector.depth, legacyAxis: mode === 'baseline' });
  if (!['baseline', 'fixed', 'reference'].includes(mode)) throw new Error(`Unknown floor reflection mode: ${mode}`);
  return {
    mode, distribution, depthStrength: footprint.depthStrength,
    radiance(rough) {
      return sampleReflection(reflection, rough, footprint, {
        samples: samples ?? (mode === 'reference' ? 256 : 16),
        distribution, random: mode === 'baseline', mipScale
      });
    },
    update(renderer, camera) { footprint.update(camera); },
    dispose() {}
  };
}
