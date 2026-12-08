// One loop of LOOP seconds: the camera once round the cocoons, and their
// glows passing from one to the next. Everything here repeats exactly every
// LOOP seconds, so the piece has no seam.
export const LOOP = 120;
const TAU = Math.PI * 2;
const wrap = t => (((t % LOOP) + LOOP) % LOOP) / LOOP;

// The camera: round the middle of the cluster once a loop, as a macro lens on
// a slider would go; looking down at 5° to 17°, sinking and rising twice a
// loop (low, the top of the frame takes in the forest floor out to the trees
// and the wood; at 26° to 38°, as at first, it never reached past the moss;
// at 10° to 28°, as next, it looked down on the pile more than into it; at 7°
// to 23°, as then, over the cocoons more than under them, as they float),
// coming in a little and out three times; aimed `aim` metres over the
// middle and up to `lift` degrees more (low), so that the cluster, floating,
// is in the middle of the frame all the way round (at 5°, and at the middle
// itself, as at first, it sat low, the night over it, and lower still once
// the camera went lower). And drifting, as a camera held on a slider does, a
// few millimetres across and up and down, the place it looks at a little
// less (DRIFT; going with the loop, whole times round it).
// (The same on any screen, `aspect` width over height: fovFor.)
export const ORBIT = { distance: .235, elevation: 11, swing: 6, lift: 2, aim: .004, start: 0, target: [0, .016, 0], fov: 27 };
// The drift (metres): each way, two slow swings, [times a loop, how far].
const DRIFT = {
  across: [[5, .0028], [9, .0013]], up: [[7, .0018], [11, .0009]],
  aimAcross: [[4, .0016], [10, .0007]], aimUp: [[6, .0012], [13, .0005]]
};
const sway = (swings, f, phase) => swings.reduce((s, [n, a], i) => s + a * Math.sin(f * TAU * n + phase + i * 2.1), 0);
// On a screen narrower than 16:10 the pile (opened as the cocoons float,
// below) is kept nearly as wide in the frame by a wider lens (79° on a
// phone held upright), the camera going
// round as near as ever, 25 cm out, among the trunks' feet (forest.js).
// (Going back instead, as at first, it went round 73 cm out on a phone, and
// the trees had to stand off past it.)
const fit = aspect => Math.max(1, 1.6 / aspect);
export const fovFor = aspect => 2 * Math.atan(Math.tan(ORBIT.fov * Math.PI / 360) * fit(aspect)) * 360 / TAU;
export const elevationAt = t => (ORBIT.elevation + ORBIT.swing * Math.sin(wrap(t) * TAU * 2 + .6)) * Math.PI / 180;
export function viewAt(t, position, target, aspect = 16 / 10) {
  const f = wrap(t), azimuth = ORBIT.start + f * TAU;
  const elevation = elevationAt(t);
  const distance = ORBIT.distance * (1 + .06 * Math.sin(f * TAU * 3 + 1.1));
  const tx = ORBIT.target[0] + .004 * Math.sin(f * TAU + 2), tz = ORBIT.target[2] + .004 * Math.cos(f * TAU * 2 + 1);
  position.set(tx + Math.sin(azimuth) * Math.cos(elevation) * distance, ORBIT.target[1] + Math.sin(elevation) * distance, tz + Math.cos(azimuth) * Math.cos(elevation) * distance);
  // (Lifted the more the lower it looks, where the cluster is flattest in
  // the frame; none at its highest.)
  const lift = ORBIT.lift * Math.PI / 180 * (ORBIT.elevation + ORBIT.swing - elevation * 180 / Math.PI) / (2 * ORBIT.swing);
  target.set(tx, ORBIT.target[1] + ORBIT.aim + distance * Math.tan(lift) / Math.cos(elevation), tz);
  // (Across: square to the way it goes round, level.)
  const ax = Math.cos(azimuth), az = -Math.sin(azimuth);
  const across = sway(DRIFT.across, f, .4), up = sway(DRIFT.up, f, 1.9), aimAcross = sway(DRIFT.aimAcross, f, 3.1), aimUp = sway(DRIFT.aimUp, f, 4.4);
  position.x += ax * across; position.y += up; position.z += az * across;
  target.x += ax * aimAcross; target.y += aimUp; target.z += az * aimAcross;
  return { position, target };
}

