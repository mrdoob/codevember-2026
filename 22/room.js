// The cistern, as numbers. It has no end: square bays of BAY metres repeat in
// both directions, groin-vaulted, a column at each corner standing in black
// water (y = 0). Metres; the middle of a bay is at x, z = 0. The light goes
// towards -z and the camera follows it.
export const BAY = 4, COLUMN = .25;
// Where the vaults spring from, and their radius; the arches between bays
// hang a rib's depth below them.
export const SPRING = 3.7, VAULT = BAY / 2, ARCH = 1.76, RIB = .44;
export const LIGHT = .085;

// The nearest column to x, z.
export const corner = v => (Math.floor(v / BAY) + .5) * BAY;
// How near the way from a to b (x, z) comes to the middle of a column.
export function clearance([ax, az], [bx, bz]) {
  let least = Infinity;
  const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1e-9;
  for (let x = corner(Math.min(ax, bx)) - BAY; x <= Math.max(ax, bx) + BAY; x += BAY) for (let z = corner(Math.min(az, bz)) - BAY; z <= Math.max(az, bz) + BAY; z += BAY) {
    const s = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / l2));
    least = Math.min(least, Math.hypot(ax + dx * s - x, az + dz * s - z));
  }
  return least;
}
