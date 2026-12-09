import { NearestFilter, RenderPipeline } from 'three/webgpu';
import { context, mrt, pass, renderOutput, sample, screenUV, uniform, unpackOctahedralToNormal, vec3, vec4, velocity, velocityViewZ } from 'three/tsl';
import { traa } from 'three/addons/tsl/display/TRAANode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { hdrGain, response } from './display-transform.js';
import { createGrading } from './grading.js';
import { createSurfacePass } from './finishes.js';

// The picture, in the pipeline of three's mirror SSR example (webgpu_
// postprocessing_ssr_mirror), its reflections ray traced instead, with
// ambient occlusion and temporal antialiasing:
//   pre-pass   depth, motion, and for the surface pass each pixel's part,
//              surface and normal as the mesh has it;
//   surface    the finishes' surfaces, the costly part of their shading,
//              worked out once a pixel (finishes.js): the shading normal
//              (octahedral), the roughness and the film's thickness,
//              and what the materials read back (scratches, tarnish,
//              lines);
//   reflections one mirror ray a pixel, spread by its roughness, traced
//              through the parts themselves (reflections.js): the nut in the
//              bolt's thread, the head in the nut, the thread's flanks in
//              each other;
//   AO         the parts' occlusion, from the same distance functions as
//              the reflections (reflections.js), exact and without noise:
//              the thread's roots, the nut's bore and countersink, the nut
//              on the shank and down on the head, even where the screen
//              doesn't show what shuts them in (on metal, as three's
//              specular occlusion: it dims the reflections);
//   beauty     the scene, each material, its surface read back from the
//              surface pass, shading the reflections (and, where
//              the rays found nothing, the studio's) with its own BRDF, its
//              ambient light occluded;
//   TRAA       the camera jittered by a fraction of a pixel each frame, the
//              frames blended along the motion: the thread's fine highlights
//              and the turning marks resolve instead of shimmering;
//   glare      a little of every bright thing spread round it (bloom);
//   exposure, the lens's fall-off to the corners, and the camera's
//   response (display-transform.js), graded before and after it
//   (grading.js), with HDR gain on capable displays.
export function createPostProcessing(renderer, scene, camera, { settings, displayOutput, reflections, parts }) {
  const pipeline = new RenderPipeline(renderer);
  pipeline.outputColorTransform = false;

  const prePass = pass(scene, camera);
  prePass.name = 'Pre-pass';
  prePass.transparent = false;
  // (Its colour is never read: a constant, so the lighting drops out of its
  // shaders. `geometry`, each finish's own: finishes.js.)
  prePass.setMRT(mrt({
    output: vec4(0),
    geometry: vec4(0),
    velocity: vec3(velocity, velocityViewZ)
  }));
  const geometry = prePass.getTexture('geometry');
  geometry.minFilter = geometry.magFilter = NearestFilter;
  const prePassDepth = prePass.getTextureNode('depth');
  const surface = createSurfacePass({ parts: [parts.bolt, parts.nut], camera, depth: prePassDepth, geometry: prePass.getTextureNode('geometry') });
  const sceneNormal = sample(uv => unpackOctahedralToNormal(surface.normal.sample(uv).rg));

  const beautyPass = pass(scene, camera);
  beautyPass.name = 'Beauty';
  // The reflections, traced (reflections.js).
  const traced = reflections({ camera, depth: prePassDepth, normal: sceneNormal, roughness: surface.roughness });
  beautyPass.contextNode = context(null, {
    indirectSpecular: traced.sample(screenUV),
    ao: traced.occlusion(screenUV)
  });

  const aa = traa(beautyPass.getTextureNode('output'), prePassDepth, prePass.getTextureNode('velocity'), camera);
  const glare = bloom(aa.getTextureNode(), .04, .5, 0);
  // (Each set from the settings by apply().)
  const exposure = uniform(1), headroom = uniform(1), saturation = uniform(1), contrast = uniform(1), vignette = uniform(0);
  const falloff = screenUV.sub(.5).length().smoothstep(.25, .95).mul(vignette.mul(.4)).oneMinus();
  // (Graded in the scene's light, through the response, graded on the
  // picture, then the HDR gain: grading.js.)
  const grading = createGrading();
  const lit = grading.inScene(aa.rgb.add(glare.rgb).mul(exposure).mul(falloff));
  pipeline.outputNode = renderOutput(vec4(grading.onPicture(response(lit, saturation, contrast)).mul(hdrGain(lit, headroom)), 1));
  // (?view=ao: the occlusion alone; ?view=reflections: the traced reflections.)
  const view = new URLSearchParams(location.search).get('view');
  if (view === 'ao') pipeline.outputNode = vec4(vec3(traced.occlusion(screenUV)), 1);
  const reflected = traced.sample(screenUV).rgb.mul(exposure);
  if (view === 'reflections') pipeline.outputNode = renderOutput(vec4(response(reflected, saturation, contrast).mul(hdrGain(reflected, headroom)), 1));

  function apply() {
    exposure.value = 2 ** settings.exposure;
    saturation.value = settings.saturation; contrast.value = settings.contrast; vignette.value = settings.vignette;
    grading.set(settings);
    glare.strength.value = settings.glare;
    traced.occluding.value = settings.occlusion ? 1 : 0;
    traced.enabled.value = settings.reflections ? 1 : 0;
  }
  return {
    pipeline, prePass, surface, beautyPass, traced, aa, glare, apply,
    render() {
      headroom.value = displayOutput ? displayOutput.headroom : 1;
      pipeline.render();
    }
  };
}
