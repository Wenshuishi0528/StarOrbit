import {
  BufferGeometry,
  DataTexture,
  Float32BufferAttribute,
  LinearFilter,
  LinearMipmapLinearFilter,
  MeshStandardMaterial,
  RepeatWrapping,
  SRGBColorSpace,
  Vector3,
} from 'three';

const byte = (v) => Math.max(0, Math.min(255, Math.round(v)));
function texture(bytes, w, h, name, colour = false) {
  const map = new DataTexture(bytes, w, h);
  map.name = name;
  map.wrapS = map.wrapT = RepeatWrapping;
  map.generateMipmaps = true;
  map.minFilter = LinearMipmapLinearFilter;
  map.magFilter = LinearFilter;
  map.anisotropy = 8;
  if (colour) map.colorSpace = SRGBColorSpace;
  map.needsUpdate = true;
  return map;
}

// A periodic height field, in texels. A broad crease in the underlying
// insulation carries narrow wrinkles and a woven facing. No photographic
// lighting or directional shadows are baked into the paint.
function finishes() {
  const n = 768,
    count = n * n;
  let seed = 117193;
  const random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  const height = new Float32Array(count),
    grain = new Float32Array(count);
  for (const [period, amplitude] of [
    [4, 5.7],
    [9, 2.1],
    [18, 1.12],
    [36, 0.44],
    [72, 0.16],
    [144, 0.063],
  ]) {
    const grid = Float32Array.from({ length: period * period }, () => random() * 2 - 1);
    const stride = n / period;
    for (let j = 0; j < n; j++) {
      const y = j / stride,
        a = Math.floor(y) * period,
        b = (a + period) % grid.length;
      const v = y % 1,
        cy = v * v * (3 - 2 * v);
      for (let i = 0; i < n; i++) {
        const x = i / stride,
          l = Math.floor(x),
          r = (l + 1) % period;
        const u = x % 1,
          cx = u * u * (3 - 2 * u);
        const f =
          (grid[a + l] * (1 - cx) + grid[a + r] * cx) * (1 - cy) +
          (grid[b + l] * (1 - cx) + grid[b + r] * cx) * cy;
        const k = j * n + i;
        const ridge = 1 - Math.sqrt(f * f + 0.003);
        height[k] += amplitude * (ridge + 0.24 * f);
        grain[k] += f * 0.23;
      }
    }
  }
  const normal = new Uint8Array(count * 4),
    cloth = new Uint8Array(count * 4);
  const rough = new Uint8Array(count * 4);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const k = j * n + i,
        offset = k * 4;
      const weave = (i % 4 < 2 ? 1 : -1) * (j % 4 < 2 ? 1 : -1);
      const dx =
        (height[j * n + ((i + n - 1) % n)] - height[j * n + ((i + 1) % n)]) * 1.38 + weave * 0.019;
      const dy =
        (height[((j + n - 1) % n) * n + i] - height[((j + 1) % n) * n + i]) * 1.38 +
        ((j % 3) - 1) * 0.023;
      const d = 127.5 / Math.hypot(dx, dy, 1);
      normal[offset] = byte(127.5 + d * dx);
      normal[offset + 1] = byte(127.5 + d * dy);
      normal[offset + 2] = byte(127.5 + d);
      normal[offset + 3] = 255;
      const v = byte(245 + grain[k] * 10 + weave * 2 + (random() - 0.5) * 6);
      cloth[offset] = cloth[offset + 1] = cloth[offset + 2] = v;
      cloth[offset + 3] = 255;
      rough[offset] = rough[offset + 2] = rough[offset + 3] = 255;
      rough[offset + 1] = byte(223 + grain[k] * 42 + weave * 5 + 22 * (random() - 0.5));
    }
  return {
    map: texture(cloth, n, n, 'CSS woven facing • albedo', true),
    normalMap: texture(normal, n, n, 'CSS quilt folds • normal'),
    roughnessMap: texture(rough, n, n, 'CSS woven facing • roughness'),
  };
}

