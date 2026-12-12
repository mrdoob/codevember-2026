// node scripts/reflection-study.mjs [quality|timing|start-timing|stills] [legacy|physical]
// Requires scripts/serve.py --port 8118 and isolated Chrome CDP port 9228.
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { connect } from './reflection-cdp.mjs';

const phase = process.argv[2] || 'quality', physical = process.argv[3] === 'physical' || phase === 'start-timing';
const label = physical ? 'physical' : 'legacy';
const directory = fileURLToPath(new URL(`../exports/reflection-study/${label}/`, import.meta.url));
await mkdir(directory, { recursive: true });
const client = await connect(), results = [];
const modes = ['baseline', 'fixed', 'pyramid', 'temporal', 'ssr-stochastic', 'ssr'];
const options = physical ? { depthStrength: 1, distribution: 'ggx' } : {};
const evaluate = expression => client.evaluate(expression, 240000);
async function saveImage(name, value) {
  await writeFile(directory + name + '.png', Buffer.from(value.split(',')[1], 'base64'));
}
async function record(result) {
  if (result.image) { await saveImage(`${result.name}-${result.clipName}`, result.image); delete result.image; }
  results.push(result);
  await writeFile(directory + phase + '.json', JSON.stringify({ info, options, results }, null, 2));
  const { gpu, ...summary } = result;
  console.log(JSON.stringify(summary));
}
let info;
try {
  await client.call('Page.bringToFront');
  await client.call('Emulation.setFocusEmulationEnabled', { enabled: true });
  await client.call('Emulation.setDeviceMetricsOverride', { width: 960, height: 640, deviceScaleFactor: 1, mobile: false });
  const deadline = Date.now() + 120000;
  while (!await evaluate(`window.cathedral?.bake.state === 'done'`)) {
    if (Date.now() > deadline) throw new Error('Light bake did not finish within two minutes');
    await delay(1000);
  }
  const camera = phase === 'start-timing' ? { motion: 'lateral', anchorTime: 0, frozenPendulumTime: 0 } : {};
  info = await evaluate(`(async()=>{window.study?.dispose();window.study=(await import('./scripts/reflection-study.js')).createStudy(${JSON.stringify(camera)});return study.info;})()`);
  if (phase === 'quality' || phase === 'tune') {
    for (const clip of ['windows', 'grazing', 'contacts']) {
      console.log(JSON.stringify(await evaluate(`study.reference(${JSON.stringify(clip)},{options:${JSON.stringify(options)}})`)));
      const repeat = await evaluate(`study.quality('reference',${JSON.stringify(clip)},{options:${JSON.stringify(options)},saveImage:false})`);
      if (repeat.rmse > .000001) throw new Error(`Reference repeatability failed: ${JSON.stringify(repeat)}`);
      if (phase === 'quality') {
        for (const mode of modes) await record(await evaluate(`study.quality(${JSON.stringify(mode)},${JSON.stringify(clip)},{options:${JSON.stringify(mode === 'baseline' ? {} : options)}})`));
      } else {
        for (const samples of [32, 64]) {
          const result = await evaluate(`study.quality('fixed',${JSON.stringify(clip)},{options:${JSON.stringify({ ...options, samples })}})`);
          result.name = `fixed${samples}`; await record(result);
        }
        await record(await evaluate(`study.quality('reference',${JSON.stringify(clip)},{options:${JSON.stringify(options)}})`));
      }
    }
  } else if (phase === 'start-timing') {
    for (let round = 0; round < 2; round++) {
      for (const mode of round ? [...modes].reverse() : modes) {
        const planar = ['fixed', 'pyramid', 'temporal'].includes(mode);
        const config = { ao: true, scale: 1, frames: 240, options: planar ? { ...options, ...(mode === 'fixed' ? { samples: 64 } : {}) } : {} };
        await record({ round, ...await evaluate(`study.timing(${JSON.stringify(mode)},${JSON.stringify(config)})`) });
      }
    }
  } else if (phase === 'timing') {
    for (const ao of [false, true]) for (const scale of [1, .5]) for (let round = 0; round < 2; round++) {
      for (const mode of round ? [...modes].reverse() : modes) {
        const config = { ao, scale, frames: 90, options: mode === 'baseline' ? {} : mode === 'fixed' ? { ...options, samples: 64 } : options };
        await record({ round, ...await evaluate(`study.timing(${JSON.stringify(mode)},${JSON.stringify(config)})`) });
      }
    }
  } else if (phase === 'stills') {
    for (const mode of [...modes, 'reference']) {
      const image = await evaluate(`study.still(${JSON.stringify(mode)},90,${JSON.stringify(mode === 'baseline' ? {} : options)})`);
      await saveImage(`${mode}-production`, image);
      console.log(`${mode} saved`);
    }
  } else throw new Error('Unknown phase');
  const errors = client.events.filter(e => e.method === 'Runtime.exceptionThrown' || e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error');
  await writeFile(directory + phase + '-errors.json', JSON.stringify(errors, null, 2));
  if (errors.length) console.error(`${errors.length} browser errors; see ${phase}-errors.json`);
} finally { client.close(); }
