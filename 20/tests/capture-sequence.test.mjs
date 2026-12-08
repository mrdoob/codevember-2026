import test from 'node:test';
import assert from 'node:assert/strict';
import { rasterVeins } from '../veins.js';
import { buildLeaves } from '../plants.js';
import { placeCocoons } from '../cocoons.js';
import { terrainHeight } from '../forest.js';
import { DURATION, FPS, SHOTS, cameraPoseAt, cocoonAt, loopTimeAt, shotAt } from '../scripts/capture-sequence.js';

const { field } = buildLeaves(rasterVeins());
const cocoons = placeCocoons(field);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => a.map((v, i) => v - b[i]);
const unit = a => { const l = Math.hypot(...a); return a.map(v => v / l); };
const frames = Math.round(DURATION * FPS);

test('ten shots of six seconds fill the minute, each starting on its frame', () => {
  assert.equal(SHOTS.length, 10);
  SHOTS.forEach((shot, i) => {
    assert.equal(shot.start, i * 6); assert.equal(shot.end, i * 6 + 6); assert.equal(shot.startFrame, shot.start * FPS);
    assert.equal(shotAt(shot.start + 1e-9), shot);
  });
  assert.equal(SHOTS.at(-1).end, DURATION);
});

test('each shot keeps its subject where it has it in the frame, level', () => {
  for (const shot of SHOTS) for (const f of [0, .5, 1]) {
    const time = shot.start + f * (shot.end - shot.start - 1e-6), pose = cameraPoseAt(time, cocoons);
    const middle = loopTimeAt((shot.start + shot.end) / 2);
    const subject = Array.isArray(shot.subject) ? shot.subject : cocoonAt(cocoons, shot.subject.cocoon, middle).middle;
    const right = unit([-pose.forward[2], 0, pose.forward[0]]);
    const up = [right[1] * pose.forward[2] - right[2] * pose.forward[1], right[2] * pose.forward[0] - right[0] * pose.forward[2], right[0] * pose.forward[1] - right[1] * pose.forward[0]];
    const d = sub(subject, pose.position), z = dot(d, pose.forward), T = Math.tan(shot.fov * Math.PI / 360);
    assert.ok(Math.abs(dot(d, right) / z / T - shot.at[0]) < 1e-4, `${shot.name}: across`);
    assert.ok(Math.abs(dot(d, up) / z / T - shot.at[1]) < 1e-4, `${shot.name}: up`);
    assert.ok(pose.focus > .01 && pose.focus < 2, `${shot.name}: focus ${pose.focus}`);
  }
});

test('the camera keeps a centimetre off every floating cocoon and over the leaves and the ground', () => {
  let nearest = Infinity, lowest = Infinity;
  for (let frame = 0; frame < frames; frame++) {
    const time = frame / FPS, { position: eye, loopTime } = cameraPoseAt(time, cocoons);
    cocoons.forEach((c, i) => {
      const { middle } = cocoonAt(cocoons, i, loopTime), way = unit(sub(eye, middle));
      nearest = Math.min(nearest, Math.hypot(...sub(eye, middle)) - cocoonAt(cocoons, i, loopTime, way).reach);
    });
    const inField = Math.max(Math.abs(eye[0]), Math.abs(eye[2])) < field.extent / 2;
    lowest = Math.min(lowest, eye[1] - Math.max(terrainHeight(eye[0], eye[2]), inField ? field.sample(eye[0], eye[2]) : -Infinity));
  }
  assert.ok(nearest > .01, `${(nearest * 1000).toFixed(1)} mm from a cocoon`);
  assert.ok(lowest > .003, `${(lowest * 1000).toFixed(1)} mm over the ground`);
});
