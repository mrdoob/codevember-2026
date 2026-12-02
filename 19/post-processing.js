import { Color, RGFormat, RenderPipeline } from 'three/webgpu';
import { exp2, float, getViewPosition, mix, mrt, output, pass, renderOutput, rtt, screenUV, select, sin, uniform, vec3, vec4, velocity } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { ssgi } from 'three/addons/tsl/display/SSGINode.js';
import { traa } from 'three/addons/tsl/display/TRAANode.js';
import { REC709, filmicHDR } from './display-transform.js';
import { beside } from './ball.js';
import { createAutoExposure } from './exposure.js';
import { ROCK, followCamera } from './materials.js';
import { kelvinToLinear } from './sky.js';

// The lit pass (sun with its shadow map, the baked sky and bounce light),
// then:
//   near      the light between surfaces close to one another (three's
//             SSGINode), finer than the bake's points: of the hemisphere over
//             each pixel, the share that surfaces in view within `radius`
//             take up is taken from the baked light, and the light those
//             surfaces are seen to send is put in its place. So no light is
//             counted twice, by the bake and again here. (three's share counts
//             directions evenly, not by their cosine: for a horizon h over the
//             surface it leaves 1 - 2h/π where the light kept is cos² h, so
//             what it gives is read as sin² of it times π/2. And its light is
//             weighed by the cosine at the sender as well, which matt rock's is
//             not: `bounce` makes up for that, set so that the mean brightness
//             over the walk's views is that without it, within a few hundredths.)
//   TRAA      temporal antialiasing (three's TRAANode): the camera jittered a
//             fraction of a pixel each frame, the frames blended along the
//             motion vectors. The walk is slow, so it settles; it smooths
//             the thin crack against the sky and the fine laminae, which
//             multisampling (&msaa=4) leaves shimmering, for less than the
//             cost of multisampling four render targets.
//   exposure  metered (exposure.js) or set, in EV100.
//   balance   the camera's white balance, in kelvin, as it is set for open
//             shade.
//   response  glare in the lens (bloom), its falling off towards the corners,
//             and the camera's response (display-transform.js), HDR gain on
//             capable displays.
// Nothing else: no colour is turned or toned, and no region lifted. What the
// slot's light looks like is its light's own: pale and pink where the sky's
// comes in, orange where it has come off rock, yellow by the sunlit patches.
const NEAR = { slices: 2, steps: 10, radius: 3, thickness: .8, bounce: 12, most: 1500 };

export function createPostProcessing(renderer, scene, camera, { settings, displayOutput }) {
  const pipeline = new RenderPipeline(renderer);
  pipeline.outputColorTransform = false;
  const headroom = uniform(1), manualEV = uniform(settings.ev100), auto = uniform(1);
  const grading = { saturation: uniform(settings.saturation), contrast: uniform(settings.contrast), vignette: uniform(settings.vignette), bloom: uniform(settings.bloom), ssgi: uniform(settings.ssgi), ao: uniform(settings.ao) };
  const balance = uniform(new Color());
  const samples = +(new URLSearchParams(location.search).get('msaa') ?? 0);
  const scenePass = pass(scene, camera, { samples, storeMultisampledColorBuffer: false });
  scenePass.name = 'Canyon';
  scenePass.setMRT(mrt({ output, velocity }));
  scenePass.getTexture('velocity').format = RGFormat;
  const beauty = scenePass.getTextureNode('output'), depth = scenePass.getTextureNode('depth');
  const meter = createAutoExposure(scenePass.getTexture('output'), scenePass.getTexture('depth'));
  // (The sunlit patches, a hundred times brighter than the rest, are held
  // down: they sparkled.)
  const near = ssgi(rtt(vec4(beauty.rgb.min(NEAR.most), 1)), depth, null, camera);
  near.resolutionScale = .5; near.useTemporalFiltering = true; near.useScreenSpaceSampling.value = false;
  near.sliceCount.value = NEAR.slices; near.stepCount.value = NEAR.steps; near.radius.value = NEAR.radius; near.thickness.value = NEAR.thickness;
  near.giIntensity.value = NEAR.bounce; near.aoIntensity.value = 1;
  const sent = near.getGINode().sample(screenUV).rgb, open = sin(near.getAONode().sample(screenUV).r.mul(Math.PI / 2)).pow(2);
  const ev100 = select(auto.greaterThan(.5), meter.ev100, manualEV);
  const exposure = exp2(ev100).mul(1.2).reciprocal();

  const velocityNode = scenePass.getTextureNode('velocity'), toWorld = uniform(camera.matrixWorld), fromClip = uniform(camera.projectionMatrixInverse);
  const place = toWorld.mul(vec4(getViewPosition(screenUV, depth.r, fromClip), 1)).xyz;
  function compose(lit) {
    // (Not from what the sun lights: that is not the hemisphere's. And what is
    // sent comes off the rock's own colour, whatever it falls on.)
    const sunlit = lit.dot(REC709).smoothstep(2500, 6000), rock = depth.r.lessThan(.99999).select(float(1), float(0));
    // (`ao`: how much of the light kept out is, 1 as it is, 0 none.)
    const matt = beauty.a.clamp(0, 1), kept = mix(open.max(1e-3).pow(grading.ao), float(1), sunlit.max(matt.oneMinus()).max(beside(place)));
    const shaded = lit.mul(kept).add(sent.mul(vec3(...ROCK.mean)).mul(grading.ssgi).mul(rock).mul(matt));
    const air = traa(rtt(vec4(shaded, 1)), depth, velocityNode, camera).rgb;
    const exposed = air.mul(exposure).mul(balance).mul(meter.balance);
    const glow = bloom(exposed.min(32), 1, .5, 1.2);
    glow.strength = grading.bloom;
    const vignette = screenUV.sub(.5).length().smoothstep(.3, .9).mul(grading.vignette.mul(.3)).oneMinus();
    return { glow, node: renderOutput(vec4(filmicHDR(exposed.add(glow.rgb).mul(vignette), grading.saturation, grading.contrast, headroom), 1)) };
  }
  const composed = compose(beauty.rgb);
  let snap = 3, last = performance.now();
  pipeline.outputNode = composed.node;
  const daylight = kelvinToLinear(6500), white = new Color();

  return {
    pipeline, scenePass, depth, meter, headroom, grading, balance,
    apply() {
      manualEV.value = settings.ev100; auto.value = settings.autoExposure ? 1 : 0;
      meter.compensation.value = settings.compensation;
      meter.strength.value = settings.autoBalance;
      for (const key of Object.keys(grading)) grading[key].value = settings[key];
      // A camera balanced for `whiteBalance` kelvin: neutral there.
      kelvinToLinear(settings.whiteBalance, white);
      balance.value.setRGB(daylight.r / white.r, daylight.g / white.g, daylight.b / white.b);
      const l = balance.value.r * .2126 + balance.value.g * .7152 + balance.value.b * .0722;
      balance.value.multiplyScalar(1 / l);
    },
    // The next frame meters from scratch (after a jump of the camera).
    snapExposure() { snap = 3; },
    render(dt) {
      headroom.value = displayOutput ? displayOutput.headroom : 1;
      camera.updateMatrixWorld();
      followCamera(camera);
      pipeline.render();
      const now = performance.now();
      meter.update(renderer, dt ?? Math.min(.1, (now - last) / 1000), snap > 0);
      last = now; snap = Math.max(0, snap - 1);
    }
  };
}
