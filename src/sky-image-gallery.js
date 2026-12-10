import { t, getLanguage, onLanguageChange } from './i18n.js';
import { deepSkyTypeName } from './deep-sky-catalog.js';
import { artworkNotes } from './sky-artwork-notes.js';
import { describeSurveyImage } from './sky-object-reading.js';
import { bindSkyReading, readingTargetId } from './sky-reading-view.js';
import { lazyData } from './lazy-data.js';
import {
  createSkyImageIndex,
  galleryCoordinates,
  galleryEntry,
  panstarrsCovers,
} from './sky-image-index.js';
import { loadGalleryThumbnail } from './sky-image-thumbnail.js';

const filters = [
  ['featured', '精选'],
  ['reference', '天体资料'],
  ['all', '全部影像'],
  ['recent', '韦伯图集'],
  ['hubble', '哈勃图集'],
  ['roman', '罗曼图集'],
  ['dss', 'DSS 光学'],
  ['panstarrs', 'Pan-STARRS 光学'],
];
const pageSize = 18;
const referenceData = lazyData(async () => {
  const module = await import('./sky-reference-library.js');
  return { ...module, directory: await module.loadReferenceLibrary() };
});
const sourceLabel = (source) => t(filters.find(([id]) => id === source)?.[1] || '');
const make = (tag, cls, text) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text) el.textContent = text;
  return el;
};
const button = (label, click, cls) => {
  const el = make('button', cls, label);
  el.type = 'button';
  el.addEventListener('click', click);
  return el;
};
const keyOf = (entry) => entry.source + ':' + entry.id;
const bandNames = {
  Optical: '可见光',
  Infrared: '红外',
  Ultraviolet: '紫外',
  'X-ray': 'X 射线',
  Radio: '射电',
  Millimeter: '毫米波',
};
const bandLabel = (value) => (bandNames[value] ? t(bandNames[value]) : value);

// Every thumbnail job belongs to a visible card in the open dialog. Network and
// decoded image lifetimes are independent of the simulation's HD tile manager.
function visibleThumbnails(root, load, failed) {
  const memory = new Map(),
    slots = new Map(),
    urls = new Set();
  let active = 0;
  const draw = (img, blob) => {
    const url = URL.createObjectURL(blob);
    urls.add(url);
    img.src = url;
    img.hidden = false;
  };
  function pump() {
    if (active >= 2) return;
    for (const [img, slot] of slots) {
      if (!slot.queued || !slot.visible) continue;
      slot.queued = false;
      const controller = new AbortController();
      slot.controller = controller;
      active++;
      load(slot.entry, controller.signal, slot.detail)
        .then((blob) => {
          if (controller.signal.aborted || slots.get(img) !== slot) return;
          if (!slot.detail) {
            memory.set(slot.key, blob);
            if (memory.size > 40) memory.delete(memory.keys().next().value);
          }
          draw(img, blob);
          observer.unobserve(slot.target);
        })
        .catch(() => {
          if (!controller.signal.aborted && slots.get(img) === slot) failed();
        })
        .finally(() => {
          active--;
          if (slot.controller === controller) slot.controller = null;
          pump();
        });
      if (active >= 2) break;
    }
  }
  const observer = new IntersectionObserver(
    (entries) => {
      for (const item of entries) {
        const img = item.target.firstElementChild,
          slot = slots.get(img);
        if (!slot) continue;
        slot.visible = item.isIntersecting;
        clearTimeout(slot.timer);
        if (!slot.visible) {
          slot.queued = false;
          slot.controller?.abort();
          continue;
        }
        const cached = memory.get(slot.key);
        if (cached) {
          draw(img, cached);
          observer.unobserve(item.target);
        } else {
          slot.timer = setTimeout(() => {
            slot.queued = true;
            pump();
          }, 90);
        }
      }
    },
    { root }
  );
  return {
    add(entry, detail = false) {
      const frame = make('div', 'sig-thumb'),
        img = make('img');
      img.alt = '';
      img.hidden = true;
      frame.append(img);
      slots.set(img, {
        entry,
        detail: detail && !!entry.work?.previewUrl,
        key: keyOf(entry) + (detail && entry.work?.previewUrl ? ':detail' : ''),
        target: frame,
        visible: false,
        queued: false,
        controller: null,
        timer: null,
      });
      observer.observe(frame);
      return frame;
    },
    get(entry) {
      return memory.get(keyOf(entry));
    },
    clear() {
      observer.disconnect();
      for (const slot of slots.values()) {
        clearTimeout(slot.timer);
        slot.queued = false;
        slot.controller?.abort();
      }
      slots.clear();
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    },
  };
}

