// A fresh ordinary-edition profile. All changes go through the visible
// workbench; the scene and saved transaction are observed only for assertions.
export async function inspectArmCameraGuide(page, { captures, mobileWidth = 390 } = {}) {
  const by = (id) => page.locator('#' + id);
  const panel = by('stationArmWindow'),
    guide = by('armCameraGuide'),
    next = by('armGuideNext');
  const assert = (value, message) => {
    if (!value) throw Error(message);
  };
  const wait = (fn, arg) => page.waitForFunction(fn, arg, { timeout: 120000 });
  async function outcome(value) {
    const handle = await wait((name) => {
      const guide = document.querySelector('#armCameraGuide');
      const notice = document.querySelector('#armNotice');
      if (notice?.hasAttribute('data-error'))
        return {
          error: notice.textContent,
          mesh: document.querySelector('#stationArmWindow').dataset.obstruction,
        };
      return guide?.dataset.phase === name && { ok: true };
    }, value);
    const valueRead = await handle.jsonValue();
    await handle.dispose();
    return valueRead;
  }
  async function phase(value) {
    const result = await outcome(value);
    assert(result.ok, result.error);
  }
  async function open() {
    await wait(() => !!window.viewer?.sim?.stationArms);
    if (await by('welcomeDialog').evaluate((el) => el.open)) await by('skipTour').click();
    const assembly = page.locator('[aria-controls="settings-assembly"]');
    if ((await assembly.getAttribute('aria-expanded')) !== 'true') await assembly.click();
    const tools = by('stationOutsideOps');
    if (!(await tools.evaluate((el) => el.open))) await tools.locator('summary').click();
    await by('openStationArm').click();
    await panel.waitFor({ state: 'visible' });
    await by('armSelect').selectOption('TH_WENTIAN');
    await by('armModePayload').click();
    await guide.waitFor({ state: 'visible' });
  }
  async function advance(from, to) {
    await phase(from);
    assert(await next.isEnabled(), 'Disabled primary action at ' + from);
    await next.click();
    await phase(to);
  }
  async function inspectInstalled(arm, seat) {
    await next.click();
    await wait(
      ([id, seat]) => {
        const { camera, groups } = window.viewer.sim.api;
        const payload = groups[id].getObjectByName('StationArmCameraPayload');
        const sensor = payload?.getObjectByName('StationArmInstalledCamera');
        return (
          document.querySelector('#stationArmWindow').dataset.view === 'installed' &&
          payload?.parent.name === 'StationArmFixture_' + seat &&
          sensor &&
          sensor.getWorldPosition(camera.position.clone()).distanceTo(camera.position) < 1e-5
        );
      },
      [arm, seat]
    );
    assert(
      (await by('armInstalled').getAttribute('aria-pressed')) === 'true',
      'Installed view missing'
    );
  }
  const saved = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('starorbit-station-arms-v1')));
  const results = [];
  const wingVisits = [];
  const originalSize = page.viewportSize();
  await open();
  await phase('enable');
  assert(!(await by('armCargoManual').evaluate((el) => el.open)), 'Advanced controls already open');
  assert((await panel.getAttribute('data-payload')) === 'rack', 'Expected an untouched rack');
  assert(!(await by('armTraining').isChecked()), 'Practice hardware installed before starting');
  await by('armGuideTo').selectOption('B');
  await advance('enable', 'unberth');
  await advance('unberth', 'align-source');
  await next.click();
  const firstApproach = await outcome('pick-up');
  if (firstApproach.error) {
    assert(firstApproach.mesh.includes('pitch_TH_R'), firstApproach.error);
    assert(
      (await panel.getAttribute('data-payload')) === 'rack',
      'A blocked guide picked up cargo'
    );
    if (captures) await page.screenshot({ path: captures + '/camera-guide-wing.png' });
    const originalAuto = await by('autoTrack').isChecked();
    const originalView = await panel.getAttribute('data-view');
    async function visitWing(adjust) {
      await by('armOpenWing').click();
      await panel.waitFor({ state: 'hidden' });
      const resume = by('armResumeAfterWings');
      assert(await resume.isVisible(), 'Wing shortcut did not open a return route');
      assert((await by('target').inputValue()) === 'TH', 'Shortcut selected the wrong spacecraft');
      assert(
        (await by('autoTrack').isChecked()) === originalAuto,
        'Opening wing controls changed Sun tracking'
      );
      assert(
        await page.evaluate(() => ['right', 'pairWings'].includes(document.activeElement.id)),
        'Shortcut did not focus the right wing or its pairing control'
      );
      if (adjust) {
        await by('autoTrack').uncheck();
        await by('pairWings').uncheck();
        await by('rightN').fill('0');
        await by('rightN').press('Enter');
      }
      const chosenAuto = await by('autoTrack').isChecked();
      await resume.click();
      await panel.waitFor({ state: 'visible' });
      await phase('align-source');
      assert(
        (await by('armSelect').inputValue()) === 'TH_WENTIAN' &&
          (await by('armGuideTo').inputValue()) === 'B' &&
          (await by('armTraining').isChecked()),
        'Returning lost the Wentian arm, camera kit, or seat B'
      );
      assert(
        !(await by('armCargoManual').evaluate((el) => el.open)) &&
          (await panel.getAttribute('data-payload')) === 'rack' &&
          (await panel.getAttribute('data-view')) === originalView,
        'Returning changed the guide task or viewpoint'
      );
      assert(
        await page.evaluate(
          () =>
            !!window.viewer.sim.api.groups.TH_WENTIAN.getObjectByName('StationArmExercise')?.visible
        ),
        'The selected physical kit was not restored'
      );
      assert(
        (await by('autoTrack').isChecked()) === chosenAuto,
        'Returning overwrote the selected Sun-tracking setting'
      );
      assert(!(await resume.count()), 'Stale wing return button');
      wingVisits.push({ adjusted: adjust, tracking: chosenAuto });
    }
    // Visiting solar controls alone must not fix the obstruction or switch
    // tracking off. Only the second visit makes an explicit wing adjustment.
    await visitWing(false);
    await next.click();
    const blockedAgain = await outcome('pick-up');
    assert(
      blockedAgain.mesh?.includes('pitch_TH_R'),
      'A mere settings visit bypassed the blocked wing'
    );
    await visitWing(true);
    await advance('align-source', 'pick-up');
  }
  // Two physical button activations in the same turn must not queue an
  // additional stage. Pause the actual jaw stroke before it completes.
  const busy = await next.evaluate((button) => {
    button.click();
    const disabled = button.disabled;
    button.click();
    return { disabled, destinationLocked: document.querySelector('#armGuideTo').disabled };
  });
  assert(
    busy.disabled && busy.destinationLocked,
    'Controls accepted duplicate input during capture'
  );
  await by('armPause').click();
  await phase('paused');
  const before = await saved();
  assert(
    before.$operations?.job?.paused && before.TH_WENTIAN?.transfer?.to === 'held',
    'Pause did not preserve the capture transaction'
  );
  await by('armClose').click();
  await panel.waitFor({ state: 'hidden' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await open();
  await phase('paused');
  assert(await next.isDisabled(), 'Paused job exposed a new guide command');
  const after = await saved();
  assert(
    after.TH_WENTIAN.transfer.progress === before.TH_WENTIAN.transfer.progress,
    'Closing and reopening advanced the paused jaws'
  );
  await by('armPause').click();
  // Closing the workbench hides optional teaching hardware. The accepted
  // operation finishes and opening the guide opts into the kit again.
  await phase('enable');
  await advance('enable', 'align-destination');
  assert((await by('armGuideTo').inputValue()) === 'B', 'Selected destination was lost on reload');
  await advance('align-destination', 'install');
  await advance('install', 'complete');
  assert((await panel.getAttribute('data-payload')) === 'B', 'The camera was not seated at B');
  await inspectInstalled('TH_WENTIAN', 'B');
  results.push('B');
  if (captures) await page.screenshot({ path: captures + '/camera-guide-installed-b.png' });
  await next.click();
  assert(
    (await panel.getAttribute('data-view')) === 'external',
    'Could not leave the installed camera from the guide'
  );
  await page.setViewportSize({ width: mobileWidth, height: 844 });
  await next.scrollIntoViewIfNeeded();
  const mobile = await page.evaluate(() => {
    const root = document.querySelector('#stationArmWindow'),
      target = document.querySelector('#armGuideNext');
    const size = target.getBoundingClientRect();
    return {
      width: innerWidth,
      scrollWidth: root.scrollWidth,
      clientWidth: root.clientWidth,
      buttonWidth: size.width,
      buttonHeight: size.height,
      left: size.left,
      right: size.right,
      sceneHeight: document.querySelector('#armViewport').clientHeight,
    };
  });
  assert(
    mobile.scrollWidth <= mobile.clientWidth + 1 &&
      mobile.left >= 0 &&
      mobile.right <= mobile.width + 1 &&
      mobile.buttonWidth >= 44 &&
      mobile.buttonHeight >= 30 &&
      mobile.sceneHeight >= 125,
    'Narrow guide layout: ' + JSON.stringify(mobile)
  );
  if (captures) await page.screenshot({ path: captures + '/camera-guide-mobile.png' });
  await by('armGuideTo').selectOption('A');
  await advance('pick-up', 'align-destination');
  await advance('align-destination', 'install');
  await advance('install', 'complete');
  await inspectInstalled('TH_WENTIAN', 'A');
  assert((await panel.getAttribute('data-payload')) === 'A', 'The camera was not seated at A');
  results.push('A');
  if (originalSize) await page.setViewportSize(originalSize);
  await by('armSelect').selectOption('TH');
  if ((await panel.getAttribute('data-job')) !== 'payload') await by('armModePayload').click();
  await phase('enable');
  assert(
    (await panel.getAttribute('data-payload')) === 'rack',
    'The Tianhe guide inherited Wentian cargo'
  );
  await by('armGuideTo').selectOption('A');
  await advance('enable', 'unberth');
  await advance('unberth', 'align-source');
  await advance('align-source', 'pick-up');
  await advance('pick-up', 'align-destination');
  await advance('align-destination', 'install');
  await advance('install', 'complete');
  await inspectInstalled('TH', 'A');
  if (captures) await page.screenshot({ path: captures + '/camera-guide-tianhe-a.png' });
  await by('armClose').click();
  await panel.waitFor({ state: 'hidden' });
  assert(
    await page.evaluate(() =>
      document.querySelector('#stage').contains(window.viewer.sim.api.renderer.domElement)
    ),
    'Workbench did not return the actual canvas'
  );
  return {
    arm: 'TH_WENTIAN',
    seats: results,
    tianhe: 'A',
    resumedCapture: true,
    obstruction: firstApproach.mesh || null,
    wingVisits,
    busy,
    mobile,
  };
}
