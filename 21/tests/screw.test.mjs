import test from 'node:test';
import assert from 'node:assert/strict';
import { createScrew } from '../screw.js';

const MM = .001, TAU = Math.PI * 2;
const make = (height = 34) => createScrew({ pitch: 2 * MM, seat: 13 * MM, end: 62.8 * MM, height: height * MM });
const momentum = s => s.nut.inertia * s.nut.velocity + s.bolt.inertia * s.bolt.velocity;
// Pulls `which` along the axis by `step` metres a frame for `frames` frames.
function pull(s, which, step, frames, t = 0) {
  s.grab(which, t);
  for (let i = 0; i < frames; i++) { t += 1000 / 60; s.drag(step, t); s.step(1 / 60); }
  s.release(t);
  return t;
}
const run = (s, seconds) => { for (let i = 0; i < seconds * 60; i++) s.step(1 / 60); };

test('the thread ties the nut\'s place to how far the two have turned on each other', () => {
  const s = make();
  pull(s, 'nut', .3 * MM, 20);
  run(s, 3);
  assert.ok(Math.abs(s.position - (2 * MM * (s.nut.angle - s.bolt.angle) / TAU + s.c)) < 1e-12);
});

test('pulling the nut towards the end turns it counter-clockwise and the bolt the other way, angular momentum kept', () => {
  const s = make();
  s.grab('nut', 0);
  let t = 0;
  for (let i = 0; i < 10; i++) { t += 1000 / 60; s.drag(.5 * MM, t); s.step(1 / 60); }
  for (let i = 0; i < 6; i++) { t += 1000 / 60; s.step(1 / 60); }
  assert.ok(s.position > 36 * MM, 'the nut followed');
  assert.ok(s.nut.velocity > 0 && s.bolt.velocity < 0, 'they turn opposite ways');
  // Each turns as much as the other's share of their inertia.
  assert.ok(Math.abs(s.nut.angle / s.bolt.angle + s.bolt.inertia / s.nut.inertia) < 1e-6);
  assert.ok(Math.abs(momentum(s)) < 1e-15);
});

test('pulling the bolt runs the nut towards the head', () => {
  const s = make();
  pull(s, 'bolt', .5 * MM, 10);
  assert.ok(s.position < 34 * MM);
});

test('let go, they coast, and the thread\'s friction brings them to rest together', () => {
  const s = make(30);
  pull(s, 'nut', 1 * MM, 6);
  const at = s.position;
  assert.ok(s.slip > 50, 'flung');
  run(s, 4);
  assert.ok(Math.abs(s.slip) < 1e-9, 'at rest on each other');
  const coast = s.position - at;
  assert.ok(coast > 5 * MM && coast < 25 * MM, `a flick runs a few turns, not the thread (${(coast / MM).toFixed(1)} mm)`);
});

test('flicked hard into the head, the nut clanks and bounces back off it', () => {
  const s = make(30);
  pull(s, 'nut', -1.2 * MM, 4);
  let lowest = Infinity;
  for (let i = 0; i < 180; i++) { s.step(1 / 60); lowest = Math.min(lowest, s.position); }
  assert.ok(s.events.some(e => e.type === 'seat'), 'it clanked');
  assert.ok(lowest < 13.1 * MM, 'it came down on the head');
  assert.ok(s.position > 13.4 * MM && s.tight === 0, 'and wound back up the bolt, free');
  assert.ok(Math.abs(s.slip) < 1e-9, 'until the thread stopped it');
});

test('pulled fast into the head, the nut bounces back off it, the hand\'s hold too, and the pull brings it down again', () => {
  const s = make(30);
  let t = 0, highest = 0, seated = false;
  s.grab('nut', t);
  for (let i = 0; i < 90; i++) {
    t += 1000 / 60; s.drag(i < 12 ? -1.6 * MM : 0, t); s.step(1 / 60);
    if (s.events.some(e => e.type === 'seat')) seated = true;
    if (seated) highest = Math.max(highest, s.position);
  }
  assert.ok(seated && highest > 13.5 * MM, `bounced back ${((highest - 13 * MM) / MM).toFixed(2)} mm`);
  for (let i = 0; i < 40; i++) { t += 1000 / 60; s.drag(-.2 * MM, t); s.step(1 / 60); }
  assert.ok(Math.abs(s.position - 13 * MM) < 1e-6 && s.tight > 0, 'and, pulled on, seats tight');
});

test('pulled on against the head, the nut is tight; pulled harder, it breaks free', () => {
  const s = make(20);
  pull(s, 'nut', -.2 * MM, 80);
  // Down on the head, and pulled on against it: tight.
  assert.ok(Math.abs(s.position - 13 * MM) < 1e-6, 'on the head');
  assert.ok(s.tight > 0, 'tightened');
  assert.ok(s.events.some(e => e.type === 'creak'));
  // Tight, the two turn as one.
  s.nut.velocity = 5;
  run(s, .1);
  assert.ok(Math.abs(s.slip) < 1e-9);
  // A gentle pull doesn't free it…
  s.events.length = 0;
  pull(s, 'nut', .02 * MM, 20);
  assert.ok(s.tight > 0 && Math.abs(s.position - 13 * MM) < 1e-6);
  // …a firm one does, with a crack.
  pull(s, 'nut', .3 * MM, 30);
  assert.ok(s.events.some(e => e.type === 'break'));
  assert.equal(s.tight, 0);
  assert.ok(s.position > 14 * MM);
});

test('run past the end, the nut comes off the thread, and a new one goes on', () => {
  const s = make(55);
  pull(s, 'nut', 2 * MM, 6);
  run(s, 3);
  assert.ok(s.off && s.events.some(e => e.type === 'off'));
  const y = s.position;
  run(s, 1);
  assert.equal(s.position, y);
  s.reset(30 * MM);
  assert.ok(!s.off && Math.abs(s.position - 30 * MM) < 1e-9 && s.slip === 0 && s.events.length === 0);
  pull(s, 'nut', -.5 * MM, 10);
  assert.ok(s.position < 30 * MM);
  // A shorter bolt: its thread ends sooner.
  s.reset(20 * MM, 40 * MM);
  pull(s, 'nut', 2 * MM, 6);
  run(s, 3);
  assert.ok(s.off && s.position < 50 * MM);
});

test('the hand eases them into a pull and out of it, and never past where it holds them', () => {
  const s = make();
  s.grab('nut', 0);
  // Pulled 4 mm at once: no jump in speed, a smooth rise.
  s.drag(4 * MM, 0);
  s.step(1 / 60);
  const first = s.slip;
  assert.ok(first > 0 && first < 60, `eased in (${first.toFixed(1)} rad/s after a frame)`);
  let most = 0, t = 0;
  for (let i = 0; i < 90; i++) { t += 1000 / 60; s.step(1 / 60); most = Math.max(most, s.position); }
  // Settled where it is held, without overshooting.
  assert.ok(most <= 38 * MM + 1e-6, 'never past it');
  assert.ok(Math.abs(s.position - 38 * MM) < .05 * MM, 'settled on it');
  assert.ok(Math.abs(s.slip) < .5);
  // Let go held still: it stays.
  s.release(t + 500);
  run(s, 1);
  assert.ok(Math.abs(s.position - 38 * MM) < .1 * MM);
});
