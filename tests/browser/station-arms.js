// Run against a built ordinary viewer in a new browser context.
export async function inspectStationArms(page, { captures = null, reload = true } = {}) {
  const check = (ok, message) => {
    if (!ok) throw Error(message);
  };
  const by = (id) => page.locator('#' + id);
  const panel = by('stationArmWindow');
  const waitFor = (fn, value) => page.waitForFunction(fn, value, { timeout: 120000 });
  const snapshot = async (name) => {
    if (!captures) return;
    await page.evaluate(async () => {
      await Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect?.getTiming().iterations === 1)
          .map((a) => a.finished.catch(() => {}))
      );
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    await page.screenshot({ path: captures + '/' + name + '.png' });
  };
  const open = async () => {
    await waitFor(() => !!window.viewer?.sim?.stationArms);
    if (await by('welcomeDialog').evaluate((el) => el.open)) await by('skipTour').click();
    const fold = page.locator('[aria-controls="settings-assembly"]');
    if ((await fold.getAttribute('aria-expanded')) !== 'true') await fold.click();
    await by('openStationArm').click();
    await panel.waitFor({ state: 'visible' });
    await by('armModePayload').click();
    await by('armTraining').check();
  };
  const align = async () => {
    await by('armAlign').click();
    await waitFor(() => document.querySelector('#stationArmWindow').dataset.motion === 'idle');
    check(
      await by('armAction').isEnabled(),
      'Alignment did not reach the interface: ' + (await by('armNotice').textContent())
    );
  };
  const action = async (state) => {
    await by('armAction').click();
    await waitFor((s) => document.querySelector('#stationArmWindow').dataset.payload === s, state);
  };
  const installed = {};
  // The default solar tracking follows the current UTC time. Exercise the
  // nominal workstations at neutral array angles, then test an obstruction below.
  await waitFor(() => !!window.viewer?.sim?.stationArms);
  if (await by('welcomeDialog').evaluate((el) => el.open)) await by('skipTour').click();
  const arrays = page.locator('[aria-controls="settings-solar"]');
  if ((await arrays.getAttribute('aria-expanded')) !== 'true') await arrays.click();
  await by('autoTrack').uncheck();
  const targetBefore = await by('target').inputValue();
  for (const module of ['TH', 'TH_WENTIAN', 'TH_MENGTIAN']) {
    await by('target').selectOption(module);
    await by('zero').click();
  }
  await by('target').selectOption(targetBefore);
  await open();
  for (const [id, destination] of [
    ['TH', 'A'],
    ['TH_WENTIAN', 'B'],
  ]) {
    await by('armSelect').selectOption(id);
    await by('armTraining').check();
    check((await by('armJoint').locator('option').count()) === 7, id + ' should have seven joints');
    check(await by('armAction').isDisabled(), id + ' should start out of alignment');
    check(await by('armInstalled').isDisabled(), 'No camera is installed yet');
    if (id === 'TH') {
      await by('armTool').click();
      check((await panel.getAttribute('data-view')) === 'tool', 'End-effector view did not open');
      check(
        await page.evaluate(() => {
          const { api, tracker } = window.viewer.sim;
          const ray = new tracker.ray.constructor();
          ray.firstHitOnly = true;
          ray.setFromCamera({ x: 0, y: 0 }, api.camera);
          const first = ray.intersectObjects(tracker.meshes, false)[0]?.object;
          for (let node = first; node; node = node.parent) {
            if (node.name === 'ARM_TH_J7') return true;
          }
          return false;
        }),
        'The station hides the parked end effector in the close-up'
      );
      const canvas = by('armViewport').locator('canvas').first();
      const rect = await canvas.boundingBox();
      const x = rect.x + rect.width * 0.55;
      const y = rect.y + rect.height * 0.56;
      const cameraPosition = () =>
        page.evaluate(() => window.viewer.sim.api.camera.position.toArray());
      await snapshot('tianhe-tool-open');
      const initial = await cameraPosition();
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 95, y - 18, { steps: 8 });
      await page.mouse.up();
      const orbited = await cameraPosition();
      check(Math.hypot(...initial.map((v, i) => v - orbited[i])) > 0.05, 'Cannot orbit the tool');
    }
    await by('armJoint').selectOption('6');
    const before = Number(await by('armAngle').inputValue());
    await by('armPlus').click();
    await waitFor(() => document.querySelector('#stationArmWindow').dataset.motion === 'idle');
    check(Number(await by('armAngle').inputValue()) > before, id + ' wrist did not move');
    await by('armReset').click();
    await by('armWrist').click();
    check((await panel.getAttribute('data-view')) === 'wrist', 'Wrist camera did not open');
    await align();
    if (id === 'TH') await snapshot('tianhe-wrist');
    await action('held');
    if (id === 'TH') await by('armTool').click();
    else await by('armExternal').click();
    await by('armTarget').selectOption(destination);
    await align();
    if (id === 'TH') {
      const error = await page.evaluate(() => {
        const { groups, controls } = window.viewer.sim.api;
        const tip = groups.TH.getObjectByName('ARM_TH_TIP');
        return tip.getWorldPosition(controls.target.clone()).distanceTo(controls.target);
      });
      check(error < 1.3, 'End-effector view lost the moving wrist');
      await snapshot('tianhe-tool-held');
      await by('armExternal').click();
      await snapshot('tianhe-arm');
    }
    if (id === 'TH_WENTIAN') await snapshot('wentian-arm');
    await action(destination);
    await by('armInstalled').click();
    check((await panel.getAttribute('data-view')) === 'installed', 'Mounted camera did not open');
    await by('armPan').focus();
    await page.keyboard.press('ArrowRight');
    installed[id] = { destination, pan: Number(await by('armPan').inputValue()) };
    if (id === 'TH') await snapshot('camera-in-use');
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await by('armExternal').click();
  check(
    await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    'Narrow arm console overflowed'
  );
  check(
    await by('armViewport').evaluate((el) => el.clientHeight >= 125),
    'Narrow controls buried the scene'
  );
  await snapshot('wentian-mobile');
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'hidden' });
  check(
    await page.evaluate(() => {
      const canvas = window.viewer.sim.api.renderer.domElement;
      return (
        document.querySelector('#stage').contains(canvas) &&
        !document.querySelector('#stationArmWindow').contains(canvas)
      );
    }),
    'Main canvas was not returned to its original stage'
  );
  check(
    await page.evaluate(() => document.activeElement.id === 'openStationArm'),
    'Focus was not restored'
  );
  await page.setViewportSize({ width: 1320, height: 840 });
  if (reload) {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await open();
    for (const [id, { destination, pan }] of Object.entries(installed)) {
      await by('armSelect').selectOption(id);
      await by('armTraining').check();
      check((await panel.getAttribute('data-payload')) === destination, id + ' lost its payload');
      await by('armInstalled').click();
      check(Number(await by('armPan').inputValue()) === pan, 'Camera aim did not survive reload');
    }
    await by('armClose').click();
    await page.locator('[data-preset="core"]').click();
    await open();
    check(
      (await by('armSelect').locator('option').count()) === 1,
      'Removed lab still had a working arm'
    );
    await by('armClose').click();
    await by('TH_FORWARD').selectOption('TH');
    await open();
    await by('armSelect').selectOption('TH_FORWARD');
    await by('armTraining').check();
    check(
      (await panel.getAttribute('data-payload')) === 'rack',
      'A second Tianhe inherited another camera'
    );
    await by('armSelect').selectOption('TH');
    await by('armTraining').check();
    check(
      (await panel.getAttribute('data-payload')) === 'A',
      'Original camera was overwritten by another arm'
    );
    await by('armClose').click();
    for (const [button, expected, toolLabel, pairLabel, keyLabel] of [
      ['languageEn', 'Wrist roll', 'End-effector close-up', 'Couple arms', 'Keyboard controls'],
      [
        'languageFr',
        'Rotation axiale du poignet',
        'Gros plan de l’effecteur',
        'Couplage des bras',
        'Commandes clavier',
      ],
      [
        'languageRu',
        'Вращение запястья',
        'Захват крупно',
        'Стыковка рук',
        'Управление с клавиатуры',
      ],
    ]) {
      await by(button).click();
      await waitFor(
        (id) => document.getElementById(id).getAttribute('aria-pressed') === 'true',
        button
      );
      await open();
      check(
        (await by('armJoint').locator('option').last().textContent()).includes(expected),
        button
      );
      check((await by('armTool').textContent()) === toolLabel, button + ' tool view');
      check((await by('armModePair').textContent()) === pairLabel, button + ' coupling mode');
      check((await by('armKeys').textContent()) === keyLabel, button + ' shortcut chart');
      if (button === 'languageFr') {
        await page.setViewportSize({ width: 390, height: 844 });
        const viewport = await by('armViewport').boundingBox();
        for (const name of ['armExternal', 'armTool', 'armWrist', 'armInstalled']) {
          const rect = await by(name).boundingBox();
          check(rect.x >= viewport.x && rect.x + rect.width <= viewport.x + viewport.width, name);
        }
        await page.setViewportSize({ width: 1320, height: 840 });
      }
      await by('armClose').click();
    }
    await by('languageZh').click();
    await page.locator('[data-preset="full"]').click();
    const solar = page.locator('[aria-controls="settings-solar"]');
    if ((await solar.getAttribute('aria-expanded')) !== 'true') await solar.click();
    for (const module of ['TH', 'TH_WENTIAN', 'TH_MENGTIAN']) {
      await by('target').selectOption(module);
      await by('zero').click();
    }
    await open();
    await by('armHome').click();
    await waitFor(() => document.querySelector('#stationArmWindow').dataset.motion === 'idle');
    await by('armClose').click();
    await by('target').selectOption('TH');
    await by('pairWings').uncheck();
    await by('rightN').fill('-45');
    await by('rightN').press('Tab');
    await open();
    await by('armSelect').selectOption('TH_WENTIAN');
    await by('armTraining').check();
    await by('armReset').click();
    await by('armAlign').click();
    await waitFor(() => document.querySelector('#armNotice').hasAttribute('data-error'));
    check(
      /天和.*右翼板/.test(await by('armNotice').textContent()),
      'Blocked route should name the obstructing wing'
    );
    check(await by('armAction').isDisabled(), 'A blocked route must not allow capture');
    await by('armClose').click();
    check(
      Number(await by('rightN').inputValue()) === -45,
      'The arm moved the user’s array without an instruction'
    );
  }
  return installed;
}
