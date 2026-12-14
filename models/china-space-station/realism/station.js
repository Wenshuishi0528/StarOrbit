import { setFlightNumber } from '../../../src/station-lettering.js';
import { referenceShenzhou } from '../../../src/station-flight-numbers.js';
import { flybyArm } from './flyby-arm.js';
import { Group, Matrix4 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { installFlexibleWings } from '../../../src/station-flexible-wings.js';
import { createStationAppearance } from '../../../src/station-realism.js';
import { bindDockFaces } from '../../../src/station-dock-state.js';
import { applySolarCellSurface } from '../../../src/station-solar-surface.js';
import { assemblyPresetSlots, describeAssembly, placementMatrices } from '../../../src/assembly.js';
import meta from '../../../assets/model.json' with { type: 'json' };

export async function loadStation(data) {
  const { scene } = await new GLTFLoader().parseAsync(data, '');
  scene.traverse((mesh) => {
    if (!mesh.isMesh) return;
    mesh.castShadow = mesh.receiveShadow = true;
    const m = mesh.material;
    applySolarCellSurface(m);
    m.roughness = Math.max(m.roughness, 0.4);
    m.metalness = Math.min(m.metalness, 0.6);
  });
  installFlexibleWings(scene);
  const appearance = createStationAppearance(scene, meta);
  const types = Object.keys(meta.modules);
  const templates = Object.fromEntries(types.map((k) => [k, scene.getObjectByName('module_' + k)]));
  const root = new Group();
  root.name = 'Tiangong';
  let real = true,
    layout = '',
    graph = null;
  const parts = new Map();
  let syncDocks, homeX;
  function separate(travel) {
    if (layout !== 'flyby') return;
    parts.get('TH_FORWARD').position.x = homeX + (real ? travel : 0);
    syncDocks();
    root.updateMatrixWorld(true);
  }
  function setStyle(value) {
    real = value;
    appearance.set(root, real);
    if (layout === 'flyby') parts.get('TH').getObjectByName('ARM_TH_MOBILE').visible = !real;
    if (graph) {
      for (const [id, pose] of placementMatrices(meta, graph, undefined, real)) {
        const module = parts.get(id);
        pose.decompose(module.position, module.quaternion, module.scale);
      }
      syncDocks = bindDockFaces(parts, graph);
      homeX = parts.get('TH_FORWARD')?.position.x;
    }
    root.updateMatrixWorld(true);
  }
  let number = referenceShenzhou;
  function renumber(n) {
    number = n;
    const ship = root.getObjectByName('module_SZ');
    if (ship) setFlightNumber(ship, 'SZ', n);
  }
  function compose(key) {
    if (layout === key) return;
    layout = key;
    root.clear();
    parts.clear();
    graph = null;
    if (key === 'flyby' || key === 'labs') {
      graph = describeAssembly(assemblyPresetSlots(key));
      for (const { id, type } of graph.instances) {
        const module = templates[type].clone(true);
        parts.set(id, module);
        root.add(module);
      }
      if (key === 'flyby') {
        const wt = parts.get('TH_WENTIAN');
        wt.add(flybyArm(wt, parts.get('TH')));
      }
    } else {
      for (const k of key === 'all' ? types : [key]) {
        const m = templates[k].clone(true);
        const transform = new Matrix4().set(...meta.modules[k].matrix.flat());
        if (key === 'all') {
          // Leave all ten faces open, including the servicing interface.
          const shift = {
            TH: [0, 0, 0],
            WT: [0, -38, 0],
            MT: [0, 38, 0],
            SZ: [38, 0, 0],
            TZ: [-38, 0, 0],
            XT: [30, 0, 0],
          }[k];
          for (let i = 0; i < 3; i++) transform.elements[12 + i] += shift[i];
        }
        transform.decompose(m.position, m.quaternion, m.scale);
        root.add(m);
      }
    }
    renumber(number);
    setStyle(real);
  }
  compose('flyby');
  return { root, compose, setStyle, renumber, separate };
}

// A hidden mesh may carry visible pivots or children, so preserve its frame
// even when stripping the coarse display/collision mesh from the GLB.
function exportTree(node) {
  if (!node.visible) return null;
  const mesh = node.isMesh && node.material.visible;
  const copy = mesh ? node.clone(false) : new Group();
  copy.name = node.name;
  copy.position.copy(node.position);
  copy.quaternion.copy(node.quaternion);
  copy.scale.copy(node.scale);
  copy.userData =
    node.userData.orbital && node.userData.flightNumber
      ? { flightNumber: node.userData.flightNumber }
      : {};
  for (const child of node.children) {
    const part = exportTree(child);
    if (part) copy.add(part);
  }
  return mesh || copy.children.length ? copy : null;
}
export function exportBinary(root) {
  const out = exportTree(root);
  // B is already 1 in the packed roughness texture. Pass a single packed
  // ORM image to the exporter, avoiding browser-side canvas resampling.
  const mapped = new Map();
  out.traverse((o) => {
    const m = o.material;
    if (!m?.roughnessMap || m.metalnessMap) return;
    if (!mapped.has(m)) {
      const copy = m.clone();
      copy.metalnessMap = copy.roughnessMap;
      mapped.set(m, copy);
    }
    o.material = mapped.get(m);
  });
  out.scale.setScalar(0.2);
  out.rotation.x = -Math.PI / 2;
  out.userData = {
    units: 'metre',
    attribution: 'StarOrbit / Wenshuishi · CC BY-NC 4.0',
    description:
      'Exterior reconstruction from public reference images. Dimensions of joints are illustrative.',
  };
  return new GLTFExporter().parseAsync(out, { binary: true, onlyVisible: true, trs: true });
}
