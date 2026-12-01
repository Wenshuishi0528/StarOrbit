import { t } from './i18n.js';

const reasons = {
  'no-site': '请先选择抓点。',
  'no-arm': '当前组合没有可操作的机械臂。',
  'wrong-interface': '所选抓点与当前末端的接口类型不同。',
  'current-base': '此处正在支撑机械臂，请选择另一个抓点。',
  occupied: '这个抓点已被占用。',
  'out-of-reach': '抓点超出本基座的可达范围，请选择较近的抓点换基座。',
  'pose-unreachable': '当前基座无法满足该接口的位置和姿态，请先换基座。',
  obstructed: '当前路径受到舱体、机械臂或太阳翼阻挡。',
  busy: '请先完成当前动作。',
  'joint-limit': '关节已到极限，请换一个方向或调整姿态。',
  'singular-pose': '当前姿态无法沿此方向运动，请先转向或调节肘关节。',
  'not-at-home': '请先收纳机械臂，再从停泊位展开。',
  'needs-deploy': '先展开机械臂，再用镜头方向驾驶。',
  'securing-camera': '正在将手中的相机送回安装座。',
  deploying: '正在从停泊位展开机械臂。',
  paused: '运动已暂停。',
  'payload-held': '请先把手中的相机安装到座上。',
  'small-required': '请先在舱体组合中装配问天实验舱。',
  'large-required': '组合转接件需要天和大机械臂。',
  'no-coupler': '本组合没有可供抓取的转接件。',
  'end-occupied': '自由端正在承载设备或抓点，请先释放。',
  'no-contact': '自由端当前没有抓住舱面接口。',
  'double-support-required': '请先用自由端抓牢新抓点，再更换基座。',
  'separate-first': '请先在「双臂组合」完成分离或归还转接件。',
  'home-route-missing': '初始支座或返回路径在当前组合中不可用。',
  'support-removed': '原支撑舱已拆除，机械臂已回到本舱停泊位。',
  'layout-updated': '舱外工位已更新，旧作业路线已清除，机械臂已按新基座恢复。',
  'carrier-unavailable': '归还小臂需要原大臂。请先让它回到运输时的基座，并释放自由端。',
  'carrier-occupied': '跨舱需要大臂接送。请先完成大臂的抓取或松开它的自由端。',
  'clearing-solar-wing': '左太阳翼正在转动，为机械臂让出通道。',
  'waiting-wing-clearance': '正在等待天和太阳翼转动空间，通道清空后机械臂会自动继续。',
  'restoring-solar-wing': '正在恢复左太阳翼的原有角度。',
  'solar-wing-obstructed': '左太阳翼的转动路径受到阻挡。',
  'clearing-work-wings': '天和两片太阳翼正在让位，还需转动 {degrees}°。',
  'restoring-work-wings': '机械臂已收纳，天和太阳翼回到原位还需转动 {degrees}°。',
  'work-wings-obstructed': '天和太阳翼的转动路径受到阻挡。可在清障后继续抓取或归位。',
  'raising-to-zenith': '自由端正在抬升至天和舱顶上方。',
  'zenith-path-blocked': '天顶作业路径受阻。可调整构型或收纳后重试。',
  'already-combined': '这台机械臂已经接入组合。',
  'not-combined': '转接件已在悬挂架上。',
  'no-overlap': '两臂工作空间没有交集，请先换到较近的基座。',
  'rendezvous-blocked': '两臂无法沿当前路径会合，请调整姿态或基座。',
  'not-aligned': '接口尚未对准，已停止交接。',
  'outside-capture-window': '继续驾驶，让横偏、轴向距离和两个角度进入允许范围。',
  centering: '正在对中接口。',
  approaching: '正在接近目标接口。',
  returning: '正在沿支撑路径返回。',
  'returning-partner': '正在将小臂送回支撑点。',
  rendezvous: '两臂正在对准转接件。',
  locking: '正在锁紧接口。',
  releasing: '正在释放接口。',
  idle: '',
};
export const reasonText = (code) => (code ? (reasons[code] ?? '当前构型无法执行此动作。') : '');
function put(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

function setOptions(select, options, preferred) {
  select.replaceChildren(...options);
  if (Array.from(select.options).some((o) => o.value === preferred)) select.value = preferred;
}

export function createArmWorkpanel(inputs, operations, rigs, instanceName) {
  let id = '',
    surfaceArm = '',
    mode = 'drive',
    catalog = [],
    pins = [];
  const targets = new Map(),
    partners = new Map();
  const labels = new Map();
  function change(arm, job) {
    id = arm;
    mode = job;
    surfaceArm = mode === 'surface' ? operations.tool(id)?.armId || id : id;
    catalog = operations.sites(surfaceArm);
    labels.clear();
    for (const site of catalog) {
      const place = rigs.get(site.moduleId)?.type === 'WT' ? '问天气闸舱' : '天和小柱段';
      labels.set(
        site.id,
        ['home', 'park'].includes(site.kind) ? t(place) + ' · ' + t(site.label) : t(site.label)
      );
    }
    const compatible = rigs.get(surfaceArm)?.type === 'TH' ? 'large' : 'small';
    const listed =
      mode === 'surface' && !inputs.armAllSites.checked
        ? catalog.filter((site) => site.family === compatible)
        : catalog;
    const groups = new Map();
    for (const site of listed) {
      if (!groups.has(site.moduleId)) {
        const group = document.createElement('optgroup');
        group.label = instanceName(site.moduleId);
        groups.set(site.moduleId, group);
      }
      const family = t(site.family === 'large' ? '大臂接口' : '小臂接口');
      const name = labels.get(site.id);
      groups
        .get(site.moduleId)
        .append(
          new Option(/(?:大|小)臂适配器$/.test(site.label) ? name : name + ' · ' + family, site.id)
        );
    }
    const state = operations.state(surfaceArm);
    const previous = targets.get(surfaceArm);
    if (mode === 'pair') {
      const peers = [...rigs].filter(
        ([other, rig]) => other !== id && rig.type !== rigs.get(id)?.type
      );
      setOptions(
        inputs.armSite,
        peers.map(([other]) => new Option(instanceName(other), other)),
        state.partner || partners.get(id)
      );
      partners.set(id, inputs.armSite.value);
    } else if (mode === 'surface') {
      const candidates = catalog.filter(
        (site) => site.kind === 'grapple' && site.family === compatible
      );
      const reachable = candidates.filter((site) => operations.inspect(surfaceArm, site.id).ok);
      const initialTarget = rigs.get(surfaceArm)?.type === 'TH' ? 'TH_RESOURCE' : 'WT_AFT';
      const first =
        (state.atHome && reachable.find((site) => site.id === surfaceArm + ':' + initialTarget)) ||
        reachable.find((site) => site.moduleId === surfaceArm) ||
        reachable[0];
      const known = listed.some((site) => site.id === previous);
      setOptions(
        inputs.armSite,
        [...groups.values()],
        (known && previous) || state.queuedTarget || state.autoTarget || first?.id || state.base
      );
      targets.set(surfaceArm, inputs.armSite.value);
    }
    const buttons = inputs.armModeSurface.parentElement.querySelectorAll('button');
    for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
    inputs.armCargoJob.hidden = mode !== 'payload';
    inputs.armFieldOps.hidden = mode !== 'surface' && mode !== 'pair';
    inputs.armReset.hidden = mode !== 'payload';
    inputs.armSiteView.disabled = !target(true);
    (mode === 'surface' ? inputs.armFieldSupports : inputs.armDetailSupports).append(
      inputs.armSupports
    );
    inputs.armFieldSupports.hidden = mode !== 'surface';
    inputs.armSiteFilter.hidden = mode !== 'surface';
    inputs.armInstalled.hidden = mode !== 'payload';
    inputs.armFieldTitle.textContent = t(mode === 'pair' ? '组合臂转接件' : '舱面接合');
    inputs.armSiteLabel.textContent = t(mode === 'pair' ? '配合机械臂' : '目标抓点');
    inputs.armSiteLabel.title = mode === 'surface' ? t('点位依据见「技术资料」。') : '';
    inputs.armSite.title = inputs.armSiteLabel.title;
    const markerGroup = inputs.armSiteMarkers;
    markerGroup.replaceChildren();
    pins = [];
    if (mode === 'surface') {
      for (const site of listed) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'arm-site-pin';
        button.hidden = true;
        button.setAttribute(
          'aria-label',
          instanceName(site.moduleId) + ' · ' + labels.get(site.id)
        );
        const dot = document.createElement('i');
        const label = document.createElement('span');
        label.textContent = labels.get(site.id);
        button.append(dot, label);
        button.onclick = () => {
          inputs.armSite.value = site.id;
          inputs.armSite.dispatchEvent(new Event('change'));
        };
        markerGroup.append(button);
        pins.push({ button, site });
      }
    }
    select();
  }
  function select() {
    if (mode === 'pair') partners.set(id, inputs.armSite.value);
    else if (mode === 'surface') targets.set(surfaceArm, inputs.armSite.value);
    for (const { button, site } of pins)
      button.setAttribute('aria-pressed', String(site.id === targets.get(surfaceArm)));
  }
  function target(forView = false) {
    const selected = catalog.find((site) => site.id === targets.get(surfaceArm));
    if (selected || !forView) return selected;
    const state = operations.state(surfaceArm);
    return catalog.find((site) => site.id === (state.contact || state.base));
  }
  function pairId() {
    return rigs.get(id)?.type === 'TH' ? id : partners.get(id);
  }
  function peer() {
    return rigs.get(id)?.type === 'TH' ? partners.get(id) : id;
  }
  function commands(state) {
    if (mode === 'pair') {
      const largeId = pairId();
      const pair = largeId ? operations.state(largeId) : state;
      const mounted = pair.coupler === 'both' || pair.combined;
      const carrying = pair.coupler === 'large';
      const handingOff = mounted && !!operations.state(pair.partner).contact;
      return {
        primary: {
          verb: mounted ? 'separate' : 'assemble',
          label: handingOff
            ? '将小臂留在此抓点'
            : mounted
              ? '分离并泊回小臂'
              : carrying
                ? '接合小臂'
                : '自动连接双臂',
          id: largeId,
          target: peer(),
        },
        secondary: carrying
          ? { verb: 'separate', label: '归还转接件', id: largeId, target: peer() }
          : null,
        step:
          mounted || carrying
            ? null
            : { verb: 'combine', label: '取组合转接件', id: largeId, target: peer() },
        hint: handingOff
          ? '小臂已抓牢舱面。可以分离大臂，让小臂留在此处工作。'
          : mounted
            ? '分离前，小臂会先重新取得舱面支撑。'
            : carrying
              ? '大臂已持转接件。接合小臂后，大臂运动会带动小臂。'
              : '大臂先取转接件，再与小臂对接。锁紧后小臂离座。',
        reason: !largeId || !peer() ? 'small-required' : null,
      };
    }
    const selected = target();
    if (state.autoTarget && !state.zenithRunning) {
      const pending = state.queuedTarget || state.autoTarget;
      const keepGoing = selected?.id === state.autoTarget && !!state.queuedTarget;
      const progress = state.paused ? '已暂停' : state.queuedTarget ? '已安排改道' : '正前往此抓点';
      return {
        primary: {
          verb: 'queue-site',
          label: keepGoing ? '继续原路线' : selected?.id === pending ? progress : '改去这个抓点',
          id: surfaceArm,
          target: selected?.id,
        },
        secondary: state.queuedTarget
          ? { verb: 'queue-site', label: '取消改道', id: surfaceArm, target: state.autoTarget }
          : null,
        canRedirect: !!selected && selected.id !== pending,
        reason:
          selected && selected.family !== (rigs.get(surfaceArm)?.type === 'TH' ? 'large' : 'small')
            ? 'wrong-interface'
            : null,
      };
    }
    const attachedSmall = state.combined && rigs.get(surfaceArm)?.type === 'WT';
    const occupied = state.coupler === 'large' && rigs.get(surfaceArm)?.type === 'TH';
    if (selected?.id === state.base && !attachedSmall) {
      const canRelease = !!state.contact && !occupied;
      return {
        primary: {
          verb: 'release',
          label: canRelease ? '保留此支撑，松开另一端' : '当前支撑位置',
          id: surfaceArm,
        },
        hint: '这个接口已在支撑机械臂。选择下一个抓点即可继续。',
        reason: canRelease ? null : 'current-base',
      };
    }
    const next = state.contact && selected && selected.id !== state.contact;
    return {
      primary:
        state.contact && attachedSmall && !next
          ? { verb: 'separate', label: '将小臂留在此抓点', id: state.partner, target: surfaceArm }
          : next
            ? { verb: 'grapple', label: '用另一端抓取', id: surfaceArm, target: selected.id }
            : state.contact
              ? { verb: 'step', label: '换用抓点作基座', id: surfaceArm, target: state.contact }
              : { verb: 'grapple', label: '接近并抓住', id: surfaceArm, target: selected?.id },
      secondary: state.contact ? { verb: 'release', label: '松开自由端', id: surfaceArm } : null,
      step: next && !attachedSmall ? { verb: 'step', label: '仅更换支撑端', id: surfaceArm } : null,
      hint:
        state.contact && attachedSmall
          ? '小臂已抓牢舱面。可以分离大臂，让小臂留在此处工作。'
          : state.contact
            ? '两端都有支撑。可将支撑换到新抓点，或单独松开自由端。'
            : '选择目的抓点。机械臂会自动接近，必要时途中换基座。',
      reason: occupied ? 'end-occupied' : !selected && !state.contact ? 'no-site' : null,
    };
  }
  function read(state, locked) {
    const stationName = (key) => labels.get(key) || '';
    const active = surfaceArm === id ? state : operations.state(surfaceArm);
    const attached = active.combined && rigs.get(surfaceArm)?.type === 'WT';
    const carrier = attached ? operations.state(active.partner) : null;
    const fixedEnd = t(active.workingEnd === 'wrist' ? '肩端' : '腕端');
    const workingEnd = t(active.workingEnd === 'wrist' ? '腕端' : '肩端');
    const support = stationName(carrier?.base || active.base) || t('初始支座');
    put(
      inputs.armBaseName,
      attached ? t('大臂 · {site}', { site: support }) : fixedEnd + ' · ' + support
    );
    put(
      inputs.armEndName,
      active.contact
        ? workingEnd + ' · ' + stationName(active.contact)
        : active.berthLocked
          ? workingEnd + ' · ' + stationName(active.park || surfaceArm + ':home-park')
          : t(
              active.combined && rigs.get(surfaceArm)?.type === 'TH'
                ? '已接合小臂'
                : active.coupler === 'large' && rigs.get(surfaceArm)?.type === 'TH'
                  ? '持有转接件'
                  : '{end} · 可移动',
              { end: workingEnd }
            )
    );
    inputs.armZenith.hidden = mode !== 'surface' || !state.zenithSite;
    if (!inputs.armZenith.hidden) {
      const interlock = state.zenithReason;
      const action = state.zenithRunning
        ? '正在前往天顶'
        : state.zenithReady
          ? '驾驶天顶自由端'
          : '移至天顶作业区';
      const hint = interlock
        ? reasonText(interlock)
        : state.zenithRunning
          ? state.paused
            ? reasonText('paused')
            : reasonText(state.phase) || '正在前往天顶'
          : locked
            ? reasonText('busy')
            : state.zenithReady
              ? '天顶基座已锁紧，自由端可按腕部镜头方向驾驶。'
              : '大臂抓牢天和天顶基座后，松开另一端并抬到舱顶上方。';
      put(inputs.armZenithAction, t(action));
      put(inputs.armZenithHint, t(hint, { degrees: state.wingDegrees }));
      inputs.armZenithAction.disabled = locked || !!interlock || !!state.zenithRunning;
      inputs.armZenithAction.classList.toggle(
        'arm-primary',
        !!state.zenithReady && !state.zenithRunning
      );
    }
    if (mode !== 'surface' && mode !== 'pair') return {};
    const job = commands(active);
    const reach =
      mode === 'surface' && job.primary.verb === 'grapple' && target()
        ? operations.inspect(surfaceArm, target().id)
        : null;
    const reason = job.reason || (reach?.ok === false ? reach.reason : null);
    const via = reach?.walkVia?.map(stationName).filter(Boolean);
    let hint = job.hint ? t(job.hint) : '';
    if (active.autoTarget && !active.zenithRunning && mode === 'surface') {
      hint = active.queuedTarget
        ? t('下一次抓牢后改去{site}。', { site: stationName(active.queuedTarget) })
        : t('正前往{site}。途中可以改选抓点。', { site: stationName(active.autoTarget) });
    } else if (reach?.ferry) {
      hint = t('大臂将接上小臂，把它送到{site}。', { site: stationName(reach.ferry.site) });
    } else if (reach?.returnVia) {
      hint = t('将沿已走过的路线返回{site}，再抓取所选接口。', {
        site: stationName(reach.returnVia),
      });
    } else if (via?.length) {
      hint = t('自动作业将途经{sites}换基，再接近目标。', { sites: via.join(' → ') });
    } else if (reach?.deposit) {
      hint = t('小臂将在{site}与大臂分离，继续抓取所选接口。', {
        site: stationName(active.contact),
      });
    } else if (reach?.handover) {
      hint = t('由{site}支撑，松开{end}去抓所选接口。', {
        site: stationName(active.contact),
        end: t(active.workingEnd === 'wrist' ? '肩端' : '腕端'),
      });
    }
    const inAuto = mode === 'surface' && !!active.autoTarget && !active.zenithRunning;
    put(inputs.armFieldHint, reason && (!locked || inAuto) ? t(reasonText(reason)) : hint);
    put(inputs.armFieldAction, t(job.primary.label));
    inputs.armFieldAction.disabled = (inAuto ? !job.canRedirect : locked) || !!reason;
    inputs.armFieldRelease.hidden = !job.secondary;
    inputs.armFieldRelease.disabled = locked && !inAuto;
    if (job.secondary) put(inputs.armFieldRelease, t(job.secondary.label));
    inputs.armSite.disabled = (locked && !inAuto) || (mode === 'pair' && !!state.combined);
    inputs.armAllSites.disabled = locked;
    inputs.armPairSteps.hidden = !job.step;
    if (job.step) {
      put(inputs.armPairStep, t(job.step.label));
      inputs.armPairStep.disabled = locked || (mode === 'pair' && !!reason);
    }
    return {
      reason,
      metrics:
        mode === 'surface' && target()
          ? operations.metrics(surfaceArm, target().id)
          : mode === 'pair'
            ? operations.pairMetrics(pairId(), peer())
            : null,
    };
  }
  function command(which = 'primary') {
    if (mode !== 'surface' && mode !== 'pair') return { ok: false, reason: 'no-site' };
    const action = commands(operations.state(surfaceArm))[which];
    if (!action?.id) return { ok: false, reason: mode === 'pair' ? 'small-required' : 'no-site' };
    return operations.command(action.id, action.verb, action.target);
  }
  return {
    change,
    select,
    target,
    command,
    read,
    pairId,
    peer,
    get pins() {
      return pins;
    },
    get mode() {
      return mode;
    },
    get catalog() {
      return catalog;
    },
    get surfaceArm() {
      return surfaceArm;
    },
  };
}
