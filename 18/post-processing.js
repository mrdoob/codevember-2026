import { HalfFloatType, RenderPipeline, UnsignedByteType } from 'three/webgpu';
import { pass, mrt, screenUV, renderOutput, uniform, vec3, vec4, mix, sample, normalView, positionViewDirection, velocity, packNormalToRGB, unpackRGBToNormal, builtinAOContext } from 'three/tsl';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { traa } from 'three/addons/tsl/display/TRAANode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { filmicHDR } from './display-transform.js';

// One lit pass — the baked light, the reflection probe, the floor's planar
// reflection come in through the materials — then bloom on the windows and
// sunlit stone, a cool cast, and the grade to the display.
// The ambient occlusion is set up as three's webgpu_postprocessing_ao
// example sets it up: GTAO that turns its slices and steps from frame to
// frame, its noise resolved over the frames by TRAA, which is also the
// antialiasing (so the lit pass is not multisampled). A frame is then no
// longer only what it renders: it settles over the few that follow a move.
// With the occlusion off (settings.ao) nothing is carried from frame to
// frame, and the lit pass is multisampled instead (4× MSAA, the samples
// resolved on the GPU's tiles and never stored).
export function createPostProcessing(renderer, scene, camera, { settings, displayOutput }) {
  const pipeline = new RenderPipeline(renderer);
  pipeline.outputColorTransform = false;
  // A camera's exposure at settings.ev100: 1 / (1.2 · 2^EV100) (the
  // saturation-based sensitivity of ISO 12232).
  const toExposure = ev100 => 1 / (1.2 * 2 ** ev100);
  const exposure = uniform(toExposure(settings.ev100)), headroom = uniform(1);
  const grading = { saturation: uniform(settings.saturation), contrast: uniform(settings.contrast), vignette: uniform(settings.vignette), bloom: uniform(settings.bloom), cool: uniform(settings.cool) };

  // &msaa=0 (or 2, 8…) in the address changes the samples of the lit pass
  // without the occlusion, to compare.
  const samples = +(new URLSearchParams(location.search).get('msaa') ?? 4);
  const scenePass = pass(scene, camera, { samples, storeMultisampledColorBuffer: false });
  scenePass.name = 'Lit scene';
  // Its radiance exposed, not in cd/m², for what follows: TRAA weighs what
  // it blends by 1 / (1 + luminance), against flicker, which is meant for
  // values round 1, not for thousands.
  const litColor = scenePass.getTextureNode('output'), exposedColor = vec4(litColor.rgb.mul(exposure), litColor.a);
  // The pre-pass: depth, the normals (in 8 bits) and how far each pixel has
  // moved since the last frame, of everything opaque, each in its own
  // material (so with its own vertices and its own bumps). The normals
  // turned to the camera: the stained glass is drawn facing out of the
  // building, and seen from inside, its normal facing away, the occlusion
  // took it for wholly occluded and put its reflections out (the windows
  // no longer burnt out to white).
  const prePass = pass(scene, camera, { type: UnsignedByteType });
  prePass.name = 'Pre-pass';
  prePass.transparent = false;
  const facingNormal = normalView.mul(normalView.dot(positionViewDirection).lessThan(0).select(-1, 1));
  prePass.setMRT(mrt({ output: packNormalToRGB(facingNormal), velocity }));
  prePass.getTexture('velocity').type = HalfFloatType;
  const prePassDepth = prePass.getTextureNode('depth'), prePassVelocity = prePass.getTextureNode('velocity');
  const prePassNormal = sample(uv => unpackRGBToNormal(prePass.getTextureNode().sample(uv)));
  // TRAA: resolves the noise of the GTAO, and the edges.
  const traaPass = traa(exposedColor, prePassDepth, prePassVelocity, camera);
  traaPass.useSubpixelCorrection = false;
  // GTAO, fed to the lit pass's indirect light (three's builtinAOContext).
  const gtao = ao(prePassDepth, prePassNormal, camera);
  gtao.useTemporalFiltering = true;
  const aoContext = builtinAOContext(gtao.getTextureNode().sample(screenUV).r);

  // From the lit scene's exposed radiance to the display.
  const grade = color => {
    // A cool cast: daylight on grey stone.
    const exposed = color.rgb.mul(mix(vec3(1), vec3(.86, .98, 1.1), grading.cool));
    // Clamp what feeds the bloom: the sun's glints on gilding and chrome are
    // thousands of times brighter than the stone and would veil the frame.
    const glow = bloom(exposed.min(24), 1, .6, 1.5);
    glow.strength = grading.bloom;
    const vignette = screenUV.sub(.5).length().smoothstep(.3, .85).mul(grading.vignette.mul(.3)).oneMinus();
    const radiance = exposed.add(glow.rgb).mul(vignette);
    return renderOutput(vec4(filmicHDR(radiance, grading.saturation, grading.contrast, headroom), 1));
  };
  // With the occlusion, through TRAA; without, the multisampled pass as it is.
  const outputs = { temporal: grade(traaPass), plain: grade(exposedColor) };
  let aoOn = settings.ao;
  function setAO(on) {
    aoOn = on;
    scenePass.contextNode = on ? aoContext : null;
    scenePass.options.samples = on ? 0 : samples;
    scenePass.needsUpdate = true;
    pipeline.outputNode = on ? outputs.temporal : outputs.plain;
    pipeline.needsUpdate = true;
  }
  function applyAO() {
    gtao.radius.value = settings.aoRadius;
    gtao.scale.value = settings.aoScale;
    gtao.thickness.value = 1;
    gtao.samples.value = settings.aoSamples;
    gtao.resolutionScale = settings.aoResolution;
    if (settings.ao !== aoOn) setAO(settings.ao);
  }
  setAO(aoOn);
  applyAO();

  return {
    pipeline, scenePass, exposure, headroom, grading, gtao, traa: traaPass,
    apply() {
      exposure.value = toExposure(settings.ev100);
      for (const key of Object.keys(grading)) grading[key].value = settings[key];
      applyAO();
    },
    render() {
      headroom.value = displayOutput ? displayOutput.headroom : 1;
      pipeline.render();
    }
  };
}
