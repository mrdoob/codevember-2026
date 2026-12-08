import { AddEquation, BlendMode, Color, CustomBlending, OneFactor, RGFormat, RedFormat, RenderPipeline, UnsignedByteType } from 'three/webgpu';
import { exp2, float, mrt, output, pass, renderOutput, screenUV, select, uniform, vec4, velocity } from 'three/tsl';
import { lensBlur } from './lens.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { traa } from './temporal.js';
import { filmicHDR } from './display-transform.js';
import { createAutoExposure, kelvinToLinear } from './exposure.js';

// The lit pass (the cocoons' light, glow.js), then, as a macro lens and
// camera would:
//   TRAA      temporal antialiasing (temporal.js, three's with a change for
//             the silk): the camera jittered a fraction of a pixel each frame,
//             the frames blended along the motion vectors.
//   focus     a thin lens on a full-frame sensor (36 × 24 mm), focused on
//             the front of the cocoon in the middle of the view (main.js), s
//             away. Focused that close, a lens frames what the
//             view frames: its magnification m is the sensor's height over
//             the height the view takes in at s, which a thin lens of focal
//             length f = s m / (1 + m) gives. The blur's diameter on the
//             sensor is b = A m |z − s| / z (A = f / N, the aperture; z the
//             point's distance); lens.js spreads each point's light over that
//             disc, nearer over farther. (Its radius in pixels was taken for
//             one in pixels of twice the size, at first: the blur was half
//             what it was set to, f/8 drawn as f/16. f/16 it stayed, set as
//             such, and is now f/24, settings.js.)
//   glare     the lens's veiling glare: light scattered in the glass and off
//             the barrel spreads a little of every bright thing over what is
//             round it (three's bloom, with no threshold: a share of all the
//             light, which only the glowing cocoons are bright enough to show).
//   exposure  set, in EV100 (or metered, exposure.js).
//   balance   the camera's white balance, in kelvin: set cooler than the
//             glows' light (4,700 K to their 2,000 to 2,550), so they stay
//             golden, and warmer than the night's, which stays a little
//             blue.
//   response  the lens's falling off towards the corners, and the camera's
//             response (display-transform.js), HDR gain on capable displays.
const SENSOR = .024, MOST = 24;

export function createPostProcessing(renderer, scene, camera, { settings, displayOutput, after = null }) {
  const pipeline = new RenderPipeline(renderer);
  pipeline.outputColorTransform = false;
  const headroom = uniform(1), manualEV = uniform(settings.ev100), auto = uniform(1);
  const grading = { saturation: uniform(settings.saturation), contrast: uniform(settings.contrast), vignette: uniform(settings.vignette) };
  const balance = uniform(new Color());
  const scenePass = pass(scene, camera);
  scenePass.name = 'Cocoon';
  // ('floss': where the floss is drawn, how much of each pixel it covers, and
  // at what depth, summed over its threads (silk.js): the blur takes the
  // floss's depth where it covers a pixel, lens.js.)
  const adding = new BlendMode(CustomBlending);
  adding.blendSrc = adding.blendDst = OneFactor; adding.blendEquation = AddEquation;
  scenePass.setMRT(mrt({ output, velocity, silk: float(0), floss: vec4(0) }).setBlendMode('floss', adding).setClearColor('floss', 0x000000, 0));
  scenePass.getTexture('floss').format = RGFormat;
  scenePass.getTexture('silk').type = UnsignedByteType; scenePass.getTexture('silk').format = RedFormat;
  scenePass.getTexture('velocity').format = RGFormat;
  const beauty = scenePass.getTextureNode('output'), depth = scenePass.getTextureNode('depth');
  const aa = traa(beauty, depth, scenePass.getTextureNode('velocity'), camera, scenePass.getTextureNode('silk'));
  const meter = createAutoExposure(scenePass.getTexture('output'));
  const ev100 = select(auto.greaterThan(.5), meter.ev100, manualEV);
  const exposure = exp2(ev100).mul(1.2).reciprocal();

  // The lens: radius of the blur at depth z, in half-resolution pixels (where
  // lens.js blurs), = k |z − s| / z, k set each frame.
  const focus = uniform(.08), k = uniform(0), aperture = uniform(1);
  const focused = lensBlur(aa.getTextureNode(), depth, camera, { focus, k: k.mul(aperture), most: MOST, floss: scenePass.getTextureNode('floss'), after });
  const glare = bloom(focused.getTextureNode(), settings.glare, .55, 0);

  // (`fade`: to black and back, if ever wanted.)
  const fade = uniform(1);
  const exposed = focused.rgb.add(glare.rgb).mul(exposure).mul(balance).mul(fade);
  const vignette = screenUV.sub(.5).length().smoothstep(.3, .9).mul(grading.vignette.mul(.3)).oneMinus();
  pipeline.outputNode = renderOutput(vec4(filmicHDR(exposed.mul(vignette), grading.saturation, grading.contrast, headroom), 1));

  let snap = 3, last = performance.now();
  const daylight = new Color(), white = new Color();
  kelvinToLinear(6500, daylight);
  return {
    pipeline, scenePass, meter, headroom, grading, balance, aa, focus, fade, glare,
    // The lens, for what is drawn over its blur: its focus, its disc's radius
    // per |z − s| / z and largest (half-resolution pixels); the depth drawn.
    lens: { focus, k: k.mul(aperture), most: MOST }, depth,
    apply() {
      glare.strength.value = settings.glare;
      manualEV.value = settings.ev100; auto.value = settings.autoExposure ? 1 : 0;
      meter.compensation.value = settings.compensation;
      for (const key of Object.keys(grading)) grading[key].value = settings[key];
      aperture.value = settings.focusBlur ? 1 : 0;
      // A camera balanced for `whiteBalance` kelvin: neutral there.
      kelvinToLinear(settings.whiteBalance, white);
      balance.value.setRGB(daylight.r / white.r, daylight.g / white.g, daylight.b / white.b);
      const l = balance.value.r * .2126 + balance.value.g * .7152 + balance.value.b * .0722;
      balance.value.multiplyScalar(1 / l);
    },
    // The next frame meters from scratch (after a jump of the camera).
    snapExposure() { snap = 3; },
    // Focus at `distance` (m, along the view), at f/`fNumber`, for a frame
    // `height` pixels tall.
    setFocus(distance, height) {
      const s = Math.max(distance, .005), m = SENSOR / (2 * s * Math.tan(camera.fov * Math.PI / 360));
      const f = s * m / (1 + m), A = f / settings.fNumber;
      focus.value = s;
      // The blur's diameter on the sensor per unit |z − s| / z, as half-
      // resolution pixels of radius.
      k.value = A * m / SENSOR * height / 4;
    },
    render(dt) {
      headroom.value = displayOutput ? displayOutput.headroom : 1;
      pipeline.render();
      const now = performance.now();
      meter.update(renderer, dt ?? Math.min(.1, (now - last) / 1000), snap > 0);
      last = now; snap = Math.max(0, snap - 1);
    }
  };
}
