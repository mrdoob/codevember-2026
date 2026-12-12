import { HalfFloatType, Matrix4, NodeMaterial, QuadMesh, RenderTarget, RendererUtils, Vector2, Vector3 } from 'three/webgpu';
import { Fn, If, float, vec2, vec3, vec4, uniform, texture, uv, mix, min, max, cos, sin, interleavedGradientNoise, screenCoordinate } from 'three/tsl';

// An experimental reflection-only temporal filter. Each roughness layer is
// sampled stochastically, then reprojected using the world position seen by
// the mirrored camera. The ordinary scene TAA sees floor motion instead.
// Layers allow the floor's per-pixel roughness to remain a material input.
// This is filtered planar radiance, not tracing new rays around occluders.
const ROUGHNESS = [.1, .18, .3, .5, 1];
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const SAMPLES = 16;
// A 1.3-alpha GGX slope produces the existing 2.6-alpha ray-angle support.
const LOBE_LIMIT = 1.3;
// Finite half-float sentinel: invalid history must not resemble a real hit.
const INVALID_DISTANCE = 65504;

export function createTemporalFloorReflection(reflection, {
  resolutionScale = .5, depth = false, depthStrength: initialDepthStrength = depth ? 1 : 0,
  historyWeight = .9, distribution = 'legacy'
} = {}) {
  if (!reflection.reflector.depth) throw new Error('Temporal floor reflection requires reflector({ depth: true }).');

  // Plain texture nodes deliberately avoid updating the reflector recursively
  // when these full-screen passes are rendered from its update callback.
  const source = texture(reflection.value), sourceDepth = texture(reflection.getDepthNode().value);
  const inverseViewProjection = uniform(new Matrix4());
  const previousViewProjection = uniform(new Matrix4());
  const mirrorPosition = uniform(new Vector3()), previousPosition = uniform(new Vector3());
  const axis = uniform(new Vector2(0, 1));
  const sourceSize = uniform(new Vector2(1, 1)), inverseSize = uniform(new Vector2(1, 1));
  const projectionY = uniform(1), planeY = uniform(-.002), frameIndex = uniform(0);
  const historyValid = uniform(0), depthStrength = uniform(initialDepthStrength), blendWeight = uniform(historyWeight);
  const quad = new QuadMesh();
  const previousMatrix = new Matrix4(), currentMatrix = new Matrix4(), previousOrigin = new Vector3();
  let valid = false, rendererState;

  const reflectionHit = coordinate => {
    const z = sourceDepth.sample(coordinate).r;
    const clip = vec4(coordinate.x.mul(2).sub(1), coordinate.y.mul(-2).add(1), z, 1);
    const world = inverseViewProjection.mul(clip).toVar();
    // With the oblique mirror projection, clear depth can unproject behind
    // the eye. It is a missing/distant sample, never a contact with the floor.
    // The homogeneous ray keeps its angle valid even at infinite distance.
    const direction = world.xyz.sub(mirrorPosition.mul(world.w)).toVar();
    const valid = z.lessThan(.999999).and(world.w.greaterThan(1e-6)).and(direction.y.greaterThan(0));
    return { position: world.xyz.div(world.w.abs().max(1e-6)), direction, valid };
  };
  const target = name => {
    const result = new RenderTarget(1, 1, { depthBuffer: false, type: HalfFloatType });
    result.texture.name = name;
    return result;
  };

  const layers = ROUGHNESS.map((roughness, layerIndex) => {
    const current = target(`Floor stochastic ${roughness}`);
    let history = target(`Floor reflection history ${roughness}`), resolve = target(`Floor reflection resolve ${roughness}`);
    const currentTexture = texture(current.texture), historyTexture = texture(history.texture), output = texture(resolve.texture);
    const sampleMaterial = new NodeMaterial();
    sampleMaterial.name = `Floor stochastic layer ${roughness}`;
    sampleMaterial.fragmentNode = Fn(() => {
      const coordinate = uv(), surface = reflectionHit(coordinate), hit = surface.position.toVar();
      const ray = hit.sub(mirrorPosition).toVar(), distance = ray.length().max(.001).toVar();
      const cosine = surface.direction.y.abs().div(surface.direction.length().max(1e-6)).clamp(.05, 1);
      // The ray passes from the mirrored eye through the floor to the object.
      // Its fraction beyond the plane controls contact hardening.
      const floorFraction = planeY.sub(mirrorPosition.y).div(ray.y.max(.001)).clamp(0, 1);
      const ratio = mix(float(.6), surface.valid.select(floorFraction.oneMinus(), float(1)), depthStrength);
      const radius = projectionY.mul(roughness * roughness * 1.3).mul(ratio);
      const aspect = vec2(sourceSize.y.div(sourceSize.x), 1).mul(radius);
      const level = radius.mul(sourceSize.y).mul(cosine.pow(.75)).mul(.4).max(1).log2();
      const seed = screenCoordinate.xy.add(vec2(frameIndex.mul(17.13), frameIndex.mul(41.79))).add(layerIndex * 53.7);
      const spin = interleavedGradientNoise(seed).mul(Math.PI * 2);
      const radialJitter = interleavedGradientNoise(seed.add(19.17));
      const sum = vec3(0).toVar();
      for (let i = 0; i < SAMPLES; i++) {
        const angle = spin.add(i * GOLDEN_ANGLE);
        const quantile = float(i).add(radialJitter).div(SAMPLES);
        const cdf = LOBE_LIMIT ** 2 / (1 + LOBE_LIMIT ** 2);
        const radial = distribution === 'ggx'
          ? quantile.mul(cdf).div(float(1).sub(quantile.mul(cdf))).sqrt().div(LOBE_LIMIT)
          : quantile;
        const direction = axis.mul(cos(angle)).add(vec2(axis.y.negate(), axis.x).mul(sin(angle).mul(cosine)));
        sum.addAssign(source.sample(coordinate.add(direction.mul(aspect).mul(radial))).level(level).rgb);
      }
      return vec4(sum.div(SAMPLES), surface.valid.select(distance.min(INVALID_DISTANCE - 32), float(INVALID_DISTANCE)));
    })();

    const resolveMaterial = new NodeMaterial();
    resolveMaterial.name = `Floor temporal resolve ${roughness}`;
    resolveMaterial.fragmentNode = Fn(() => {
      const coordinate = uv(), currentValue = currentTexture.sample(coordinate).toVar();
      const surface = reflectionHit(coordinate), hit = surface.position.toVar();
      const previousClip = previousViewProjection.mul(vec4(hit, 1)).toVar();
      const previousUV = previousClip.xy.div(previousClip.w).mul(vec2(.5, -.5)).add(.5).toVar();
      const previousValue = historyTexture.sample(previousUV).toVar();
      const expectedDistance = hit.sub(previousPosition).length();
      // Reject newly visible geometry and invalid projections. Reflected
      // dynamic objects have no velocity buffer; this plus clipping handles
      // revealed surfaces, but cannot exactly follow a moving pendulum.
      const depthError = previousValue.a.sub(expectedDistance).abs();
      const inside = previousUV.x.greaterThan(0).and(previousUV.x.lessThan(1))
        .and(previousUV.y.greaterThan(0)).and(previousUV.y.lessThan(1))
        .and(previousClip.w.greaterThan(0)).and(surface.valid);
      const accepted = inside.and(previousValue.a.lessThan(INVALID_DISTANCE))
        .and(depthError.lessThan(max(.08, expectedDistance.mul(.012)))).and(historyValid.greaterThan(.5));
      const lo = currentValue.rgb.toVar(), hi = currentValue.rgb.toVar();
      // Clamp history to current local radiance, keeping high-contrast windows
      // responsive without mixing floor diffuse colour into the denoiser.
      for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
        if (x === 0 && y === 0) continue;
        const neighbor = currentTexture.sample(coordinate.add(inverseSize.mul(vec2(x, y)))).rgb;
        lo.assign(min(lo, neighbor)); hi.assign(max(hi, neighbor));
      }
      const range = hi.sub(lo).mul(.1);
      const clipped = previousValue.rgb.clamp(lo.sub(range).max(0), hi.add(range));
      const result = currentValue.rgb.toVar();
      If(accepted, () => { result.assign(mix(currentValue.rgb, clipped, blendWeight)); });
      return vec4(result, currentValue.a);
    })();

    return {
      current, currentTexture, output, sampleMaterial, resolveMaterial,
      resize(width, height) {
        const changed = current.width !== width || current.height !== height;
        current.setSize(width, height); history.setSize(width, height); resolve.setSize(width, height);
        return changed;
      },
      render(renderer) {
        const oldHistory = history; history = resolve; resolve = oldHistory;
        historyTexture.value = history.texture; output.value = resolve.texture;
        renderer.setRenderTarget(current); quad.material = sampleMaterial; quad.render(renderer);
        renderer.setRenderTarget(resolve); quad.material = resolveMaterial; quad.render(renderer);
      },
      dispose() { current.dispose(); history.dispose(); resolve.dispose(); sampleMaterial.dispose(); resolveMaterial.dispose(); }
    };
  });

  return {
    mode: 'temporal', distribution, depthStrength, historyWeight: blendWeight,
    radiance(roughness) {
      return Fn(() => {
        const coordinate = reflection.uvNode;
        const variance = roughness.pow(4);
        // Keep the reflector in the material graph so its once-per-frame
        // capture (and the attached controller update) is scheduled.
        const result = reflection.sample(coordinate).rgb.toVar();
        for (let i = 0; i < layers.length; i++) {
          const low = i === 0 ? 0 : ROUGHNESS[i - 1] ** 4;
          const high = ROUGHNESS[i] ** 4;
          const weight = variance.sub(low).div(high - low).clamp(0, 1);
          result.assign(mix(result, layers[i].output.sample(coordinate).rgb, weight));
        }
        return result;
      })();
    },
    update(renderer, camera) {
      const virtualCamera = reflection.reflector.getVirtualCamera(camera);
      const capture = reflection.reflector.getRenderTarget(virtualCamera);
      source.value = capture.texture; sourceDepth.value = capture.depthTexture;
      const width = Math.max(1, Math.round(capture.width * resolutionScale));
      const height = Math.max(1, Math.round(capture.height * resolutionScale));
      sourceSize.value.set(capture.width, capture.height); inverseSize.value.set(1 / width, 1 / height);
      for (const layer of layers) if (layer.resize(width, height)) valid = false;
      currentMatrix.multiplyMatrices(virtualCamera.projectionMatrix, virtualCamera.matrixWorldInverse);
      inverseViewProjection.value.copy(currentMatrix).invert();
      previousViewProjection.value.copy(valid ? previousMatrix : currentMatrix);
      mirrorPosition.value.setFromMatrixPosition(virtualCamera.matrixWorld);
      previousPosition.value.copy(valid ? previousOrigin : mirrorPosition.value);
      projectionY.value = Math.abs(virtualCamera.projectionMatrix.elements[5]);
      planeY.value = reflection.target.position.y;
      // Normal projected into the captured image, whose vertical UV increases
      // downwards. Its sign is immaterial to the symmetric lobe.
      const elements = virtualCamera.matrixWorldInverse.elements;
      axis.value.set(elements[4], -elements[5]);
      if (axis.value.lengthSq() < 1e-8) axis.value.set(0, 1); else axis.value.normalize();
      historyValid.value = valid ? 1 : 0;
      rendererState = RendererUtils.resetRendererState(renderer, rendererState);
      try { for (const layer of layers) layer.render(renderer); }
      finally { RendererUtils.restoreRendererState(renderer, rendererState); }
      previousMatrix.copy(currentMatrix); previousOrigin.copy(mirrorPosition.value);
      valid = true; frameIndex.value++;
    },
    reset() { valid = false; frameIndex.value = 0; },
    dispose() { for (const layer of layers) layer.dispose(); }
  };
}
