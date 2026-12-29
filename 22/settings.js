import GUI from 'three/addons/libs/lil-gui.module.min.js';

export function createSettings() {
  return {
    sound: true,
    // How fast light goes here (m/s), and what brings the lamp down (m/s²).
    lightSpeed: 8, gravity: 4.2,
    // The lamp's own light; a touch's rings, how long they last, the time
    // between them and how long each shines (s); how coloured they are; what the water and the
    // vaults send back; the water's ripples.
    steady: 2.4, flash: 26, decay: .45, gap: .32, width: .075, tint: .5, echoes: 1.3, ripples: 1,
    haze: .01, exposure: 1.3, glare: .1, resolution: 1.5
  };
}

export function createSettingsPanel(settings, actions, performanceInfo, displayOutput) {
  const gui = new GUI({ title: 'Settings', width: 250 });
  gui.add(settings, 'sound').name('Sound').listen().onChange(actions.sound);

  const light = gui.addFolder('Light');
  // (Always faster than the lamp, or it would outrun its light.)
  light.add(settings, 'lightSpeed', 7, 60, .5).name('Light (m/s)');
  light.add(settings, 'gravity', 1.5, 6, .1).name('Gravity (m/s²)');
  light.add(settings, 'steady', 0, 10, .1).name('Lamp');
  light.add(settings, 'flash', 0, 200, 1).name('Rings');
  light.add(settings, 'decay', .1, 1.5, .01).name('Rings last (s)');
  light.add(settings, 'gap', .1, .8, .01).name('Ring spacing (s)');
  light.add(settings, 'width', .01, .3, .005).name('Ring width (s)');
  light.add(settings, 'tint', 0, 1, .01).name('Colour');
  light.add(settings, 'echoes', 0, 2, .01).name('Echoes');
  light.add(settings, 'ripples', 0, 2, .01).name('Ripples');

  const picture = gui.addFolder('Picture');
  picture.add(settings, 'haze', 0, .12, .001).name('Haze');
  picture.add(settings, 'exposure', -3, 3, .05).name('Exposure (EV)');
  picture.add(settings, 'glare', 0, .4, .005).name('Glare');
  picture.close();

  const display = gui.addFolder('Display');
  const output = {
    get mode() { return displayOutput.mode; }, set mode(value) { displayOutput.setMode(value); },
    get peak() { return displayOutput.peak; }, set peak(value) { displayOutput.setPeak(value); }
  };
  display.add(output, 'mode', { Automatic: 'auto', SDR: 'sdr' }).name('Display');
  const peak = display.add(output, 'peak', 1, 8, .1).name('HDR peak');
  displayOutput.onChange(() => peak.enable(displayOutput.active));
  display.add(settings, 'resolution', { '0.75×': .75, '1×': 1, '1.5×': 1.5, '2×': 2 }).name('Pixel ratio (up to)').onChange(actions.resolution);
  display.add(performanceInfo, 'fps').name('Frames / second').listen().disable();
  display.close();
  gui.close();
  return gui;
}
