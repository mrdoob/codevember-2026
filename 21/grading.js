import { Color } from 'three/webgpu';
import { Fn, abs, dot, float, max, min, mix, select, smoothstep, uniform, vec3 } from 'three/tsl';
import { REC709 } from './display-transform.js';

// The colour grading, as a colourist's, all of it as the camera saw it at
// the settings' defaults (settings.js):
//   in the scene's light, before the camera's response: the white balance,
//   warmer or cooler (temperature) and more magenta or greener (tint), each
//   kept as bright as white; and vibrance, the saturation of the duller
//   colours, the vivid left nearly as they are;
//   on the picture, after it: the shadows and the highlights each toned
//   with a colour of its own (split toning, by `toning`; the two meeting
//   where `balance` puts them), and the blacks faded, lifted towards grey
//   as in a faded print.

// White at about 5000 K and 9000 K, seen by a camera balanced for 6500 K
// (D65), in linear Rec. 709.
const WARM = new Color(1, .89, .74), COOL = new Color(.83, .89, 1);
// A colour as a gain as bright as white (luminance 1).
const asWhite = c => c.multiplyScalar(1 / Math.max(1e-3, .2126 * c.r + .7152 * c.g + .0722 * c.b));

export function createGrading() {
  const temperature = uniform(0), tint = uniform(0), vibrance = uniform(0);
  const shadows = uniform(new Color(1, 1, 1)), highlights = uniform(new Color(1, 1, 1));
  const toning = uniform(0), balance = uniform(0), fade = uniform(0);
  const warm = uniform(asWhite(WARM.clone())), cool = uniform(asWhite(COOL.clone()));

  const inScene = Fn(([radiance]) => {
    const balanced = mix(vec3(1), select(temperature.greaterThan(0), warm, cool), abs(temperature));
    const gain = balanced.mul(vec3(tint.mul(.1).add(1), tint.mul(-.12).add(1), tint.mul(.1).add(1))).toVar();
    const light = radiance.max(0).mul(gain.div(dot(gain, REC709))).toVar();
    const top = max(max(light.r, light.g), light.b), bottom = min(min(light.r, light.g), light.b);
    const chroma = top.sub(bottom).div(top.max(1e-6));
    return mix(vec3(dot(light, REC709)), light, vibrance.mul(float(1).sub(chroma)).add(1)).max(0);
  });

  const onPicture = Fn(([picture]) => {
    // (Shadows giving way to highlights about a little under middle grey on
    // the screen, lower as the balance favours the highlights.)
    const middle = float(.45).sub(balance.mul(.3));
    const high = smoothstep(middle.sub(.35), middle.add(.35), dot(picture, REC709));
    // (At a toning of 1, halfway to the colours: all the way, a saturated
    // colour leaves the picture one colour.)
    const toned = picture.mul(mix(vec3(1), mix(shadows, highlights, high), toning.mul(.5)));
    return toned.mul(float(1).sub(fade.mul(.1))).add(fade.mul(.1));
  });

  return {
    inScene, onPicture,
    set(settings) {
      temperature.value = settings.temperature; tint.value = settings.tint; vibrance.value = settings.vibrance;
      asWhite(shadows.value.set(settings.shadows)); asWhite(highlights.value.set(settings.highlights));
      toning.value = settings.toning; balance.value = settings.balance; fade.value = settings.fade;
    }
  };
}
