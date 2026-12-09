export const FPS = 30;
export const SIZE = 1024;
export const RENDER_SIZE = 1536;
export const DURATION = 60;
const SHOT = 6;

// A minute in ten shots of six seconds, cut together, each of a pair staged
// afresh (`pair`: its finishes, the dye's draw, the nut's place in mm from
// the head's end) and played out by a hand: a cursor on the picture taking
// hold of the nut and pulling it along the thread, as a visitor would.
//   The camera is eased along a short way at a steady pace, as on a slider:
// round `along` (a point on the bolt's axis, mm from its head's end, where
// the pair is as the shot starts), `heading` degrees round from the page's
// side of the studio (−z) towards +x, `elevation` degrees up and `distance`
// metres out, each from → to; turned so that the point stays at `at` in
// the frame (x and y, −1 to 1 across and up), through a lens `fov` degrees
// across.
//   The hand's script (`hand`), step by step from `pre` seconds before the
// shot (its first steps unseen, to set things going before the cut):
//   { at: [x, y] }        the cursor put there (in the frame, −1 to 1; past
//                         1, out of it)
//   { to: [x, y] | 'nut', for, arc }  moved there, eased (onto the nut's
//                         middle, as it is when it gets there), bowed
//                         sideways by `arc` of the way
//   { wait }              seconds
//   { grab: 'nut' }       taken hold of
//   { pull: mm, for, flick }  pulled along the bolt (− towards the head),
//                         eased in and out; flicked: speeding up to the end
//                         and let go there
//   { release: true }     let go
// Pulled off the end, the hand follows through as the pair falls; let go,
// it coasts to a stop. `next` is the pair that comes in after (as `pair`); `metals`,
// finishes changed every `every` seconds, as N does (all thirteen, in six).
export const SHOTS = [
  { name: 'Screwed in', pair: { bolt: 'Gold', nut: 'Gold', height: 38, draw: 11 }, fov: 25,
    eye: { along: 30, heading: [242, 236], elevation: [10, 12], distance: [.165, .15] }, at: [0, 0],
    hand: [{ at: [1.25, -.9] }, { wait: .4 }, { to: 'nut', for: .9, arc: .12 }, { wait: .25 }, { grab: 'nut' },
      { pull: -18, for: .7, flick: true }, { wait: 1.1 }, { to: [.75, -.6], for: .9, arc: -.1 }] },
  { name: 'A few turns', pair: { bolt: 'Gold', nut: 'Gold', height: 10, draw: 11 }, fov: 25,
    eye: { along: 17, heading: [250, 246], elevation: [10, 11], distance: [.068, .064] }, at: [0, 0],
    hand: [{ at: [.6, -1.2] }, { wait: .2 }, { to: 'nut', for: .7, arc: .1 }, { wait: .2 }, { grab: 'nut' },
      { pull: 9, for: 1.3 }, { release: true }, { wait: .6 }, { to: 'nut', for: .3 }, { wait: .15 }, { grab: 'nut' },
      { pull: -6, for: .45, flick: true }, { wait: .6 }, { to: [.8, -.8], for: .8 }] },
  { name: 'Unscrewed', pair: { bolt: 'Black oxide', nut: 'Black oxide', height: 10, draw: 5 }, next: { bolt: 'Copper', nut: 'Copper', height: 30, draw: 14 }, fov: 25,
    eye: { along: 32, heading: [212, 206], elevation: [18, 16], distance: [.15, .145] }, at: [0, 0],
    hand: [{ at: [-1.2, -.7] }, { wait: .1 }, { to: 'nut', for: .6, arc: .1 }, { wait: .15 }, { grab: 'nut' },
      { pull: 38, for: 1.3, flick: true }, { wait: .4 }, { to: [-.4, -.9], for: .8 }] },
  { name: 'Metals', pair: { bolt: 'Zinc plated', nut: 'Zinc plated', height: 26, draw: 21 }, fov: 25,
    eye: { along: 32, heading: [20, 10], elevation: [20, 20], distance: [.16, .158] }, at: [0, 0],
    metals: { every: 6 / 13, list: ['Yellow zinc', 'Brushed stainless', 'Polished stainless', 'Chrome', 'Brass', 'Gold', 'Copper',
      'Silicon bronze', 'Black oxide', 'Oiled steel', 'Anodized titanium', 'Anodized aluminium'] } },
  { name: 'Along the thread', pair: { bolt: 'Brass', nut: 'Brass', height: 30, draw: 8 }, fov: 25,
    eye: { along: 26, heading: [100, 104], elevation: [8, 9], distance: [.072, .068] }, at: [0, 0],
    hand: [{ at: [1.2, .2] }, { to: 'nut', for: .6, arc: -.1 }, { wait: .15 }, { grab: 'nut' },
      { pull: -12, for: .6, flick: true }, { wait: 1.2 }, { to: 'nut', for: .4 }, { wait: .15 }, { grab: 'nut' },
      { pull: 10, for: .7, flick: true }, { wait: .5 }, { to: [1.2, .5], for: .8 }] },
  { name: 'Back and forth', pair: { bolt: 'Brass', nut: 'Copper', height: 30, draw: 2 }, fov: 25,
    eye: { along: 30, heading: [356, 350], elevation: [10, 12], distance: [.16, .155] }, at: [0, 0],
    hand: [{ at: [.9, -1.3] }, { to: 'nut', for: .6, arc: .1 }, { wait: .1 }, { grab: 'nut' },
      { pull: 8, for: .45, flick: true }, { wait: .5 }, { to: 'nut', for: .35 }, { wait: .1 }, { grab: 'nut' },
      { pull: -12, for: .5, flick: true }, { wait: .6 }, { to: 'nut', for: .35 }, { wait: .1 }, { grab: 'nut' },
      { pull: 10, for: .5, flick: true }, { wait: .4 }, { to: [.8, -.9], for: .7 }] },
  { name: 'Off the end', pair: { bolt: 'Polished stainless', nut: 'Polished stainless', height: 38, draw: 4 }, next: { bolt: 'Chrome', nut: 'Chrome', height: 28 }, fov: 25,
    eye: { along: 48, heading: [246, 242], elevation: [6, 7], distance: [.08, .076] }, at: [0, 0],
    hand: [{ at: [-1.25, .1] }, { to: 'nut', for: .7, arc: -.1 }, { wait: .15 }, { grab: 'nut' }, { pull: 18, for: .8, flick: true },
      { wait: .5 }, { to: [-1.2, .7], for: .8 }] },
  { name: 'Titanium', pair: { bolt: 'Anodized titanium', nut: 'Anodized titanium', height: 34, draw: 4 }, fov: 25,
    eye: { along: 24, heading: [86, 92], elevation: [10, 12], distance: [.1, .095] }, at: [0, 0],
    hand: [{ at: [1.2, -1] }, { wait: .3 }, { to: 'nut', for: .7, arc: .1 }, { wait: .15 }, { grab: 'nut' },
      { pull: -16, for: .65, flick: true }, { wait: 1 }, { to: [1.2, -.7], for: .9 }] },
  { name: 'Screwed and unscrewed', pair: { bolt: 'Yellow zinc', nut: 'Yellow zinc', height: 36, draw: 6 }, next: { bolt: 'Gold', nut: 'Gold', height: 30 }, fov: 25,
    eye: { along: 30, heading: [228, 222], elevation: [28, 26], distance: [.17, .16] }, at: [0, 0],
    hand: [{ at: [1.2, .6] }, { to: 'nut', for: .55, arc: .1 }, { wait: .1 }, { grab: 'nut' }, { pull: -18, for: .55, flick: true },
      { wait: .45 }, { to: 'nut', for: .35 }, { wait: .1 }, { grab: 'nut' }, { pull: 38, for: 1.2, flick: true },
      { wait: .3 }, { to: [1.2, -.4], for: .7 }] },
  { name: 'At rest', pair: { bolt: 'Gold', nut: 'Gold', height: 30, draw: 12 }, fov: 25,
    eye: { along: 30, heading: [10, 2], elevation: [22, 22], distance: [.19, .2] }, at: [0, 0],
    hand: [{ at: [.6, -1.3] }, { wait: .5 }, { to: 'nut', for: .8, arc: .1 }, { wait: .2 }, { grab: 'nut' },
      { pull: -14, for: .6, flick: true }, { wait: .3 }, { to: [.7, -1.3], for: 1 }] }
].map((shot, i) => ({ pre: 0, ...shot, start: i * SHOT, end: (i + 1) * SHOT, startFrame: i * SHOT * FPS }));

