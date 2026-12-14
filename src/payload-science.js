import { orbitEllipse, orbitComputationMode } from './orbit.js';
import { busRanges, payloadSpec } from './payload-catalog.js';
import { captureExperiment } from './payload-snapshot.js';
import { L, titleOf } from './payload-words.js';
import {
  btn,
  choice,
  heading,
  panel,
  row,
  select,
  hint,
  fields,
  clock,
  equipment,
} from './payload-controls.js';
import { value, palette, drawSeries } from './payload-chart.js';
import { download, seriesFor, stats, workerRun } from './payload-data.js';

const extra = [
  'body',
  'netHeat',
  'light',
  'clear',
  'fovClear',
  'expansion',
  'generation',
  'load',
  'energy',
  'sunlight',
];
const scales = {
  temperature: ['−80', '120 °C'],
  irradiance: ['0', '1400 W/m²'],
  heat: ['−500', '1000 W/m²'],
  visibility: ['0', '100%'],
};
const label = (k) => (['bx', 'by', 'bz'].includes(k) ? k.toUpperCase() : L(k));
const dateField = (t) => new Date(t).toISOString().slice(0, 19);
function deviceFields(p) {
  const extra =
    p.type === 'camera'
      ? ['exposure', 'pixels', 'fov']
      : p.type === 'sun'
        ? ['fov']
        : p.type === 'solar'
          ? ['efficiency']
          : [];
  return fields(
    [
      'period',
      'priority',
      'bias',
      'noise',
      'gain',
      'offset',
      ...extra,
      'initialC',
      'limitC',
      'alpha',
      'epsilon',
      'conductance',
    ],
    p
  );
}
function scenario(config, payloads, sweep, n) {
  const settings = { ...config };
  if (sweep === 'alpha') payloads = payloads.map((p) => (p.id === n.id ? { ...p, alpha: n.v } : p));
  else if (sweep !== 'none') settings[sweep] = n.v;
  return { config: settings, payloads };
}
const stamp = (api, lab) =>
  JSON.stringify([api.state.slots, api.state.angles, lab.devices, lab.config]);
