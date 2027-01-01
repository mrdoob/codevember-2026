import { HemisphereLight, HemisphereLightNode } from 'three/webgpu';
import { mix, normalWorld } from 'three/tsl';

// A hemisphere light without reflections: only the diffuse fill this scene was
// lit for. Three.js also reflects the stock light, which lifts the dark areas.
class FillLightNode extends HemisphereLightNode {
  static get type() { return 'FillLightNode'; }
  setup(builder) {
    const sky = normalWorld.dot(this.lightDirectionNode).mul(.5).add(.5);
    builder.context.irradiance.addAssign(mix(this.groundColorNode, this.colorNode, sky));
  }
}

export class FillLight extends HemisphereLight {}
FillLight.registerNode(FillLightNode);
