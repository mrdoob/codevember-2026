// Open reflection-reference.html?manual in the isolated CDP browser first.
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { connect } from './reflection-cdp.mjs';

const directory = fileURLToPath(new URL('../exports/reflection-study/pathtraced/', import.meta.url));
await mkdir(directory, { recursive: true });
const target = +(process.env.REFERENCE_SAMPLES || 512);
if (!Number.isInteger(target) || target < 2 || target % 2) throw new Error('REFERENCE_SAMPLES must be a positive even integer of at least 2');
const c = await connect();
const save = (name, data) => writeFile(`${directory}${name}.png`, Buffer.from(data.split(',')[1], 'base64'));
try {
  await c.call('Emulation.setFocusEmulationEnabled', { enabled: true });
  await c.call('Emulation.setDeviceMetricsOverride', { width: 960, height: 800, deviceScaleFactor: 1, mobile: false });
  const deadline = Date.now() + 180000;
  while (!await c.evaluate('window.reflectionReference?.ready')) {
    if (Date.now() > deadline) throw new Error('Reference page did not initialize');
    await delay(500);
  }
  const metadata = await c.evaluate(`(()=>{window.r=reflectionReference;r.manual=true;return r.info})()`);
  const results = { ...metadata, targetSamples: target, poses: [], metrics: { space: 'Linear RGB', mask: 'Visible floor eroded by one pixel', farRegion: 'Masked pixels with y < height * .75', rasterAA: false, pathTracerPixelJitter: true }, limitations: 'Controlled emissive cathedral, uniform black dielectric floor; not production lighting/materials. Path-traced camera held still per reference. Temporal warmup includes preceding 60 Hz lateral poses.' };
  await c.evaluate(`window.measureReference=(actual,expected,mask)=>{
    const groups={all:{n:0,sq:0,abs:0,bias:0},far:{n:0,sq:0,abs:0,bias:0},near:{n:0,sq:0,abs:0,bias:0}};
    for(let y=1;y<r.height-1;y++)for(let x=1;x<r.width-1;x++){
      const p=y*r.width+x;if(!mask[p]||!mask[p-1]||!mask[p+1]||!mask[p-r.width]||!mask[p+r.width])continue;
      const group=y<r.height*.75?groups.far:groups.near;
      for(let k=0;k<3;k++){const d=actual[p*4+k]-expected[p*4+k];if(!Number.isFinite(d))throw new Error('Non-finite pixel');for(const a of [groups.all,group]){a.n++;a.sq+=d*d;a.abs+=Math.abs(d);a.bias+=d;}}
    }
    return Object.fromEntries(Object.entries(groups).map(([key,a])=>[key,{pixels:a.n/3,rmse:Math.sqrt(a.sq/a.n),mae:a.abs/a.n,bias:a.bias/a.n}]));
  }`);
  for (const roughness of [.15, .23]) for (const [name, time] of [['left', 0], ['centre', 1], ['right', 2]]) {
    const prefix = `r${Math.round(roughness * 100)}-${name}`;
    await c.evaluate(`(async()=>{await r.mode('pathtraced');await r.roughness(${roughness});r.place(${time});r.tracer.maxSamples=${target / 2};return true})()`);
    const start = Date.now(); let counts = { min: 0 }, lastLog = 0;
    for (const samples of [target / 2, target]) {
      await c.evaluate(`r.tracer.maxSamples=${samples}`);
      while (counts.min < samples) {
        counts = await c.evaluate('r.step(8)', 120000);
        if (Date.now() - lastLog > 10000) { console.log(prefix, Math.floor(counts.min), '/', samples, `${Math.round((Date.now()-start)/1000)}s`); lastLog = Date.now(); }
        const error = await c.evaluate('r.error || null'); if (error) throw new Error(error);
        if (Date.now() - start > 600000) throw new Error('Reference failed to converge within ten minutes');
      }
      if (samples < target) await c.evaluate('(async()=>{window.halfReference=await r.linear();return true})()');
    }
    const referenceData = await c.evaluate(`(async()=>{window.fullReference=await r.linear();window.referenceMask=await r.floorMask();return {image:r.image(fullReference),counts:await r.counts(),convergence:measureReference(halfReference,fullReference,referenceMask),position:r.study.camera.position.toArray(),quaternion:r.study.camera.quaternion.toArray()}})()`);
    await save(`${prefix}-pathtraced`, referenceData.image);
    const pose = { roughness, name, time, samples: referenceData.counts, seconds: (Date.now()-start)/1000, convergence: referenceData.convergence, position: referenceData.position, quaternion: referenceData.quaternion, methods: {} };
    for (const method of ['pyramid', 'temporal', 'reference']) {
      const data = await c.evaluate(`(async()=>{
        await r.mode('${method}');r.place(${time}-1);await r.warmup(32);
        for(let i=1;i<=60;i++){r.place(${time}-1+i/60);await r.tick();r.render();}
        const actual=await r.linear();return {image:r.image(actual),error:measureReference(actual,fullReference,referenceMask),position:r.study.camera.position.toArray(),quaternion:r.study.camera.quaternion.toArray()};
      })()`, 120000);
      if (JSON.stringify(data.position) !== JSON.stringify(pose.position) || JSON.stringify(data.quaternion) !== JSON.stringify(pose.quaternion)) throw new Error('Camera poses differ');
      await save(`${prefix}-${method}`, data.image);pose.methods[method] = data.error;
    }
    results.poses.push(pose);
    await writeFile(`${directory}results.json`, JSON.stringify(results, null, 2) + '\n');
    console.log(prefix, JSON.stringify({ convergence: pose.convergence.all.rmse, ...Object.fromEntries(Object.entries(pose.methods).map(([k,v])=>[k,v.all.rmse])) }));
  }
  results.browserErrors = c.events.filter(e => e.method === 'Runtime.exceptionThrown' || e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error');
  results.aggregate = [.15, .23].map(roughness => {
    const poses = results.poses.filter(p => p.roughness === roughness);
    const result = { roughness, poses: poses.length };
    for (const region of ['all', 'far', 'near']) {
      const pixels = poses.reduce((sum, p) => sum + p.convergence[region].pixels, 0);
      result[region] = Object.fromEntries(['pyramid', 'temporal', 'reference', 'convergence'].map(method => [method,
        Math.sqrt(poses.reduce((sum, p) => sum + (method === 'convergence' ? p.convergence[region] : p.methods[method][region]).rmse ** 2 * p.convergence[region].pixels, 0) / pixels)
      ]));
      result[region].temporalReduction = 1 - result[region].temporal / result[region].pyramid;
    }
    return result;
  });
  await writeFile(`${directory}results.json`, JSON.stringify(results, null, 2) + '\n');
  if (results.browserErrors.length) throw new Error('Browser errors recorded in results.json');
  console.log('Saved', directory, 'browser errors', results.browserErrors.length);
} finally { c.close(); }
