import { catalog } from './payload-physics-settings.js';
export function seriesFor(run, id, key, kind = 'cal') {
  const d = run.result.results[id];
  if (!d) return;
  const channel = d.channels.find((c) => c.key === key);
  const armIndex = ['speed', 'torque', 'armRms'].indexOf(key);
  if (armIndex >= 0 && run.job.motion) {
    const m = run.job.motion;
    return {
      key,
      unit: ['m/s', 'N·m', 'm/s²'][armIndex],
      values: run.result.times.map(
        (t) => m.rows[(t - run.job.start) / 1000 - m.delay]?.[armIndex] ?? 0
      ),
    };
  }
  if (channel) return { key, unit: channel.unit, values: channel[kind], channel };
  const extra = {
    body: [d.temperature, '°C'],
    netHeat: [d.heat, 'W/m²'],
    light: [d.irradiance, 'W/m²'],
    clear: [d.visibility, '×'],
    fovClear: [d.view, '×'],
    expansion: [d.temperature, 'mm'],
    generation: [run.result.power, 'W'],
    load: [run.result.load, 'W'],
    energy: [run.result.energy, 'Wh'],
    sunlight: [run.result.sun, '×'],
  };
  if (!Object.hasOwn(extra, key)) return;
  const [values, unit] = extra[key];
  if (key === 'expansion') {
    const p = run.job.payloads.find((p) => p.id === id);
    return {
      key,
      unit,
      values: values.map((t) => (t - 20) * 0.023 * (p.width ?? catalog[p.type].width)),
    };
  }
  return { key, unit, values };
}
export function stats(values) {
  let n = 0,
    min = Infinity,
    max = -Infinity,
    mean = 0;
  for (const x of values)
    if (Number.isFinite(x)) {
      n++;
      mean += (x - mean) / n;
      min = Math.min(min, x);
      max = Math.max(max, x);
    }
  return n ? { n, min, max, mean } : { n, min: null, max: null, mean: null };
}
export function csv(run) {
  const { job, result } = run;
  const columns = [
    ['utc', result.times.map((t) => new Date(t).toISOString())],
    ['sun_fraction', result.sun],
    ['generation_W', result.power],
    ['load_W', result.load],
    ['energy_Wh', result.energy],
  ];
  if (job.motion)
    for (const key of ['speed', 'torque', 'armRms']) {
      const c = seriesFor(run, job.payloads[0].id, key);
      columns.push([key + '_' + c.unit, c.values]);
    }
  for (const p of job.payloads) {
    const key = p.id + '_' + p.type + '_' + p.site + '_',
      d = result.results[p.id];
    for (const [name, values] of Object.entries({
      status: d.status,
      case_C: d.temperature,
      net_W_m2: d.heat,
      solar_W_m2: d.irradiance,
      visibility: d.visibility,
      view: d.view,
      expansion_mm: seriesFor(run, p.id, 'expansion').values,
    }))
      columns.push([key + name, values]);
    for (const c of d.channels)
      for (const kind of ['truth', 'raw', 'cal'])
        columns.push([key + c.key + '_' + kind + '_' + c.unit, c[kind]]);
  }
  const rows = [columns.map((c) => c[0]).join(',')];
  for (let i = 0; i < result.times.length; i++)
    rows.push(columns.map((c) => c[1][i] ?? '').join(','));
  return '\uFEFF' + rows.join('\r\n') + '\r\n';
}
export function download(runs, selected, format, notes, orbit, assembly) {
  const run = runs[selected],
    isCSV = format === 'csv';
  const file = isCSV
    ? csv(run)
    : JSON.stringify({
        format: 'starorbit-experiment-1',
        simulated: true,
        epoch: 'UTC ms',
        units: 'SI; temperatures in degrees Celsius',
        notes,
        orbit,
        assembly,
        runs,
      });
  const a = document.createElement('a'),
    url = URL.createObjectURL(
      new Blob([file], { type: isCSV ? 'text/csv;charset=utf-8' : 'application/json' })
    );
  a.href = url;
  a.download =
    'StarOrbit-' +
    new Date(run.job.start).toISOString().slice(0, 19).replaceAll(':', '-') +
    '-' +
    (selected + 1) +
    '.' +
    format;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
export function workerRun(input, progress, done, failed) {
  const url = URL.createObjectURL(new Blob([__PAYLOAD_WORKER__], { type: 'text/javascript' }));
  let worker,
    timer,
    ended = false;
  const stop = () => {
    ended = true;
    clearTimeout(timer);
    worker?.terminate();
    URL.revokeObjectURL(url);
  };
  const error = (e) => {
    if (ended) return;
    stop();
    failed(e);
  };
  try {
    worker = new Worker(url);
    const results = [];
    worker.onmessage = ({ data }) => {
      if (ended) return;
      if (data.error) return error(new Error(data.error));
      if ('pc' in data) return progress(data.pc);
      results.push({
        job: input.jobs[data.j],
        geometry: input.geometry[data.j],
        result: data.result,
      });
      if (results.length === input.jobs.length) {
        stop();
        done(results);
      }
    };
    worker.onerror = error;
    worker.onmessageerror = error;
    timer = setTimeout(() => error(new Error('Computation timed out')), 180000);
    worker.postMessage(input);
  } catch (e) {
    queueMicrotask(() => error(e));
  }
  return stop;
}
