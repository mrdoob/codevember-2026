import { Mesh, Vector3 } from 'three/webgpu';
import { Fn, normalWorld, positionWorld, texture3D, vec3 } from 'three/tsl';
import { LightProbeGrid } from 'three/addons/lighting/LightProbeGrid.js';
import { LightProbeGridVoxelBaker } from 'three/addons/lighting/LightProbeGridVoxelBaker.js';
import { evaluateGridIrradiance } from 'three/addons/tsl/lighting/LightProbeGridNode.js';

// The bounce light, baked into a grid of light probes (main.js): three's
// LightProbeGrid filled by its LightProbeGridVoxelBaker
// (mrdoob/three.js#35810), on the GPU, with nothing read back.
//
//   voxels     the surfaces rasterised on the CPU into a 3D texture, `voxel`
//              metres a cell: whether anything is there, and its colour
//              (material.color: the baker cannot run the node graphs, so
//              each material carries the average of its pattern there).
//              Once, and again when a colour changes; a move of the sun
//              only traces again.
//   probes     a lattice through the building, `spacing` metres apart. Each
//              one in open air sends `rays` rays through the voxels, evenly
//              round the sphere (a Fibonacci spiral, turned per probe and
//              pass). A ray that leaves the voxels takes the sky's light; one
//              that hits a surface takes what it reflects of the sun (a
//              shadow ray through the voxels) and, from the second pass on,
//              of the last pass's probes round it. The rays are projected
//              onto nine spherical harmonics (L2) per probe.
//   seal       a probe counts only if its air can be reached from the
//              `seeds` (points inside the building) without crossing a
//              surface: those inside the stone or outside take their light
//              from their neighbours that count, or the daylight outside
//              would be drawn through the walls and the vaults onto the
//              room's side of them. The baker finds them by flooding the
//              voxels from the seeds, and this building is not closed: its
//              windows are open to the rays, it has no roofs over its
//              vaults, the triforium's passages end in the open air. So the
//              flood is given voxels of its own: the surfaces, the glass
//              (`seal`, voxelised apart) and a lid, every voxel with
//              nothing over it (above the height of its column, with the
//              cracks between the vaults closed first). The voxels the rays
//              meet are then put back.
//   tracery    the bars of a window are a few centimetres across, and as
//              voxels they close half of it (the bounce light came out a
//              third too dim): the voxels of the glass, and one either side,
//              are cleared for the rays.
//   bounces    a pass of the direct light (sun and sky), then one per
//              bounce, each reading the probes of the one before. The grid
//              takes each pass as it ends, so the light can be watched
//              coming in, bounce by bounce.
//   surfaces   read the grid at their position, half a cell along their
//              normal, between the eight probes round it, and evaluate the
//              harmonics for their normal (`node`, as three's
//              LightProbeGridNode does): the irradiance.
// The probes hold the light that arrives from the surfaces and the sky, not
// the sun's own: that is lit live, with its shadow map.
// The baker keeps the sky, the rays and the probes in half floats, 65,504 at
// most. At the page's settings the largest of them is about a seventh of
// that; it is reached only with the sun, the daylight, the grisaille and the
// sun's height all at their most and the stone clean.