function photovoltaic() {
  const w = 768,
    h = 768,
    bytes = new Uint8Array(w * h * 4);
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const u = i % 96,
        v = j % 64,
        x = Math.min(u, 95 - u),
        y = Math.min(v, 63 - v);
      const cell = ((i >> 4) * 13 + (j >> 6) * 19) % 7;
      const s = (i % 8 === 0 ? 9 : 0) + cell * 0.38;
      const rgb =
        i % 384 < 3 || j % 384 < 3
          ? [162, 141, 108]
          : x + y < 6 || x < 1 || y < 1
            ? [91, 71, 62]
            : u % 48 === 24
              ? [111, 120, 139]
              : [19 + s, 36 + s, 75 + s + cell];
      bytes.set([...rgb, 255], (j * w + i) * 4);
    }
  return texture(bytes, w, h, 'CSS rigid cell strings', true);
}

// Reproject the print surfaces in metric space. Split only where the
// dominant face axis changes. Existing data can have a 0..1 unwrap extending
// the entire length of a cabin, unsuitable for centimetre-scale wrinkles.
function project(g, cell) {
  const p = g.attributes.position,
    n = g.attributes.normal,
    indices = g.index;
  if (!n) return g;
  const xyz = [],
    normals = [],
    uv = [],
    tri = [],
    seen = new Map();
  const a = new Vector3(),
    b = new Vector3(),
    c = new Vector3();
  const point = (i) => (indices ? indices.getX(i) : i);
  for (let i = 0; i < (indices?.count ?? p.count); i += 3) {
    a.fromBufferAttribute(p, point(i));
    b.fromBufferAttribute(p, point(i + 1));
    c.fromBufferAttribute(p, point(i + 2));
    b.sub(a).cross(c.sub(a));
    const x = Math.abs(b.x),
      y = Math.abs(b.y),
      z = Math.abs(b.z);
    const plane = x > z && x > y ? 0 : y > z ? 1 : 2;
    for (let k = i; k < i + 3; k++) {
      const j = point(k),
        slot = j * 3 + plane;
      if (!seen.has(slot)) {
        seen.set(slot, xyz.length / 3);
        a.fromBufferAttribute(p, j);
        xyz.push(a.x, a.y, a.z);
        normals.push(n.getX(j), n.getY(j), n.getZ(j));
        const u = plane === 0 ? a.y : a.x,
          v = plane === 2 ? a.y : a.z;
        const period = cell ? 5.6 : 5.15;
        uv.push(u / period, v / period);
      }
      tri.push(seen.get(slot));
    }
  }
  const out = new BufferGeometry();
  out.name = g.name;
  out.setAttribute('position', new Float32BufferAttribute(xyz, 3));
  out.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  out.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  out.setIndex(tri);
  return out;
}