export const shotAt = time => SHOTS.find(shot => time >= shot.start && time < shot.end) ?? SHOTS[SHOTS.length - 1];

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const normalize = a => { const l = Math.hypot(...a); return a.map(v => v / l); };

// Where a camera at `eye` looks (a unit vector) for `subject` to be at `at`
// in a square frame `fov` degrees across: level (its right-hand side
// horizontal), found by turning it a little at a time (as day 20).
export function lookFor(eye, subject, at, fov) {
  const T = Math.tan(fov * Math.PI / 360), toward = normalize(sub(subject, eye));
  let forward = toward;
  for (let i = 0; i < 40; i++) {
    const right = normalize(cross(forward, [0, 1, 0])), up = cross(right, forward);
    const z = dot(toward, forward), x = dot(toward, right) / z / T, y = dot(toward, up) / z / T;
    const ex = x - at[0], ey = y - at[1];
    if (Math.hypot(ex, ey) < 1e-7) break;
    forward = normalize(forward.map((v, k) => v + (right[k] * ex + up[k] * ey) * T * .9));
  }
  return forward;
}

// The camera in `shot` at its time `t` (s from its start; before it, as it
// starts), looking at `subject` (the shot's point, in the room, m).
export function cameraPose(shot, t, subject) {
  const f = Math.min(1, Math.max(0, t / (shot.end - shot.start))), at = ([a, b]) => a + (b - a) * f;
  const h = at(shot.eye.heading) * Math.PI / 180, e = at(shot.eye.elevation) * Math.PI / 180, d = at(shot.eye.distance);
  const eye = [subject[0] + d * Math.sin(h) * Math.cos(e), subject[1] + d * Math.sin(e), subject[2] - d * Math.cos(h) * Math.cos(e)];
  const forward = lookFor(eye, subject, shot.at, shot.fov);
  return { position: eye, target: eye.map((v, k) => v + forward[k] * .1), fov: shot.fov };
}
