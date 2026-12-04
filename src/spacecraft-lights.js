import { BoxGeometry, Group, Mesh, MeshBasicMaterial, SpotLight, Vector3 } from 'three';
import { VIEW_UNITS_PER_METRE as units } from './missions.js';

const white = 0xe5f5ff;
const centre = (mesh) => {
  if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
  return mesh.localToWorld(mesh.geometry.boundingBox.getCenter(new Vector3()));
};

// Only inspect the craft. Scene illumination, EVA equipment, solar cells,
// sensor lenses and materials called "light grey" are not vehicle lamps.
export function createSpacecraftLights(root, station = false, scale = units) {
  const added = [],
    diffusers = [],
    sources = [];
  let enabled = false;
  function beam(parent, p, aim, power, angle, metres) {
    const spot = new SpotLight(white, power * scale ** 2, metres * scale, angle, 0.64, 2);
    spot.position.copy(p);
    spot.target.position.copy(aim);
    parent.add(spot, spot.target);
    return spot;
  }
  function bracket(parent) {
    const mount = new Group();
    mount.name = 'StationArmWorkLights';
    mount.userData.evaRuntime = true;
    mount.visible = false;
    parent.add(mount);
    added.push(mount);
    return mount;
  }
  function armLights(arm) {
    const lamps = [];
    arm.traverse((mesh) => {
      if (mesh.material?.name === 'Arm_Lamp_diffuser') lamps.push(mesh);
    });
    for (const mesh of lamps) {
      const role = /elbow/i.test(mesh.name)
        ? 'ELBOW'
        : /base|shoulder/i.test(mesh.name)
          ? 'BASE'
          : 'WRIST';
      const eye = arm.getObjectByName(arm.name + '_' + role + '_CAMERA');
      if (!eye) continue;
      // Tianhe's stereo lamp pair shares one beam at its midpoint.
      // Aiming down camera -Z follows the real moving terminal, even reversed.
      const p = eye.worldToLocal(centre(mesh));
      const lit = mesh.material.clone();
      lit.emissive.set(white);
      lit.emissiveIntensity = 2;
      diffusers.push({ mesh, lit, original: mesh.material });
      beam(bracket(eye), p, p.clone().add(new Vector3(0, 0, -units)), 2.4, 0.64, 10);
    }
  }
  function hatchLights(module, rim, th) {
    // Simulated strip lamps sit on the fixed outer frame, clear of the
    // opening and door hinge. Measure the surface in module-local units.
    const p = module.worldToLocal(centre(rim));
    const local = module.matrixWorld.clone().invert().multiply(rim.matrixWorld);
    const bounds = rim.geometry.boundingBox.clone().applyMatrix4(local);
    const sign = th ? 1 : -1;
    p.z = th ? bounds.max.z : bounds.min.z;
    const mount = bracket(module);
    mount.position.copy(p);
    const y = (th ? 0.505 : 0.58) * units;
    for (const side of [-1, 1]) {
      const strip = new Mesh(
        new BoxGeometry(0.12 * units, 0.029 * units, 0.008 * units),
        new MeshBasicMaterial({ color: white, toneMapped: false })
      );
      strip.name = 'StationWorkLightLens';
      strip.position.set(0, side * y, sign * 0.004 * units);
      mount.add(strip);
      beam(
        mount,
        new Vector3(0, side * y, sign * 0.012 * units),
        new Vector3(0, 0, sign * 1.6 * units),
        1.25,
        1.1,
        8
      );
    }
  }
  if (station) {
    const arms = new Set();
    root.traverse((o) => {
      if (o.name === 'ARM_TH' || o.name === 'ARM_WT') arms.add(o);
    });
    for (const arm of arms) armLights(arm);
    for (const module of root.children) {
      const th = module.getObjectByName('EVA_HATCH_frame');
      const rim = th || module.getObjectByName('WT_EVA_outer_frame');
      if (rim?.isMesh) hatchLights(module, rim, !!th);
    }
  } else {
    // KHR_lights_punctual range and luminous intensity refer to metres.
    // Three.js evaluates attenuation in world units regardless of node scale.
    root.traverse((light) => {
      if (!(light.isPointLight || light.isSpotLight || light.isDirectionalLight)) return;
      sources.push({
        light,
        visible: light.visible,
        intensity: light.intensity,
        distance: light.distance,
      });
      if (!light.isDirectionalLight) {
        light.intensity *= scale ** 2;
        light.distance *= scale;
      }
      light.visible = false;
    });
  }
  const available = added.length + sources.length > 0;
  function set(value) {
    enabled = available && !!value;
    for (const item of added) item.visible = enabled;
    for (const { mesh, original, lit } of diffusers) mesh.material = enabled ? lit : original;
    for (const { light } of sources) light.visible = enabled;
    return enabled;
  }
  return {
    available,
    get enabled() {
      return enabled;
    },
    set,
    dispose() {
      set(false);
      for (const item of added) {
        item.removeFromParent();
        item.traverse((child) => {
          child.geometry?.dispose();
          child.material?.dispose();
          if (child.isLight) child.dispose();
        });
      }
      for (const { lit } of diffusers) lit.dispose();
      for (const { light, ...saved } of sources) Object.assign(light, saved);
    },
  };
}

