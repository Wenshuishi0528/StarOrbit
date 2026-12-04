// Run at rest during an EVA, without changing the saved time or wing setup.
export async function inspectEvaClock(page) {
  return page.evaluate(async () => {
    const { sim, state, camera } = window.viewer;
    const saved = { mode: sim.mode, speed: sim.speed, paused: sim.paused, time: sim.time };
    const frames = () =>
      new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    try {
      Object.assign(sim, { mode: 'custom', paused: true, speed: 30 });
      await frames();
      const wall = sim.lastWall,
        before = sim.time,
        earth = sim.earth.quaternion.clone(),
        orbitEye = sim.spaceCamera.position.clone(),
        localEye = sim.api.model.worldToLocal(camera.position.clone()),
        wings = JSON.stringify(state.angles);
      if (before !== saved.time || sim.current?.t !== before)
        throw Error('EVA did not respect the paused orbital clock');
      sim.paused = false;
      await frames();
      const elapsed = sim.time - before,
        travelled = orbitEye.distanceTo(sim.spaceCamera.position);
      if (elapsed <= 0 || Math.abs(elapsed - (sim.lastWall - wall) * 30) > 1)
        throw Error('EVA did not follow the main orbital playback rate');
      if (travelled < 0.01 || earth.angleTo(sim.earth.quaternion) < 1e-7)
        throw Error('EVA background did not advance with the orbital clock');
      if (localEye.distanceTo(sim.api.model.worldToLocal(camera.position.clone())) > 0.0001)
        throw Error('Changing time moved the EVA camera relative to the station');
      if (JSON.stringify(state.angles) !== wings)
        throw Error('Sun tracking changed the EVA clearance corridor');
      return { elapsed, travelled };
    } finally {
      Object.assign(sim, saved);
      sim.timeUI();
    }
  });
}

