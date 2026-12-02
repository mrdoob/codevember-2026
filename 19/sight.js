import { Color, LinearSRGBColorSpace, Mesh, MeshBasicNodeMaterial, PerspectiveCamera, RenderTarget, Scene, UnsignedByteType } from 'three/webgpu';
import { uniform, vec4 } from 'three/tsl';
import { LENGTH, centre, depth, slot, wrap } from './canyon.js';

// What can be seen from where. The slot winds, and from anywhere in it all but
// a quarter or so of its walls are behind its own bends, though in front of
// the camera: two thirds of the triangles drawn never showed. So at the start
// the canyon is looked at from PLACES along it, at two heights, all the way
// round: each piece of the walls in a colour of its own, in small views side by
// side in one image. A piece seen from any of the four places nearest a camera, or beside
// one that is, is drawn, and nothing else. (Only looked at: the light and
// the sun's shadows still have the whole canyon.)
const PLACES = 48, HEIGHTS = [1.65, 11], TILE = 80, FACES = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, .001]];

// `walls`: the walls' pieces; `rest`: what is drawn with them, each with the
// metres along the canyon it lies between in userData.span, as they have.
export async function createSight(renderer, { walls, floor, rest = [] }) {
  const tiles = PLACES * HEIGHTS.length * FACES.length, across = Math.ceil(Math.sqrt(tiles)), down = Math.ceil(tiles / across);
  const target = new RenderTarget(across * TILE, down * TILE, { type: UnsignedByteType }), scene = new Scene(), camera = new PerspectiveCamera(92, 1, .05, 400);
  const tile = uniform(0), low = tile.mod(256).div(255), high = tile.div(256).floor().div(255);
  // (One material for all of them, its number set for each as it is drawn: one
  // of its own for each, they were 47 shaders to build, all alike.)
  const material = new MeshBasicNodeMaterial(), number = uniform(0).onObjectUpdate(({ object }) => object.userData.number);
  material.colorNode = vec4(number, low, high, 1);
  const show = (mesh, id) => {
    const copy = new Mesh(mesh.geometry, material);
    copy.userData.number = id / 255;
    copy.matrixAutoUpdate = false;
    scene.add(copy);
  };
  walls.forEach((mesh, i) => show(mesh, i + 1));
  show(floor, 0);
  scene.updateMatrixWorld(true);
  const s = {}, c = {}, keep = { colour: renderer.outputColorSpace, clear: renderer.autoClear, target: renderer.getRenderTarget(), shade: renderer.getClearColor(new Color()).clone(), alpha: renderer.getClearAlpha() }, began = performance.now();
  renderer.outputColorSpace = LinearSRGBColorSpace;
  // (Cleared by the first view only: a scene's background would clear them all.)
  renderer.setClearColor(0x000000, 0);
  target.scissorTest = true;
  for (let n = 0; n < tiles; n++) {
    const face = FACES[n % FACES.length], height = HEIGHTS[Math.floor(n / FACES.length) % HEIGHTS.length], t = Math.floor(n / FACES.length / HEIGHTS.length) / PLACES * LENGTH, y = Math.min(height, depth(t) - 2);
    slot(t, y, s); centre(t, c);
    const u = s.centre + (s.right - s.left) / 2;
    camera.position.set(c.x + c.nx * u, y, c.z + c.nz * u);
    camera.lookAt(camera.position.x + face[0], y + face[1], camera.position.z + face[2]);
    camera.updateMatrixWorld();
    tile.value = n;
    target.viewport.set((n % across) * TILE, Math.floor(n / across) * TILE, TILE, TILE);
    target.scissor.copy(target.viewport);
    renderer.autoClear = n === 0;
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
  }
  renderer.setRenderTarget(keep.target);
  renderer.outputColorSpace = keep.colour; renderer.autoClear = keep.clear; renderer.setClearColor(keep.shade, keep.alpha);
  const pixels = await renderer.readRenderTargetPixelsAsync(target, 0, 0, target.width, target.height), seen = new Uint8Array(PLACES * walls.length);
  for (let i = 0; i < pixels.length; i += 4) if (pixels[i]) seen[Math.floor((pixels[i + 1] + pixels[i + 2] * 256) / FACES.length / HEIGHTS.length) * walls.length + pixels[i] - 1] = 1;
  target.dispose();
  material.dispose();

  // Each piece's neighbours on its wall, and the pieces each of the rest lies
  // between.
  const half = walls.length / 2, beside = walls.map((_, i) => { const side = Math.floor(i / half) * half, k = i - side; return [side + (k + half - 1) % half, i, side + (k + 1) % half]; });
  const overlap = ([a0, a1], [b0, b1]) => { const start = wrap(b0 - a0); return start < a1 - a0 || LENGTH - start < b1 - b0; };
  const behind = rest.map(mesh => walls.map((_, i) => i).filter(i => overlap(walls[i].userData.span, mesh.userData.span)));
  const drawn = new Uint8Array(walls.length);
  let shown = -2;
  return {
    seen, places: PLACES, ms: performance.now() - began,
    // What is seen from t metres along; everything, without.
    look(t = null) {
      const place = t === null ? -1 : Math.floor(wrap(t) / LENGTH * PLACES);
      if (place === shown) return;
      shown = place;
      const from = i => { for (let k = -1; k <= 2; k++) if (seen[(place + k + PLACES) % PLACES * walls.length + i]) return true; return false; };
      // (Left out by moving it to a layer of its own, 2, that only the sun's
      // shadow camera sees as well: the shadow map, whenever it is drawn, has the
      // whole canyon.)
      for (let i = 0; i < walls.length; i++) walls[i].layers.set((drawn[i] = place < 0 || beside[i].some(from) ? 1 : 0) ? 0 : 2);
      rest.forEach((mesh, k) => { mesh.layers.set(behind[k].some(i => drawn[i]) ? 0 : 2); });
    },
    get drawn() { return drawn.reduce((sum, v) => sum + v, 0); }
  };
}
