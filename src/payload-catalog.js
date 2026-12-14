import { payloadSites } from './station-lab-platforms.js';

import {
  catalog,
  fieldRanges,
  busRanges,
  sources,
  parameters,
  maximumInstruments,
} from './payload-physics-settings.js';
export * from './payload-physics-settings.js';
export function makeDevice(type, site, devices) {
  let index = 1;
  while (devices.some((d) => d.id === 'P' + index)) index++;
  return { id: 'P' + index, type, owner: site.owner, site: site.id, on: false, source: sources[0] };
}

const siteMaps = {};
export function validateDevices(list, slots, strict = false) {
  const out = [];
  const fail = () => {
    if (strict) throw Error('Invalid instrument manifest');
  };
  if (!Array.isArray(list) || list.length > maximumInstruments) {
    fail();
    return [];
  }
  for (const d of list) {
    try {
      const type = Object.hasOwn(slots, d.owner) && slots[d.owner];
      if (
        !['WT', 'MT'].includes(type) ||
        typeof d.owner !== 'string' ||
        typeof d.id !== 'string' ||
        !/^P[1-9]\d{0,5}$/.test(d.id) ||
        !Object.hasOwn(catalog, d.type) ||
        typeof d.type !== 'string' ||
        typeof d.on !== 'boolean' ||
        !sources.includes(d.source) ||
        out.some((p) => p.id === d.id || (p.owner === d.owner && p.site === d.site))
      )
        throw Error();
      siteMaps[type] ??= new Set(payloadSites(type).map((s) => s.id));
      if (!siteMaps[type].has(d.site)) throw Error();
      const data = {
        id: d.id,
        type: d.type,
        owner: d.owner,
        site: d.site,
        on: d.on,
        source: d.source,
      };
      const params = parameters(fieldRanges, d);
      for (const k in params)
        if (Object.hasOwn(d, k) && (d.type === 'custom' || !['mass', 'watts'].includes(k)))
          data[k] = params[k];
      out.push(data);
    } catch {
      fail();
    }
  }
  return out;
}
export function readLab(input, slots, strict = false) {
  try {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error();
    const devices = validateDevices(input.devices, slots, strict);
    if (
      typeof input.notes !== 'string' ||
      input.notes.length > 4000 ||
      !input.config ||
      typeof input.config !== 'object' ||
      Array.isArray(input.config)
    )
      throw Error();
    const profile = input.profile;
    if (
      profile !== undefined &&
      (!profile ||
        typeof profile.type !== 'string' ||
        !Object.hasOwn(catalog, profile.type) ||
        !['install', 'move', 'retrieve'].includes(profile.action) ||
        ![0, 32].includes(profile.delay) ||
        !Array.isArray(profile.rows) ||
        profile.rows.length > 3600 ||
        profile.rows.some(
          (r) =>
            !Array.isArray(r) ||
            r.length !== 3 ||
            !r.every((x) => Number.isFinite(x) && x >= 0 && x < 1e9)
        ))
    )
      throw Error();
    return {
      devices,
      config: parameters(busRanges, input.config),
      notes: input.notes,
      ...(profile
        ? {
            profile: {
              type: profile.type,
              action: profile.action,
              delay: profile.delay,
              rows: profile.rows,
            },
          }
        : {}),
    };
  } catch {
    if (strict) throw Error('Invalid experiment');
    return { devices: [], config: parameters(busRanges), notes: '' };
  }
}