// Test the live station scene, ports and arm end through the public controls.
export async function inspectEva(page, captures) {
  const by = (id) => page.locator('#' + id),
    panel = by('stationEvaPanel');
  const check = (ok, label) => {
    if (!ok) throw Error(label);
  };
  const wait = (fn, arg) => page.waitForFunction(fn, arg, { timeout: 240000 });
  const mode = (name) =>
    wait((s) => document.querySelector('#stationEvaPanel')?.dataset.mode === s, name);
  async function expand(id, open) {
    const group = by(id);
    if ((await group.evaluate((el) => el.open)) !== open) await group.locator('summary').click();
  }
  await wait(() => !!document.querySelector('#openStationEva'));
  if (await by('welcomeDialog').evaluate((n) => n.open)) await by('skipTour').click();
  const tab = page.locator('[aria-controls="settings-assembly"]');
  if ((await tab.getAttribute('aria-expanded')) !== 'true') await tab.click();
  const group = by('stationOutsideOps');
  check(
    await group.evaluate((e) => e.open && e.querySelectorAll('button').length === 4),
    'Assembly tools were not grouped'
  );
  await page.evaluate(() => {
    window.evaStageCanvas = document.querySelector('#stage > canvas');
    const original = getComputedStyle(document.querySelector('#telemetry'));
    window.evaTelemetryVisibility = [original.display, original.visibility].join(' ');
  });
  await by('openStationEva').click();
  await mode('inside');
  check(await by('telemetry').isHidden(), 'Station telemetry still obscures EVA flying');
  check(
    await by('viewMenuToggle').isHidden(),
    'Independent station camera menu remains usable during EVA'
  );
  const available = await by('evaHatch')
    .locator('option')
    .evaluateAll((all) => all.map((n) => ({ id: n.value, label: n.textContent })));
  check(
    available.find((v) => v.id === 'TH_WENTIAN') &&
      (await by('evaHatch').inputValue()) === 'TH' &&
      (await by('evaSupport').inputValue()) === 'TH',
    'Default Tianhe hatch and large arm missing'
  );
  await by('evaHatch').selectOption('TH_WENTIAN');
  const ships = available.filter((h) => h.label.includes('神舟'));
  check(
    ships.length === 2 && ships[0].label !== ships[1].label,
    'Attached Shenzhou instances were not distinguishable'
  );
  check((await panel.getAttribute('data-foot')) === 'false', 'Foot restraint installed on entry');
  await expand('evaFoot', true);
  check(
    (await by('evaSupport').inputValue()) === 'TH_WENTIAN',
    'Wentian hatch did not prefer its own small arm'
  );
  check(
    (await by('evaSupport').locator('option:enabled').count()) === 2,
    'Distinct Tianhe and Wentian supports missing'
  );
  await by('evaSupport').selectOption('TH');
  await expand('evaFoot', false);
  await by('evaExit').click();
  await by('evaLetGo').click({ timeout: 120000 });
  await mode('free');
  await inspectEvaClock(page);
  await by('evaCollapse').click();
  check(await by('evaControls').isHidden(), 'Minimize controls');
  await by('stage').focus();
  await page.keyboard.down('KeyK');
  try {
    await wait(() => Number.parseFloat(document.querySelector('#evaVelocity').textContent) > 0.035);
  } finally {
    await page.keyboard.up('KeyK');
  }
  await by('stage').focus();
  await page.keyboard.press('Space');
  await wait(() => Number.parseFloat(document.querySelector('#evaVelocity').textContent) < 0.018);
  await by('evaCollapse').click();
  await by('evaKeys').locator('summary').click();
  check((await page.locator('[data-eva-drive]').count()) === 12, 'Incomplete touch controls');
  await by('evaKeys').locator('summary').click();
  check(await by('evaBall').isVisible(), 'Missing EVA navball');
  check((await by('evaSas').getAttribute('aria-pressed')) === 'true', 'SAS should start enabled');
  await by('stage').focus();
  await page.keyboard.press('KeyT');
  check((await by('evaSas').getAttribute('aria-pressed')) === 'false', 'T did not release SAS');
  await by('evaSas').click();
  await by('evaPack').click();
  await wait(() => document.querySelector('#evaPack').getAttribute('aria-pressed') === 'false');
  check(
    await by('evaSas').evaluate((el) => el.hasAttribute('data-standby')),
    'SAS cannot fire with RCS off'
  );
  await by('evaPack').click();
  await wait(() => document.querySelector('#evaPack').getAttribute('aria-pressed') === 'true');
  await by('evaView').selectOption('helmet');
  await by('evaView').selectOption('follow');
  if (captures) await page.screenshot({ path: captures + '/station-eva-wentian.png' });
  async function rideSelectedArm(id, kind, photo) {
    await expand('evaFoot', true);
    await expand('evaKeys', false);
    check((await by('evaSupport').inputValue()) === id, 'Ride uses a different support arm');
    check(
      (await by('evaApproach').textContent()).includes('安装'),
      'Temporary mount not identified'
    );
    await by('evaApproach').click();
    await wait(() => document.querySelector('#evaSupport').disabled);
    await wait(() => document.querySelector('#stationEvaPanel').dataset.foot === 'true');
    await wait(() => document.querySelector('#evaLock').disabled === false);
    await by('evaLock').click();
    await mode('on-foot');
    if (captures) await page.screenshot({ path: captures + '/' + photo });
    await expand('evaKeys', true);
    check(
      (await page.locator('[data-eva-drive]:visible').count()) === 12,
      'Riding controls did not switch to the arm'
    );
    check(
      (await by('evaPack').isDisabled()) && (await by('evaSas').isDisabled()),
      'The boots own attitude control while riding'
    );
    const oldQ = await page.evaluate(() => viewer.sim.eva.read().quaternion);
    await by('stage').focus();
    await page.keyboard.down('KeyE');
    try {
      await wait((q) => {
        const now = viewer.sim.eva.read();
        return (
          now.canRide &&
          Math.abs(now.quaternion.reduce((sum, v, i) => sum + v * q[i], 0)) < 0.999999
        );
      }, oldQ);
    } finally {
      await page.keyboard.up('KeyE');
    }
    const previous = await page.evaluate(
      ({ id, kind }) => {
        const localMetres = viewer.sim.api.model.getObjectByName('StationEvaCrew');
        const suit = localMetres.getObjectByName('EVA_SUIT');
        const tip = viewer.groups[id].getObjectByName('ARM_' + kind + '_TIP');
        window.evaRidePositions = () => ({
          tip: localMetres.worldToLocal(tip.getWorldPosition(tip.position.clone())).toArray(),
          boots: suit.position.toArray(),
        });
        return window.evaRidePositions();
      },
      { id, kind }
    );
    let ride;
    await by('stage').focus();
    await page.keyboard.down('KeyN');
    try {
      const measurement = await wait((old) => {
        const current = window.evaRidePositions();
        const displacementMm = (key) =>
          Math.hypot(...current[key].map((v, i) => v - old[key][i])) * 1000;
        const armMm = displacementMm('tip'),
          bootsMm = displacementMm('boots');
        return armMm > 4 && bootsMm > 4 ? { armMm, bootsMm } : false;
      }, previous);
      ride = await measurement.jsonValue();
    } finally {
      await page.keyboard.up('KeyN');
    }
    await by('evaRelease').click();
    await mode('free');
    check(
      (await panel.getAttribute('data-foot')) === 'true',
      'Releasing boots removed the restraint prematurely'
    );
    await by('stage').focus();
    await page.keyboard.press('Home');
    await wait(() => {
      const phase = document.querySelector('#stationEvaPanel').dataset.mode;
      return (
        phase === 'inside' ||
        (phase === 'free' && document.querySelector('#evaStatus').hasAttribute('data-error'))
      );
    });
    check(
      (await panel.getAttribute('data-mode')) === 'inside',
      'Immediate return after releasing the boots was blocked'
    );
    check(
      (await panel.getAttribute('data-foot')) === 'false',
      'Restraint left mounted after ingress'
    );
    await wait(() => !document.querySelector('#evaSupport').disabled);
    return ride;
  }
  const largeRide = await rideSelectedArm('TH', 'TH', 'station-eva-arm-ride.png');
  await by('evaSupport').selectOption('TH_WENTIAN');
  await by('evaExit').click();
  await by('evaLetGo').click({ timeout: 120000 });
  await mode('free');
  const smallRide = await rideSelectedArm('TH_WENTIAN', 'WT', 'station-eva-small-arm-ride.png');
  for (const ship of ships) {
    await by('evaHatch').selectOption(ship.id);
    check(
      (await by('evaSupport').inputValue()) === 'TH',
      'Shenzhou hatch did not prefer the Tianhe large arm'
    );
    await by('evaExit').click();
    await by('evaLetGo').click({ timeout: 120000 });
    await mode('free');
    check((await by('evaHatch').inputValue()) === ship.id, 'Wrong Shenzhou hull');
    if (captures && ship === ships[0])
      await page.screenshot({ path: captures + '/station-eva-shenzhou.png' });
    await wait(() => document.querySelector('#evaEnter').disabled === false);
    await by('evaEnter').click();
    await mode('inside');
  }
  await by('evaHatch').selectOption('TH');
  await by('evaExit').click();
  await by('evaLetGo').click({ timeout: 120000 });
  await mode('free');
  await by('evaEnd').click();
  await panel.waitFor({ state: 'hidden', timeout: 240000 });
  check(
    await page.evaluate(() => window.evaStageCanvas === document.querySelector('#stage > canvas')),
    'EVA replaced the station canvas'
  );
  check(
    await page.evaluate(() => {
      const restored = getComputedStyle(document.querySelector('#telemetry'));
      return [restored.display, restored.visibility].join(' ') === window.evaTelemetryVisibility;
    }),
    'EVA exit changed the telemetry overlay setting'
  );
  check(
    await by('openStationEva').evaluate((el) => el === document.activeElement),
    'EVA exit lost focus'
  );
  return { hatches: available, largeRide, smallRide, temporaryFoot: true, mainScene: true };
}

