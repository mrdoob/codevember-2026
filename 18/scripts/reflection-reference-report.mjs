// Compose the completed controlled-reference captures. This is a slideshow of
// three held camera poses, not a continuous-motion path-traced comparison.
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { connect } from './reflection-cdp.mjs';

const run = promisify(execFile);
const directory = fileURLToPath(new URL('../exports/reflection-study/pathtraced/', import.meta.url));
const results = JSON.parse(await readFile(`${directory}results.json`, 'utf8'));
const targetSamples = results.targetSamples;
if (!Number.isFinite(targetSamples) || targetSamples <= 0) throw new Error('results.json must identify a positive targetSamples');

const poses = ['left', 'centre', 'right'];
const roughnesses = [.15, .23];
const methods = ['pathtraced', 'pyramid', 'temporal'];
const labels = { pathtraced: `Path-traced GGX (${targetSamples} spp)`, pyramid: 'Gaussian pyramid', temporal: 'Reflection temporal filter' };
const ffmpeg = args => run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { maxBuffer: 8 * 1024 * 1024 });

// Refuse partial runs and unexpected capture dimensions before writing a report.
for (const roughness of roughnesses) for (const pose of poses) {
  const record = results.poses?.find(value => value.name === pose && value.roughness === roughness);
  if (!record || !(record.samples?.min >= targetSamples)) throw new Error(`Incomplete reference: roughness ${roughness}, ${pose}`);
  for (const method of methods) {
    if (method !== 'pathtraced' && !record.methods?.[method]) throw new Error(`Missing measurement: roughness ${roughness}, ${pose}, ${method}`);
    const name = `r${Math.round(roughness * 100)}-${pose}-${method}.png`;
    const bytes = await readFile(`${directory}${name}`);
    if (bytes.length < 24 || !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) || bytes.readUInt32BE(16) !== 960 || bytes.readUInt32BE(20) !== 640) {
      throw new Error(`${name} must be a 960 × 640 PNG`);
    }
  }
}

const heldPoses = ['left', 'centre', 'right', 'centre'];
const caption = `Three held camera positions | 1.3 m lateral rail | ${targetSamples} samples/pixel reference`;
// This uses only detached Canvas2D canvases in the existing local page. It does
// not reload the page, change the scene, or issue any WebGPU rendering commands.
const drawPanel = async ({ pose, roughnesses, methods, labels, caption }) => {
  const load = src => new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Failed to load ${src}`));
    image.src = src;
  });
  const tiles = await Promise.all(roughnesses.flatMap((roughness, row) => methods.map(async (method, column) => ({
    row, column, roughness, method,
    image: await load(`/exports/reflection-study/pathtraced/r${Math.round(roughness * 100)}-${pose}-${method}.png`)
  }))));
  const panel = document.createElement('canvas');
  panel.width = 1440; panel.height = 640;
  const context = panel.getContext('2d');
  context.fillStyle = '#000'; context.fillRect(0, 0, panel.width, panel.height);
  context.font = '17px Arial, sans-serif'; context.textBaseline = 'middle';
  context.imageSmoothingEnabled = false;
  for (const { row, column, roughness, method, image } of tiles) {
    if (image.naturalWidth !== 960 || image.naturalHeight !== 640) throw new Error('Source dimensions changed');
    const x = column * 480, y = row * 320;
    context.drawImage(image, 240, 360, 480, 280, x, y + 40, 480, 280);
    context.fillStyle = '#fff';
    context.fillText(`${labels[method]} | roughness ${roughness.toFixed(2)}`, x + 12, y + 20);
  }
  const videoFrame = document.createElement('canvas');
  videoFrame.width = 1440; videoFrame.height = 684;
  const videoContext = videoFrame.getContext('2d');
  videoContext.fillStyle = '#000'; videoContext.fillRect(0, 0, videoFrame.width, videoFrame.height);
  videoContext.drawImage(panel, 0, 0);
  videoContext.font = '18px Arial, sans-serif'; videoContext.textBaseline = 'middle'; videoContext.fillStyle = '#fff';
  videoContext.fillText(`${caption} | ${pose}`, 12, 662);
  return { panel: panel.toDataURL('image/png'), videoFrame: videoFrame.toDataURL('image/png') };
};
const client = await connect();
try {
  for (const pose of poses) {
    const output = await client.evaluate(`(${drawPanel.toString()})(${JSON.stringify({ pose, roughnesses, methods, labels, caption })})`);
    await writeFile(`${directory}comparison-${pose}.png`, Buffer.from(output.panel.split(',')[1], 'base64'));
    await writeFile(`${directory}comparison-${pose}-caption.png`, Buffer.from(output.videoFrame.split(',')[1], 'base64'));
  }
} finally { client.close(); }
await copyFile(`${directory}comparison-centre.png`, `${directory}comparison.png`);

const inputs = heldPoses.flatMap(pose => ['-loop', '1', '-framerate', '30', '-t', '2', '-i', `${directory}comparison-${pose}-caption.png`]);
const filters = heldPoses.map((pose, i) => `[${i}:v]fps=30,setsar=1,format=yuv420p[v${i}]`);
filters.push(`${heldPoses.map((_, i) => `[v${i}]`).join('')}concat=n=4:v=1:a=0[out]`);
await ffmpeg([...inputs, '-filter_complex', filters.join(';'), '-map', '[out]', '-t', '8', '-r', '30', '-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p', '-threads', '4', '-movflags', '+faststart', `${directory}comparison-positions.mp4`]);

console.log(JSON.stringify({
  image: `${directory}comparison.png`,
  positions: poses.map(pose => `${directory}comparison-${pose}.png`),
  video: `${directory}comparison-positions.mp4`,
  targetSamples, crop: { x: 240, y: 360, width: 480, height: 280 },
  imageSize: [1440, 640], videoSize: [1440, 684], durationSeconds: 8,
  heldPoses, secondsPerPose: 2, interpolatedFrames: false
}, null, 2));
