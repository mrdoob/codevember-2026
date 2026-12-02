import GUI from 'three/addons/libs/lil-gui.module.min.js';

export function createSettings(reducedMotion) {
  return {
    paused: reducedMotion, sound: true, resolution: 1,
    // Light
    sun: 1, sky: 1, bounce: 1, turn: 1, shadowSize: 4096,
    // Rock
    bands: 1, relief: 1, laminae: 1, ribs: .5,
    // Camera
    // A camera balanced for open shade, its response that of most: nothing in
    // it turns the colours.
    ev100: 8.6, autoExposure: true, compensation: .8, autoBalance: .1, whiteBalance: 6900, saturation: 1, contrast: 1.4, vignette: .7, bloom: .07, ssgi: 1, ao: 2,
    sphere: true
  };
}

const HDR_PEAK_HELP = 'Highlight ceiling relative to SDR white. Your browser adapts this to the display.';

export function createSettingsPanel(settings, actions, performanceInfo, displayOutput = null) {
  const gui = new GUI({ title: 'Settings', width: 250 });
  gui.add(settings, 'paused').name('Paused').listen();
  gui.add(settings, 'sphere').name('Steel ball');
  gui.add(settings, 'sound').name('Sound').listen().onChange(actions.sound);

  const light = gui.addFolder('Light');
  light.add(settings, 'sun', 0, 2, .01).name('Sunlight');
  light.add(settings, 'sky', 0, 2, .01).name('Skylight');
  light.add(settings, 'bounce', 0, 2, .01).name('Baked bounce');
  light.add(settings, 'turn', 0, 2, .01).name('Light by direction');
  light.add(settings, 'shadowSize', [2048, 4096, 8192]).name('Sun shadow map').onChange(actions.shadow);
  light.add(performanceInfo, 'bake').name('Bake').listen().disable();
  light.close();

  const rock = gui.addFolder('Rock');
  rock.add(settings, 'bands', 0, 2, .01).name('Colour bands');
  rock.add(settings, 'relief', 0, 2, .01).name('Relief');
  rock.add(settings, 'laminae', 0, 1, .01).name('Laminae');
  rock.add(settings, 'ribs', 0, 2, .01).name('Ribs');
  rock.close();

  const grading = gui.addFolder('Camera');
  grading.add(settings, 'autoExposure').name('Auto exposure');
  grading.add(settings, 'compensation', -3, 3, .05).name('Compensation (EV)');
  grading.add(settings, 'ev100', 2, 16, .05).name('Exposure (EV100)').listen();
  grading.add(settings, 'autoBalance', 0, 1, .01).name('Auto white balance');
  grading.add(settings, 'whiteBalance', 3000, 7500, 50).name('White balance (K)');
  grading.add(settings, 'saturation', 0, 2, .01).name('Saturation');
  grading.add(settings, 'contrast', .5, 1.6, .01).name('Contrast');
  grading.add(settings, 'ssgi', 0, 3, .05).name('Near light (SSGI)');
  grading.add(settings, 'ao', 0, 3, .05).name('Near shade (SSGI AO)');
  grading.add(settings, 'bloom', 0, .6, .01).name('Bloom');
  grading.add(settings, 'vignette', 0, 2, .01).name('Vignette');
  grading.close();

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
  rendering.add(performanceInfo, 'triangles').name('Triangles').disable();
  rendering.close();
  gui.close();
  gui.onChange(actions.changed);
  return { gui };
}
