import { createView } from './payload-view.js';
import { compatible, siteKey } from './payload-snapshot.js';
import { makeDevice, readLab } from './payload-catalog.js';
import { planOperation } from './payload-operation.js';
import { L, titleOf } from './payload-words.js';
import {
  btn,
  choice,
  heading,
  library,
  panel,
  row,
  select,
  taskPanel,
  updateTask,
  equipment,
} from './payload-controls.js';
import { createScience } from './payload-science.js';

const icon = `<svg viewBox="0 0 36 36" width="35" height="35" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="18" cy="18" r="3" fill="currentColor"/><ellipse cx="18" cy="18" rx="17" ry="7" transform="rotate(-38 18 18)"/><ellipse cx="18" cy="18" rx="17" ry="7" transform="rotate(38 18 18)"/><circle cx="30.5" cy="7.6" r="2.7" fill="#f7bf72" stroke="none"/></svg>`;
const tabs = ['mounting', 'experiment', 'analysis'];
export function createWorkbench(sim, { createStation, saveAssembly }, sync) {
  const style = document.createElement('style');
  style.textContent = __PAYLOAD_STYLE__;
  document.head.append(style);
  const dialog = document.createElement('dialog');
  dialog.id = 'payloadLab';
  dialog.setAttribute('data-workspace-fullscreen', '');
  dialog.setAttribute('aria-labelledby', 'pl-title');
  document.body.append(dialog);
  const $ = (name) => dialog.querySelector('#pl-' + name);
  const { state } = sim.api;
  let view,
    lab,
    task,
    order,
    stageName,
    science,
    tab,
    deviceId,
    target,
    airOwner,
    action,
    method = 'auto',
    rate = 12,
    draft = { type: 'material', source: 'irradiance' },
    notice = '',
    opening = false,
    previous = 0,
    cache;
  const current = () => lab.devices.find((p) => p.id === deviceId) || lab.devices[0];
  const at = (s) => s && lab.devices.find((d) => siteKey(d) === siteKey(s));
  const location = (p) => p && view.sites.get(siteKey(p));
  const doors = () => Object.keys(view.api.types).filter((o) => view.api.types[o] === 'MT');
  const getTarget = () => (tab === 'mounting' ? target : location(current()));
  const save = () => {
    state.lab = lab;
    saveAssembly();
    sync();
  };
  const message = (msg = '') => {
    notice = msg;
    if ($('notice')) {
      $('notice').textContent = notice;
      $('notice').hidden = !notice;
    }
  };
  function selectSite(s) {
    if (task || opening || tab !== 'mounting' || !s) return;
    target = s;
    if (action === 'install' && at(s)) {
      deviceId = at(s).id;
      tab = 'experiment';
    }
    message();
    render(true);
  }
  function open() {
    if (dialog.open) return false;
    dialog.innerHTML = `<div class="pl-header"><div class="pl-brand">${icon}<div><h2 id="pl-title">${L('lab')}</h2><small>STARORBIT &nbsp; / &nbsp; LAB</small></div></div><nav id="pl-tabs"></nav>${btn('exit', '× &nbsp;' + L('exit'), 'pl-exit')}</div>
 <div class="pl-body"><div id="pl-left" class="pl-sidebar"></div>
 <div class="pl-middle"><div id="pl-viewport"><div class="pl-cameras" id="pl-cameras"></div><div class="pl-marker" id="pl-marker"></div><div id="pl-overlay"></div>
 <div id="pl-notice" hidden role="status"></div></div>
 <div id="pl-graph" hidden></div></div>
 <div id="pl-right" class="pl-sidebar"></div></div>`;
    lab = readLab(state.lab, state.slots);
    deviceId = lab.devices[0]?.id;
    action = 'install';
    tab = lab.devices.length ? 'experiment' : 'mounting';
    dialog.showModal();
    const api = createStation();
    view = createView(api, $('viewport'), selectSite);
    view.sync(lab.devices);
    target =
      [...view.sites.values()].find((s) => s.id === 'MT-fixed-3-2' && !at(s)) ||
      [...view.sites.values()].find((s) => !at(s));
    airOwner = doors()[0];
    previous = 0;
    science = createScience({
      sim,
      view,
      lab,
      $,
      render,
      message,
      save,
      current,
      cache,
      tab: () => tab,
      switchTab(k) {
        tab = k;
        render(true);
      },
    });
    notice = '';
    render(true);
    view.draw();
    return true;
  }
  function close() {
    if (!dialog.open && !view) return;
    opening = false;
    if (task) {
      task.dispose();
      task = null;
    }
    if (science) {
      cache = science.close();
      science = null;
    }
    view?.dispose();
    view = null;
    dialog.close();
    dialog.replaceChildren();
    sim.api.resize();
  }
  function siteList() {
    if (!target) return panel(heading('site') + `<p>${L('noDoor')}</p>`);
    const maps = new Map();
    for (const s of view.sites.values()) {
      const key = s.owner + ':' + s.deck;
      if (!maps.has(key)) maps.set(key, []);
      maps.get(key).push(s);
    }
    const key = target.owner + ':' + target.deck,
      options = maps.get(key);
    const ids = Object.keys(view.api.groups);
    const title = (s) => {
      const more = ids.filter((id) => view.api.types[id] === s.type).length > 1;
      return (more ? sim.api.instanceName(s.owner) : L(s.type)) + ' · ' + L(s.deck);
    };
    const cols =
      target.deck === 'resource' || target.deck === 'wall'
        ? 3
        : Math.max(...options.map((s) => s.col));
    const rows = new Set(options.map((s) => s.row));
    const cell = (s) => {
      const device = at(s);
      return `<button type="button" data-site="${siteKey(s)}" class="${s === target ? 'chosen' : ''} ${device ? 'used' : ''}" title="${device ? titleOf(device.type) : L('empty')}">${s.row}–${s.col} <small>${device?.id || '·'}</small></button>`;
    };
    const grid = ['wall', 'resource'].includes(target.deck)
      ? options.map(cell).join('')
      : [...rows]
          .map(
            (r) =>
              `<div style="display:flex;gap:5px;grid-column:1/-1">${options
                .filter((o) => o.row === r)
                .map(cell)
                .join('')}</div>`
          )
          .join('');
    return panel(
      heading('site', options.filter(at).length + ' / ' + options.length) +
        select('deck', [...maps.keys()], key, (k) => title(maps.get(k)[0])) +
        `<div class="pl-grid" style="--columns:${cols}">${grid}</div><div class="pl-legend"><span>○ ${L('empty')}</span><span>● ${L('placed')}</span><span>◆ ${L('target')}</span></div>`
    );
  }
  function orderForTarget() {
    if (action !== 'retrieve' && !target) return { error: 'noSite' };
    const device =
      action === 'install'
        ? { ...makeDevice(draft.type, target, lab.devices), ...draft }
        : current();
    if (!device) return { error: 'beginTip' };
    const error =
      action !== 'move' && !airOwner
        ? 'noDoor'
        : device.on
          ? 'powerDown'
          : action === 'retrieve'
            ? ''
            : action === 'move' && siteKey(device) === siteKey(target)
              ? 'occupied'
              : compatible(view.sites, lab.devices, target, device);
    return { device, target, airOwner, method, action, error };
  }
  function left() {
    const actions = lab.devices.length ? choice(['install', 'move', 'retrieve'], action) : '';
    const picker =
      action === 'install'
        ? library(draft)
        : panel(equipment(lab.devices, current()?.id) + row('site', current()?.site));
    return actions + picker + (action === 'retrieve' ? '' : siteList());
  }
  function right() {
    const { device, error } = orderForTarget();
    const start = action === 'install' ? L('sourceBay') : device?.site,
      end = action === 'retrieve' ? L('sourceBay') : target?.id;
    return (
      panel(
        heading('mission') +
          `<div class="pl-route"><div>${start || '—'}</div><div>${end || '—'}</div></div>` +
          (doors().length > 1 && action !== 'move'
            ? select('door', doors(), airOwner, (o) => sim.api.instanceName(o), L('sourceBay'))
            : '') +
          (target && action !== 'retrieve' ? row('kind', target.kind) : '') +
          `<h4>${L('method')}</h4>` +
          choice(['auto', 'assisted', 'manual'], method) +
          (method === 'auto' ? '' : `<p>${L('tolerance')}</p>`) +
          select('rate', [1, 4, 12, 24, 48, 96], rate, (n) => n + '×', L('rateControl')) +
          (error ? `<p class="pl-warning">${L(error)}</p>` : '') +
          btn(
            'transfer',
            opening ? L('planning') : L('start') + ' · ' + L(action),
            'primary',
            !!error || opening
          ) +
          (lab.devices.length ? btn('experiment', L('experiment') + ' →') : '')
      ) +
      panel(
        heading('placed', lab.devices.length + ' / 16') +
          (lab.devices
            .map((p) =>
              btn(
                'inspect-' + p.id,
                `<span>${p.id} · ${titleOf(p.type)}</span><small>${p.site} · ${L(p.on ? 'on' : 'off')}</small>`,
                'pl-entry'
              )
            )
            .join('') || `<p>${L('beginTip')}</p>`)
      )
    );
  }
  function setCameras() {
    const keys = task ? ['track', 'wrist', 'site', 'all'] : ['site', 'near', 'deck', 'all'];
    $('cameras').innerHTML = choice(keys, view.mode, 'camera-');
  }
  function render(focus = false) {
    science.detach();
    dialog.dataset.tab = tab;
    dialog.classList.toggle('pl-running', !!task);
    $('tabs').innerHTML = tabs
      .map((k, i) =>
        btn(
          k,
          `<small>0${i + 1}</small> ${L(k)}`,
          tab === k ? 'chosen' : '',
          !!task ||
            opening ||
            science.computing ||
            (i === 1 && !lab.devices.length) ||
            (i === 2 && !science.ready)
        )
      )
      .join('');
    $('left').inert = !!task || opening;
    $('graph').hidden = tab !== 'analysis';
    $('overlay').replaceChildren();
    const s = getTarget();
    if (tab === 'mounting') {
      $('left').innerHTML = left();
      $('right').innerHTML = task ? taskPanel(task, rate) : right();
      if (!task) {
        const ready = !orderForTarget().error;
        view.stage(s, true, action === 'install' && ready ? draft : null);
        view.paint();
      }
      $('marker').textContent = task
        ? L('mission')
        : s
          ? (action === 'install' && !orderForTarget().error ? L('preview') + '   /   ' : '') + s.id
          : '';
      if (task?.data.manual) {
        $('overlay').innerHTML =
          '<div class="pl-reticle"><div class="pl-cross"><i id="pl-cross"></i></div><div id="pl-error"></div></div>';
      }
      if (task) updateTask(task, $);
    } else {
      view.stage(s, false);
      $('marker').textContent = current().id + '   /   ' + s.id;
      science.renderControls();
    }
    if (focus && !task) view.focus(tab === 'analysis' ? 'near' : 'site', s);
    setCameras();
    message(notice);
  }
  function begin() {
    const next = orderForTarget();
    if (next.error || opening) return;
    message();
    opening = true;
    render();
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (!opening || !view) return;
        opening = false;
        order = next;
        try {
          view.stage(target, false);
          const job = planOperation(view, next);
          if (job.error) {
            message(L(job.error));
            render(true);
            return;
          }
          task = job;
          stageName = job.data.step;
          previous = 0;
          dialog.querySelector('.pl-body').scrollTop = 0;
        } catch (e) {
          console.error(e);
          message(L('arm-unreachable'));
        }
        render(!task);
      })
    );
  }
  function finish(success, blocked = false) {
    if (success) lab.profile = task.profile;
    task.dispose();
    task = null;
    const { device } = order;
    if (success) {
      if (action === 'retrieve') {
        lab.devices = lab.devices.filter((d) => d.id !== device.id);
        target = location(device);
        deviceId = lab.devices[0]?.id;
      } else {
        Object.assign(device, { site: target.id, owner: target.owner });
        if (action === 'install') lab.devices.push(device);
        deviceId = device.id;
        tab = 'experiment';
      }
      action = 'install';
      science.reset();
      save();
    } else if (action === 'retrieve') target = location(device);
    view.sync(lab.devices);
    dialog.querySelector('.pl-body').scrollTop = 0;
    message(L(success ? 'complete' : blocked ? 'arm-blocked' : 'rolledBack'));
    render(true);
  }
  function changeAction(key) {
    action = key;
    if (key === 'retrieve') target = location(current());
    else if (at(target))
      target =
        [...view.sites.values()].find(
          (s) => s.owner === target.owner && s.deck === target.deck && !at(s)
        ) || [...view.sites.values()].find((s) => !at(s));
    render(true);
  }
  dialog.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    const k = b.dataset.do;
    if (k === 'exit') return close();
    if (k?.startsWith('camera-')) {
      task?.selectCamera();
      view.focus(k.slice(7), getTarget());
      setCameras();
      return;
    }
    if (task) {
      if (k === 'pause') task.pause();
      if (k === 'cancel') return finish(false);
      if (k === 'assist') task.adjust('assist');
      if (k === 'lock') task.lock();
      stageName = task.data.step;
      render();
      return;
    }
    if (opening || (science.computing && k !== 'stop')) return;
    if (b.dataset.site) return selectSite(view.sites.get(b.dataset.site));
    message();
    if (tabs.includes(k) || k?.startsWith('inspect-')) {
      if (k.startsWith('inspect-')) deviceId = k.slice(8);
      tab = tabs.includes(k) ? k : 'experiment';
      if (tab === 'mounting') return changeAction('install');
      render(true);
      return;
    }
    if (tab !== 'mounting') return science.click(k);
    if (['install', 'move', 'retrieve'].includes(k)) return changeAction(k);
    if (['auto', 'assisted', 'manual'].includes(k)) {
      method = k;
      render();
    }
    if (k === 'transfer') begin();
  };
  dialog.onchange = (e) => {
    const o = e.target,
      key = o.id.slice(3),
      v = o.value;
    if (key === 'rate') {
      rate = +v;
      return;
    }
    if (task || opening) return;
    message();
    if (key === 'device') {
      deviceId = v;
      if (tab === 'mounting') changeAction(action);
      else render(true);
      return;
    }
    if (tab !== 'mounting') return science.change(o);
    if (key === 'library') draft = { type: v, source: 'irradiance' };
    if (key === 'source') draft.source = v;
    if (key === 'door') airOwner = v;
    if (o.dataset.draft && o.checkValidity() && Number.isFinite(o.valueAsNumber))
      draft[o.dataset.draft] = o.valueAsNumber;
    if (key === 'deck') {
      const pool = [...view.sites.values()].filter((s) => s.owner + ':' + s.deck === v);
      target = pool.find((s) => !at(s)) || pool[0];
    }
    render(key === 'deck');
  };
  dialog.oninput = (e) => {
    const k = e.target.dataset.trim;
    if (k && task) {
      task.adjust(k, +e.target.value / (k === 'advance' ? 100 : 1));
      updateTask(task, $);
    } else if (!task) science.input(e.target);
  };
  dialog.oncancel = (e) => {
    e.preventDefault();
    close();
  };
  for (const name of ['keydown', 'keyup'])
    dialog.addEventListener(name, (e) => e.stopPropagation());
  function tick(wall) {
    if (!view) return;
    const dt = previous ? Math.max(0, Math.min(0.35, (wall - previous) / 1000)) : 0;
    previous = wall;
    if (task) {
      const status = task.tick(dt * rate, dt);
      if (status) finish(status === 'done', status === 'blocked');
      else if (stageName !== task.data.step) {
        stageName = task.data.step;
        render();
      } else updateTask(task, $);
    } else science.tick(dt);
    view.draw();
  }
  return {
    open,
    close,
    tick,
    get active() {
      return dialog.open;
    },
  };
}