export function mountSkyImageGallery({
  providers = [],
  works = [],
  onLocate,
  onSave,
  canLocate,
  canSave,
  getSavedPreview,
  loadWorks,
}) {
  // providers / works 可为数组或返回当前数组的函数（哈勃档案按需加载后会更换数组）。
  const providerList = () => (typeof providers === 'function' ? providers() : providers);
  const workList = () => (typeof works === 'function' ? works() : works);
  let searchIndex,
    indexedWorks,
    context = 'main',
    source = 'featured',
    query = '',
    page = 0,
    savedScroll = 0,
    selected = null,
    trail = [],
    selectedSource = 'dss',
    opener = null,
    lastCardId = null,
    failed = false;
  let references,
    referenceId = null,
    referenceCategory = 'all',
    constellationFilter = 'all',
    referenceHistory = [],
    referenceOrigin = null,
    generation = 0,
    requestedWorks = false,
    refreshRelated = null;
  const dialog = make('dialog', 'sky-image-gallery');
  dialog.id = 'skyImageGallery';
  dialog.setAttribute('aria-labelledby', 'skyGalleryTitle');
  const header = make('div', 'sig-head'),
    title = make('h2'),
    closeButton = button('', () => dialog.close(), 'sig-close');
  title.id = 'skyGalleryTitle';
  header.append(title, closeButton);
  const tool = make('div', 'sig-tools'),
    search = make('input'),
    filter = make('select');
  search.type = 'search';
  search.autocomplete = 'off';
  search.id = 'skyGallerySearch';
  filter.id = 'skyGalleryFilter';
  const category = make('select');
  category.id = 'skyReferenceCategory';
  tool.append(search, filter, category);
  const constellationTools = make('div', 'sig-constellation-tools'),
    constellationLabel = make('label'),
    constellationSelect = make('select'),
    constellationNote = make('p', 'sig-meta');
  constellationSelect.id = 'skyConstellationFilter';
  constellationLabel.htmlFor = constellationSelect.id;
  constellationNote.id = 'skyConstellationNote';
  constellationSelect.setAttribute('aria-describedby', constellationNote.id);
  constellationTools.append(constellationLabel, constellationSelect, constellationNote);
  tool.append(constellationTools);
  const scroller = make('div', 'sig-scroll'),
    feedback = make('p', 'sig-feedback');
  feedback.setAttribute('role', 'status');
  dialog.append(header, tool, feedback, scroller);
  document.body.append(dialog);
  function updateStatus() {
    const offline = navigator.onLine === false;
    feedback.textContent =
      source === 'reference' || referenceId
        ? ''
        : offline
          ? t('当前离线，可搜索目录和查看已保存的影像。')
          : failed
            ? t('部分预览暂未载入，仍可搜索和定位。')
            : '';
    feedback.hidden = !feedback.textContent;
  }
  const images = visibleThumbnails(
    scroller,
    async (entry, signal, detail) => {
      if (detail && navigator.onLine !== false) {
        try {
          return await loadGalleryThumbnail(entry, providerList(), signal, true);
        } catch {
          signal.throwIfAborted();
        }
      }
      const cardImage = detail && images.get(entry);
      if (cardImage) return cardImage;
      let saved;
      try {
        saved = await getSavedPreview?.(entry);
      } catch {
        /* A blocked local store still permits online previews. */
      }
      signal.throwIfAborted();
      return saved || loadGalleryThumbnail(entry, providerList(), signal);
    },
    () => {
      failed = true;
      updateStatus();
    }
  );
  function setLabels() {
    title.textContent = t('浏览星空影像与资料');
    closeButton.textContent = t('关闭');
    search.placeholder = t(
      source === 'reference' ? '搜索名称、别名或星表编号' : '搜索天体、编号或作品'
    );
    search.setAttribute('aria-label', search.placeholder);
    filter.setAttribute('aria-label', t('浏览类别'));
    filter.replaceChildren(
      ...filters.map(([value, label]) => {
        const option = make('option', null, t(label));
        option.value = value;
        return option;
      })
    );
    filter.value = source;
    category.hidden = source !== 'reference' || !references;
    category.setAttribute('aria-label', t('资料类别'));
    if (!category.hidden) {
      category.replaceChildren(
        ...Object.entries(references.referenceCategories).map(
          ([id, label]) => new Option(t(label), id)
        )
      );
      category.value = referenceCategory;
    }
    constellationTools.hidden = category.hidden || referenceCategory !== 'constellation';
    if (!constellationTools.hidden) {
      constellationLabel.textContent = t('星座分类');
      constellationSelect.replaceChildren(new Option(t('全部星座'), 'all'));
      for (const { label, options } of references.constellationFilters) {
        const group = make('optgroup');
        group.label = t(label);
        for (const option of options) {
          const name = t(option.label);
          const n = references.directory.search('', 'constellation', option.id).length;
          group.append(
            new Option(
              label === '按黄道查看' ? name : t('{name}（{count}）', { name, count: n }),
              option.id
            )
          );
        }
        constellationSelect.append(group);
      }
      constellationSelect.value = constellationFilter;
      constellationNote.textContent = t(references.constellationNotes[constellationFilter]);
    }
    search.value = query;
  }
  function caption(entry) {
    if (entry.work)
      return [
        entry.source === 'roman'
          ? 'NASA/Roman'
          : entry.source === 'hubble'
            ? 'ESA/Hubble'
            : 'ESA/Webb',
        entry.work.bands?.split(' / ').map(bandLabel).join(' / '),
      ]
        .filter((s, i, a) => s && a.indexOf(s) === i)
        .join(' · ');
    const type = deepSkyTypeName(entry.object.type, getLanguage());
    return [entry.title.includes(entry.id) ? '' : entry.id, type, sourceLabel(entry.source)]
      .filter(Boolean)
      .join(' · ');
  }
  function clearContent() {
    generation++;
    refreshRelated = null;
    scroller.querySelector('video')?.pause();
    images.clear();
    scroller.removeAttribute('aria-busy');
    scroller.replaceChildren();
    failed = false;
    updateStatus();
  }
  function updateImageIndex() {
    if (indexedWorks === workList()) return;
    indexedWorks = workList();
    searchIndex = createSkyImageIndex(indexedWorks);
  }
  function showDetails(row, restore) {
    updateImageIndex();
    selected = row;
    referenceId = null;
    const language = getLanguage();
    const entry = galleryEntry(row, selectedSource, language);
    clearContent();
    tool.hidden = true;
    const back = button(
      trail.length ? t(trail.at(-1).row.work ? '返回作品' : '返回天体') : t('返回影像目录'),
      () => {
        const previous = trail.pop();
        if (previous) {
          selectedSource = previous.source;
          showDetails(previous.row, previous);
          return;
        }
        selected = null;
        renderList();
        Array.from(scroller.querySelectorAll('[data-entry]'))
          .find((el) => el.dataset.entry === lastCardId)
          ?.focus({ preventScroll: true });
      },
      'sig-back'
    );
    function relatedButton(item, label) {
      const next = galleryEntry(item, 'dss', language);
      const id = keyOf(next);
      const link = button(label, () => {
        const earlier = trail.findIndex(
          (frame) => (frame.row.work || frame.row.object) === (item.work || item.object)
        );
        if (earlier >= 0) {
          const [previous] = trail.splice(earlier);
          selectedSource = previous.source;
          showDetails(item, previous);
          return;
        }
        trail.push({ row, source: selectedSource, scroll: scroller.scrollTop, focus: id });
        selectedSource = next.source;
        showDetails(item);
      });
      link.dataset.related = id;
      return link;
    }
    const detail = make('article', 'sig-detail');
    const picture = entry.work?.videoUrl ? null : images.add(entry, true);
    if (picture) picture.querySelector('img').alt = entry.title;
    let visual = picture;
    if (entry.work?.videoUrl) {
      visual = make('video');
      visual.controls = true;
      visual.playsInline = true;
      visual.preload = 'none';
      visual.style.width = '100%';
      visual.poster = entry.work.thumbnailUrl;
      visual.src = entry.work.videoUrl;
      visual.setAttribute('aria-label', entry.title);
    } else if (entry.work?.previewUrl) {
      const toggle = button(
        '',
        () => {
          const expanded = detail.classList.toggle('sig-expanded');
          toggle.setAttribute('aria-expanded', String(expanded));
          toggle.title = toggle.ariaLabel = t(expanded ? '收起预览' : '放大预览');
          if (!expanded) toggle.scrollIntoView({ block: 'nearest' });
        },
        'sig-expand'
      );
      toggle.setAttribute('aria-expanded', 'false');
      toggle.title = toggle.ariaLabel = t('放大预览');
      toggle.append(picture);
      visual = toggle;
    }
    const text = make('div', 'sig-info'),
      name = make('h3', null, entry.title);
    const provider = providerList().find(
      (p) =>
        p.id ===
        (entry.source === 'panstarrs'
          ? 'panstarrs'
          : entry.source === 'dss'
            ? 'dss-color'
            : entry.providerId)
    );
    text.append(name, make('p', 'sig-meta', caption(entry)));
    const subjects = row.subjects || [];
    const object = entry.object || row.primarySubject?.object;
    const narrative = entry.work
      ? artworkNotes(entry.work, language)
      : describeSurveyImage(entry.object, entry.source, language);
    function passage(label, content) {
      const section = make('section', 'sig-passage');
      section.append(make('h4', null, t(label)), make('p', null, content));
      return section;
    }
    text.append(passage('这幅影像', entry.work ? narrative.image : narrative.look));
    if (entry.object && panstarrsCovers(entry.object)) {
      const selector = make('select');
      selector.setAttribute('aria-label', t('星空影像'));
      for (const id of ['dss', 'panstarrs']) {
        const option = make('option', null, sourceLabel(id));
        option.value = id;
        selector.append(option);
      }
      selector.value = selectedSource;
      selector.onchange = () => {
        selectedSource = selector.value;
        showDetails(row);
        textFocus();
      };
      text.append(selector);
    }
    const actions = make('div', 'sig-actions'),
      status = make('p', 'sig-meta');
    status.setAttribute('role', 'status');
    const aimable = entry.kind === 'object' || !!entry.providerId;
    if (aimable) {
      const addPointing = (view, primary) => {
        const available = !!onLocate && canLocate?.(entry, view) !== false;
        if (!available && !primary) return;
        const aim = button(
          view === 'ground'
            ? t('地面望远镜定位')
            : view === 'xuntian'
              ? t('巡天取景')
              : t('主画面定位'),
          async () => {
            const ok = await onLocate(entry, view);
            if (ok !== false) dialog.close();
            else
              status.textContent = t(
                view === 'ground' ? '目标在当地地平线下。' : '当前视角暂时无法定位。'
              );
          },
          primary ? 'sig-primary' : undefined
        );
        aim.disabled = !available;
        if (!available)
          status.textContent =
            view === 'ground'
              ? t('目标在当地地平线下。')
              : view === 'xuntian'
                ? t('巡天取景需切换至中国空间站。')
                : t('当前视角暂时无法定位。');
        actions.append(aim);
      };
      addPointing(context, true);
      if (context !== 'ground') addPointing(context === 'xuntian' ? 'main' : 'xuntian', false);
      if (provider?.tileUrls?.[0]?.startsWith('data:')) {
        actions.append(make('span', 'sig-meta', t('内置离线')));
      } else if (canSave?.(entry) !== false && onSave) {
        const save = button(t(entry.work ? '下载这幅影像' : '下载此天区'), async () => {
          const result = await onSave(entry, context, images.get(entry));
          if (typeof result === 'string') status.textContent = result;
        });
        actions.append(save);
      } else if (provider?.tiles && entry.providerId === 'jwst-carina-2022') {
        actions.append(make('span', 'sig-meta', t('内置离线')));
      }
    } else if (!entry.work?.videoUrl) status.textContent = t('此作品提供图像预览。');
    text.append(actions, status);
    const locations = make('dl', 'sig-positions');
    function addPosition(label, value) {
      if (!value) return;
      const field = make('dd');
      for (const component of value.split('　')) field.append(make('span', null, component));
      locations.append(make('dt', null, label), field);
    }
    const coordinates = (ra, dec) => galleryCoordinates(ra, dec, t('赤经'), t('赤纬'));
    if (entry.work) addPosition(t('影像中心（J2000）'), coordinates(entry.raDeg, entry.decDeg));
    if (object) {
      const label = entry.work
        ? t('天体位置（{name}）', { name: object.id })
        : t('天体位置（J2000）');
      addPosition(entry.work ? label + ' · J2000' : label, coordinates(object.ra, object.dec));
    }
    if (provider?.source === 'roman')
      addPosition(t('内置画幅'), provider.plate.width + ' × ' + provider.plate.height + ' px');
    if (entry.work?.fieldSizeArcmin) {
      const fmt = new Intl.NumberFormat(language, { maximumFractionDigits: 2 });
      addPosition(
        t('影像视场'),
        entry.work.fieldSizeArcmin.map((v) => fmt.format(v) + '′').join(' × ')
      );
    }
    const figure = make('div', 'sig-figure');
    figure.append(visual);
    if (locations.childElementCount) figure.append(locations);
    detail.append(figure, text);
    const reading = make('div', 'sig-reading');
    const about = make('section', 'sig-passage');
    about.append(make('h4', null, t('关于天体')));
    if (object) {
      const id = readingTargetId('deep-sky:' + object.id.toLowerCase());
      const link = button(
        t('阅读{name}的资料', { name: galleryEntry({ object }, 'dss', language).title }),
        () => {
          referenceOrigin = {
            row,
            scroll: scroller.scrollTop,
            focus: id,
            relatedOpen: scroller.querySelector('.sig-related')?.open,
          };
          openReference(id);
        },
        'sig-subject-link'
      );
      link.dataset.referenceLink = id;
      about.append(link);
    } else if (narrative.subject) about.append(make('p', null, narrative.subject));
    for (const subject of subjects) {
      const target = galleryEntry(subject, 'dss', language);
      const link = relatedButton(subject, target.title);
      link.className = 'sig-subject-link';
      about.append(link);
    }
    if (about.childElementCount > 1) reading.append(about);
    reading.append(passage('如何拍摄', narrative.method));
    detail.append(reading);

    const provenance = make('div', 'sig-provenance');
    if (entry.work) {
      const metadata = [
        entry.id,
        entry.work.released && t('发布于 {date}', { date: entry.work.released }),
        ...(entry.work.instruments || []),
      ].filter(Boolean);
      provenance.append(make('p', 'sig-meta', metadata.join(' · ')));
    }
    if (entry.work?.filters?.length) {
      const filters = make('details', 'sig-filters');
      filters.append(make('summary', null, t('仪器与滤镜')));
      for (const filter of entry.work.filters)
        filters.append(make('p', 'sig-meta', filter.filter(Boolean).map(bandLabel).join(' · ')));
      provenance.append(filters);
    }
    const credit = entry.work?.credit || provider?.credit;
    if (credit) provenance.append(make('p', 'sig-credit', credit));
    const href = entry.work?.sourceUrl || provider?.sourceUrl;
    if (href) {
      const link = make('a', null, t('影像来源'));
      link.href = href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      provenance.append(link);
    }
    if (entry.work?.zoomUrl) {
      const link = make('a', null, t('浏览官方全分辨率影像'));
      link.href = entry.work.zoomUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      provenance.append(' · ', link);
    }
    if (entry.object) {
      const group = make('details', 'sig-related'),
        summary = make('summary');
      const displayed = new Set();
      group.append(summary);
      refreshRelated = () => {
        const linked = searchIndex.related(entry.object);
        if (!linked.length) return;
        summary.textContent = t('相关作品（{count}）', { count: linked.length });
        if (!group.parentNode) reading.append(group);
        if (!group.open) return;
        for (const item of linked) {
          const work = galleryEntry(item, null, language);
          const key = keyOf(work);
          if (displayed.has(key)) continue;
          displayed.add(key);
          group.append(relatedButton(item, sourceLabel(work.source) + ' · ' + work.title));
        }
      };
      group.addEventListener('toggle', refreshRelated);
      group.open =
        restore?.relatedOpen ?? (!!restore?.focus && !restore.focus.startsWith('deep-sky:'));
      refreshRelated();
    }
    detail.append(provenance);
    scroller.append(back, detail);
    scroller.scrollTop = restore?.scroll || 0;
    const focus =
      restore &&
      [...detail.querySelectorAll('[data-related], [data-reference-link]')].find(
        (el) => (el.dataset.related || el.dataset.referenceLink) === restore.focus
      );
    (focus || back).focus({ preventScroll: true });
  }
  function textFocus() {
    scroller.querySelector('.sig-info select')?.focus({ preventScroll: true });
  }
  function withReferences(render) {
    if (references) return render();
    const current = generation;
    scroller.append(make('p', 'sig-meta', t('正在读取资料目录…')));
    scroller.setAttribute('aria-busy', 'true');
    referenceData
      .load()
      .then((result) => {
        if (current !== generation || !dialog.open) return;
        references = result;
        setLabels();
        render();
      })
      .catch(() => {
        if (current === generation && dialog.open) {
          scroller.removeAttribute('aria-busy');
          scroller.replaceChildren(
            button(t('重新读取资料目录'), () =>
              referenceId ? openReference(referenceId) : renderList()
            )
          );
        }
      });
  }
  function referenceMeta(id, target, list = false) {
    const key = references.referenceCategory(id);
    const type = t(references.referenceCategories[key]);
    if (key === 'constellation') {
      const browsingConstellations = list && referenceCategory === key;
      const latin = references.directory.subject(id, 'en').name;
      const history = references.constellationHistoryLabel(id);
      return [
        !browsingConstellations && type,
        latin !== target.name && latin,
        target.identifier,
        (!browsingConstellations || constellationFilter === 'all') && history && t(history),
      ]
        .filter(Boolean)
        .join(' · ');
    }
    const extra = target.category || target.record?.pinyin || target.identifier;
    return [
      type,
      ...new Set(
        [extra, target.referenceDesignation].filter((s) => s && s !== target.name && s !== type)
      ),
    ].join(' · ');
  }
  function focusEntry(id) {
    Array.from(scroller.querySelectorAll('[data-entry], [data-related-reference]'))
      .find((el) => (el.dataset.entry || el.dataset.relatedReference) === id)
      ?.focus({ preventScroll: true });
  }
  function openReference(id, restore) {
    referenceId = id;
    tool.hidden = true;
    clearContent();
    withReferences(() => {
      const target = references.directory.subject(id, getLanguage());
      const back = button(
        t(
          referenceHistory.length
            ? '返回上一篇资料'
            : referenceOrigin
              ? '返回影像详情'
              : '返回资料目录'
        ),
        () => {
          const previous = referenceHistory.pop();
          if (previous) return openReference(previous.id, previous);
          referenceId = null;
          if (referenceOrigin) {
            const original = referenceOrigin;
            referenceOrigin = null;
            return showDetails(original.row, original);
          }
          renderList(lastCardId);
        },
        'sig-back'
      );
      const detail = make('article', 'sig-reference-detail');
      if (target) {
        detail.append(
          make('small', 'sig-meta', referenceMeta(id, target)),
          make('h3', null, target.name)
        );
        bindSkyReading(detail, {
          inline: true,
          sourcesOpen: restore?.sourcesOpen,
          openSections: restore?.openSections,
        }).set(
          target,
          target.type === 'asterism' || target.type === 'sky-group' ? 'chinese' : 'western'
        );
        const neighbors = references.directory.related(id, target);
        if (neighbors.length) {
          const related = make('details', 'sig-reference-related');
          related.open = !!restore?.focus;
          related.append(
            make('summary', null, t('相关天体与天区（{count}）', { count: neighbors.length }))
          );
          const showRelated = () => {
            if (!related.open || related.childElementCount > 1) return;
            for (const key of neighbors) {
              const neighbor = references.directory.subject(key, getLanguage());
              if (!neighbor) continue;
              const link = button(
                neighbor.name + ' · ' + t(references.referenceCategories[neighbor.type]),
                () => {
                  const earlier = referenceHistory.findIndex((entry) => entry.id === key);
                  if (earlier >= 0) {
                    const [previous] = referenceHistory.splice(earlier);
                    openReference(key, previous);
                  } else {
                    referenceHistory.push({
                      id,
                      scroll: scroller.scrollTop,
                      focus: key,
                      openSections: [
                        ...detail.querySelectorAll('[data-reading-section][open]'),
                      ].map((s) => s.dataset.readingSection),
                      sourcesOpen: detail.querySelector('[data-sky-about]')?.open,
                    });
                    openReference(key);
                  }
                },
                'sig-subject-link'
              );
              link.dataset.relatedReference = key;
              related.append(link);
            }
          };
          related.addEventListener('toggle', showRelated);
          showRelated();
          detail.append(related);
        }
      } else detail.append(make('p', 'sig-meta', t('此位置没有已收录的天体简介。')));
      scroller.replaceChildren(back, detail);
      scroller.removeAttribute('aria-busy');
      scroller.scrollTop = restore?.scroll || 0;
      if (restore?.focus) focusEntry(restore.focus);
      else back.focus({ preventScroll: true });
    });
  }
  function renderReferences(focus) {
    const { directory } = references;
    const results = directory.search(query, referenceCategory, constellationFilter);
    const pages = Math.max(1, Math.ceil(results.length / pageSize));
    page = Math.min(page, pages - 1);
    const list = make('div', 'sig-reference-list');
    for (const id of results.slice(page * pageSize, (page + 1) * pageSize)) {
      const target = directory.subject(id, getLanguage());
      if (!target) continue;
      const card = button(
        '',
        () => {
          savedScroll = scroller.scrollTop;
          lastCardId = id;
          openReference(id);
        },
        'sig-reference-card'
      );
      card.dataset.entry = id;
      card.append(
        make('strong', null, target.name),
        make('small', 'sig-meta', referenceMeta(id, target, true))
      );
      list.append(card);
    }
    const count = results.length
      ? t('共 {count} 条资料', { count: results.length.toLocaleString(getLanguage()) })
      : t('没有找到匹配的天体资料。');
    const total = make('p', 'sig-reference-count sig-meta', count);
    total.setAttribute('role', 'status');
    scroller.replaceChildren(total, list, makePager(pages));
    scroller.removeAttribute('aria-busy');
    scroller.scrollTop = savedScroll;
    if (focus) focusEntry(focus);
  }
  function renderList(focus) {
    tool.hidden = false;
    clearContent();
    if (source === 'reference') return withReferences(() => renderReferences(focus));
    if (loadWorks && !requestedWorks) {
      requestedWorks = true;
      loadWorks()
        .then(() => {
          if (!dialog.open || indexedWorks === workList() || source === 'reference' || referenceId)
            return;
          if (selected) {
            updateImageIndex();
            refreshRelated?.();
          } else {
            const focused = document.activeElement?.dataset.entry;
            savedScroll = scroller.scrollTop;
            renderList();
            if (focused) focusEntry(focused);
          }
        })
        .catch(() => {
          /* Available catalogues stay readable; reopen to retry. */
        });
    }
    updateImageIndex();
    const results = searchIndex(query, source);
    const count = results.length,
      pages = Math.max(1, Math.ceil(count / pageSize));
    page = Math.min(page, pages - 1);
    const list = make('div', 'sig-grid');
    for (const row of results.slice(page * pageSize, (page + 1) * pageSize)) {
      const entry = galleryEntry(row, source, getLanguage());
      const card = button(
        '',
        () => {
          savedScroll = scroller.scrollTop;
          selectedSource = entry.source;
          lastCardId = keyOf(entry);
          showDetails(row);
        },
        'sig-card'
      );
      card.dataset.entry = keyOf(entry);
      card.append(
        images.add(entry),
        make('strong', null, entry.title),
        make(
          'small',
          null,
          entry.work?.videoUrl
            ? t('视频') + ' · ' + caption(entry)
            : entry.work && !entry.providerId
              ? `${t('仅预览')} · ${caption(entry)}`
              : caption(entry)
        )
      );
      list.append(card);
    }
    if (!count) list.append(make('p', 'sig-meta', t('没有找到匹配的影像。')));
    scroller.append(list, makePager(pages));
    scroller.scrollTop = savedScroll;
  }
  function makePager(pages) {
    const pager = make('div', 'sig-pager');
    const turn = (delta) => {
      page += delta;
      savedScroll = 0;
      renderList();
      scroller.querySelector('[data-entry]')?.focus({ preventScroll: true });
    };
    const prev = button(t('上一页'), () => turn(-1)),
      next = button(t('下一页'), () => turn(1));
    prev.disabled = page === 0;
    next.disabled = page + 1 >= pages;
    if (pages > 1)
      pager.append(
        prev,
        make('span', null, t('第 {page} / {total} 页', { page: page + 1, total: pages })),
        next
      );
    return pager;
  }
  function refresh() {
    if (!dialog.open) return;
    if (!selected && !referenceId) savedScroll = scroller.scrollTop;
    setLabels();
    if (referenceId) openReference(referenceId);
    else if (selected) showDetails(selected);
    else renderList();
  }
  function resetList() {
    page = 0;
    savedScroll = 0;
    selected = null;
    referenceId = referenceOrigin = null;
    referenceHistory = [];
    renderList();
  }
  search.oninput = () => {
    query = search.value;
    resetList();
  };
  filter.onchange = () => {
    source = filter.value;
    setLabels();
    resetList();
  };
  category.onchange = () => {
    referenceCategory = category.value;
    setLabels();
    resetList();
  };
  constellationSelect.onchange = () => {
    constellationFilter = constellationSelect.value;
    constellationNote.textContent = t(references.constellationNotes[constellationFilter]);
    resetList();
  };
  dialog.addEventListener('keydown', (event) => event.stopPropagation());
  scroller.addEventListener('scroll', () => {
    if (dialog.open && !selected && !referenceId) savedScroll = scroller.scrollTop;
  });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    selected = null;
    referenceId = referenceOrigin = null;
    referenceHistory = [];
    generation++;
    requestedWorks = false;
    refreshRelated = null;
    scroller.removeAttribute('aria-busy');
    images.clear();
    scroller.replaceChildren();
    if (opener?.isConnected) opener.focus({ preventScroll: true });
  });
  window.addEventListener('online', refresh);
  window.addEventListener('offline', () => {
    if (dialog.open) updateStatus();
  });
  onLanguageChange(refresh);
  return {
    open(options = {}) {
      if (dialog.open) return;
      context = options.context || 'main';
      if (
        filters.some(([id]) => id === options.source) &&
        (source !== options.source || options.category)
      ) {
        source = options.source;
        page = 0;
        savedScroll = 0;
        query = '';
      }
      if (options.category === 'constellation') {
        referenceCategory = 'constellation';
        constellationFilter = 'all';
      }
      opener = options.opener || document.activeElement;
      selected = null;
      trail = [];
      setLabels();
      dialog.showModal();
      renderList();
      search.focus({ preventScroll: true });
    },
    close() {
      if (dialog.open) dialog.close();
    },
    refresh,
  };
}
