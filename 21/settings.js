import GUI from 'three/addons/libs/lil-gui.module.min.js';
import { FINISH_NAMES } from './finishes.js';

export function createSettings() {
  return {
    // The pixel ratio: the screen's own, up to 2 (main.js); at 3, a phone's,
    // over twice the pixels for nothing TRAA does not already smooth.
    sound: true, resolution: 2, turntable: true,
    // The thread's friction (screw.js).
    friction: 1,
    // Camera: exposure in stops over the studio's own, glare, the lens's
    // fall-off; how out of focus the studio behind is (a GGX roughness,
    // studio.js).
    exposure: 0, glare: .035, vignette: .7, backgroundBlur: .15,
    // Grading: the response's contrast and saturation (display-transform.js);
    // vibrance, the white balance (-1 to 1, cooler to warmer, greener to more
    // magenta), the shadows and highlights toned (their colours, how much,
    // where they meet) and the blacks faded (grading.js). Warm and magenta
    // to the full; the rest neutral.
    contrast: 1.12, saturation: 1, vibrance: 0, temperature: 1, tint: 1,
    shadows: '#2e8c99', highlights: '#ffa040', toning: 0, balance: 0, fade: 0,
    // Rendering: the reflections (traced), ambient occlusion.
    reflections: true, occlusion: true
  };
}

const HDR_PEAK_HELP = 'Highlight ceiling relative to SDR white. Your browser adapts this to the display.';

export function createSettingsPanel(settings, finishes, actions, performanceInfo, displayOutput = null) {
  const gui = new GUI({ title: 'Settings', width: 250 });
  gui.add(settings, 'sound').name('Sound').listen().onChange(actions.sound);
  gui.add(settings, 'turntable').name('Turntable').listen();

  const metal = gui.addFolder('Finishes');
  metal.add(finishes, 'bolt', FINISH_NAMES).name('Bolt').listen().onChange(actions.finish);
  metal.add(finishes, 'nut', FINISH_NAMES).name('Nut').listen().onChange(actions.finish);
  metal.add(actions, 'shuffle').name('Shuffle (N)');

  const feel = gui.addFolder('Thread');
  feel.add(settings, 'friction', .2, 4, .01).name('Friction');
  feel.close();

  const camera = gui.addFolder('Camera');
  camera.add(settings, 'exposure', -3, 3, .05).name('Exposure (EV)');
  camera.add(settings, 'glare', 0, .3, .005).name('Glare');
  camera.add(settings, 'vignette', 0, 2, .01).name('Vignette');
  camera.add(settings, 'backgroundBlur', 0, 1, .01).name('Background blur');
  camera.close();

  const grading = gui.addFolder('Grading');
  grading.add(settings, 'contrast', .5, 1.6, .01).name('Contrast');
  grading.add(settings, 'saturation', 0, 2, .01).name('Saturation');
  grading.add(settings, 'vibrance', -1, 1, .01).name('Vibrance');
  grading.add(settings, 'temperature', -1, 1, .01).name('Temperature');
  grading.add(settings, 'tint', -1, 1, .01).name('Tint');
  grading.addColor(settings, 'shadows').name('Shadows');
  grading.addColor(settings, 'highlights').name('Highlights');
  grading.add(settings, 'toning', 0, 1, .01).name('Toning');
  grading.add(settings, 'balance', -1, 1, .01).name('Balance');
  grading.add(settings, 'fade', 0, 1, .01).name('Fade');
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
  rendering.add(settings, 'reflections').name('Reflections');
  rendering.add(settings, 'occlusion').name('Ambient occlusion');
  rendering.add(performanceInfo, 'fps').name('Frames / second').listen().disable();
  rendering.add(settings, 'resolution', { '0.75×': .75, '1×': 1, '1.5×': 1.5, '2×': 2 }).name('Pixel ratio (up to)').onChange(actions.resolution);
  rendering.add(performanceInfo, 'triangles').name('Triangles').disable();
  rendering.close();
  gui.close();
  gui.onChange(actions.changed);
  return { gui };
}
