import { Fn, faceDirection, normalView, positionView, vec2 } from 'three/tsl';

// The normal perturbed by a procedural height (metres, times `scale`), from
// its screen-space derivatives (Mikkelsen 2010, "Bump Mapping Unparametrized
// Surfaces on the GPU"): three's bumpMap only offsets texture reads, so it
// cannot bump a height computed in the shader. The position's derivatives are
// used as they are (not normalised), so a height in metres gives the slope it
// has, whatever the resolution. (`base`: the normal bumped, in view space; a
// lit material whose normal is the bumped one (materials.js) gives the
// mesh's own, or normalView would be the result itself.)
export const bump = (height, scale = 1, base = normalView) => Fn(() => {
  const dHdxy = vec2(height.dFdx(), height.dFdy()).mul(scale);
  const sigmaX = positionView.dFdx(), sigmaY = positionView.dFdy(), n = base;
  const r1 = sigmaY.cross(n), r2 = n.cross(sigmaX);
  const det = sigmaX.dot(r1).mul(faceDirection);
  const gradient = det.sign().mul(dHdxy.x.mul(r1).add(dHdxy.y.mul(r2)));
  return det.abs().mul(n).sub(gradient).normalize();
})();