export async function inspectCompactEva(page, captures) {
  const by = (id) => page.locator('#' + id);
  await by('openStationEva').waitFor({ state: 'attached', timeout: 150000 });
  if (await by('welcomeDialog').evaluate((el) => el.open)) await by('skipTour').click();
  const assembly = page.locator('[aria-controls="settings-assembly"]');
  if ((await assembly.getAttribute('aria-expanded')) !== 'true') await assembly.click();
  const layout = [];
  await by('languageFr').click();
  for (const width of [390, 235]) {
    await page.setViewportSize({ width, height: 660 });
    const tools = by('toolsToggle');
    if (!(await tools.isVisible()))
      throw Error('Mobile station tool menu starts hidden at ' + width);
    await by('openStationEva').click();
    await by('stationEvaPanel').waitFor({ state: 'visible', timeout: 90000 });
    if (!(await tools.isHidden())) throw Error('Mobile station tool menu covers EVA at ' + width);
    await by('evaCollapse').click();
    const box = await by('stationEvaPanel').boundingBox();
    if ((await by('evaControls').isVisible()) || box.x < 0 || box.x + box.width > width)
      throw Error('Collapsed EVA card exceeds the viewport at ' + width);
    await by('evaCollapse').click();
    const keys = by('evaKeys');
    if (!(await keys.evaluate((el) => el.open))) await keys.locator('summary').click();
    const metrics = await by('stationEvaPanel').evaluate((el) => ({
      width: el.clientWidth,
      contentWidth: el.scrollWidth,
      height: el.clientHeight,
      contentHeight: el.scrollHeight,
    }));
    if (metrics.contentWidth > metrics.width + 1 || metrics.contentHeight <= metrics.height)
      throw Error('EVA card does not scroll vertically at ' + width);
    layout.push({ viewportWidth: width, foldedWidth: box.width, ...metrics });
    if (width === 235) {
      await by('evaExit').click();
      await by('evaLetGo').click({ timeout: 120000 });
      await page.waitForFunction(
        () => document.querySelector('#stationEvaPanel').dataset.mode === 'free',
        undefined,
        { timeout: 150000 }
      );
    }
    await by('evaEnd').scrollIntoViewIfNeeded();
    if (captures)
      await page.screenshot({ path: captures + '/station-eva-fr-mobile-' + width + '.png' });
    await by('evaEnd').click();
    await by('stationEvaPanel').waitFor({ state: 'hidden', timeout: 240000 });
    if (!(await tools.isVisible()))
      throw Error('Mobile station tool menu did not return at ' + width);
  }
  return layout;
}