export function stationFinishes() {
  const maps = finishes(),
    cells = photovoltaic();
  function material(name, color, metalness, roughness, fold = 0) {
    const m = new MeshStandardMaterial({ name: 'Orbital ' + name, color, metalness, roughness });
    if (fold) {
      Object.assign(m, maps);
      m.normalScale.setScalar(fold);
    }
    return m;
  }
  const kit = {
    cells: new MeshStandardMaterial({
      name: 'CSS_rigid_cells',
      map: cells,
      roughness: 0.29,
      metalness: 0.32,
    }),
    enamel: material('ceramic coating', 0xdfdfd9, 0.045, 0.64, 0.09),
    white: material('bound fabric', 0xe5e2d9, 0.045, 0.8, 0.48),
    blanket: material('white MLI', 0xe4e1d9, 0.08, 0.76, 0.92),
    foil: material('aluminized MLI', 0xb3b1a7, 0.57, 0.49, 1.34),
    edge: material('taped seam', 0xb1b0aa, 0.22, 0.66),
    seal: material('graphite gasket', 0x242930, 0.09, 0.81),
    recessed: material('anodized insert', 0x485057, 0.46, 0.53),
    aluminium: material('satin aluminium', 0xc3c5c3, 0.66, 0.37),
    steel: material('titanium', 0x8e969d, 0.71, 0.34),
    pale: material('machined lip', 0xe2e2db, 0.58, 0.32),
    gold: material('amber binding', 0xb68b4b, 0.47, 0.43),
    cable: material('cable jacket', 0xcdcbc1, 0.09, 0.72),
    glass: material('coated optics', 0x183443, 0.53, 0.145),
    red: material('vermilion', 0xd82820, 0.03, 0.65),
    yellow: material('yellow', 0xffdd48, 0.025, 0.63),
    blue: material('identification blue', 0x205387, 0.16, 0.47),
  };
  const cache = new Map(),
    projection = new WeakMap();
  function finish(mesh) {
    const src = mesh.material,
      name = src.name;
    if (!src.visible || name === 'Arm_Lamp_diffuser' || !src.isMeshStandardMaterial) return src;
    let style;
    const key = mesh.name + ' ' + mesh.parent.name;
    if (/solar.*blue/i.test(name)) style = 'cells';
    else if (name === 'CSS_flexible_blanket') style = 'flex';
    else if (/flag|gold|green|yellow|reflector|blue_grey/i.test(name)) return src;
    else if (/glass|window_charcoal|Blue_Circular|Optical_Disc/.test(name)) style = 'glass';
    else if (/return_capsule_grey/.test(name)) style = 'ablator';
    else if (/dark|charcoal|black|inset|closed_service/.test(name)) style = 'recessed';
    else if (/aluminised|silver_grey_thermal|soft_silver|grey_rear_thermal/.test(name))
      style = 'foil';
    else if (/thermal_blanket|blanket_warm|insulation|Silica_cloth/i.test(name)) style = 'blanket';
    else if (
      /(?:tapered_column|Shoulder|shoulder|UD_FIXED_UNION_TH_NODE|Small_cylinder|resource_aft_cone|Union_TH_NODE|Node_to_small_cylinder|UD_FIXED_UNION_SZ|transition|WT_Airlock_outer|MT_Load|TH_BETA_output|wing_turntable)/.test(
        key
      ) &&
      /white|ivory|silver_grey|housing/.test(name)
    )
      style = 'wrap';
    else if (/metal|steel|aluminium|silver|alloy|stainless|rim|frame|structural_seat/i.test(name))
      style = 'alloy';
    else if (/white|enamel|shield|ceramic|thermal|light_grey|ivory|cover/i.test(name))
      style = 'paint';
    else return src;
    if (
      (style === 'cells' || ['paint', 'wrap', 'foil', 'blanket', 'ablator'].includes(style)) &&
      !mesh.geometry.attributes.color
    ) {
      if (!projection.has(mesh.geometry))
        projection.set(mesh.geometry, project(mesh.geometry, style === 'cells'));
    }
    const id = src.uuid + style;
    if (cache.has(id)) return cache.get(id);
    const m = src.clone();
    if (style === 'cells') {
      m.map = cells;
      m.color.set(0xffffff);
      m.metalness = 0.32;
      m.roughness = 0.29;
    } else if (style === 'flex') {
      m.color.set(0xf4f6ff);
      m.metalness = 0.29;
      m.roughness = 0.3;
    } else if (style === 'alloy') {
      m.metalness = 0.55;
      m.roughness = 0.36;
      m.color.lerp(kit.steel.color, 0.32);
    } else if (style === 'glass') {
      m.color.set(0x162f40);
      m.roughness = 0.14;
      m.metalness = 0.49;
    } else if (style === 'recessed') {
      m.color.multiplyScalar(0.58);
      m.roughness = 0.52;
    } else {
      const [scale, metal, roughness] = {
        wrap: [0.87, 0.1, 0.76],
        paint: [0.025, 0.055, 0.7],
        blanket: [1.08, 0.065, 0.77],
        foil: [1.42, 0.51, 0.54],
        ablator: [0.42, 0.48, 0.43],
      }[style];
      Object.assign(m, maps);
      m.normalScale.setScalar(scale);
      m.metalness = metal;
      m.roughness = roughness;
      if (style === 'wrap') m.color.set(0xd9d8d2);
      if (style === 'foil') m.color.set(0xb7b6ae);
      if (style === 'ablator') m.color.set(0x9a9ba3);
      if (style === 'paint' && name === 'TZ_V27_cargo_shield') m.color.set(0xc5cfd2);
    }
    cache.set(id, m);
    return m;
  }
  return { kit, finish, projection };
}
