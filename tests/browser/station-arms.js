// Run against a built ordinary viewer in a new browser context.
export async function inspectStationArms(page, { captures = null, reload = true } = {}) {
  const check = (ok, message) => {
    if (!ok) throw Error(message);
  };
  const by = (id) => page.locator('#' + id);
  const panel = by('stationArmWindow');
  const waitFor = (fn, value) => page.waitForFunction(fn, value, { timeout: 120000 });
  const enableManual = async () => {
    if (!(await by('armCargoManual').evaluate((el) => el.open)))
      await by('armCargoManual').locator('summary').click();
    await by('armTraining').check();
  };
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
  const showPanel = async () => {
    await waitFor(() => !!window.viewer?.sim?.stationArms);
    if (await by('welcomeDialog').evaluate((el) => el.open)) await by('skipTour').click();
    const fold = page.locator('[aria-controls="settings-assembly"]');
    if ((await fold.getAttribute('aria-expanded')) !== 'true') await fold.click();
    await by('openStationArm').click();
    await panel.waitFor({ state: 'visible' });
  };
  const open = async () => {
    await showPanel();
    await by('armModePayload').click();
    await enableManual();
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
    const small = (await by('armSelect').inputValue()) === 'TH_WENTIAN';
    if (small) {
      // Interrupt the actual GLB jaw on an animation frame between its stops.
      // Close/reload during pickup, then request double-arm Home during release.
      const grabbing = state === 'held';
      await page.evaluate(
        (buttonId) =>
          new Promise((resolve, reject) => {
            const lab = window.viewer.sim.api.groups.TH_WENTIAN;
            const jaw = lab.getObjectByName('ARM_WT_GRIP_1');
            const { closure, restPosition } = jaw.userData;
            const axis = closure.findIndex((v) => Math.abs(v) > 0.000001);
            const start = performance.now();
            document.getElementById('armAction').click();
            function observe() {
              const fraction =
                (jaw.position.getComponent(axis) - restPosition[axis]) / closure[axis];
              if (fraction > 0.03 && fraction < 0.97) {
                if (buttonId === 'armClose') {
                  const notice = document.getElementById('armNotice'),
                    closing = notice.textContent,
                    select = document.getElementById('armSelect');
                  select.value = 'TH';
                  select.dispatchEvent(new Event('change', { bubbles: true }));
                  if (!closing || notice.textContent !== closing) {
                    reject(Error('Changing the viewed arm misreported the active jaw stroke'));
                    return;
                  }
                }
                document.getElementById(buttonId).click();
                resolve();
              } else if (performance.now() - start > 15000) {
                reject(Error('The Wentian jaw never began its physical stroke'));
              } else requestAnimationFrame(observe);
            }
            requestAnimationFrame(observe);
          }),
        grabbing ? 'armClose' : 'armHome'
      );
      if (grabbing) {
        const saved = await page.evaluate(() =>
          JSON.parse(localStorage.getItem('starorbit-station-arms-v1'))
        );
        const grip = saved.TH_WENTIAN.transfer;
        check(grip?.from === 'rack' && grip.progress > 0 && grip.progress < 1, 'Mid-grip save');
        await page.reload({ waitUntil: 'domcontentloaded' });
        await showPanel();
        await by('armSelect').selectOption('TH');
        await waitFor(() => {
          const memory = JSON.parse(localStorage.getItem('starorbit-station-arms-v1'));
          return memory.TH_WENTIAN?.payloadAt === 'held' && !memory.$operations?.job;
        });
        check(
          await page.evaluate(
            () => !window.viewer.sim.api.groups.TH_WENTIAN.getObjectByName('StationArmExercise')
          ),
          'The background grab exposed the hidden training kit'
        );
        await by('armSelect').selectOption('TH_WENTIAN');
        await by('armModePayload').click();
        await enableManual();
      } else {
        await waitFor(() => {
          const { motion, parked } = document.getElementById('stationArmWindow').dataset;
          return motion === 'idle' && parked === 'true';
        });
      }
    } else await by('armAction').click();
    await waitFor((s) => document.querySelector('#stationArmWindow').dataset.payload === s, state);
    if (small)
      check(
        await page.evaluate((to) => {
          const lab = window.viewer.sim.api.groups.TH_WENTIAN;
          const payload = lab.getObjectByName('StationArmCameraPayload');
          const held = to === 'held';
          const parent = held ? 'ARM_WT_TIP' : 'StationArmFixture_' + to;
          const parked = document.getElementById('stationArmWindow').dataset.parked === 'true';
          return (
            payload?.parent.name === parent &&
            [1, 2, 3].every((i) => {
              const jaw = lab.getObjectByName('ARM_WT_GRIP_' + i);
              const { restPosition, closure } = jaw.userData;
              return jaw.position
                .toArray()
                .every(
                  (v, k) =>
                    Math.abs(v - restPosition[k] - (held || parked ? closure[k] : 0)) < 0.0001
                );
            })
          );
        }, state),
        'Wentian camera and all three jaws must agree with the active payload or parking berth.'
      );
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
    await enableManual();
    check((await by('armJoint').locator('option').count()) === 7, id + ' should have seven joints');
    check(await by('armAction').isDisabled(), id + ' should start out of alignment');
    check(await by('armInstalled').isDisabled(), 'No camera is installed yet');
    if (id === 'TH') {
      await by('armTool').click();
      check((await panel.getAttribute('data-view')) === 'tool', 'End-effector view did not open');
      // OrbitControls updates the pose immediately. Ray picking reads the
      // camera world matrix published by the next rendering frame.
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      );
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
    if (!(await by('armJointDetails').evaluate((el) => el.open)))
      await by('armJointDetails').locator('summary').click();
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
      await enableManual();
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
    await enableManual();
    check(
      (await panel.getAttribute('data-payload')) === 'rack',
      'A second Tianhe inherited another camera'
    );
    await by('armSelect').selectOption('TH');
    await enableManual();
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
    await enableManual();
    await by('armReset').click();
    await by('armAlign').click();
    await waitFor(() => document.querySelector('#armNotice').hasAttribute('data-error'));
    check(
      /天和.*右翼板/.test(await by('armNotice').textContent()),
      'Blocked route should name the obstructing wing'
    );
    check(await by('armAction').isDisabled(), 'A blocked route must not allow capture');
    await by('armOpenWing').click();
    check(
      (await by('target').inputValue()) === 'TH' &&
        Number(await by('rightN').inputValue()) === -45 &&
        (await by('right').evaluate((el) => el === document.activeElement)),
      'Obstruction shortcut must focus the actual wing and preserve its angle'
    );
    await by('rightN').fill('0');
    await by('rightN').press('Tab');
    await by('armResumeAfterWings').click();
    check(
      (await by('armSelect').inputValue()) === 'TH_WENTIAN' &&
        (await panel.getAttribute('data-job')) === 'payload' &&
        (await by('armCargoManual').evaluate((el) => el.open)) &&
        (await by('armTraining').isChecked()),
      'Returning from the wing lost the arm, task or manual controls'
    );
    await align();
    await by('armClose').click();
  }
  return installed;
}
