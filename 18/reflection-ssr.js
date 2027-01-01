import { EnvironmentBRDF, float, getViewPosition, sample, screenUV, uniform, vec4 } from 'three/tsl';
import { ssr } from 'three/addons/tsl/display/SSRNode.js';

// How much of the traced radiance the floor reflects, from its F0 and roughness.
export function floorBRDF({ depthNode, normalNode, materialNode, camera }, coordinate) {
  const material = materialNode.sample(coordinate);
  const view = getViewPosition(coordinate, depthNode.sample(coordinate).r, uniform(camera.projectionMatrixInverse)).negate().normalize();
  return EnvironmentBRDF({
    dotNV: normalNode.sample(coordinate).dot(view).clamp(),
    specularColor: material.rgb, specularF90: float(1), roughness: material.a.sub(1).clamp(0, 1)
  });
}

// A genuine screen-space ray-march comparison, using the pinned Three.js
// implementation. Unlike the planar variants it cannot see geometry absent
// from the main camera's depth/color buffers. Misses remain empty here so the
// study can inspect that limitation without hiding it behind another method.
//
// Required material MRT attachment (HalfFloatType):
//   pass default: floorSSR: vec4(0)
//   floor override: floorSSR: vec4(specularColorBlended, roughness.add(1))
// This packs the true floor F0, roughness and a floor-only mask in one target.
// Normals must be unpacked, unit view-space normals, as in the AO pre-pass.
// colorNode must contain linear HDR lighting WITHOUT floor specular reflection.
export function createFloorSSR({
  colorNode, depthNode, normalNode, materialNode, camera,
  intensityNode = float(1),
  resolutionScale = 1, quality = .5, thickness = .15,
  maxDistance = 10000, blurQuality = 2
}) {
  if (!camera || !colorNode || !depthNode || !normalNode || !materialNode) {
    throw new Error('Floor SSR needs color, depth, normals, floor material data and a camera.');
  }
  const mask = materialNode.a.greaterThan(.5).select(float(1), float(0));
  const roughness = materialNode.a.sub(1).clamp(0, 1);
  const effect = ssr(colorNode, depthNode, normalNode, {
    camera, stochastic: false, binaryRefine: true,
    // In mirror-ray mode metalness is only an early-out. That allows marble
    // (a dielectric) to use it as a selective floor mask.
    metalnessNode: mask, reflectNonMetals: false,
    roughnessNode: roughness
  });
  effect.resolutionScale = resolutionScale;
  effect.quality.value = quality;
  effect.thickness.value = thickness;
  // The stock mirror-ray implementation fades as (1 - height/maxDistance)^2.
  // Radiance does not diminish with travel distance, so make that legacy fade
  // negligible at cathedral scale. Ray marching is still clipped to the screen.
  effect.maxDistance.value = maxDistance;
  // Scene lighting is in physical units, not exposure-scaled units. Its default
  // limit of 10 would erase most reflected window energy before compositing.
  effect.maxLuminance.value = 65504;
  effect.blurQuality = blurQuality;

  const result = effect.getTextureNode();
  // SSR returns radiance premultiplied by its coverage; the floor's BRDF
  // weights it here. Its roughness blur can bleed across silhouettes; mask
  // the final composite too, so a floor reflection is never added to a chair
  // or a cathedral wall.
  const reflection = sample(coordinate => {
    const floor = materialNode.sample(coordinate).a.greaterThan(.5).select(float(1), float(0));
    return result.sample(coordinate).mul(floorBRDF({ depthNode, normalNode, materialNode, camera }, coordinate)).mul(floor).mul(intensityNode);
  });
  return {
    mode: 'ssr', effect, reflection,
    colorNode: vec4(colorNode.rgb.add(reflection.sample(screenUV).rgb), colorNode.a),
    dispose() { effect.dispose(); }
  };
}
