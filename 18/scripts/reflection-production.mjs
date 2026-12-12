// Production AO/TRAA check, separate from the filter-isolation measurements.
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { connect } from './reflection-cdp.mjs';
const c = await connect(), directory = fileURLToPath(new URL('../exports/reflection-study/', import.meta.url));
const results = [], options = { depthStrength: 1, distribution: 'ggx' };
await mkdir(directory, { recursive: true });
try {
  await c.call('Emulation.setFocusEmulationEnabled', { enabled: true });
  await c.call('Emulation.setDeviceMetricsOverride', { width: 960, height: 640, deviceScaleFactor: 1, mobile: false });
  const deadline = Date.now() + 120000;
  while (!await c.evaluate(`window.cathedral?.bake.state==='done'`)) {
    if (Date.now() > deadline) throw new Error('Light bake did not finish');
    await delay(1000);
  }
  await c.evaluate(`(async()=>{window.study?.dispose();window.study=(await import('./scripts/reflection-study.js?production=1')).createStudy();})()`);
  for (const clip of ['windows', 'contacts']) {
    await c.evaluate(`study.reference('${clip}',{frames:90,ao:true,width:960,height:640,options:${JSON.stringify(options)}})`, 240000);
    const repeat = await c.evaluate(`study.quality('reference','${clip}',{options:${JSON.stringify(options)},saveImage:false})`, 240000);
    console.log(JSON.stringify({ referenceRepeat: clip, rmse: repeat.rmse }));
    if (repeat.rmse > .00001) throw new Error('Production reference is not repeatable');
    for (const name of ['baseline', 'fixed']) {
      const settings = name === 'baseline' ? {} : { ...options, samples: 64 };
      const result = await c.evaluate(`study.quality('${name}','${clip}',{options:${JSON.stringify(settings)}})`, 240000);
      await writeFile(directory + `${name}-production-${clip}.png`, Buffer.from(result.image.split(',')[1], 'base64'));
      delete result.image; results.push(result); console.log(JSON.stringify(result));
      await writeFile(directory + 'production.json', JSON.stringify({ width: 960, height: 640, ao: true, options, results }, null, 2));
    }
  }
} finally { c.close(); }
