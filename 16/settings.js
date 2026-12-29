import GUI from 'three/addons/libs/lil-gui.module.min.js';

const HDR_PEAK_HELP='Highlight ceiling relative to SDR white. Your browser adapts this to the display.';

export function createSettings(){
  return {orbit:true,paused:false,adaptive:true,resolution:1.5,particles:0};
}

export function createSettingsPanel(settings,{spores,materials,meshlets,post,renderer,displayOutput},actions,performanceInfo){
  const gui=new GUI({title:'Settings',width:245});
  gui.add(settings,'orbit').name('Camera orbit').listen();
  gui.add(settings,'paused').name('Paused').listen();
  gui.add(actions,'resetView').name('Reset camera');
  const light=gui.addFolder('Spores & light');
  light.add(spores.wind,'value',0,2,.01).name('Air current').listen();
  light.add(spores.brightness,'value',.1,6,.01).name('Spore light');
  light.add(materials.sss,'value',0,4,.01).name('Subsurface');
  light.add(materials.glow,'value',0,1,.01).name('Glow');
  light.close();
  const grading=gui.addFolder('Color grading'),{grade}=post.tone;
  grading.add(renderer,'toneMappingExposure',.2,2,.01).name('Exposure').listen();
  grading.add(grade.saturation,'value',0,2,.01).name('Saturation').listen();
  grading.add(grade.contrast,'value',.5,1.5,.01).name('Contrast').listen();
  grading.add(grade.warmth,'value',-1,1,.01).name('Warmth').listen();
  grading.add(grade.tint,'value',-1,1,.01).name('Tint').listen();
  grading.add(actions,'resetGrade').name('Reset grading');
  const copy=grading.add({async copy(){
    try{await navigator.clipboard.writeText(JSON.stringify({exposure:renderer.toneMappingExposure,...post.tone.values(),hdrPeak:displayOutput.peak},null,2));copy.name('Copied');}
    catch{copy.name('Copy unavailable');}
    setTimeout(()=>copy.name('Copy values'),1600);
  }},'copy').name('Copy values');
  grading.close();
  const display=gui.addFolder('Display');
  const output={
    get mode(){return displayOutput.mode;},set mode(value){displayOutput.setMode(value);},
    get peak(){return displayOutput.peak;},set peak(value){displayOutput.setPeak(value);},
    get status(){return displayOutput.active?'HDR':'SDR';}
  };
  display.add(output,'mode',{Automatic:'auto',SDR:'sdr'}).name('Display');
  const peak=display.add(output,'peak',1,8,.1).name('HDR peak');
  peak.domElement.title=HDR_PEAK_HELP;
  display.add(output,'status').name('Output').disable();
  displayOutput.onChange(()=>{
    for(const controller of display.controllers)controller.updateDisplay();
    peak.enable(displayOutput.active);
  });
  display.close();
  const rendering=gui.addFolder('Rendering');
  rendering.add(performanceInfo,'fps').name('Frames / second').listen().disable();
  rendering.add(performanceInfo,'moss').name('Moss leaves').disable();
  rendering.add(settings,'adaptive').name('Auto density').listen().onChange(actions.adaptive);
  // Automatic density also picks counts between these; the menu shows those as they are.
  rendering.add(settings,'particles',Object.fromEntries([131072,262144,524288,1048576,2097152,4194304].map(n=>[n.toLocaleString(),n]))).name('Particles').listen().onChange(actions.particles);
  rendering.add(settings,'resolution',.75,2,.25).name('Pixel ratio').listen().onChange(actions.resolution);
  rendering.add(meshlets,'debug').name('Show meshlets');
  rendering.close();
  gui.close();
  return gui;
}
