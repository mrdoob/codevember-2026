import GUI from 'three/addons/libs/lil-gui.module.min.js';

export function createSettings() {
  return {
    sound: true, drift: true,
    // Metres a second: the light's own flight, and what it sends out.
    speed: 3.4, lightSpeed: 9,
    // The light between bounces; a bounce's flash and how long it lasts (s);
    // what the walls send back.
    steady: 5, flash: 50, decay: .2, echoes: .8,
    haze: .015, reflections: 1,
    exposure: .25, glare: .14, resolution: 2
  };
}

export function createSettingsPanel(settings, actions, performanceInfo, displayOutput) {
  const gui = new GUI({ title: 'Settings', width: 250 });
  gui.add(settings, 'sound').name('Sound').listen().onChange(actions.sound);
  gui.add(settings, 'drift').name('Drift');

  const light = gui.addFolder('Light');
  light.add(settings, 'speed', 1, 6, .1).name('Flight (m/s)');
  // (Always faster than the flight, or the lamp would outrun its light.)
  light.add(settings, 'lightSpeed', 7, 60, .5).name('Light (m/s)');
  light.add(settings, 'steady', 0, 20, .1).name('Steady light');
  light.add(settings, 'flash', 0, 150, 1).name('Flash');
  light.add(settings, 'decay', .05, 1.5, .01).name('Flash length (s)');
  light.add(settings, 'echoes', 0, 1.6, .01).name('Echoes');

  const picture = gui.addFolder('Picture');
  picture.add(settings, 'haze', 0, .12, .001).name('Haze');
  picture.add(settings, 'reflections', 0, 2, .01).name('Floor reflections');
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