export function installSpacecraftLights(sim, { t, onLanguageChange }) {
  const memory = new WeakMap();
  let current, lights, owner, key;
  const main = document.createElement('button');
  main.type = 'button';
  main.id = 'craftLights';
  main.className = 'wide';
  main.dataset.craftLight = '';
  document.getElementById('missionSelect').after(main);
  function paint() {
    const station = key === sim.api.model;
    for (const el of document.querySelectorAll('[data-craft-light]')) {
      const hotkey = !sim.eva?.active && !sim.freeFlight?.active;
      el.disabled = !lights?.available;
      el.setAttribute('aria-pressed', String(!!lights?.enabled));
      if (hotkey) el.setAttribute('aria-keyshortcuts', 'U');
      else el.removeAttribute('aria-keyshortcuts');
      const name = station ? t('空间站灯光') : t('航天器灯光');
      el.textContent = (lights?.enabled ? '● ' : '○ ') + name + (hotkey ? ' · U' : '');
      el.title = el.disabled ? t('当前航天器没有可控灯具。') : name;
      el.onclick = toggle;
    }
  }
  function sync(rebuild = false) {
    const flight = sim.freeFlight?.lightRoot;
    const root = flight || sim.missions.bodyRoot();
    const next = flight
      ? 'flight'
      : sim.eva?.active
        ? 'eva'
        : sim.stationArms?.active
          ? 'arm'
          : 'main';
    if (root === current && next === owner && !rebuild) return;
    owner = next;
    if (root !== current || rebuild) {
      lights?.dispose();
      current = root;
      key = flight ? sim.api.model : root;
      lights = root && createSpacecraftLights(root, key === sim.api.model, flight ? 1 : units);
      lights?.set(memory.get(key));
    }
    paint();
  }
  function toggle() {
    sync();
    if (!lights?.available) return false;
    memory.set(key, lights.set(!lights.enabled));
    paint();
    return true;
  }
  window.addEventListener(
    'keydown',
    (e) => {
      if (
        e.code !== 'KeyU' ||
        e.defaultPrevented ||
        e.repeat ||
        e.isComposing ||
        e.ctrlKey ||
        e.altKey ||
        e.metaKey ||
        e.target?.closest?.('input,select,textarea,[contenteditable="true"]')
      )
        return;
      // In EVA U belongs to the helmet. The nearby SZ/TZ vessels have no
      // switchable lights: only the separate station button operates there.
      if (
        sim.eva?.active ||
        sim.freeFlight?.active ||
        sim.worldExplorer?.active ||
        sim.planetaryObservatory?.active ||
        sim.flightLab?.active ||
        document.querySelector('dialog[open]:not(#stationArmWindow)')
      )
        return;
      if (toggle()) e.preventDefault();
    },
    true
  );
  onLanguageChange(paint);
  sync();
  return {
    sync,
    toggle,
    get enabled() {
      return !!lights?.enabled;
    },
  };
}