// `box` ({ min, max }, arrays) is the volume the probes fill; `solid` the
// meshes the light meets, `seal` those that only close the openings.
// `spacing` and `voxel` in metres; `layers` of probes are traced a frame;
// `tracery` keeps the windows' tracery in the voxels (to compare).
export function createProbeBake(renderer, { scene, solid, seal, seeds, box, stage, settings, spacing = 2, voxel = .3, bounces = 3, layers = 4, tracery = false, onDone = () => {} }) {
  const min = new Vector3(...box.min), max = new Vector3(...box.max), size = max.clone().sub(min);
  const count = extent => Math.max(1, Math.round(extent / spacing));
  const grid = new LightProbeGrid(size.x, size.y, size.z, count(size.x), count(size.y), count(size.z));
  grid.position.copy(min).add(max).multiplyScalar(.5);
  grid.updateBoundingBox();
  const resolution = grid.resolution, probes = resolution.x * resolution.y * resolution.z;
  const stats = { probes, lit: 0, resolution: resolution.toArray(), spacing: [size.x / resolution.x, size.y / resolution.y, size.z / resolution.z], voxels: 0, voxel, triangles: 0, rays: 0, bounces, voxelize: 0 };

  let baker = null, colours = '', state = 'idle', started = 0;

  // Every mesh in the scene but these: what the voxels leave out.
  const allBut = kept => {
    const others = new Set();
    scene.traverse(object => { if (object instanceof Mesh && !kept.includes(object)) others.add(object); });
    return others;
  };
  // The widest crack the lid closes, in voxels either side.
  const CRACK = 2;
  function voxelize() {
    const began = performance.now();
    baker.voxelizeScene(scene, { exclude: allBut(solid) });
    const voxels = baker.voxels, open = voxels.slice();
    stats.triangles = baker.stats.triangles;
    // The glass alone (it may be hidden by the stage).
    const shown = seal.map(mesh => mesh.visible);
    for (const mesh of seal) mesh.visible = true;
    baker.voxelizeScene(scene, { exclude: allBut(seal) });
    seal.forEach((mesh, i) => { mesh.visible = shown[i]; });
    // The voxels: x, then y, then z; one of margin round the probes' box.
    const { width: vx, height: vy, depth: vz } = baker.voxelTexture.image, columns = vx * vz;
    const at = (ix, iy, iz) => (ix + vx * (iy + vy * iz)) * 4 + 3;
    const filled = (ix, iy, iz) => open[at(ix, iy, iz)] !== 0 || voxels[at(ix, iy, iz)] !== 0;
    // The height of each column: its topmost surface (-1: none). Closed
    // (the highest within CRACK, then the lowest of those), a crack between
    // two vaults is not a shaft of open air down to the floor.
    const heights = new Int16Array(columns).fill(-1);
    for (let iz = 0; iz < vz; iz++) for (let ix = 0; ix < vx; ix++) for (let iy = vy - 1; iy >= 0; iy--) if (filled(ix, iy, iz)) { heights[ix + vx * iz] = iy; break; }
    const spread = (source, pick) => {
      const target = new Int16Array(columns);
      for (let iz = 0; iz < vz; iz++) for (let ix = 0; ix < vx; ix++) {
        let value = source[ix + vx * iz];
        for (let k = Math.max(0, iz - CRACK); k <= Math.min(vz - 1, iz + CRACK); k++) for (let i = Math.max(0, ix - CRACK); i <= Math.min(vx - 1, ix + CRACK); i++) value = pick(value, source[i + vx * k]);
        target[ix + vx * iz] = value;
      }
      return target;
    };
    const lid = spread(spread(heights, Math.max), Math.min);
    // What stops the flood: the surfaces and the lid, written in with the
    // glass (at FILL, to tell them from it: anything but 0 stops the flood),
    // for the baker to find the probes that count.
    const GLASS = 255, FILL = 128;
    for (let iz = 0; iz < vz; iz++) for (let ix = 0; ix < vx; ix++) {
      const top = lid[ix + vx * iz];
      for (let iy = 0; iy < vy; iy++) if (voxels[at(ix, iy, iz)] === 0 && (iy > top || open[at(ix, iy, iz)] !== 0)) voxels[at(ix, iy, iz)] = FILL;
    }
    baker.updateProbeValidity();
    stats.lit = baker.stats.validProbes;
    // The tracery of a window is thinner than a voxel, and as voxels it
    // closes half of the window: the rays pass wherever there is glass,
    // and a voxel either side of it. Not at the rim of a pane (fewer than
    // eight of the 26 voxels round it glass too), where the wall begins.
    if (!tracery) for (let iz = 1; iz < vz - 1; iz++) for (let iy = 1; iy < vy - 1; iy++) for (let ix = 1; ix < vx - 1; ix++) {
      if (voxels[at(ix, iy, iz)] !== GLASS) continue;
      let panes = -1;
      for (let k = -1; k <= 1; k++) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (voxels[at(ix + i, iy + j, iz + k)] === GLASS) panes++;
      if (panes < 8) continue;
      open[at(ix, iy, iz)] = 0;
      open[at(ix - 1, iy, iz)] = open[at(ix + 1, iy, iz)] = open[at(ix, iy - 1, iz)] = open[at(ix, iy + 1, iz)] = open[at(ix, iy, iz - 1)] = open[at(ix, iy, iz + 1)] = 0;
    }
    // The voxels the rays meet, put back.
    voxels.set(open);
    baker.voxelTexture.needsUpdate = true;
    stats.voxels = baker.stats.voxels;
    stats.voxelize = (performance.now() - began) / 1000;
  }

  function start() {
    const restore = stage();
    // The rays are compiled into the baker's shaders: another count, another
    // baker (and its voxels again).
    if (baker === null || baker.rays !== settings.bakeRays) {
      if (baker !== null) baker.dispose();
      baker = new LightProbeGridVoxelBaker(grid, { voxelSize: voxel, rays: settings.bakeRays, bounces, layersPerFrame: layers, seeds });
      stats.rays = baker.rays;
      colours = '';
    }
    // The colours of the surfaces ride in the voxels.
    const now = [...new Set(solid.map(mesh => mesh.material))].map(material => `${material.color.getHexString()}/${material.metalness}`).join();
    if (now !== colours) { voxelize(); colours = now; }
    baker.startBake(renderer, scene);
    restore();
    state = 'baking'; started = performance.now();
  }

  function step() {
    if (state !== 'baking') return;
    baker.step(renderer);
    if (baker.state === 'done') {
      state = 'done';
      onDone({ seconds: (performance.now() - started) / 1000, stats });
    }
  }

  // The grid's irradiance at a surface, read with three's own function
  // (LightProbeGridNode.js) half a cell along the normal.
  const node = Fn(() => {
    const cell = vec3(size.x / resolution.x, size.y / resolution.y, size.z / resolution.z), half = vec3(.5 / resolution.x, .5 / resolution.y, .5 / resolution.z);
    const uvw = positionWorld.add(normalWorld.mul(cell).mul(.5)).sub(vec3(min)).div(vec3(size)).clamp(half, half.oneMinus()).toVar();
    return evaluateGridIrradiance(texture3D(grid.texture), uvw, vec3(resolution), normalWorld);
  })();

  return {
    node, grid, start, step, stats,
    get baker() { return baker; },
    get state() { return state; },
    get progress() { return baker === null ? 0 : baker.progress; },
    // What the bake is doing, for the status line: the pass it is in.
    get phase() {
      if (state !== 'baking') return null;
      const pass = Math.min(bounces, Math.floor(baker.progress * (bounces + 1) + 1e-6));
      return pass === 0 ? 'direct light' : `bounce ${pass} of ${bounces}`;
    }
  };
}