export async function inspectJoinedEvaSupport(page) {
  const by = (id) => page.locator('#' + id);
  await by('openStationArm').waitFor({ state: 'attached', timeout: 150000 });
  if (await by('welcomeDialog').evaluate((el) => el.open)) await by('skipTour').click();
  const assembly = page.locator('[aria-controls="settings-assembly"]');
  if ((await assembly.getAttribute('aria-expanded')) !== 'true') await assembly.click();
  await by('parkStationArms').click();
  await page.waitForFunction(
    () => document.querySelector('#parkStationArms').getAttribute('aria-busy') !== 'true',
    undefined,
    { timeout: 180000 }
  );
  await by('openStationArm').click();
  await by('stationArmWindow').waitFor({ state: 'visible' });
  await by('armSelect').selectOption('TH');
  await by('armModePair').click();
  await by('armFieldAction').click();
  await page.waitForFunction(
    () => {
      const el = document.querySelector('#stationArmWindow');
      return el.dataset.combined === 'true' && el.dataset.motion === 'idle';
    },
    undefined,
    { timeout: 180000 }
  );
  await by('armClose').click();
  await by('openStationEva').click();
  await by('stationEvaPanel').waitFor({ state: 'visible' });
  const group = by('evaFoot');
  if (!(await group.evaluate((el) => el.open))) await group.locator('summary').click();
  const options = await by('evaSupport')
    .locator('option')
    .evaluateAll((list) =>
      list.map((o) => ({ id: o.value, text: o.text, available: !o.disabled }))
    );
  if (
    options.length !== 1 ||
    options[0].id !== 'TH_WENTIAN' ||
    !options[0].available ||
    !options[0].text.includes('组合臂末端')
  )
    throw Error(
      'Coupled arms did not expose a single physical tool end: ' + JSON.stringify(options)
    );
  await by('evaEnd').click();
  await by('stationEvaPanel').waitFor({ state: 'hidden' });
  return options[0];
}