// The glows: a wave passing through them all, four times a loop. Each cocoon
// (by its `order`, 0 to count − 1) swells to its full light and sinks to an
// ember, a count-th of a wave after the one before it, so that two to four
// of them are lit at any time (LIT on average, however many there are: the
// wave narrower the more there are) and the light in the whole stays nearly
// the same; ordered so that it hops across the cluster rather than going
// round it. A slow breathing on top, and a faint quiver.
export const WAVES = 4, EMBER = .03, LIT = 2.7;
// (The power the wave is raised to so that a cocoon is over half lit for
// LIT / count of the time: 1 for five.)
const sharpness = count => {
  const edge = .5 - .5 * Math.cos(Math.PI * (1 - Math.min(.9, LIT / count)));
  return Math.max(1, Math.log(.44) / Math.log(edge));
};
export function glowAt(t, order, count = 8) {
  const f = wrap(t);
  const wave = (.5 - .5 * Math.cos(TAU * (f * WAVES - (order + .5) / count))) ** sharpness(count);
  const level = smoothstep(.08, .8, wave);
  const breathing = 1 + .05 * Math.sin(TAU * f * 23 + order * 1.7) + .015 * Math.sin(TAU * f * 157 + order * 2.9);
  return EMBER + (1 - EMBER) * level * breathing;
}
// The cocoons float: each lifted off the leaves (and off the floss under it)
// by FLOAT.rise at the least (metres), and each by up to FLOAT.vary more,
// its own height: the more the nearer the middle of the pile, those round
// its edge least, a dome of them, with a little of each its own besides
// (the twelve spread evenly over a quarter of it, in an order that jumps
// about, the golden ratio's). (Lying side by side, they have room to: with
// the pile opened, below, no two come nearer than a millimetre however far
// apart in height, up to 12 mm.) All of them swelling up by
// FLOAT.swell more and settling back together, SWELLS times a loop, and
// each bobbing up and down by FLOAT.bob on its own, at its own rate (BOBS
// times a loop, 7 to 11 s). Where one lies under another's edge (`under`,
// cocoons.js), it bobs with that one, a little less, never more. Afloat,
// the pile has opened a little, each out from its middle by FLOAT.part of
// its way from it (lying as they do, a few tenths of a millimetre apart,
// they had no room to turn), and each tilts as it floats, about a level
// axis that wanders: two slow swings at right angles, each FLOAT.tilt at
// most, at different rates (TILTS times a loop, 13 to 24 s), its ends and
// its sides dipping and rising in turn. And each leans, as if pulling
// away from the floor, held back by the threads down to it (floss.js, the
// anchors): its end farther out from the middle of the pile tipped up by
// FLOAT.lean, more or less (four fifths to six fifths, each its own), and
// the whole lifted by as much as that brings its lowest point down, so that
// it pivots about its lowest end (for one lying across the way out, or in
// the middle, the end its turn in the pile gives). (The tests turn them
// through the loop: none comes within a millimetre of another. Lifted 2.2
// to 4.2 mm, as at first, straight up and down, they hardly showed; lying
// level but for the wandering, as next, they rested more than floated.)
export const FLOAT = { rise: .0065, vary: .008, swell: .003, bob: .0018, part: .12, tilt: 8 * Math.PI / 180, lean: 28 * Math.PI / 180 };
const SWELLS = 6, BOBS = [11, 13, 14, 16, 17], TILTS = [[5, 7], [6, 9], [7, 5], [8, 6], [9, 7], [5, 8], [6, 7]];
// Where cocoon `index` of `cocoons` (cocoons.js) floats at loop time t:
// moved by `move` (metres) and turned by `turn` (a quaternion, x, y, z, w)
// about its middle.
export function poseAt(t, cocoons, index, out = { turn: [0, 0, 0, 1], move: [0, 0, 0] }) {
  const f = wrap(t), c = cocoons[index], spec = c.spec, own = spec.under ?? index;
  let mx = 0, mz = 0;
  for (const o of cocoons) { mx += o.centre[0] / cocoons.length; mz += o.centre[2] / cocoons.length; }
  const swell = .5 - .5 * Math.cos(TAU * f * SWELLS);
  const bob = .5 - .5 * Math.cos(TAU * f * BOBS[own % BOBS.length] + own * 2.39996);
  out.move[0] = (c.centre[0] - mx) * FLOAT.part;
  let edge = 0;
  for (const o of cocoons) edge = Math.max(edge, Math.hypot(o.centre[0] - mx, o.centre[2] - mz));
  const inward = 1 - Math.hypot(c.centre[0] - mx, c.centre[2] - mz) / edge;
  const height = FLOAT.vary * (.75 * inward + .25 * ((index * .618034 + .25) % 1));
  out.move[1] = FLOAT.rise + height + FLOAT.swell * swell + FLOAT.bob * bob * (spec.under === undefined ? 1 : .85);
  out.move[2] = (c.centre[2] - mz) * FLOAT.part;
  const [n1, n2] = TILTS[index % TILTS.length];
  const ax = FLOAT.tilt * Math.sin(TAU * f * n1 + index * 1.7), az = FLOAT.tilt * Math.sin(TAU * f * n2 + index * 2.9 + 1);
  const angle = Math.hypot(ax, az), s = angle > 1e-12 ? Math.sin(angle / 2) / angle : .5;
  const wander = [ax * s, 0, az * s, Math.cos(angle / 2)];
  multiply(wander, leanOf(cocoons, index, mx, mz), out.turn);
  // (Lifted by as much as it now reaches lower than as it lay: an
  // ellipsoid's reach down, √Σ (half · its axis's y)².)
  let now = 0, then = 0;
  for (let k = 0; k < 3; k++) {
    axis[0] = c.R[k * 3]; axis[1] = c.R[k * 3 + 1]; axis[2] = c.R[k * 3 + 2];
    rotate(out.turn, axis, turned);
    now += (c.half[k] * turned[1]) ** 2; then += (c.half[k] * axis[1]) ** 2;
  }
  out.move[1] += Math.max(0, Math.sqrt(now) - Math.sqrt(then));
  return out;
}
// Its lean (a quaternion): turned about the level line across its length,
// so that its outer end rises.
const leanOf = (cocoons, index, mx, mz) => {
  const c = cocoons[index], ux = c.R[0], uz = c.R[2], level = Math.hypot(ux, uz) || 1;
  const ox = c.centre[0] - mx, oz = c.centre[2] - mz, out = Math.hypot(ox, oz);
  const along = out > 1e-9 ? (ux * ox + uz * oz) / (level * out) : 0;
  const end = Math.abs(along) > .3 && out > .012 ? Math.sign(along) : index % 2 ? 1 : -1;
  const angle = FLOAT.lean * (.8 + .4 * ((index * .618034 + .5) % 1)), hx = end * ux / level, hz = end * uz / level, s = Math.sin(angle / 2);
  // (About (h × up): h, its outer end's way, level, turned towards up.)
  return [-hz * s, 0, hx * s, Math.cos(angle / 2)];
};
const multiply = (a, b, out) => {
  const [ax, ay, az, aw] = a, [bx, by, bz, bw] = b;
  out[0] = aw * bx + ax * bw + ay * bz - az * by; out[1] = aw * by - ax * bz + ay * bw + az * bx;
  out[2] = aw * bz + ax * by - ay * bx + az * bw; out[3] = aw * bw - ax * bx - ay * by - az * bz;
  return out;
};
const axis = [0, 0, 0], turned = [0, 0, 0];
// A point p of cocoon c as it lay, where it is in `pose` (posed), and back
// (unposed).
const rotate = (q, v, out) => {
  const [x, y, z, w] = q, a = y * v[2] - z * v[1] + w * v[0], b = z * v[0] - x * v[2] + w * v[1], c = x * v[1] - y * v[0] + w * v[2];
  out[0] = v[0] + 2 * (y * c - z * b); out[1] = v[1] + 2 * (z * a - x * c); out[2] = v[2] + 2 * (x * b - y * a);
  return out;
};
const relative = [0, 0, 0], inverse = [0, 0, 0, 1];
export function posed(c, pose, p, out = [0, 0, 0]) {
  for (let j = 0; j < 3; j++) relative[j] = p[j] - c.centre[j];
  rotate(pose.turn, relative, out);
  for (let j = 0; j < 3; j++) out[j] += c.centre[j] + pose.move[j];
  return out;
}
export function unposed(c, pose, p, out = [0, 0, 0]) {
  for (let j = 0; j < 3; j++) relative[j] = p[j] - c.centre[j] - pose.move[j];
  inverse[0] = -pose.turn[0]; inverse[1] = -pose.turn[1]; inverse[2] = -pose.turn[2]; inverse[3] = pose.turn[3];
  rotate(inverse, relative, out);
  for (let j = 0; j < 3; j++) out[j] += c.centre[j];
  return out;
}

// As a filament does, the dimmer, the warmer (kelvin).
export const kelvinAt = level => 2000 + 550 * Math.min(1, level);

function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
