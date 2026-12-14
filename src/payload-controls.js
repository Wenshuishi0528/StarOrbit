import { L, titleOf } from './payload-words.js';
import { busRanges, fieldRanges, catalog, payloadSpec, sources } from './payload-catalog.js';
import { value } from './payload-chart.js';

export const escape = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
export const select = (id, keys, chosen, label = L, caption = '') =>
  `<label class="pl-input">${caption}<select aria-label="${escape(caption || L(id))}" id="pl-${id}">${keys.map((k) => `<option value="${escape(k)}" ${k === chosen ? 'selected' : ''}>${escape(label(k))}</option>`).join('')}</select></label>`;
export const btn = (id, text, cl = '', disabled = false) =>
  `<button type="button" data-do="${id}" class="${cl}" ${disabled ? 'disabled' : ''}>${text}</button>`;
export const heading = (key, extra = '') =>
  `<h3>${L(key)}${extra ? `<small>${extra}</small>` : ''}</h3>`;
export const row = (k, v) => `<div class="pl-row"><span>${L(k)}</span><b>${v}</b></div>`;
export const choice = (keys, active, group = '') =>
  `<div class="pl-choice">${keys.map((k) => btn(group + k, L(k), active === k ? 'chosen' : '')).join('')}</div>`;
export const panel = (body) => `<section>${body}</section>`;
export function hint(type) {
  const key = {
    material: 'samples',
    camera: 'earthTip',
    infrared: 'earthTip',
    oxygen: 'ramTip',
    magnetic: 'magTip',
    particle: 'magTip',
    sun: 'sunTip',
    solar: 'sunTip',
    uv: 'sunTip',
  }[type];
  return key ? `<p>${L(key)}</p>` : '';
}
const units = {
  period: 's',
  mass: 'kg',
  watts: 'W',
  initialC: '°C',
  limitC: '°C',
  conductance: 'W/K',
  fov: '°',
  exposure: 's',
  peakWatts: 'W',
  baseWatts: 'W',
  capacityWh: 'Wh',
  mountC: '°C',
  earthIR: 'W/m²',
};
export function fields(keys, data, kind = 'spec') {
  return `<div class="pl-fields">${keys
    .map((k) => {
      const [, lo, hi] = (kind === 'bus' ? busRanges : fieldRanges)[k];
      return `<label>${L(k === 'exposure' ? 'exposureTime' : k)} ${units[k] || ''}<input type="number" data-${kind}="${k}" value="${data[k]}" step="${['seed', 'pixels', 'period'].includes(k) ? 1 : 'any'}" min="${lo}" max="${hi}"></label>`;
    })
    .join('')}</div>`;
}
export function equipment(devices, id) {
  return select(
    'device',
    devices.map((p) => p.id),
    id,
    (key) => key + ' · ' + titleOf(devices.find((p) => p.id === key).type),
    L('placed')
  );
}
export function library(draft) {
  const p = payloadSpec(draft);
  return panel(
    heading('library', String(Object.keys(catalog).length).padStart(2, '0')) +
      select('library', Object.keys(catalog), p.type, titleOf) +
      (p.type === 'custom'
        ? select('source', sources, p.source, L, L('source')) +
          fields(['mass', 'watts'], p, 'draft')
        : '') +
      hint(p.type) +
      `<div class="pl-spec"><b>${p.mass} kg</b><b>${p.watts} W</b><b>${[p.width, p.depth, p.height].map((x) => Math.round(x * 100)).join(' × ')} cm</b></div>`
  );
}
export const elapsed = (s) =>
  [Math.floor(s / 3600), Math.floor(s / 60) % 60, Math.floor(s) % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
export const clock = (t) => new Date(t).toISOString().slice(11, 19);
export function taskPanel(task, rate) {
  const { step, manual, mode, paused, trim, alignment } = task.data;
  const sliders = manual
    ? ['advance', 'x', 'y', 'z', 'roll']
        .map((k) => {
          const n = k === 'advance' ? 100 : k === 'roll' ? 5 : 20;
          return `<label class="pl-slider"><span>${k === 'advance' ? L(k) : k.toUpperCase()}</span><input type="range" min="${n === 100 ? 0 : -n}" max="${n}" step="${n === 100 ? 1 : 0.1}" data-trim="${k}" value="${n === 100 ? alignment * 100 : trim[k]}"><b id="pl-delta-${k}"></b></label>`;
        })
        .join('')
    : '';
  return (
    panel(
      heading('mission', L(mode)) +
        `<strong class="pl-stage-name">${L(step)}</strong>
 <progress id="pl-progress" max="1"></progress><div class="pl-row" id="pl-elapsed"></div>` +
        select('rate', [1, 4, 12, 24, 48, 96], rate, (n) => n + '×', L('rateControl')) +
        (manual
          ? `<p>${L('tolerance')}</p>${sliders}<p id="pl-problem"></p>` +
            btn('assist', L('assist')) +
            btn('lock', L('lock'), 'primary')
          : btn('pause', L(paused ? 'resume' : 'pause'), 'primary')) +
        btn('cancel', L('cancel'))
    ) + panel(heading('readings') + `<div id="pl-tel"></div>`)
  );
}
export function updateTask(task, el) {
  const { total, elapsed: t, pose, manual, canLock, trim, alignment, delta, assisting } = task.data;
  el('progress').value = t / total;
  el('elapsed').innerHTML = `<span>${elapsed(t)}</span><b>${elapsed(total)}</b>`;
  el('tel').innerHTML = [
    ['clearance', 'm', 3],
    ['torque', 'N·m', 2],
    ['speed', 'm/s', 3],
    ['vibration', 'm/s²', 5],
  ]
    .map(([k, u, n]) => row(k, value(pose[k], n) + ' ' + u))
    .join('');
  if (!manual) return;
  const cross = el('cross');
  cross.style.transform =
    'translate(' +
    Math.max(-30, Math.min(30, delta.x * 1.4)) +
    'px,' +
    Math.max(-30, Math.min(30, -delta.y * 1.4)) +
    'px)';
  cross.parentElement.parentElement.classList.toggle('ready', canLock);
  el('error').innerHTML =
    'XY ' +
    value(Math.hypot(delta.x, delta.y), 1) +
    ' mm<br>Z ' +
    value(delta.z, 1) +
    ' mm<br>↻ ' +
    value(delta.roll, 2) +
    '°';
  for (const slider of el('right').querySelectorAll('[data-trim]')) {
    const k = slider.dataset.trim;
    if (slider !== document.activeElement)
      slider.value = k === 'advance' ? alignment * 100 : trim[k];
  }
  el('right').querySelector('[data-do=assist]').disabled = assisting;
  el('problem').textContent = pose.blocked ? L('arm-blocked') : '';
  el('problem').parentElement.querySelector('[data-do=lock]').disabled = !canLock;
  el('delta-advance').textContent = Math.round(alignment * 100) + '%';
  for (const key in trim)
    el('delta-' + key).textContent = value(trim[key], 1) + (key === 'roll' ? '°' : ' mm');
}
