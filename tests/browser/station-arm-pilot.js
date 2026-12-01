// Input travels through the shipped console, real camera and native glTF joints.
export async function inspectWristDrive(page, captures) {
  const by = (id) => page.locator('#' + id);
  const check = (ok, why) => {
    if (!ok) throw Error(why);
  };
  const wait = (fn, arg) => page.waitForFunction(fn, arg, { timeout: 150000 });
  const visibleKits = () =>
    page.evaluate(() => {
      let count = 0;
      for (const group of Object.values(window.viewer.sim.api.groups))
        group.traverseVisible((n) => {
          if (n.name.startsWith('StationArmFixture_') || n.name === 'StationArmCameraPayload')
            count++;
        });
      return count;
    });
  const pose = () =>
    page.evaluate(() => {
      const sim = window.viewer.sim,
        id = document.querySelector('#armSelect').value;
      const group = sim.api.groups[id],
        type = sim.api.types[id];
      const tip = group.getObjectByName('ARM_' + type + '_TIP');
      tip.updateWorldMatrix(true, false);
      return { tip: tip.matrixWorld.toArray(), eye: sim.api.camera.matrixWorld.toArray() };
    });
  const runIdle = () =>
    wait(() => document.querySelector('#stationArmWindow').dataset.motion === 'idle');
  await wait(() => !!window.viewer?.sim?.stationArms);
  if (await by('welcomeDialog').evaluate((el) => el.open)) await by('skipTour').click();
  for (const area of ['solar', 'assembly']) {
    const tab = page.locator('[aria-controls="settings-' + area + '"]');
    if ((await tab.getAttribute('aria-expanded')) !== 'true') await tab.click();
    if (area === 'solar') {
      await by('autoTrack').uncheck();
      for (const id of ['TH', 'TH_WENTIAN', 'TH_MENGTIAN']) {
        await by('target').selectOption(id);
        await by('zero').click();
      }
    }
  }
  check((await visibleKits()) === 0, 'Training equipment in the main station');
  await by('openStationArm').click();
  await by('armModePayload').click();
  check(
    (await visibleKits()) === 0 && !(await by('armTraining').isChecked()),
    'Entering a task silently deployed equipment'
  );
  await by('armCargoManual').locator('summary').click();
  await by('armTraining').check();
  check((await visibleKits()) >= 4, 'Camera and three physical fixtures did not appear');
  await by('armCapturePanel').locator('summary').click();
  await by('armCaptureTarget').selectOption('TH:camera');
  await by('armViewport').focus();
  await page.keyboard.press('KeyG');
  check(
    (await by('stationArmWindow').getAttribute('data-payload')) === 'rack' &&
      (await by('armNotice').getAttribute('data-error')) !== null,
    'Parked wrist grabbed a remote camera'
  );
  await by('armAlign').click();
  await runIdle();
  await by('armViewport').focus();
  await page.keyboard.press('Digit7');
  await page.keyboard.press('KeyD');
  await by('armWrist').click();
  await by('armViewport').focus();
  await page.keyboard.press('KeyN');
  await by('armCaptureTarget').selectOption('TH:camera');
  await wait(() => document.querySelector('#armCaptureStatus').hasAttribute('data-ready'));
  check(!(await by('armCaptureArmed').isChecked()), 'Selecting camera armed automatic capture');
  await by('armCaptureArmed').check();
  check(
    (await by('armCaptureError').isVisible()) &&
      Number.parseFloat(await by('armCaptureRoll').textContent()) > 0.1,
    'Camera captured without a measurable initial roll offset'
  );
  if (captures)
    await page.screenshot({ path: captures + '/arm-capture-console.png', scale: 'css' });
  await by('armViewport').focus();
  await page.keyboard.down('KeyH');
  try {
    await wait(() => document.querySelector('#stationArmWindow').dataset.payload === 'held');
  } finally {
    await page.keyboard.up('KeyH');
  }
  await runIdle();
  check(
    !(await by('armCaptureArmed').isChecked()) && !(await by('armCaptureTarget').inputValue()),
    'Successful capture kept its previous target armed'
  );
  await by('armAlign').click();
  await runIdle();
  await by('armCaptureTarget').selectOption('TH:camera');
  await by('armCaptureArmed').uncheck();
  check(
    (await by('armCaptureNow').getAttribute('aria-keyshortcuts')) === 'G',
    'Manual capture lost its shortcut when automatic capture was off'
  );
  await by('armCapturePanel').locator('summary').click();
  await by('armExternal').click();
  await by('armViewport').focus();
  await page.keyboard.press('KeyG');
  await wait(() => document.querySelector('#stationArmWindow').dataset.payload === 'A');
  await runIdle();
  check(
    !(await by('armCaptureTarget').inputValue()),
    'An explicit G capture must survive folding the panel and changing view, then clear its target'
  );
  await by('armHome').click();
  await runIdle();
  await by('armClose').click();
  check((await visibleKits()) === 0, 'Leaving the task left teaching hardware visible');
  check(
    await page.evaluate(() =>
      window.viewer.sim.tracker.meshes.every((mesh) => {
        for (let obj = mesh; obj; obj = obj.parent) {
          if (obj.name.startsWith('StationArmFixture_') || obj.name === 'StationArmCameraPayload')
            return false;
        }
        return true;
      })
    ),
    'A hidden classroom fixture still intercepted station rays'
  );
  await by('openStationArm').click();
  const measurements = {};
  for (const id of ['TH', 'TH_WENTIAN']) {
    await by('armSelect').selectOption(id);
    await by('armWrist').click();
    await by('armDeploy').click();
    await runIdle();
    await by('armTranslate').click();
    check(
      (await by('armPilotPad').locator('button:visible').count()) === 6,
      'Translation pad size'
    );
    check(
      await by('armPilotPad').locator('[data-pilot="yawLeft"]').isHidden(),
      'Rotation group exposed on translation pad'
    );
    check(
      await by('armDeploy').isHidden(),
      id + ' failed to deploy ' + (await by('armNotice').innerText())
    );
    const start = await pose();
    await by('armViewport').focus();
    await page.keyboard.down('KeyN');
    try {
      await wait((s) => {
        const m = window.viewer.sim.api.camera.matrixWorld.elements;
        return Math.hypot(...[12, 13, 14].map((i) => m[i] - s[i])) > 0.15;
      }, start.eye);
    } finally {
      await page.keyboard.up('KeyN');
    }
    const end = await pose();
    const delta = [12, 13, 14].map((i) => end.eye[i] - start.eye[i]);
    const dist = Math.hypot(...delta);
    const along = delta.reduce((n, d, i) => n + d * start.eye[8 + i], 0) / dist;
    check(
      along > 0.93 && Math.hypot(...[12, 13, 14].map((i) => end.tip[i] - start.tip[i])) > 0.1,
      id + ' camera moved without correct wrist translation'
    );
    await page.waitForTimeout(240);
    const stopped = await pose();
    check(
      Math.hypot(...[12, 13, 14].map((i) => stopped.eye[i] - end.eye[i])) < 0.09,
      id + ' did not stop on release'
    );
    await by('armRotate').click();
    check((await by('armPilotPad').locator('button:visible').count()) === 6, 'Rotation pad size');
    check(
      (await by('armPilotKeys').textContent()).includes('W/S'),
      'Footer still shows translation keys'
    );
    const a = await pose();
    await by('armPilot').locator('[data-pilot="yawLeft"]').focus();
    await page.keyboard.press('Enter');
    await wait(
      (s) =>
        window.viewer.sim.api.camera.matrixWorld.elements.some(
          (v, i) => i < 11 && Math.abs(v - s[i]) > 0.004
        ),
      a.eye
    );
    const turned = await pose();
    check(
      turned.tip.some((v, i) => i < 11 && Math.abs(v - a.tip[i]) > 0.004),
      id + ' pad rotated a detached camera'
    );
    if (captures) await page.screenshot({ path: captures + '/wrist-drive-' + id + '.png' });
    await by('armViewport').focus();
    await page.keyboard.press('Home');
    await wait(() => document.querySelector('#stationArmWindow').dataset.parked === 'true');
    measurements[id] = { cameraTravel: dist, directionCosine: along, parked: true };
  }
  await by('armWrist').click();
  await by('armDeploy').click();
  await runIdle();
  await by('armClose').click();
  await by('parkStationArms').click();
  await wait(
    () =>
      document.querySelector('#parkStationArms').getAttribute('aria-busy') === 'false' &&
      document.querySelector('#stationArmWindow')?.open === false
  );
  await by('openStationArm').click();
  await by('armSelect').selectOption('TH_WENTIAN');
  check(
    (await by('stationArmWindow').getAttribute('data-parked')) === 'true',
    'Stow from the assembly panel did not return the free arm'
  );
  await by('armClose').click();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await wait(() => !!window.viewer?.sim?.stationArms);
  check(
    (await visibleKits()) === 0,
    'Stored workspace made teaching fixtures reappear after reload'
  );
  return measurements;
}
