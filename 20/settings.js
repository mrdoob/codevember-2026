import GUI from 'three/addons/libs/lil-gui.module.min.js';

export function createSettings() {
  return {
    paused: false, sound: true, resolution: 1,
    // Time: the orbit and the glows together.
    speed: 1,
    // Light: the cocoons' (a share of what is set in main.js), the night's
    // from all round (glow.js), how much comes back off the ground, the
    // moss's and the mushrooms' glow (glow.js), how brightly the spores
    // catch the light (spores.js), and the haze out among the trees
    // (glow.js).
    glow: 1, sky: 1, bounce: 1, moss: 1, fungus: 1, spores: 1, haze: 1,
    // Camera: set, not metered (metering would even out the glows' coming and
    // going); balanced a little cooler than the lamps, so they look warm; a
    // macro lens at f/24 (at f/8, close up, two millimetres of a cocoon were
    // in focus, and its floss went soft a little way off; f/16 next); glare.
    // (EV100 9.3, glare .035, saturation 1.25 and contrast 1.15 before.)
    ev100: 9.75, autoExposure: false, compensation: 0, whiteBalance: 4700, fNumber: 24, focusBlur: true, glare: .05,
    saturation: 1, contrast: 1.5, vignette: .8
  };
}

const HDR_PEAK_HELP = 'Highlight ceiling relative to SDR white. Your browser adapts this to the display.';

export function createSettingsPanel(settings, actions, performanceInfo, displayOutput = null) {
  const gui = new GUI({ title: 'Settings', width: 250 });
  gui.add(settings, 'paused').name('Paused').listen();
  gui.add(settings, 'sound').name('Sound').listen().onChange(actions.sound);
  gui.add(settings, 'speed', 0, 3, .05).name('Speed');

  const light = gui.addFolder('Light');
  light.add(settings, 'glow', 0, 3, .01).name('Glow');
  light.add(settings, 'sky', 0, 4, .01).name('Night light');
  light.add(settings, 'bounce', 0, 3, .01).name('Bounced light');
  light.add(settings, 'moss', 0, 4, .01).name('Moss glow');
  light.add(settings, 'fungus', 0, 4, .01).name('Mushroom glow');
  light.add(settings, 'haze', 0, 3, .01).name('Distant haze');
  light.add(settings, 'spores', 0, 5, .01).name('Spore light');
  light.close();

  const camera = gui.addFolder('Camera');
  camera.add(settings, 'autoExposure').name('Auto exposure');
  camera.add(settings, 'compensation', -3, 3, .05).name('Compensation (EV)');
  camera.add(settings, 'ev100', 2, 14, .05).name('Exposure (EV100)').listen();
  camera.add(settings, 'whiteBalance', 2500, 9000, 50).name('White balance (K)');
  camera.add(settings, 'focusBlur').name('Focus blur');
  camera.add(settings, 'fNumber', 2.8, 32, .5).name('Aperture (f/)');
  camera.add(settings, 'glare', 0, .5, .005).name('Glare');
  camera.add(settings, 'saturation', 0, 2, .01).name('Saturation');
  camera.add(settings, 'contrast', .5, 1.6, .01).name('Contrast');
  camera.add(settings, 'vignette', 0, 2, .01).name('Vignette');
  camera.close();

  if (displayOutput) {
    const display = gui.addFolder('Display');
    const output = {
      get mode() { return displayOutput.mode; }, set mode(value) { displayOutput.setMode(value); },
      get peak() { return displayOutput.peak; }, set peak(value) { displayOutput.setPeak(value); },
      get status() { return displayOutput.active ? 'HDR' : 'SDR'; }
    };
    display.add(output, 'mode', { Automatic: 'auto', SDR: 'sdr' }).name('Display');
    const peak = display.add(output, 'peak', 1, 8, .1).name('HDR peak');
    peak.domElement.title = HDR_PEAK_HELP;
    display.add(output, 'status').name('Output').disable();
    displayOutput.onChange(() => {
      for (const controller of display.controllers) controller.updateDisplay();
      peak.enable(displayOutput.active);
    });
    display.close();
  }

  const rendering = gui.addFolder('Rendering');
  rendering.add(performanceInfo, 'fps').name('Frames / second').listen().disable();
  rendering.add(settings, 'resolution', { '0.75×': .75, '1×': 1, '1.5×': 1.5, '2×': 2 }).name('Pixel ratio').onChange(actions.resolution);
  rendering.add(performanceInfo, 'strands').name('Floss points').disable();
  rendering.close();
  gui.close();
  gui.onChange(actions.changed);
  return { gui };
}
