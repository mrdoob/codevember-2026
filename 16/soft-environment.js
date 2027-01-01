import { EnvironmentNode } from 'three/webgpu';
import { float, vec3 } from 'three/tsl';

// An environment whose diffuse light is scaled apart from its reflections.
export class SoftEnvironmentNode extends EnvironmentNode {
  static get type() { return 'SoftEnvironmentNode'; }
  constructor(envNode, diffuse) { super(envNode); this.diffuseNode = float(diffuse); }
  setup(builder) {
    const { irradiance } = builder.context, incoming = vec3().toVar();
    builder.context.irradiance = incoming;
    super.setup(builder);
    builder.context.irradiance = irradiance;
    irradiance.addAssign(incoming.mul(this.diffuseNode));
  }
}
