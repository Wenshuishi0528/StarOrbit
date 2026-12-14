import { earthReflection } from './station-reflection.js';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

// Display lighting belongs to the viewer, so every spacecraft uses the same
// switch. Studio reflections are only enabled for auxiliary/model-only viewing.
export class SpacecraftLighting {
  constructor(api) {
    this.api = api;
    this.reflection = null;
  }
  update(q, auxiliary, realistic = false) {
    const { scene, renderer, fillLight, sunLight } = this.api,
      display = !q || auxiliary;
    if (realistic) {
      this.earth ??= earthReflection(renderer);
      const day = q ? THREE.MathUtils.clamp(0.2 + 0.8 * q.sunLocal[2], 0, 1) * q.illumination : 1;
      scene.environment = this.earth.texture;
      scene.environmentIntensity = (display ? 0.54 : 0) + 0.62 * day;
      fillLight.intensity = display ? 0.48 + 1.06 * (1 - (q?.illumination ?? 1)) : 0;
      sunLight.color.set(0xfffaf5);
      sunLight.intensity = 3.65 * (q ? q.illumination : 1);
      return;
    }
    if (display && !this.reflection) {
      const pmrem = new THREE.PMREMGenerator(renderer),
        room = new RoomEnvironment();
      try {
        this.reflection = pmrem.fromScene(room, 0.04);
      } finally {
        room.dispose();
        pmrem.dispose();
      }
    }
    scene.environment = display ? this.reflection.texture : null;
    scene.environmentIntensity = 0.35;
    fillLight.intensity = display ? 0.65 : 0;
    sunLight.color.set(0xfff8ef);
    sunLight.intensity = 3.4 * (q ? q.illumination : 1);
  }
  dispose() {
    if (this.api.scene.environment === this.reflection?.texture) this.api.scene.environment = null;
    if (this.api.scene.environment === this.earth?.texture) this.api.scene.environment = null;
    this.earth?.dispose();
    this.earth = null;
    this.reflection?.dispose();
    this.reflection = null;
  }
}
