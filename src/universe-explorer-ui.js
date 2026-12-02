import { getLanguage, onLanguageChange, t } from './i18n.js';
import { AU_LY, LY_KM } from './interstellar-math.js';
import { SATELLITE_BY_ID } from './major-satellites.js';
import { SOLAR_WORLD_ENTITIES } from './solar-world-math.js';
import {
  DESI_TRACERS,
  NEARBY_DISTANCE_COLORS,
  UNIVERSE_CREDITS,
  UNIVERSE_LANDMARKS,
} from './universe-atlas-data.js';

export const SOLAR_EXPLORER_OBJECTS = SOLAR_WORLD_ENTITIES.map(({ id, name, radiusKm }) => ({
  id,
  name,
  radiusLy: radiusKm / LY_KM,
  kind: id === 'Sun' ? 'star' : SATELLITE_BY_ID.has(id) ? 'moon' : 'planet',
}));
const landmarks = [...SOLAR_EXPLORER_OBJECTS, ...UNIVERSE_LANDMARKS];
const defaults = ['Saturn', 'galaxy:mw', 'galaxy:m31', 'galaxy:m87'];
const scaleStops = [
  ['太阳系', 60 * AU_LY],
  ['太阳邻域', 40],
  ['银河系', 150000],
  ['本星系群', 5000000],
  ['近邻星系', 150000000],
  ['大尺度结构', 5e9],
  ['可观测宇宙', 1.05e11],
];
const kinds = {
  star: '恒星',
  planet: '行星',
  moon: '卫星',
  galaxy: '星系',
  survey: '巡天目标',
  asterism: '星官',
};
const objectKind = (object) =>
  t(
    object.formation?.culture === 'western' ? '星座' : object.tracerName || kinds[object.kind] || ''
  );
function stageNote(stage, center) {
  if (stage === '可观测宇宙' || stage === '大尺度结构') return 'DESI 早期巡天抽样 · 20 个观测天区';
  if (stage === '近邻星系') return '2MASS 红移巡天 · 43,134 个星系';
  if (center?.kind === 'galaxy' && center.shape === 'point') return '星系目录位置';
  if (stage === '银河系') return '银河结构示意';
  if (center?.id === 'galaxy:m31' && stage === center.name) return '观测分布 · 三维配色重建';
  if (center?.kind === 'galaxy' && stage === center.name) return '星系形态示意 · 中心取自目录';
  if (center?.kind === 'asterism') return '以已测距成员的平均位置为中心';
  return '';
}
const fold = (value) =>
  String(value)
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\s\u0300-\u036f_:\-·]+/gu, '');

export function searchUniverseLandmarks(query, limit = 8) {
  const key = fold(query);
  if (!key) return defaults.map((id) => landmarks.find((entry) => entry.id === id)).filter(Boolean);
  const hits = [];
  for (const entry of landmarks) {
    let score = Infinity;
    for (const term of [entry.name, t(entry.name), entry.id, ...(entry.aliases || [])]) {
      const value = fold(term);
      if (value === key) score = 0;
      else if (value.startsWith(key)) score = Math.min(score, 1);
      else if (value.includes(key)) score = Math.min(score, 2);
    }
    if (Number.isFinite(score)) hits.push({ score, entry });
  }
  return hits
    .sort((a, b) => a.score - b.score)
    .slice(0, limit)
    .map((hit) => hit.entry);
}

// The ruler measures a length on the focal plane, in CSS pixels.
export function universeScaleBar(lyPerPixel, maxPixels = 96) {
  if (!(lyPerPixel > 0 && Number.isFinite(lyPerPixel) && maxPixels > 0)) return null;
  const span = lyPerPixel * maxPixels;
  const [unit, factor] =
    span >= 1e9
      ? ['十亿光年', 1e9]
      : span >= 1e6
        ? ['百万光年', 1e6]
        : span >= 1e3
          ? ['千光年', 1e3]
          : span >= 0.1
            ? ['光年', 1]
            : span >= AU_LY * 0.01
              ? ['AU', AU_LY]
              : ['km', 1 / LY_KM];
  const spanUnits = span / factor;
  const power = 10 ** Math.floor(Math.log10(spanUnits));
  const value = (spanUnits >= 5 * power ? 5 : spanUnits >= 2 * power ? 2 : 1) * power;
  return { pixels: (value * factor) / lyPerPixel, value, unit };
}

