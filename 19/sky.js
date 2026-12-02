import { Color, CubeCamera, CubeRenderTarget, DirectionalLight, HalfFloatType, Scene, StorageBufferAttribute, Vector3 } from 'three/webgpu';
import { Fn, cos, cubeTexture, float, instanceIndex, sin, storage, uniform, vec3, vec4 } from 'three/tsl';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import { SUN, sunDirection } from './canyon.js';

// Daylight in physical units, as on day 18: radiance in cd/m², illuminance
// in lux. The sun is 128,000 lux above the atmosphere, a 5,778 K black body,
// dimmed per channel along its air mass (Rayleigh, aerosols, ozone). The sky
// is three's SkyMesh drawn into a cube map without its sun disc, scaled
// until it lights level ground as a clear sky does at the sun's elevation
// (Krochmann and Seidl), and its channels until that light is the colour of a
// clear sky's (SKY_KELVIN). (SkyMesh's own is half as red and twice as blue to
// its green as any sky: the sand under the openings went lavender.) The desert
// air is drier and clearer than Paris's.
const SOLAR = 128000, SOLAR_KELVIN = 5778, SKY_KELVIN = 13000;
const WAVELENGTHS = [.61, .55, .465], TURBIDITY = .045, ANGSTROM = 1.3, OZONE = .29, OZONE_ABSORPTION = [.12, .085, .01];
const skyIlluminance = elevation => (.8 + 15.5 * Math.sqrt(Math.max(0, Math.sin(elevation * Math.PI / 180)))) * 1000;

export function kelvinToLinear(kelvin, target = new Color()) {
  const T = Math.max(1667, Math.min(25000, kelvin)), t = 1e3 / T, t2 = t * t, t3 = t2 * t;
  const x = T <= 4000 ? -.2661239 * t3 - .234358 * t2 + .8776956 * t + .17991 : -3.0258469 * t3 + 2.1070379 * t2 + .2226347 * t + .24039;
  const x2 = x * x, x3 = x2 * x;
  const y = T <= 2222 ? -1.1063814 * x3 - 1.3481102 * x2 + 2.18555832 * x - .20219683
    : T <= 4000 ? -.9549476 * x3 - 1.37418593 * x2 + 2.09137015 * x - .16748867
    : 3.081758 * x3 - 5.8733867 * x2 + 3.75112997 * x - .37001483;
  const X = x / y, Z = (1 - x - y) / y;
  const r = 3.2404542 * X - 1.5371385 - .4985314 * Z, g = -.969266 * X + 1.8760108 + .041556 * Z, b = .0556434 * X - .2040259 + 1.0572252 * Z;
  const luminance = .2126 * r + .7152 * g + .0722 * b;
  return target.setRGB(Math.max(0, r) / luminance, Math.max(0, g) / luminance, Math.max(0, b) / luminance);
}

// The sun's light at normal incidence (lux) and its colour (unit luminance).
export function sunlight(elevation, color = new Color()) {
  const h = Math.max(0, elevation);
  const airMass = 1 / (Math.sin(h * Math.PI / 180) + .50572 * (h + 6.07995) ** -1.6364);
  kelvinToLinear(SOLAR_KELVIN, color);
  const transmitted = WAVELENGTHS.map((l, i) => Math.exp(-(.008735 * l ** -4.08 + TURBIDITY * l ** -ANGSTROM + OZONE * OZONE_ABSORPTION[i]) * airMass));
  color.setRGB(color.r * transmitted[0], color.g * transmitted[1], color.b * transmitted[2]);
  const luminance = .2126 * color.r + .7152 * color.g + .0722 * color.b;
  color.multiplyScalar(1 / luminance);
  return { illuminance: elevation > 0 ? SOLAR * luminance : 0, color };
}

const SKY_SAMPLES = 4096;

export function createSky(renderer) {
  const mesh = new SkyMesh();
  mesh.scale.setScalar(1000);
  mesh.showSunDisc.value = 0;
  mesh.cloudSpeed.value = 0;
  mesh.cloudCoverage.value = 0;
  // A clear, dry sky: three's default aerosols at a turbidity of 2.2.
  mesh.mieCoefficient.value = .005 * 2.2 / 2;
  mesh.rayleigh.value = 1.2;
  const tint = uniform(new Color(1, 1, 1)), own = mesh.material.colorNode;
  mesh.material.colorNode = vec4(own.rgb.mul(tint), 1);
  const scene = new Scene();
  scene.add(mesh);
  const target = new CubeRenderTarget(128, { type: HalfFloatType });
  target.texture.name = 'Sky';
  const camera = new CubeCamera(1, 2000, target);
  const toSun = new Vector3(sunDirection.x, sunDirection.y, sunDirection.z);
  mesh.sunPosition.value.copy(toSun);
  const sun = new DirectionalLight(0xffffff, 1);
  sun.name = 'Sun';
  const { illuminance, color } = sunlight(SUN.elevation, sun.color);
  sun.intensity = illuminance;
  // The sky's illuminance on level ground in its own units, from directions
  // spread evenly over the upper hemisphere.
  const measured = new StorageBufferAttribute(new Float32Array(SKY_SAMPLES * 4), 4);
  const measure = Fn(() => {
    const i = float(instanceIndex), y = float(1).sub(i.add(.5).div(SKY_SAMPLES)), r = y.mul(y).oneMinus().max(0).sqrt(), phi = i.mul(Math.PI * (3 - Math.sqrt(5)));
    const radiance = cubeTexture(target.texture, vec3(r.mul(cos(phi)), y, r.mul(sin(phi))), float(0)).rgb;
    storage(measured, 'vec4', SKY_SAMPLES).element(instanceIndex).assign(vec4(radiance.mul(y), 0));
  })().computeKernel([64]);
  let scale = 1;
  return {
    texture: target.texture, sun, toSun, color, illuminance,
    get scale() { return scale; },
    // Draws the sky and measures it; resolves with its scale.
    async update() {
      tint.value.setRGB(1, 1, 1);
      camera.update(renderer, scene);
      renderer.compute(measure, SKY_SAMPLES);
      const values = new Float32Array(await renderer.getArrayBufferAsync(measured)), mean = [0, 0, 0];
      for (let i = 0; i < values.length; i++) if (i % 4 < 3) mean[i % 4] += values[i] * 2 * Math.PI / SKY_SAMPLES;
      const relative = mean[0] * .2126 + mean[1] * .7152 + mean[2] * .0722;
      if (!(relative > 0)) return scale = 0;
      kelvinToLinear(SKY_KELVIN, tint.value);
      tint.value.setRGB(tint.value.r * relative / mean[0], tint.value.g * relative / mean[1], tint.value.b * relative / mean[2]);
      camera.update(renderer, scene);
      return scale = skyIlluminance(SUN.elevation) / relative;
    }
  };
}
