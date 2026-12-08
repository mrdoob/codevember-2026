import { LOOP } from './timeline.js';

// The air. Dew forms on still nights (a breeze stirs the air and the leaves
// stay as warm as it), so it is still, but for a breath now and then, as on
// any summer night: GUSTS, each `length` seconds long at `at` seconds into
// the loop (so it comes back exactly), its speed `strength` of the strongest
// (a light air, under 1 m/s), from `turn` radians off the way the air comes
// from. A gust travels over the ground at WIND.speed, so it reaches the far
// side of the clearing a second or two after the near. It is heard, in the
// trees' leaves (soundscape.js); nothing in view moves. (A fern's fronds
// swayed in it, as at first, a few millimetres at the tip.)
export const WIND = { from: 2.4, speed: .6, calm: .1 };
export const GUSTS = [
  { at: 3, length: 6, strength: .55, turn: .2 },
  { at: 18, length: 8, strength: .85, turn: -.3 },
  { at: 36, length: 5, strength: .4, turn: .1 },
  { at: 50, length: 9, strength: 1, turn: -.12 },
  { at: 71, length: 6, strength: .6, turn: .35 },
  { at: 89, length: 7, strength: .75, turn: -.25 },
  { at: 106, length: 5, strength: .45, turn: 0 }
];
// Where each blows to (unit, on the ground).
const toward = g => { const a = WIND.from + g.turn + Math.PI; return [Math.cos(a), Math.sin(a)]; };
// The gusts' push at (x, z) at loop time t: their dynamic pressure, as a
// share of the strongest's, along the way each blows (the calm's own faint
// drift under it all).
export function airAt(t, x, z) {
  const calm = toward({ turn: 0 });
  let px = calm[0] * WIND.calm ** 2, pz = calm[1] * WIND.calm ** 2;
  for (const g of GUSTS) {
    const [dx, dz] = toward(g);
    const tau = (((t - g.at - (x * dx + z * dz) / WIND.speed) % LOOP) + LOOP) % LOOP;
    if (tau >= g.length) continue;
    const e = Math.sin(Math.PI * tau / g.length) ** 2, q = (g.strength * e) ** 2;
    px += dx * q; pz += dz * q;
  }
  return [px, pz];
}

// Its sound's measure: the push as a speed, a share of the strongest.
export const breezeAt = (t, x, z) => { const [px, pz] = airAt(t, x, z); return Math.sqrt(Math.hypot(px, pz)); };