const text = (element, value) => {
  if (element.textContent !== value) element.textContent = value;
};
const show = (element, visible) => {
  if (element.hidden === visible) element.hidden = !visible;
};
function element(tag, className, parent) {
  const node = document.createElement(tag);
  node.className = className;
  parent.append(node);
  return node;
}
function makeButton(parent, key, className = '') {
  const node = element('button', className, parent);
  node.type = 'button';
  node.dataset.uiText = key;
  node.textContent = t(key);
  return node;
}

export function createUniverseExplorerUI({
  host,
  panel,
  canvas,
  atlas,
  getAtlas = () => atlas,
  onSelect,
  onFocus,
  onHome,
  onBack,
  onScale,
  onGalacticView,
  pick,
}) {
  const events = new AbortController();
  const listen = (node, event, callback, options = {}) =>
    node.addEventListener(event, callback, { ...options, signal: events.signal });
  host.classList.add('universe-stage');
  const nav = element('nav', 'universe-nav', host);
  nav.setAttribute('aria-label', t('宇宙导航'));
  const scaleButton = makeButton(nav, '探索尺度', 'universe-scale-toggle');
  scaleButton.disabled = !onScale;
  const scales = element('div', 'universe-scale-menu', nav);
  scales.id = 'universe-scale-menu';
  scales.setAttribute('role', 'group');
  scaleButton.setAttribute('aria-controls', scales.id);
  scaleButton.setAttribute('aria-expanded', 'false');
  scales.hidden = true;
  const searchButton = makeButton(nav, '搜索定位', 'universe-search-toggle');
  const home = makeButton(nav, '回到太阳系');
  const back = makeButton(nav, '上一视角');
  const settings = makeButton(nav, '画面设置');
  const search = element('div', 'universe-search-popover', nav);
  const input = element('input', '', search);
  input.type = 'search';
  input.maxLength = 100;
  input.autocomplete = 'off';
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  const results = element('div', 'universe-results', search);
  results.id = 'universe-search-results';
  results.setAttribute('role', 'listbox');
  input.setAttribute('aria-controls', results.id);
  search.id = 'universe-search-box';
  searchButton.setAttribute('aria-controls', search.id);
  const searchMessage = element('small', 'universe-search-message', search);
  searchMessage.setAttribute('role', 'status');
  const labelsRoot = element('div', 'universe-labels', host);
  labelsRoot.setAttribute('aria-hidden', 'true');
  const hud = element('section', 'universe-hud', host);
  const context = element('div', 'universe-context', hud);
  const stageName = element('strong', 'universe-stage-name', context);
  const centerText = element('span', 'universe-center', context);
  const ruler = element('div', 'universe-ruler', hud);
  const rule = element('span', 'universe-rule', ruler);
  const ruleText = element('span', '', ruler);
  const note = element('small', 'universe-layer-note', hud);
  const nearKey = element('div', 'universe-colour-key', hud);
  element('span', '', nearKey).dataset.uiText = '估算距离';
  element('span', '', nearKey).dataset.uiText = '3300 万光年';
  const ramp = element('span', 'universe-distance-ramp', nearKey);
  ramp.setAttribute('aria-hidden', 'true');
  const minDistance = NEARBY_DISTANCE_COLORS[0][0];
  const maxDistance = NEARBY_DISTANCE_COLORS.at(-1)[0];
  const rampStops = NEARBY_DISTANCE_COLORS.map(
    ([distance, color]) =>
      color + ' ' + ((distance - minDistance) / (maxDistance - minDistance)) * 100 + '%'
  );
  ramp.style.background = 'linear-gradient(90deg,' + rampStops.join(',') + ')';
  element('span', '', nearKey).dataset.uiText = '11.6 亿光年';
  const desiKey = element('div', 'universe-colour-key', hud);
  for (const { name, color } of DESI_TRACERS) {
    const key = element('span', 'universe-tracer', desiKey);
    key.style.setProperty('--tracer-color', color);
    key.dataset.uiText = name;
  }
  const diskViews = element('div', 'universe-disk-views', hud);
  const diskButtons = [];
  for (const [label, side] of [
    ['俯看银盘', 'face'],
    ['侧看银盘', 'edge'],
  ]) {
    const button = makeButton(diskViews, label);
    diskButtons.push(button);
    button.onclick = () => {
      onGalacticView?.(side === 'edge' && state.stage !== '银河系' ? 'sky' : side);
      canvas.focus();
    };
  }
  for (const [stage, distance] of scaleStops) {
    const button = makeButton(scales, stage);
    button.onclick = () => {
      setScaleMenu(false);
      onScale?.(stage, distance);
      canvas.focus();
    };
  }
  const card = element('div', 'universe-target-card', host);
  const selectionInfo = element('div', 'universe-selection-info', card);
  const selection = element('strong', '', selectionInfo);
  const selectionType = element('span', '', selectionInfo);
  const focusButton = makeButton(card, '设为中心', 'universe-focus');
  const clear = makeButton(card, '关闭', 'universe-clear');
  card.hidden = true;
  const farTitle = document.createElement('h3');
  farTitle.className = 'universe-far-title';
  panel.prepend(farTitle);
  const catalog = element('fieldset', 'universe-catalog-controls', panel);
  farTitle.after(catalog);
  element('legend', '', catalog).dataset.uiText = '观测目录';
  function toggle(key, selected) {
    const label = element('label', '', catalog);
    const input = element('input', '', label);
    input.type = 'checkbox';
    input.checked = selected;
    element('span', '', label).dataset.uiText = key;
    return input;
  }
  const allStars = toggle('全部目录恒星', false);
  const background = toggle('背景星系', true);
  const online = toggle('在线补充 Gaia', false);
  const catalogStatus = element('small', '', catalog);
  catalogStatus.setAttribute('role', 'status');
  const more = makeButton(catalog, '加载下一批');
  more.hidden = true;
  more.onclick = () => getAtlas().loadMore();
  const prefsKey = 'starorbit-universe-catalog-v1';
  try {
    const saved = JSON.parse(localStorage.getItem(prefsKey));
    if (saved) {
      allStars.checked = saved.allStars === true;
      background.checked = saved.background !== false;
    }
  } catch {
    /* use session defaults */
  }
  listen(catalog, 'change', () => {
    if (online.checked) allStars.checked = true;
    try {
      localStorage.setItem(
        prefsKey,
        JSON.stringify({ allStars: allStars.checked, background: background.checked })
      );
    } catch {
      /* storage unavailable */
    }
  });
  listen(allStars, 'change', () => {
    if (!allStars.checked) online.checked = false;
  });
  const details = element('details', 'universe-sources', panel);
  const summary = element('summary', '', details);
  summary.dataset.uiText = '宇宙图集来源';
  const layerNotes = [
    '河外背景光点是有实测天区位置的星系。远处星系的距离根据红移估算。',
    '星座与星官连线使用成员星的实测距离。离开太阳系后，从侧面看，同一幅星图可能会被拉长。',
    '行星和卫星使用当前时刻的星历。三维恒星位置由 Hipparcos 或 Gaia DR3 的实测视差估算。',
    '银盘和旋臂呈现银河系的结构模型。星系的空间位置取自目录距离。',
    'M31 与 M33 天区的点源来自 LGGS，也可能包含银河系前景星。大小麦哲伦云显示 OGLE 经典造父变星。各点方向为实测，纵深借助宿主星系估算。',
    '在线 Gaia 查询当前方向周围 1° 内通过视差质量筛选的源。每批最多 1,500 条，可按需继续加载。',
    '仙女座的年轻恒星区和尘带参考紫外与红外观测。颜色和盘厚为示意。',
    '河外点云取自 2MASS 红移巡天和 DESI 早期巡天。空白处可能在观测范围之外。',
    '最外层参考线表示从太阳附近观测的可观测宇宙尺度。',
  ];
  for (const key of layerNotes) element('p', '', details).dataset.uiText = key;
  const sourceLinks = element('p', 'universe-source-links', details);
  for (const [name, url] of [
    [
      'NASA · The True Shape of Orion',
      'https://science.nasa.gov/asset/hubble/the-true-shape-of-orion/',
    ],
    ['LGGS · M31 / M33', 'https://doi.org/10.26093/cds/vizier.51312478'],
    ['OGLE · LMC / SMC', 'https://ogle.astrouw.edu.pl/ogle/ogle4/OCVS/'],
    ['ESA · Gaia DR3', 'https://www.cosmos.esa.int/web/gaia/dr3'],
    ['2MASS Redshift Survey', 'https://heasarc.gsfc.nasa.gov/W3Browse/catalog/twomassrsc.html'],
    ['DESI EDR · EPO Viz', 'https://data.desi.lbl.gov/doc/releases/edr/vac/epoviz/'],
  ]) {
    const link = element('a', '', sourceLinks);
    link.textContent = name;
    link.href = url;
    link.rel = 'noopener noreferrer';
    link.target = '_blank';
  }
  const acknowledgements = element('details', '', details);
  element('summary', '', acknowledgements).dataset.uiText = '数据致谢';
  element('p', '', acknowledgements).textContent = UNIVERSE_CREDITS;
  let state = {},
    rows = [],
    active = -1,
    searchTimer,
    queryVersion = 0,
    atlasInstance = null;
  let drawnAt = -Infinity,
    currentLocale = '',
    currentFormatter,
    lastSelected,
    lastCenter;

  function title(object) {
    if (!object) return '';
    if (object.id?.startsWith('hip:') && atlasInstance) {
      const current = atlasInstance.getObject(object.id);
      if (current) return t(current.name);
    }
    return t(object.name || object.id);
  }
  function setPanelOpen(open) {
    panel.hidden = !open;
    settings.setAttribute('aria-expanded', String(open));
    if (open) {
      setSearchOpen(false);
      setScaleMenu(false);
    }
  }
  function setScaleMenu(open) {
    scales.hidden = !open;
    scaleButton.setAttribute('aria-expanded', String(open));
    if (open) {
      setSearchOpen(false);
      setPanelOpen(false);
      (scales.querySelector('[aria-current]') || scales.firstElementChild)?.focus({
        preventScroll: true,
      });
    }
  }
  function setSearchOpen(open) {
    search.hidden = !open;
    searchButton.setAttribute('aria-expanded', String(open));
    input.setAttribute('aria-expanded', String(open));
    if (open) {
      setScaleMenu(false);
      setPanelOpen(false);
      input.focus();
      input.select();
      scheduleSearch(true);
    } else {
      queryVersion++;
      clearTimeout(searchTimer);
    }
  }
  function choose(object) {
    if (!object) return;
    setSearchOpen(false);
    onSelect?.(object);
    onFocus?.(object);
    canvas.focus({ preventScroll: true });
  }
  function markActive(index) {
    active = index;
    for (let i = 0; i < results.children.length; i++)
      results.children[i].setAttribute('aria-selected', String(i === index));
    const result = results.children[index];
    if (result) {
      input.setAttribute('aria-activedescendant', result.id);
      result.scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  }
  function renderResults(list, status = '') {
    const activeId = rows[active]?.id;
    rows = list;
    results.replaceChildren();
    for (const [i, object] of list.entries()) {
      const row = element('button', 'universe-result', results);
      row.type = 'button';
      row.setAttribute('role', 'option');
      row.tabIndex = -1;
      row.id = 'universe-result-' + i;
      element('span', '', row).textContent = title(object);
      const detail = objectKind(object);
      element('small', '', row).textContent =
        object.id.startsWith('hip:') && !title(object).startsWith('HIP ')
          ? 'HIP ' + object.id.slice(4)
          : detail;
      row.onmousedown = (event) => event.preventDefault();
      row.onclick = () => choose(object);
    }
    const restored = list.findIndex((entry) => entry.id === activeId);
    markActive(restored >= 0 ? restored : list.length ? 0 : -1);
    text(searchMessage, status ? t(status) : '');
    show(searchMessage, Boolean(status));
  }
  async function searchCatalog(version, query, local) {
    try {
      const instance = await getAtlas();
      if (version !== queryVersion) return;
      atlasInstance = instance;
      await instance.loadStars(query);
      if (version !== queryVersion) return;
      const knownIds = new Set(local.map((entry) => entry.id));
      const matches = instance.search(query, 12).filter((entry) => !knownIds.has(entry.id));
      const combined = [...local, ...matches].slice(0, 8);
      renderResults(combined, combined.length ? '' : '没有匹配的三维天体');
    } catch {
      if (version === queryVersion) renderResults(local, '恒星目录暂不可用，可重新搜索');
    }
  }
  function scheduleSearch(immediate = false) {
    const version = ++queryVersion;
    clearTimeout(searchTimer);
    const query = input.value.trim();
    const local = searchUniverseLandmarks(query);
    if (
      !query ||
      local.some((entry) =>
        [entry.id, entry.name, t(entry.name), ...(entry.aliases || [])].some(
          (term) => fold(term) === fold(query)
        )
      )
    ) {
      renderResults(local);
      return;
    }
    renderResults(local, local.length ? '' : '正在查找天体…');
    searchTimer = setTimeout(() => searchCatalog(version, query, local), immediate ? 0 : 140);
  }
  searchButton.onclick = () => setSearchOpen(search.hidden);
  scaleButton.onclick = () => setScaleMenu(scales.hidden);
  settings.onclick = () => setPanelOpen(panel.hidden);
  home.onclick = () => {
    setSearchOpen(false);
    setScaleMenu(false);
    onHome?.();
  };
  back.onclick = () => {
    setSearchOpen(false);
    setScaleMenu(false);
    onBack?.();
  };
  focusButton.onclick = () => {
    if (state.selected) choose(state.selected);
  };
  clear.onclick = () => {
    onSelect?.(null);
    canvas.focus();
  };
  listen(input, 'input', () => scheduleSearch());
  listen(input, 'keydown', (event) => {
    event.stopPropagation();
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      setSearchOpen(false);
      searchButton.focus();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(rows[active]);
    } else if (rows.length && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      markActive((active + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length);
    }
  });
  listen(nav, 'focusout', (event) => {
    if (!nav.contains(event.relatedTarget)) {
      setSearchOpen(false);
      setScaleMenu(false);
    }
  });
  listen(scales, 'keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setScaleMenu(false);
      scaleButton.focus();
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const buttons = Array.from(scales.children);
      const i = buttons.indexOf(event.target);
      const next =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? buttons.length - 1
            : (i + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next].focus();
    }
  });
  listen(
    host.ownerDocument,
    'pointerdown',
    (event) => {
      if (!nav.contains(event.target)) {
        setSearchOpen(false);
        setScaleMenu(false);
      }
    },
    { capture: true }
  );
  // OrbitControls may take pointer capture. A drag or a two-finger gesture is
  // never a hit, even if its final pointer lands on a selectable marker.
  let press = null,
    previousTap = null;
  const pointers = new Set();
  listen(
    canvas,
    'pointerdown',
    (event) => {
      pointers.add(event.pointerId);
      if (pointers.size > 1 || !event.isPrimary || event.button !== 0) {
        press = previousTap = null;
      } else {
        press = { id: event.pointerId, x: event.clientX, y: event.clientY };
      }
    },
    { capture: true }
  );
  listen(canvas, 'pointermove', (event) => {
    if (
      press?.id === event.pointerId &&
      Math.hypot(event.clientX - press.x, event.clientY - press.y) > 6
    )
      press = previousTap = null;
  });
  const cancelPointer = (event) => {
    pointers.delete(event.pointerId);
    if (press?.id === event.pointerId) press = null;
  };
  listen(canvas, 'pointercancel', cancelPointer);
  listen(canvas, 'lostpointercapture', cancelPointer);
  listen(
    canvas,
    'pointerup',
    (event) => {
      const tap =
        press?.id === event.pointerId &&
        Math.hypot(event.clientX - press.x, event.clientY - press.y) <= 6;
      cancelPointer(event);
      if (!tap) return;
      const object = pick?.(event.clientX, event.clientY);
      onSelect?.(object || null);
      const now = performance.now();
      if (
        object &&
        previousTap?.id === object.id &&
        now - previousTap.time < 380 &&
        Math.hypot(event.clientX - previousTap.x, event.clientY - previousTap.y) <= 18
      ) {
        onFocus?.(object);
        previousTap = null;
      } else {
        previousTap = object
          ? { id: object.id, time: now, x: event.clientX, y: event.clientY }
          : null;
      }
    },
    { capture: true }
  );
  const labelNodes = [];
  const labelMeasure = document.createElement('canvas').getContext('2d');
  const labelWidths = new Map();
  function paintLabels(labels, force) {
    if (!labels && !labelNodes.length) return;
    const now = performance.now();
    if (!force && now - drawnAt < 65 && labels) return;
    drawnAt = now;
    const boxes = [],
      selectedId = state.selected?.id,
      centerId = state.center?.id;
    const width = host.clientWidth,
      height = host.clientHeight;
    const density = state.labelDensity ?? 0.95;
    const budget = Math.min(
      160,
      Math.max(3, Math.round((width * height * (0.08 + density ** 2)) / 10500))
    );
    const items = typeof labels === 'function' ? labels() : labels || [];
    if (items.length) {
      const bounds = host.getBoundingClientRect();
      for (const control of [nav, panel, hud, card, scales, search]) {
        if (control.hidden) continue;
        const r = control.getBoundingClientRect();
        if (r.width && r.height)
          boxes.push({
            left: r.left - bounds.left - 4,
            right: r.right - bounds.left + 4,
            top: r.top - bounds.top - 3,
            bottom: r.bottom - bounds.top + 3,
          });
      }
    }
    const priority = (entry) =>
      entry.object.id === selectedId ? 0 : entry.object.id === centerId ? 1 : 2;
    const ordered = items.slice().sort((a, b) => priority(a) - priority(b));
    let count = 0;
    for (const { object, x, y } of ordered) {
      if (x < 0 || y < 12 || x > width - 5 || y > height - 8) continue;
      // The nearby scale card already names this galaxy. Leave its nucleus
      // unobstructed, while keeping the Sun and companion labels in the image.
      if (
        object.id === centerId &&
        object.kind === 'galaxy' &&
        state.stage === object.name &&
        object.radiusLy / state.lyPerPixel > 36
      )
        continue;
      const name = object.kind === 'star' ? t(object.name) : title(object);
      const style =
        object.id === selectedId
          ? 'selected'
          : object.id === centerId
            ? 'center'
            : object.kind === 'asterism'
              ? 'formation'
              : '';
      const widthKey = style + '/' + name;
      if (!labelWidths.has(widthKey)) {
        if (labelWidths.size >= 2048) labelWidths.clear();
        labelMeasure.font = (style ? '650 ' : '') + '12px system-ui';
        labelWidths.set(widthKey, Math.ceil(labelMeasure.measureText(name).width) + 1);
      }
      const estimatedWidth = labelWidths.get(widthKey);
      const left = [x + 9, x - 9 - estimatedWidth].find(
        (start) =>
          start >= 4 &&
          start + estimatedWidth <= width - 4 &&
          !boxes.some(
            (r) =>
              y - 8 < r.bottom &&
              y + 8 > r.top &&
              start < r.right &&
              start + estimatedWidth > r.left
          )
      );
      if (left === undefined) continue;
      boxes.push({ left: left - 4, right: left + estimatedWidth + 4, top: y - 10, bottom: y + 10 });
      const node = labelNodes[count] || (labelNodes[count] = element('span', '', labelsRoot));
      text(node, name);
      node.hidden = false;
      node.className = style;
      node.style.left = Math.round(left) + 'px';
      node.style.top = Math.round(y) + 'px';
      node.toggleAttribute('data-solar-pin', object.id === 'Sun');
      if (object.id === 'Sun') node.style.setProperty('--pin-x', Math.round(x - left) + 'px');
      if (++count >= budget) break;
    }
    for (let i = count; i < labelNodes.length; i++) labelNodes[i].hidden = true;
  }
  function showCatalogStatus(stats) {
    const message = !stats
      ? ''
      : stats.offlineState === 'error'
        ? t('离线星表载入失败')
        : online.checked
          ? t(
              {
                loading: '正在查询 Gaia…',
                error: 'Gaia 暂时不可用，仍可浏览离线星表',
                outside: '在线补充适用于银河系内',
                ready: '本天区已载入 {count} 颗 Gaia 恒星',
              }[stats.onlineState] || '正在查询 Gaia…',
              { count: stats.onlineCount.toLocaleString(getLanguage()) }
            )
          : stats.offlineCount && allStars.checked
            ? t('离线 Gaia 星表 · {count} 颗', {
                count: stats.offlineCount.toLocaleString(getLanguage()),
              })
            : '';
    text(catalogStatus, message);
    show(catalogStatus, Boolean(message));
    show(more, Boolean(online.checked && stats && stats.onlineCanLoadMore));
  }
  let statusAt = -Infinity;
  function update(next, force = false) {
    state = next;
    if (!panel.hidden && (force || performance.now() - statusAt > 350)) {
      showCatalogStatus(next.catalogStatus?.());
      statusAt = performance.now();
    }
    const { center, selected, stage = '太阳系', canBack, lyPerPixel, labels } = state;
    const far = state.atlasActive ?? stage !== '太阳系';
    if (host.classList.contains('universe-far') !== far) host.classList.toggle('universe-far', far);
    const externalDisk =
      center?.kind === 'galaxy' &&
      center.id !== 'galaxy:mw' &&
      (center.shape === 'spiral' || center.shape === 'barred') &&
      stage === center.name;
    show(diskViews, Boolean(onGalacticView && (stage === '银河系' || externalDisk)));
    const diskKeys = externalDisk ? ['俯看星系盘', '从太阳系方向看'] : ['俯看银盘', '侧看银盘'];
    for (let i = 0; i < diskButtons.length; i++) {
      if (force || diskButtons[i].dataset.uiText !== diskKeys[i]) {
        diskButtons[i].dataset.uiText = diskKeys[i];
        text(diskButtons[i], t(diskKeys[i]));
      }
    }
    if (back.disabled !== !canBack) back.disabled = !canBack;
    text(stageName, t(stage));
    if (force || scales.dataset.stage !== stage) {
      scales.dataset.stage = stage;
      for (const button of scales.children) {
        if (button.dataset.uiText === stage) button.setAttribute('aria-current', 'location');
        else button.removeAttribute('aria-current');
      }
    }
    const centerName = title(center);
    text(
      centerText,
      center && centerName !== t(stage) ? t('中心 · {target}', { target: centerName }) : ''
    );
    const noteKey = stageNote(stage, center);
    text(note, noteKey ? t(noteKey) : '');
    show(note, Boolean(noteKey));
    show(nearKey, stage === '近邻星系');
    show(desiKey, stage === '大尺度结构' || stage === '可观测宇宙');
    const scale = universeScaleBar(lyPerPixel);
    show(ruler, Boolean(scale));
    if (scale) {
      if (currentLocale !== getLanguage()) {
        currentLocale = getLanguage();
        currentFormatter = new Intl.NumberFormat(currentLocale, { maximumSignificantDigits: 3 });
      }
      const pixels = Math.round(scale.pixels) + 'px';
      if (rule.style.width !== pixels) rule.style.width = pixels;
      text(ruleText, currentFormatter.format(scale.value) + ' ' + t(scale.unit));
    }
    const centered = Boolean(selected && selected.id === center?.id);
    show(card, Boolean(selected && (!centered || selected.sourceNote)));
    show(focusButton, !centered);
    if (!card.hidden && (force || selected.id !== lastSelected || center?.id !== lastCenter)) {
      card.classList.toggle('has-source-note', Boolean(selected.sourceNote));
      text(selection, title(selected));
      const type = objectKind(selected);
      const ly =
        selected.kind !== 'asterism' && selected.position ? Math.hypot(...selected.position) : 0;
      const unit = ly >= 1e9 ? '十亿光年' : ly >= 1e6 ? '百万光年' : ly >= 1e3 ? '千光年' : '光年';
      const factor = ly >= 1e9 ? 1e9 : ly >= 1e6 ? 1e6 : ly >= 1e3 ? 1e3 : 1;
      const length =
        ly > 0
          ? (ly / factor).toLocaleString(getLanguage(), { maximumSignificantDigits: 3 }) +
            ' ' +
            t(unit)
          : '';
      const distanceLabel = selected.id.startsWith('survey:DESI:')
        ? '共动距离 {distance}'
        : selected.id.startsWith('survey:2MRS:')
          ? '估算距离 {distance}'
          : '距太阳 {distance}';
      const detail = length ? type + ' · ' + t(distanceLabel, { distance: length }) : type;
      text(
        selectionType,
        [detail, selected.source, selected.sourceNote && t(selected.sourceNote)]
          .filter(Boolean)
          .join(' · ')
      );
    }
    paintLabels(labels, force || selected?.id !== lastSelected || center?.id !== lastCenter);
    lastSelected = selected?.id;
    lastCenter = center?.id;
  }
  function translate() {
    for (const root of [nav, hud, card, details, catalog])
      for (const node of root.querySelectorAll('[data-ui-text]'))
        text(node, t(node.dataset.uiText));
    nav.setAttribute('aria-label', t('宇宙导航'));
    farTitle.textContent = t('宇宙图层');
    input.setAttribute('aria-label', t('搜索天体名称或编号'));
    input.placeholder = t('土星、天狼星、M31、HIP…');
    scaleButton.title = t('切换观察尺度');
    scales.setAttribute('aria-label', t('探索尺度'));
    ruler.title = t('中心平面上的距离');
    if (!search.hidden) scheduleSearch(true);
    update(state, true);
  }
  setSearchOpen(false);
  setPanelOpen(false);
  translate();
  const toolbarSize = new ResizeObserver(() => {
    host.style.setProperty('--universe-toolbar-height', nav.offsetHeight + 'px');
  });
  toolbarSize.observe(nav);
  const untranslate = onLanguageChange(translate);
  return {
    update,
    setPanelOpen,
    get allStars() {
      return allStars.checked;
    },
    get onlineStars() {
      return online.checked;
    },
    get backgroundGalaxies() {
      return background.checked;
    },
    dispose() {
      untranslate();
      toolbarSize.disconnect();
      host.style.removeProperty('--universe-toolbar-height');
      events.abort();
      queryVersion++;
      clearTimeout(searchTimer);
      for (const node of [nav, hud, card, labelsRoot, details, catalog, farTitle]) node.remove();
      host.classList.remove('universe-stage', 'universe-far');
    },
  };
}
