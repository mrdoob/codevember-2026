import * as THREE from 'three/webgpu';
import { ambientOcclusion, normalView, vec3 } from 'three/tsl';
import { SoftEnvironmentNode } from './soft-environment.js';

class ThinLeafLightingModel extends THREE.PhysicalLightingModel {
  constructor(material){
    super(material.useClearcoat,material.useSheen,false,
      material.useAnisotropy,material.useTransmission,material.useDispersion);
  }
  indirectDiffuse(builder){
    super.indirectDiffuse(builder);
    // The local irradiance also passes through thin growing leaves. It is
    // attenuated by plant cavity AO alongside the reflected diffuse term.
    builder.context.reflectedLight.indirectDiffuse.addAssign(
      builder.material.groveIrradianceNode.mul(builder.material.leafTransmissionNode).mul(.30/Math.PI).mul(ambientOcclusion));
  }
  direct(input,builder){
    super.direct(input,builder);
    const entry=normalView.dot(input.lightDirection).negate().max(0);
    input.reflectedLight.directDiffuse.addAssign(input.lightColor.mul(entry)
      .mul(builder.material.leafTransmissionNode).mul(1/Math.PI));
  }
}

export class ThinLeafMaterial extends THREE.MeshPhysicalNodeMaterial {
  static get type(){return 'ThinLeafMaterial';}
  constructor(parameters={}){
    super(parameters);this.leafTransmissionNode=vec3(0);this.groveIrradianceNode=vec3(0);
  }
  setupEnvironment(builder){const environment=super.setupEnvironment(builder);return environment&&new SoftEnvironmentNode(environment.envNode,.22);}
  setupLightMap(){return new THREE.IrradianceNode(this.groveIrradianceNode);}
  setupLightingModel(){return new ThinLeafLightingModel(this);}
}