export async function inspectMediumEvaRide(page, inspectView, { neutralWings = true } = {}) {
  const by = (id) => page.locator('#' + id);
  const mode = (phase) =>
    page.waitForFunction(
      (wanted) => document.getElementById('stationEvaPanel').dataset.mode === wanted,
      phase,
      { timeout: 180000 }
    );
  await page.setViewportSize({ width: 1100, height: 720 });
  await by('openStationEva').waitFor({ state: 'attached', timeout: 150000 });
  if (await by('welcomeDialog').evaluate((el) => el.open)) await by('skipTour').click();
  if (neutralWings) {
    const solar = page.locator('[aria-controls="settings-solar"]');
    if ((await solar.getAttribute('aria-expanded')) !== 'true') await solar.click();
    await by('autoTrack').uncheck();
    const previousTarget = await by('target').inputValue();
    for (const id of ['TH', 'TH_WENTIAN', 'TH_MENGTIAN']) {
      await by('target').selectOption(id);
      await by('zero').click();
    }
    await by('target').selectOption(previousTarget);
  }
  const assembly = page.locator('[aria-controls="settings-assembly"]');
  if ((await assembly.getAttribute('aria-expanded')) !== 'true') await assembly.click();
  await by('openStationEva').click();
  await mode('inside');
  await by('evaHatch').selectOption('TH_WENTIAN');
  if (!(await by('evaFoot').evaluate((el) => el.open)))
    await by('evaFoot').locator('summary').click();
  if ((await by('evaSupport').inputValue()) !== 'TH_WENTIAN')
    throw Error('The Wentian airlock did not select its own free small arm');
  await by('evaExit').click();
  await by('evaLetGo').click({ timeout: 120000 });
  await mode('free');
  await by('evaApproach').click();
  await page.waitForFunction(() => !document.querySelector('#evaLock').disabled, undefined, {
    timeout: 180000,
  });
  await by('evaLock').click();
  await mode('on-foot');
  if (inspectView) await inspectView(page);
  const measure = await page.evaluate(() => {
    const card = document.querySelector('#stationEvaPanel').getBoundingClientRect();
    const stage = document.querySelector('#stage').getBoundingClientRect();
    const points = [];
    viewer.scene.getObjectByName('EVA_CLOSED_VISOR').traverseVisible((mesh) => {
      if (!mesh.isMesh) return;
      mesh.geometry.computeBoundingBox();
      mesh.updateWorldMatrix(true, false);
      const { min, max } = mesh.geometry.boundingBox;
      for (const x of [min.x, max.x])
        for (const y of [min.y, max.y])
          for (const z of [min.z, max.z]) {
            const p = mesh.position
              .clone()
              .set(x, y, z)
              .applyMatrix4(mesh.matrixWorld)
              .project(viewer.camera);
            points.push([
              stage.left + ((p.x + 1) * stage.width) / 2,
              stage.top + ((1 - p.y) * stage.height) / 2,
            ]);
          }
    });
    if (!points.length) throw Error('No visible visor geometry');
    return {
      cardRight: card.right,
      canvasLeft: stage.left,
      visorLeft: Math.min(...points.map((p) => p[0])),
      visorRight: Math.max(...points.map((p) => p[0])),
      visorTop: Math.min(...points.map((p) => p[1])),
      visorBottom: Math.max(...points.map((p) => p[1])),
    };
  });
  if (
    measure.cardRight > measure.canvasLeft ||
    measure.visorLeft <= measure.cardRight ||
    measure.visorRight > 1100 ||
    measure.visorTop < 80 ||
    measure.visorBottom > 720
  )
    throw Error('EVA controls obscure the helmet: ' + JSON.stringify(measure));
  await by('evaCollapse').click();
  if (!(await assembly.isVisible()) || !(await by('evaControls').isHidden()))
    throw Error('Collapsed EVA card hid the assembly controls');
  await by('evaCollapse').click();
  await by('evaRelease').click();
  await mode('free');
  await by('stage').focus();
  await page.keyboard.press('Home');
  await mode('inside');
  await by('evaEnd').click();
  await by('stationEvaPanel').waitFor({ state: 'hidden', timeout: 240000 });
  if (!(await assembly.isVisible())) throw Error('Assembly controls did not return after the EVA');
  return measure;
}
