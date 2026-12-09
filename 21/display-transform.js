import { Fn, mix, smoothstep, vec3 } from 'three/tsl';

// HDR gain, as on days 16 and 17: scene luminance up to KNEE keeps the SDR
// output; above it the gain rises smoothly over SPAN stops to the display's
// peak, so the crack and the sunlit stone gain range.
const KNEE = .7, SPAN = 6;
// The weights of luminance in linear Rec. 709.
export const REC709 = vec3(.2126, .7152, .0722);
// The response: a straight line of slope `contrast` in stops, about middle
// grey, from a little flare off black (FLARE) to a soft shoulder (SOFT).
const FLARE = .006, SOFT = 1.6;

// Scene-linear radiance in, linear display values out (renderOutput applies
// the sRGB encoding afterwards): a camera's response, the same for each
// channel. Nothing turns the hues; the response does what film and sensors do
// to a very bright warm light, whose red reaches its limit first: the orange
// glow goes to yellow and then to white towards the sun, as it does in the
// photographs. On an HDR display that result times one gain per pixel, from
// the exposed luminance, so every colour keeps its SDR chromaticity. Headroom
// 1 is SDR. (The response and the gain apart, so the grading's second half,
// grading.js, can come between them.)
export const response = Fn(([radiance, saturation, contrast]) => {
  const light = radiance.max(0).toVar();
  const x = mix(vec3(light.dot(REC709)), light, saturation).max(0).add(FLARE).div(FLARE + .18).pow(contrast).mul(.18).toVar();
  return x.div(x.pow(SOFT).add(1).pow(1 / SOFT));
});
export const hdrGain = Fn(([radiance, headroom]) => {
  const stops = radiance.max(0).dot(REC709).div(KNEE).max(1e-6).log2().div(SPAN).clamp();
  return smoothstep(0, 1, stops).mul(headroom.sub(1)).add(1);
});