export function createScience({
  sim,
  view,
  lab,
  $,
  render,
  message,
  save,
  current,
  cache,
  tab,
  switchTab,
}) {
  const orbit = sim.data;
  let runs = cache?.orbit === orbit && cache.key === stamp(view.api, lab) ? cache.runs : [],
    selected = 0,
    channel,
    kind = 'cal',
    field = 'temperature',
    fieldID,
    replay = false,
    step = 5,
    start = Math.floor(sim.time / 1000) * 1000,
    duration = 'orbit',
    sweep = 'none',
    pin,
    chart,
    lines = [],
    i = 0,
    playing = false,
    pc = 0,
    speed = 120,
    cursor = 0,
    stop,
    body,
    checking = false,
    selfTest,
    compareId = 'none';
  const active = () => runs[selected];
  const length = () =>
    duration === 'orbit' ? Math.round(orbitEllipse(orbit, start)?.period || 0) : Number(duration);
  const runLabel = (index) => {
    const job = runs[index].job;
    return (
      String.fromCharCode(65 + index) +
      (job.sweep === 'none' ? '' : ' · ' + L(job.sweep) + ' ' + value(job.level))
    );
  };
  function reset() {
    stop?.();
    stop = null;
    selfTest = null;
    checking = false;
    runs = [];
    selected = 0;
    i = 0;
    cursor = 0;
    channel = null;
    playing = false;
    compareId = 'none';
  }
  function compute(check = false) {
    if (stop) return;
    const d = current(),
      seconds = check ? 0 : length();
    if (!orbit || !Number.isFinite(start) || (!check && !seconds)) {
      message(L('noOrbit'));
      render();
      return;
    }
    if (Math.ceil(seconds / step) > 12000) return message(L('limit'));
    const { geometry, payloads } = captureExperiment(
      view.api,
      view.sites,
      view.models,
      lab.devices
    );
    const key = check ? 'none' : sweep;
    const v = key === 'alpha' ? payloadSpec(d).alpha : lab.config[key];
    const levels =
      key === 'none'
        ? [null]
        : key === 'alpha' || key === 'albedo'
          ? [v, v * 0.5, v + (1 - v) * 0.5]
          : [v, v * 0.5, Math.min(busRanges[key][2], v * 1.5)];
    const jobs = levels.map((level) => ({
      start,
      duration: seconds,
      step,
      sweep: key,
      level,
      motion: !check && replay ? lab.profile : undefined,
      ...scenario(lab.config, payloads, key, { id: d.id, v: level }),
    }));
    checking = check;
    pc = 0;
    stop = workerRun(
      { jobs, geometry: jobs.map(() => geometry), orbit },
      (n) => {
        pc = n;
        if ($('pc')) $('pc').value = n;
      },
      (out) => {
        stop = null;
        checking = false;
        if (check) {
          const data = out[0].result.results[d.id];
          selfTest = { id: d.id, code: data.status[0], reading: data.channels[0] };
          render();
        } else {
          runs = out;
          selected = 0;
          i = 0;
          cursor = 0;
          channel = null;
          kind = 'cal';
          compareId = 'none';
          switchTab('analysis');
          playing = true;
        }
      },
      (e) => {
        console.warn('Experiment', e);
        stop = null;
        checking = false;
        message(L('fail'));
        render();
      }
    );
    render();
  }
  const notes = () =>
    panel(
      heading('notes') +
        `<textarea aria-label="${L('notes')}" maxlength="4000" id="pl-notes" rows="3"></textarea>`
    );
  function setup() {
    const d = current(),
      p = payloadSpec(d),
      test = selfTest?.id === d.id ? selfTest : null;
    const n = length(),
      actual = Math.ceil(p.period / step) * step;
    const bus = lab.config;
    const hot =
      bus.baseWatts + lab.devices.reduce((a, x) => a + (x.on ? payloadSpec(x).watts : 0), 0);
    $('left').innerHTML =
      panel(
        equipment(lab.devices, d.id) +
          row('site', p.site) +
          row('load', p.watts + ' W · ' + L(p.on ? 'on' : 'off')) +
          (test
            ? `<p class="${test.code === 'ok' ? 'pl-good' : 'pl-warning'}">${test.code === 'ok' ? L('testOK') + ' · ' + value(test.reading.cal[0]) + ' ' + test.reading.unit : L(test.code)}</p>`
            : '') +
          btn('power', L(d.on ? 'powerOff' : 'powerUp'), d.on ? '' : 'primary', !!stop) +
          hint(d.type)
      ) +
      `<details><summary>${L('coupling')}</summary>${deviceFields(p)}<p>${L('calInfo')}</p>${btn('calibrate', L('calibrate'), '', !p.on)}</details>
 <details><summary>${L('bus')}</summary>${fields(Object.keys(busRanges), lab.config, 'bus')}</details>` +
      notes();
    $('right').innerHTML =
      panel(
        heading('experiment', 'UTC') +
          `<label class="pl-input">${L('startTime')}<input id="pl-start" type="datetime-local" step="1" value="${dateField(start)}"></label>` +
          select(
            'duration',
            ['orbit', 600, 1800, 3600, 10800, 21600, 43200, 86400],
            duration,
            (k) =>
              k === 'orbit'
                ? '1 ' + L('orbit') + ' · ' + nOrbit() + ' s'
                : k >= 3600
                  ? k / 3600 + ' h'
                  : k / 60 + ' min',
            L('duration')
          ) +
          select('step', [1, 2, 5, 10, 20, 30, 60], step, (k) => k + ' s', L('step')) +
          select(
            'batch',
            ['none', 'alpha', 'albedo', 'peakWatts', 'activity', 'densityScale', 'vibration'],
            sweep,
            (k) => L(k) + (k !== 'none' ? ' × 3' : ''),
            L('batch')
          ) +
          row('period', actual + ' s') +
          (lab.profile
            ? '<label class="pl-replay"><input type="checkbox" id="pl-replay" ' +
              (replay ? 'checked' : '') +
              '><span>' +
              L('replay') +
              '<small>' +
              L(lab.profile.action) +
              ' · ' +
              titleOf(lab.profile.type) +
              '</small></span></label>'
            : '') +
          (Math.ceil(n / step) > 12000 ? `<p class="pl-warning">${L('limit')}</p>` : '') +
          (stop
            ? `<p>${L(checking ? 'powerUp' : 'compute')}</p><progress id="pl-pc" max="100" value="${pc}"></progress>` +
              btn('stop', L('cancel'))
            : btn(
                'run',
                L(runs.length ? 'runAgain' : 'run'),
                'primary',
                Math.ceil(n / step) > 12000 || !orbit
              )) +
          `<p>${L('frozen')}</p>`
      ) +
      panel(
        heading('demo') +
          row('load', value(hot) + ' W') +
          row('energy', value(bus.capacityWh * bus.soc) + ' Wh') +
          row(
            'placed',
            lab.devices.filter((x) => x.on).length + ' / ' + lab.devices.length + ' ' + L('on')
          ) +
          `<p>${L('model')}</p>`
      );
    if (stop) {
      $('left').inert = true;
      for (const el of $('right').querySelectorAll('input,select')) el.disabled = true;
    }
    view.paint();
  }
  const nOrbit = () => Math.round(orbitEllipse(orbit, start)?.period || 0);
  function analysis() {
    const run = active(),
      r = run.result,
      d = current(),
      id = d.id;
    body = r.results[id];
    if (fieldID !== id) {
      field = d.type === 'material' ? 'temperature' : 'normal';
      fieldID = id;
    }
    const available = [
      ...body.channels.map((c) => c.key),
      ...extra,
      ...(run.job.motion ? ['armRms', 'speed', 'torque'] : []),
    ];
    if (!available.includes(channel)) channel = available[0];
    const chosen = seriesFor(run, id, channel, kind);
    const unit = chosen.unit;
    lines = [{ ...chosen, name: label(channel) }];
    const peers = lab.devices.filter(
      (p) => p.id !== id && seriesFor(run, p.id, channel, kind)?.unit === unit
    );
    if (!peers.some((p) => p.id === compareId)) compareId = 'none';
    if (runs.length > 1) {
      lines[0].name = runLabel(selected);
      for (const [n, v] of runs.entries())
        if (n !== selected) lines.push({ ...seriesFor(v, id, channel, kind), name: runLabel(n) });
    } else if (compareId === 'none' && d.type === 'material' && chosen.channel) {
      for (const c of body.channels)
        if (c.key !== channel) lines.push({ ...seriesFor(run, id, c.key, kind), name: L(c.key) });
    } else if (chosen.channel && compareId === 'none') {
      lines[0].name = L(kind);
      for (const k of ['truth', 'raw', 'cal'])
        if (k !== kind) lines.push({ ...seriesFor(run, id, channel, k), name: L(k) });
    }
    if (compareId !== 'none')
      lines.push({ ...seriesFor(run, compareId, channel, kind), name: compareId });
    if (
      pin &&
      pin.key === channel &&
      pin.unit === unit &&
      pin.kind === kind &&
      pin.duration === run.job.duration &&
      pin.step === run.job.step
    ) {
      if (lines.length >= 5) lines.length = 4;
      lines.push({ ...pin, name: L('previous') + ' ' + pin.id });
    }
    const stat = stats(chosen.values);
    $('left').innerHTML =
      panel(
        equipment(lab.devices, id) +
          (runs.length > 1
            ? select(
                'group',
                runs.map((_, i) => i),
                selected,
                runLabel,
                L('group')
              )
            : '') +
          select('channel', available, channel, label, L('channel')) +
          (chosen.channel ? choice(['cal', 'raw', 'truth'], kind, 'kind-') : '') +
          (peers.length
            ? select(
                'compare',
                ['none', ...peers.map((p) => p.id)],
                compareId,
                (k) => (k === 'none' ? '—' : k),
                L('compare')
              )
            : '') +
          btn('pin', L(pin ? 'unpin' : 'pin'))
      ) +
      panel(
        heading('export') +
          `<div class="pl-choice">${btn('csv', 'CSV') + btn('json', 'JSON')}</div>`
      ) +
      notes();
    $('right').innerHTML =
      panel(heading('readings', unit) + `<div id="pl-value"></div><div id="pl-readings"></div>`) +
      panel(heading('bus') + `<div id="pl-supply"></div>`) +
      panel(
        heading('events', r.events.length) +
          `<div class="pl-events">${r.events.map((e) => btn('event-' + e.t, clock(e.t) + ' ' + e.id + ' · ' + L(e.code), 'pl-entry')).join('') || L('noEvents')}</div>`
      );
    $('overlay').innerHTML =
      `<div class="pl-field">${select('field', ['normal', ...Object.keys(scales)], field)}
 ${scales[field] ? `<div class="pl-scale"></div><div class="pl-row">${scales[field].map((t) => '<span>' + t + '</span>').join('')}</div>` : ''}</div>`;
    $('graph').innerHTML =
      `<div class="pl-chart-header"><b>${label(channel)} · ${unit}</b><small>${L('stats')} &nbsp; ${[stat.min, stat.mean, stat.max].map((v) => value(v)).join(' / ')}</small></div><div class="pl-chart-list">${lines.map((l, j) => `<span style="color:${palette[j]}">● ${l.name} <b id="pl-line-${j}"></b></span>`).join('')}</div>
 <div class="pl-trace"><canvas id="pl-chart" aria-label="${L('plot')}"></canvas><i id="pl-cursor"></i></div>
 <div class="pl-controls">${btn('play', L('play'))}<time id="pl-clock"></time><input type="range" id="pl-time" min="0" max="${r.times.length - 1}" step="1" aria-label="${L('startTime')}">${select('warp', [1, 10, 60, 120, 300, 600, 1800], speed, (n) => n + '×')}</div>
 <div class="pl-chart-header"><small>${L('tip')}</small><small>${L('tmin')}</small></div>`;
    chart = drawSeries($('chart'), lines, r, seek);
    paint();
  }
  function paint() {
    const r = active().result,
      t = r.times[i],
      s = body.status[i];
    const light =
      r.sun[i] <= 0.001
        ? 'eclipse'
        : body.visibility[i] === 0
          ? 'shadow'
          : body.irradiance[i] < 0.001
            ? 'back'
            : body.visibility[i] < 1
              ? 'shadow'
              : 'exposed';
    const c = lines[0],
      v = c.values[i],
      reading = c.channel;
    $('value').innerHTML =
      `<strong>${value(v, 3)}</strong> <small>${L(s === 'ok' && v == null ? 'unsampled' : s)}</small>`;
    $('readings').innerHTML =
      (reading
        ? ['truth', 'raw', 'cal'].map((k) => row(k, value(reading[k][i], 3))).join('')
        : '') +
      row('body', value(body.temperature[i]) + ' °C') +
      row('light', value(body.irradiance[i], 1) + ' W/m²') +
      row('clear', L(light) + ' · ' + value(body.visibility[i] * 100, 0) + '%') +
      row('fovClear', value(body.view[i] * 100, 1) + '%');
    $('supply').innerHTML =
      row(
        'sunlight',
        L(r.sun[i] < 0.5 ? 'eclipse' : 'lightSide') + ' · ' + value(r.sun[i] * 100, 1) + '%'
      ) +
      row('generation', value(r.power[i], 1) + ' W') +
      row('load', value(r.load[i], 1) + ' W') +
      row('energy', value(r.energy[i], 1) + ' Wh');
    $('time').value = i;
    $('clock').textContent = clock(t) + ' UTC';
    $('graph').querySelector('[data-do=play]').textContent = L(playing ? 'pause' : 'play');
    $('cursor').style.left = chart.position(i) + 'px';
    lines.forEach((line, j) => {
      $('line-' + j).textContent = value(line.values[i]);
    });
    view.paint(r, i, field, orbit);
  }
  function seek(index) {
    playing = false;
    i = index;
    cursor = (active().result.times[i] - active().job.start) / 1000;
    paint();
  }
  function tick(dt) {
    if (tab() !== 'analysis' || !playing || !active()) return;
    const { job, result } = active();
    cursor += dt * speed;
    if (cursor >= job.duration) {
      cursor = job.duration;
      playing = false;
    }
    const next = playing ? Math.floor(cursor / job.step) : result.times.length - 1;
    if (i !== next || !playing) {
      i = next;
      paint();
    }
  }
  function click(key) {
    if (key === 'stop') {
      stop?.();
      stop = null;
      checking = false;
      render();
      return;
    }
    if (stop) return;
    if (key === 'power') {
      current().on = !current().on;
      reset();
      save();
      if (current().on) compute(true);
      else render();
    }
    if (key === 'calibrate') {
      const d = current(),
        p = payloadSpec(d);
      d.offset = Math.max(-1e30, Math.min(1e30, -p.bias * p.gain));
      reset();
      save();
      compute(true);
    }
    if (key === 'run') compute();
    if (key === 'play') {
      if (!playing && i === active().result.times.length - 1) seek(0);
      playing = !playing;
      paint();
    }
    if (key === 'pin') {
      pin = pin
        ? null
        : {
            ...lines[0],
            kind,
            id: current().id,
            step: active().job.step,
            duration: active().job.duration,
          };
      render();
    }
    if (key.startsWith('event-')) {
      const t = +key.slice(6);
      seek(
        Math.min(
          active().result.times.length - 1,
          Math.ceil((t - active().job.start) / active().job.step / 1000)
        )
      );
    }
    if (key.startsWith('kind-')) {
      kind = key.slice(5);
      render();
    }
    if (key === 'csv' || key === 'json')
      download(runs, selected, key, lab.notes, orbit, {
        slots: view.api.state.slots,
        angles: view.api.state.angles,
      });
  }
  function change(o) {
    const key = o.id.slice(3),
      v = o.value;
    if (o.dataset.spec || o.dataset.bus) {
      const k = o.dataset.spec || o.dataset.bus,
        data = o.dataset.bus ? lab.config : current();
      if (!o.checkValidity() || !Number.isFinite(o.valueAsNumber)) {
        o.value = o.dataset.bus ? lab.config[k] : payloadSpec(data)[k];
        return;
      }
      data[k] = o.valueAsNumber;
      const details = [...$('left').querySelectorAll('details')].map((el) => el.open),
        scroll = $('left').scrollTop;
      reset();
      save();
      render();
      $('left')
        .querySelectorAll('details')
        .forEach((el, j) => {
          el.open = details[j];
        });
      $('left').scrollTop = scroll;
      return;
    }
    if (key === 'notes' || key === 'time') return;
    if (key === 'start') {
      const t = Date.parse(v + 'Z');
      if (Number.isFinite(t) && orbitComputationMode(orbit, t) !== 'unavailable') start = t;
      else message(L('noOrbit'));
    }
    if (key === 'replay') {
      replay = o.checked;
      if (replay) {
        step = 1;
        duration = lab.profile.rows.length + lab.profile.delay < 600 ? 600 : 1800;
      }
    }
    if (key === 'duration') duration = v === 'orbit' ? v : +v;
    if (key === 'step') step = +v;
    if (key === 'batch') sweep = v;
    if (key === 'field') field = v;
    if (key === 'warp') {
      speed = +v;
      return;
    }
    if (key === 'channel') channel = v;
    if (key === 'group') selected = +v;
    if (key === 'compare') compareId = v;
    render();
  }
  function input(o) {
    if (o.id === 'pl-notes') {
      lab.notes = o.value;
      save();
    }
    if (o.id === 'pl-time') seek(+o.value);
  }
  function detach() {
    chart?.dispose();
    chart = null;
    if (tab() !== 'analysis') playing = false;
  }
  return {
    click,
    input,
    change,
    tick,
    detach,
    reset,
    get computing() {
      return !!stop;
    },
    get ready() {
      return !!runs.length;
    },
    renderControls() {
      if (tab() === 'analysis') analysis();
      else setup();
      $('notes').value = lab.notes;
    },
    close() {
      detach();
      stop?.();
      return { orbit, key: stamp(view.api, lab), runs };
    },
  };
}
