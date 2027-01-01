import { Fn, float, sample, screenUV, unpackRGBToNormal, vec2, vec4 } from 'three/tsl';
import { ssr } from 'three/addons/tsl/display/SSRNode.js';
import { temporalReproject } from 'three/addons/tsl/display/TemporalReprojectNode.js';
import { recurrentDenoise } from 'three/addons/tsl/display/RecurrentDenoiseNode.js';
import { floorBRDF } from './reflection-ssr.js';

// Stochastic GGX ray marching with the dedicated specular reprojection and
// recurrent denoiser from the pinned three.js stochastic SSR example.
// Inputs and output are exposure-scaled linear HDR: the denoiser's luminance
// rejection parameters are intended for this range, not physical cd/m².
// The shared scene depth/normals remain complete so rays can hit walls and
// furniture. Only the receiving floor launches rays, and misses stay empty.
export function createStochasticFloorSSR({
  colorNode, depthNode, normalNode, packedNormalNode, velocityNode,
  materialNode, camera, intensityNode = float(1)
}) {
  if (!colorNode || !depthNode || !normalNode || !packedNormalNode || !velocityNode || !materialNode || !camera) {
    throw new Error('Stochastic floor SSR needs color, depth, unpacked and packed normals, velocity, floor material data, and a camera.');
  }

  // floorSSR.rgb holds the material's actual F0; alpha is roughness + 1
  // for floor pixels and zero elsewhere. This discard occurs in the trace
  // shader, without discarding non-floor geometry from its depth input.
  const roughness = Fn(() => {
    materialNode.a.lessThanEqual(.5).discard();
    return materialNode.a.sub(1).clamp(0, 1);
  })();
  // The filters weigh samples by luminance. Trace at about the strength the
  // marble reflects, or they suppress the bright hits.
  const scale = .04;
  const dimmed = sample(coordinate => {
    const color = colorNode.sample(coordinate);
    return vec4(color.rgb.mul(scale), color.a);
  });
  const effect = ssr(dimmed, depthNode, normalNode, {
    camera,
    stochastic: true,
    binaryRefine: true,
    roughnessNode: roughness
  });
  effect.resolutionScale = 1;
  effect.quality.value = .5;
  effect.maxDistance.value = 140;
  effect.thickness.value = .15;
  effect.mirrorBias.value = 0;
  effect.maxLuminance.value = 65504;

  const hitDistance = effect.getHitDistanceNode();
  // Give reprojection the packed texture so it can keep a previous-normal
  // copy, normalizing after decoding the quantized RGB8 values.
  const temporal = temporalReproject(effect, depthNode, packedNormalNode, velocityNode, camera, {
    mode: 'specular',
    accumulate: false,
    normalDecode: value => unpackRGBToNormal(value.rgb).normalize(),
    hitDistance
  });
  temporal.maxFrames.value = 16;
  temporal.clampIntensity.value = .25;
  temporal.flickerSuppression.value = 1;
  temporal.hitPointReprojection.value = true;

  const metalRoughness = sample(coordinate => vec2(
    0,
    materialNode.sample(coordinate).a.sub(1).clamp(0, 1)
  ));
  const denoise = recurrentDenoise(temporal, camera, {
    depth: depthNode,
    normal: normalNode,
    raw: effect,
    hitDistance,
    metalRoughness,
    mode: 'specular',
    accumulate: true
  });
  denoise.maxFrames.value = 16;
  denoise.lumaPhi.value = .75;
  denoise.depthPhi.value = 20;
  denoise.normalPhi.value = .3;
  denoise.roughnessPhi.value = 100;
  denoise.radius.value = 1.5;
  denoise.alphaPhi.value = 5;
  denoise.strength.value = .725;
  denoise.adapt.value = .5;
  denoise.smoothDisocclusions.value = true;
  denoise.flickerSuppression.value = 1;
  denoise.adaptiveTrust.value = 1;
  temporal.setHistoryTexture(denoise);
  // Deliberately do not call effect.setHistory(): that would feed the previous
  // reflection back into the lighting being traced and add another bounce.

  const result = denoise.getTextureNode();
  const reflection = sample(coordinate => {
    const floor = materialNode.sample(coordinate).a.greaterThan(.5).select(float(1), float(0));
    // Denoiser alpha is the share of rays that hit something, and its RGB is
    // already premultiplied by it. The floor's BRDF weights it here.
    return vec4(result.sample(coordinate).rgb.div(scale).mul(floorBRDF({ depthNode, normalNode, materialNode, camera }, coordinate)).mul(floor).mul(intensityNode), floor);
  });

  return {
    mode: 'ssr-stochastic', effect, temporal, denoise, reflection,
    colorNode: vec4(colorNode.rgb.add(reflection.sample(screenUV).rgb), colorNode.a),
    reset() {
      // The pinned nodes have no public reset(). A size change takes their
      // supported restart paths: reprojection seeds current raw SSR instead of
      // external history; recurrent denoise clears its feedback target.
      temporal.setSize(1, 1);
      denoise.setSize(1, 1);
      // Pin-specific noise state: SSR advances this counter on every trace.
      // RecurrentDenoiseNode instead uses NodeFrame.frameId; resetting its
      // uniform here would immediately be overwritten by its next update.
      effect._noiseIndex.value = 0;
    },
    dispose() {
      denoise.dispose();
      temporal.dispose();
      effect.dispose();
    }
  };
}
