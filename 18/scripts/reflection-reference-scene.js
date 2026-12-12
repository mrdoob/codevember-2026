import { Color, DoubleSide, LightingNode, Mesh, MeshStandardNodeMaterial, PerspectiveCamera, Scene, Vector3 } from 'three/webgpu';
import { reflector, roughness as materialRoughness } from 'three/tsl';
import { buildCathedral } from '../cathedral.js';
import { createFurnishings } from '../furnishings.js';
import { createFloorReflection } from '../floor-reflection.js';
import { createTemporalFloorReflection } from '../reflection-temporal.js';
import { tourPose } from '../viewer.js';

// Controlled reflection transport, not a conversion of the production lighting.
// Geometry is unchanged; constant emission supplies identical source radiance.
// The floor has uniform roughness and a geometric normal; pendulums are omitted.
class ReferencePlanarLighting extends LightingNode {
  static get type() { return 'ReferencePlanarLighting'; }
  constructor(filter) { super(); this.filter = filter; }
  setup(builder) { builder.context.radiance.addAssign(this.filter.radiance(materialRoughness)); }
}

export async function createReferenceScene(renderer, { width = 960, height = 640, roughness = .15 } = {}) {
  if (!(width > 0 && height > 0 && roughness >= 0 && roughness <= 1)) throw new Error('Invalid reference dimensions or roughness');
  const scene = new Scene();
  scene.name = 'Controlled cathedral reflection reference';
  scene.background = new Color(0);
  scene.environment = null;
  const camera = new PerspectiveCamera(45, width / height, .1, 140);
  const geometries = new Set(), materials = new Set();
  const emitter = (name, rgb, side) => {
    const material = new MeshStandardNodeMaterial({ color: 0, metalness: 0, roughness: 1, emissive: new Color().setRGB(...rgb), ...(side === undefined ? {} : { side }) });
    material.name = `Reference ${name}`;
    materials.add(material);
    return material;
  };
  const palette = {
    stone: emitter('warm stone', [.12, .105, .085]),
    glass: emitter('cool windows', [3, 3.3, 4], DoubleSide),
    oak: emitter('oak', [.035, .02, .01]),
    metal: emitter('brass', [.22, .15, .06]),
    iron: emitter('iron', [.008, .009, .011]),
    rush: emitter('rush', [.11, .08, .04]),
    wax: emitter('wax', [.18, .16, .11]),
    flame: emitter('flames', [4, 1.8, .4]),
    tin: emitter('tin', [.22, .23, .24]),
    crystal: emitter('crystal', [.4, .45, .5]),
    cord: emitter('cord', [.07, .008, .01])
  };
  const add = (geometry, material, name) => {
    geometries.add(geometry);
    const mesh = new Mesh(geometry, material);
    mesh.name = name;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    scene.add(mesh);
    return mesh;
  };
  const parts = buildCathedral();
  parts.stone.forEach((geometry, i) => add(geometry, palette.stone, `Stone ${i}`));
  add(parts.glass, palette.glass, 'Glass');
  add(parts.planks, palette.oak, 'Oak');
  add(parts.panels, palette.oak, 'Oak panels');
  const furnishings = createFurnishings({ stone: palette.stone, brass: palette.metal, oak: palette.oak, oakPanels: palette.oak });
  const replacement = { gilt: palette.stone, oak: palette.oak, oakPanels: palette.oak, ...palette };
  for (const [name, mesh] of Object.entries(furnishings.meshes)) {
    if (!materials.has(mesh.material)) mesh.material.dispose();
    mesh.material = replacement[name];
    if (!mesh.material) throw new Error(`Missing reference material for ${name}`);
    geometries.add(mesh.geometry);
  }
  scene.add(furnishings.group);

  const plainFloor = new MeshStandardNodeMaterial({ color: 0, roughness, metalness: 0 });
  plainFloor.name = 'Reference dielectric floor';
  materials.add(plainFloor);
  const floor = add(parts.floor, plainFloor, 'Floor');
  const reflection = reflector({ resolutionScale: 1, generateMipmaps: true, bounces: false, depth: true });
  reflection.target.rotateX(-Math.PI / 2);
  reflection.target.position.y = -.002;
  reflection.target.name = 'Reference floor mirror';
  reflection.target.visible = false;
  scene.add(reflection.target);
  const variants = new Map();
  let activeFilter = null, activeMode = 'pathtraced';
  const mirror = reflection.reflector, updateMirror = mirror.updateBefore.bind(mirror);
  mirror.updateBefore = frame => {
    if (!activeFilter || frame.renderer.getMRT() !== null) return false;
    // Nested rendering changes NodeFrame.camera; retain the receiving camera.
    const receivingCamera = frame.camera;
    const result = updateMirror(frame);
    activeFilter.update(frame.renderer, receivingCamera);
    return result;
  };

  function setMode(name, options = {}) {
    if (name === 'pathtracer') name = 'pathtraced';
    if (name === 'pathtraced') {
      activeFilter = null;
      activeMode = name;
      floor.material = plainFloor;
      reflection.target.visible = false;
      return name;
    }
    if (!['pyramid', 'temporal', 'reference', 'fixed', 'baseline'].includes(name)) throw new Error(`Unknown reference mode: ${name}`);
    const settings = { depthStrength: 1, distribution: 'ggx', ...(name === 'reference' ? { samples: 256 } : {}), ...options };
    const key = `${name}:${JSON.stringify(settings)}`;
    if (!variants.has(key)) {
      const filter = name === 'temporal'
        ? createTemporalFloorReflection(reflection, settings)
        : createFloorReflection(reflection, { ...settings, mode: name });
      const material = new MeshStandardNodeMaterial({ color: 0, roughness, metalness: 0 });
      material.name = `Reference ${name} floor`;
      // The otherwise identical materials differ only in setupEnvironment's
      // closure, which is not part of NodeMaterial's default program key.
      material.customProgramCacheKey = () => `reference-floor:${key}`;
      material.setupEnvironment = () => new ReferencePlanarLighting(filter);
      materials.add(material);
      variants.set(key, { material, filter });
    }
    const variant = variants.get(key);
    activeFilter = variant.filter;
    activeFilter.reset?.();
    activeMode = name;
    floor.material = variant.material;
    reflection.target.visible = true;
    return name;
  }

  function setRoughness(value) {
    if (!Number.isFinite(value) || value < 0 || value > 1) throw new Error('Roughness must be between zero and one');
    roughness = value;
    plainFloor.roughness = value;
    for (const { material, filter } of variants.values()) { material.roughness = value; filter.reset?.(); }
    info.roughness = value;
  }
  const anchor = tourPose(0);
  const right = anchor.look.clone().sub(anchor.position).setY(0).normalize().cross(new Vector3(0, 1, 0));
  function place(t) {
    camera.position.copy(anchor.position).addScaledVector(right, -.65 * Math.cos(t * Math.PI * 2 / 4));
    camera.lookAt(anchor.look);
    camera.updateMatrixWorld();
    scene.updateMatrixWorld(true);
  }
  const info = {
    controlledMaterials: true, roughness, omitted: ['pendulums'],
    cameraMotion: { anchorTime: 0, anchorPosition: anchor.position.toArray(), lookTarget: anchor.look.toArray(), lateralAmplitude: .65, lateralPeriod: 4, fixedLookTarget: true },
    lighting: 'Constant emissive surfaces; no lights, environment, probes, ambient occlusion or production material graphs'
  };
  place(0);
  return {
    scene, camera, reflection, floor, setMode, setRoughness, place, info,
    get mode() { return activeMode; },
    get reflectionFilter() { return activeFilter; },
    dispose() {
      for (const { filter } of variants.values()) filter.dispose();
      reflection.dispose();
      for (const material of materials) material.dispose();
      for (const geometry of geometries) geometry.dispose();
      scene.clear();
    }
  };
}
