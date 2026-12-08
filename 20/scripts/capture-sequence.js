import { LOOP, poseAt } from '../timeline.js';

export const FPS = 30;
export const SIZE = 1024;
export const RENDER_SIZE = 1536;

// A minute in ten shots of six seconds, cut together, each nearly still: the
// camera eased along a short way at a steady pace (`eye`: from → to, as on a
// slider; or round a vertical line through `around`, x and z, as on a
// turntable: `angle` degrees round from +z towards +x, `distance` out from it
// and `height`, each from → to), turned so that a point of the scene (`subject`) stays where the
// shot has it in the frame (`at`: x and y, −1 to 1 across and up; on the
// thirds, rarely the middle), through a lens `fov` degrees across. Points
// are metres, or a cocoon: { cocoon: i, by: [x, y, z] }, a little way off
// its middle as it floats at the middle of the shot. The lens is focused on
// `focus`: a point (its depth along the view), or a cocoon's front as it
// floats, frame by frame, or from one to another (`pull`, a rack focus over
// the given seconds of the shot).
// The loop's clock (timeline.js) runs on through the cuts, from START: the
// glows pass from cocoon to cocoon as on the page, and the shots are of
// those lit as they are shown.
export const START = 0;
export const DURATION = 60;
const SHOT = 6;
export const SHOTS = [
  { name: 'Overhead', fov: 40, eye: { around: [.002, -.004], angle: [35, 13], distance: [.05, .036], height: [.56, .40] }, subject: [.002, .02, -.004], at: [0, 0], focus: { cocoon: 4 } },
  { name: 'Across the moss', fov: 30, eye: [[.295, .035, .065], [.29, .034, .045]], subject: [.01, .02, 0], at: [.4, .2], focus: { cocoon: 3 } },
  { name: 'A cocoon lighting', fov: 34, eye: [[.042, .045, -.13], [.034, .045, -.13]], subject: { cocoon: 11 }, at: [-.33, -.05], focus: { cocoon: 11 } },
  { name: 'Bonnets', fov: 30, eye: [[-.122, .011, .1436], [-.1202, .011, .1448]], subject: [-.079, .008, .059], at: [.36, -.15], focus: [-.079, .008, .059] },
  { name: 'Under a cocoon', fov: 40, eye: [[-.04, .006, -.10], [-.03, .006, -.10]], subject: { cocoon: 5 }, at: [.3, .3], focus: { cocoon: 5 } },
  { name: 'Into the pile', fov: 32, eye: [[.085, .03, .02], [.082, .03, .016]], subject: [.03, .028, 0], at: [-.2, 0], focus: { cocoon: 8 } },
  { name: 'Bonnets by the pile', fov: 34, eye: [[.14, .02, .09], [.135, .02, .085]], subject: [.085, .006, .043], at: [-.42, -.2], focus: [.085, .006, .043] },
  { name: 'The middle of the pile', fov: 32, eye: [[.06, .11, .09], [.055, .105, .085]], subject: { cocoon: 0 }, at: [.3, -.1], focus: { cocoon: 0 } },
  { name: 'The clearing', fov: 34, eye: [[.27, .04, -.06], [.26, .042, -.05]], subject: [-.01, .02, 0], at: [-.33, -.05], focus: { cocoon: 3 } },
  { name: 'Far away', fov: 24, eye: [[.53, .11, -.848], [.517, .108, -.828]], subject: [0, .02, 0], at: [0, -.12], focus: [0, .02, 0] }
].map((shot, i) => ({ ...shot, start: i * SHOT, end: (i + 1) * SHOT, startFrame: i * SHOT * FPS }));

// The loop's time at a time of the video.
export const loopTimeAt = time => (((START + time) % LOOP) + LOOP) % LOOP;
export const shotAt = time => SHOTS.find(shot => time >= shot.start && time < shot.end) ?? SHOTS[SHOTS.length - 1];

const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const eyeAt = (eye, f) => {
  if (Array.isArray(eye)) return mix(eye[0], eye[1], f);
  const [angle, distance, height] = [eye.angle, eye.distance, eye.height].map(([a, b]) => a + (b - a) * f), a = angle * Math.PI / 180;
  return [eye.around[0] + Math.sin(a) * distance, height, eye.around[1] + Math.cos(a) * distance];
};
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const normalize = a => { const l = Math.hypot(...a); return a.map(v => v / l); };
const rotate = (q, v) => {
  const [x, y, z, w] = q, a = y * v[2] - z * v[1] + w * v[0], b = z * v[0] - x * v[2] + w * v[1], c = x * v[1] - y * v[0] + w * v[2];
  return [v[0] + 2 * (y * c - z * b), v[1] + 2 * (z * a - x * c), v[2] + 2 * (x * b - y * a)];
};

// Cocoon `index` of `cocoons` (cocoons.js) at loop time t: its middle, and
// how far its shell reaches out towards `way` (a unit vector) from it, its
// ellipsoid's (the half axes turned as it floats).
export function cocoonAt(cocoons, index, t, way = null) {
  const c = cocoons[index], pose = poseAt(t, cocoons, index);
  const middle = [c.centre[0] + pose.move[0], c.centre[1] + pose.move[1], c.centre[2] + pose.move[2]];
  let reach = 0;
  if (way) for (let k = 0; k < 3; k++) reach += (c.half[k] * dot(rotate(pose.turn, [c.R[k * 3], c.R[k * 3 + 1], c.R[k * 3 + 2]]), way)) ** 2;
  return { middle, reach: Math.sqrt(reach) };
}
const pointOf = (place, cocoons, t) => Array.isArray(place) ? place : cocoonAt(cocoons, place.cocoon, t).middle.map((v, i) => v + (place.by?.[i] ?? 0));

// Where a camera at `eye` looks (a unit vector) for `subject` to be at `at`
// in a square frame `fov` degrees across: level (its right-hand side
// horizontal), found by turning it a little at a time.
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

// The camera at a time of the video: where it is, a point it looks at, the
// lens across (degrees) and its focus (m along the view); `cocoons` the
// page's (cocoons.js).
export function cameraPoseAt(time, cocoons) {
  const shot = shotAt(time), f = Math.min(1, Math.max(0, (time - shot.start) / (shot.end - shot.start)));
  const t = loopTimeAt(time), middle = loopTimeAt((shot.start + shot.end) / 2);
  const eye = eyeAt(shot.eye, f);
  const subject = pointOf(shot.subject, cocoons, middle);
  const forward = lookFor(eye, subject, shot.at, shot.fov);
  const depthOf = focus => {
    if (Array.isArray(focus)) return dot(sub(focus, eye), forward);
    // (A cocoon's front: as far as its shell reaches back towards the eye.)
    const { middle: m } = cocoonAt(cocoons, focus.cocoon, t), way = normalize(sub(eye, m));
    return dot(sub(m, eye), forward) + cocoonAt(cocoons, focus.cocoon, t, way).reach * dot(way, forward);
  };
  let focus = depthOf(shot.focus);
  if (shot.pull) {
    const [from, to] = shot.pull.seconds, k = Math.min(1, Math.max(0, (time - shot.start - from) / (to - from)));
    focus += (depthOf(shot.pull.to) - focus) * k * k * (3 - 2 * k);
  }
  return { shot, position: eye, target: eye.map((v, k) => v + forward[k] * .1), forward, fov: shot.fov, focus, loopTime: t };
}
