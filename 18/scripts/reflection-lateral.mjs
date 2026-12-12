// Repeat the quality comparison over one complete left-right camera cycle.
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { connect } from './reflection-cdp.mjs';
const c = await connect(), results = [];
const directory = fileURLToPath(new URL('../exports/reflection-study/lateral/', import.meta.url));
await mkdir(directory, { recursive: true });
const options = { depthStrength: 1, distribution: 'ggx' };
try {
  await c.call('Emulation.setFocusEmulationEnabled', { enabled: true });
  await c.call('Emulation.setDeviceMetricsOverride', { width: 960, height: 640, deviceScaleFactor: 1, mobile: false });
  const deadline = Date.now() + 120000;
  while (!await c.evaluate(`window.cathedral?.bake.state==='done'`)) {
    if (Date.now() > deadline) throw new Error('Light bake did not finish');
    await delay(1000);
  }
  const info = await c.evaluate(`(async()=>{window.study?.dispose();window.study=(await import('./scripts/reflection-study.js')).createStudy({motion:'lateral'});return study.info;})()`);
  // Record actual endpoints and confirm no height/forward drift or loop seam.
  const cameraCheck = await c.evaluate(`(()=>{
    const poses=[90,92,94].map(t=>{study.place(t);return study.app.camera.position.toArray();});
    return {poses,travel:Math.hypot(...poses[1].map((v,i)=>v-poses[0][i])),loopError:Math.hypot(...poses[2].map((v,i)=>v-poses[0][i]))};
  })()`);
  if (Math.abs(cameraCheck.travel - 1.3) > 1e-6 || cameraCheck.loopError > 1e-6) throw new Error('Incorrect lateral camera path');
  await c.evaluate(`study.reference('lateral',{frames:240,options:${JSON.stringify(options)}})`, 240000);
  const repeat = await c.evaluate(`study.quality('reference','lateral',{options:${JSON.stringify(options)},saveImage:false})`, 240000);
  if (repeat.rmse > .000001) throw new Error('Lateral reference is not repeatable');
  console.log(JSON.stringify({ cameraCheck, referenceRepeatRmse: repeat.rmse }));
  for (const name of ['baseline', 'fixed', 'pyramid', 'temporal', 'ssr-stochastic', 'ssr']) {
    const candidate = ['baseline', 'ssr-stochastic', 'ssr'].includes(name) ? {} : { ...options, ...(name === 'fixed' ? { samples: 64 } : {}) };
    const result = await c.evaluate(`study.quality('${name}','lateral',{options:${JSON.stringify(candidate)}})`, 240000);
    await writeFile(directory + `${name}.png`, Buffer.from(result.image.split(',')[1], 'base64'));
    delete result.image; results.push(result); console.log(JSON.stringify(result));
    await writeFile(directory + 'quality.json', JSON.stringify({ info, cameraCheck, frames: 240, simulationFps: 60, seconds: 4, resolution: [480, 320], ao: false, referenceRepeatRmse: repeat.rmse, results }, null, 2));
  }
} finally { c.close(); }
