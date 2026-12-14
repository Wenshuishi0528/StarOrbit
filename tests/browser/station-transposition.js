// Run in a fresh browser context against a local StarOrbit build.
export async function inspectStationTransposition(page, captures) {
  const by = (id) => page.locator('#' + id);
  const check = (condition, message) => {
    if (!condition) throw Error(message);
  };
  const state = () => page.evaluate(() => ({ ...window.viewer.sim.api.state.slots }));
  const wait = (fn, arg) => page.waitForFunction(fn, arg, { timeout: 150000 });
  const panel = by('stationTranspositionWindow');
  await wait(() => !!window.viewer?.sim?.stationTransposition);
  if (await by('welcomeDialog').evaluate((node) => node.open)) await by('skipTour').click();
  const tab = page.locator('[aria-controls="settings-assembly"]');
  if ((await tab.getAttribute('aria-expanded')) !== 'true') await tab.click();
  await by('openStationTransposition').click();
  await panel.waitFor();
  check(
    (await by('transViewport').locator('canvas').count()) === 1,
    'Preview renderer was not mounted'
  );
  const original = await state();
  await by('transSource').selectOption('current');
  check(
    await by('transHistory').isVisible(),
    'Invalid current setup did not offer a historical rehearsal'
  );
  await by('transHistory').click();
  const phases = ['capture', 'unlock', 'transfer', 'dock', 'release'];
  async function runSequence(probe = false) {
    for (const phase of phases) {
      check(
        (await by('transSteps').locator('[aria-current="step"]').getAttribute('data-step')) ===
          phase,
        'Out-of-sequence control at ' + phase
      );
      await by('transNext').click();
      if (probe && phase === 'transfer') {
        await by('transPause').click();
        check((await panel.getAttribute('data-paused')) === 'true', 'Transfer did not pause');
        const value = await by('transProgress').evaluate((el) => el.value);
        await page.waitForTimeout(160);
        check(
          value === (await by('transProgress').evaluate((el) => el.value)),
          'Paused transfer kept integrating'
        );
        await by('transPause').click();
        if (captures) {
          await wait(() => document.querySelector('#transProgress').value >= 0.44);
          await by('transPause').click();
          await page.screenshot({ path: captures + '/station-module-transfer.png' });
          await by('transPause').click();
        }
      }
      await wait(
        () => document.querySelector('#stationTranspositionWindow').dataset.running === 'false'
      );
      check(
        (await panel.getAttribute('data-phase')) !== 'blocked',
        'Transfer blocked at ' + phase + ' · ' + (await by('transStatus').textContent())
      );
    }
    check(
      (await panel.getAttribute('data-phase')) === 'complete',
      'Release did not complete the rehearsal'
    );
  }
  await by('transType').selectOption('WT');
  await by('transSpeed').selectOption('4');
  await by('transReadings').locator('summary').click();
  await page.locator('[data-camera="plane"]').click();
  await runSequence(true);
  check(
    JSON.stringify(original) === JSON.stringify(await state()),
    'Historical rehearsal changed the live assembly'
  );
  check(await by('transCommit').isHidden(), 'Historical run offered to overwrite an occupied port');
  await by('transReset').click();
  await by('transType').selectOption('MT');
  await by('transMethod').selectOption('large');
  await runSequence();
  check(
    JSON.stringify(original) === JSON.stringify(await state()),
    'Backup-arm rehearsal changed the live assembly'
  );
  await by('transClose').click();
  check(
    await by('openStationTransposition').evaluate((node) => node === document.activeElement),
    'Launcher focus was lost'
  );
  for (const port of ['TH_WENTIAN', 'TH_MENGTIAN', 'TH_LOWER', 'TH_AFT'])
    await by(port).selectOption('');
  await by('TH_FORWARD').selectOption('WT');
  await by('TH_MENGTIAN').selectOption('MT');
  const solar = page.locator('[aria-controls="settings-solar"]');
  if ((await solar.getAttribute('aria-expanded')) !== 'true') await solar.click();
  if (await by('autoTrack').isChecked()) await by('autoTrack').uncheck();
  if (await by('linkLabs').isChecked()) await by('linkLabs').uncheck();
  for (const id of ['TH_MENGTIAN', 'TH_FORWARD']) {
    await by('target').selectOption(id);
    await by('zero').click();
  }
  if ((await tab.getAttribute('aria-expanded')) !== 'true') await tab.click();
  await by('openStationTransposition').click();
  await by('transType').selectOption('WT');
  await by('transMethod').selectOption('dedicated');
  await by('transSource').selectOption('current');
  const sideName = await page.evaluate(() => window.viewer.sim.api.instanceName('TH_MENGTIAN'));
  check(
    (await by('transStatus').textContent()).includes(sideName),
    'Wrong side lab in the wing-clearance hint'
  );
  await by('transHistory').click();
  for (const phase of phases) {
    check(
      (await by('transSteps').locator('[aria-current="step"]').getAttribute('data-step')) === phase,
      'Historical replay stage changed'
    );
    await by('transNext').click();
    await page.evaluate(() => window.viewer.sim.stationTransposition.tick(60));
  }
  await by('transCommit').click();
  await by('transApply').click();
  check(
    (await by('transCommit').isHidden()) &&
      (await by('transStatus').textContent()).includes(sideName),
    'A rejected historical write still offers to move the lab or identifies the wrong wing'
  );
  await by('transClose').click();
  await by('TH_MENGTIAN').selectOption('');
  if ((await solar.getAttribute('aria-expanded')) !== 'true') await solar.click();
  await by('target').selectOption('TH_FORWARD');
  if (await by('pairWings').isChecked()) await by('pairWings').uncheck();
  const angles = { roll: 12, left: 3, right: 5 };
  for (const [axis, value] of Object.entries(angles)) {
    await by(axis + 'N').fill(String(value));
    await by(axis + 'N').press('Enter');
  }
  if ((await tab.getAttribute('aria-expanded')) !== 'true') await tab.click();
  const configured = await state();
  await page.evaluate(() => {
    const key = 'starorbit-station-arms-v1';
    const saved = JSON.parse(localStorage.getItem(key) || '{}');
    saved.TH_FORWARD = {
      type: 'WT',
      angles: Array(7).fill(0),
      payloadAt: 'A',
      destination: 'A',
      pan: 22,
      tilt: 15,
    };
    localStorage.setItem(key, JSON.stringify(saved));
  });
  await by('openStationArm').click();
  await by('armSelect').selectOption('TH_FORWARD');
  await by('armModePayload').click();
  if (!(await by('armCargoManual').evaluate((el) => el.open)))
    await by('armCargoManual').locator('summary').click();
  await by('armTraining').check();
  await by('armInstalled').click();
  await by('armPan').focus();
  await page.keyboard.press('ArrowRight');
  check((await by('armPan').inputValue()) === '23', 'Live installed camera did not update');
  await by('armClose').click();
  await by('openStationTransposition').click();
  await by('transType').selectOption('WT');
  await by('transMethod').selectOption('dedicated');
  await by('transSource').selectOption('current');
  await runSequence();
  check(
    JSON.stringify(configured) === JSON.stringify(await state()),
    'Preview wrote to the live station before confirmation'
  );
  await by('transCommit').click();
  await page.keyboard.press('Escape');
  check(
    (await panel.isVisible()) && (await by('transCommit').isVisible()),
    'Esc did not cancel just the pending write'
  );
  await by('transCommit').click();
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
    page.evaluate(() => {
      const api = window.viewer.sim.api,
        source = api.groups.TH_FORWARD;
      document.getElementById('transApply').click();
      // A real refresh while the completed tool still owns the main scene.
      sessionStorage.setItem(
        'transposition-test-committed',
        String(
          api.groups.TH_WENTIAN === source &&
            document.getElementById('stationTranspositionWindow').dataset.committed === 'true'
        )
      );
      location.reload();
    }),
  ]);
  await wait(() => !!window.viewer?.sim?.stationTransposition);
  const moved = await page.evaluate(() => {
    const s = window.viewer.sim.api.state;
    const sameObject = sessionStorage.getItem('transposition-test-committed') === 'true';
    sessionStorage.removeItem('transposition-test-committed');
    return {
      target: s.target,
      angles: s.angles.TH_WENTIAN,
      oldAngles: s.angles.TH_FORWARD,
      sameObject,
    };
  });
  const final = await state();
  check(
    final.TH_WENTIAN === 'WT' && !final.TH_FORWARD && moved.sameObject,
    'Confirmed relocation was lost on immediate refresh'
  );
  check(
    moved.target === 'TH_WENTIAN' &&
      !moved.oldAngles &&
      Object.entries(angles).every(([axis, value]) => moved.angles?.[axis] === value),
    'The selected lab or its independent wing angles were lost on refresh'
  );
  const camera = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('starorbit-station-arms-v1'))
  );
  check(
    !camera.TH_FORWARD && camera.TH_WENTIAN.payloadAt === 'A' && camera.TH_WENTIAN.pan === 23,
    'Relocation lost the installed camera or left a phantom at the forward port'
  );
  if ((await tab.getAttribute('aria-expanded')) !== 'true') await tab.click();
  await by('openStationArm').click();
  await by('armSelect').selectOption('TH_WENTIAN');
  await by('armModePayload').click();
  if (!(await by('armCargoManual').evaluate((el) => el.open)))
    await by('armCargoManual').locator('summary').click();
  await by('armTraining').check();
  await by('armInstalled').click();
  check(
    (await by('armPan').inputValue()) === '23' && (await by('armTilt').inputValue()) === '15',
    'The installed camera in the reloaded lab lost its pose'
  );
  await by('armClose').click();
  await by('languageFr').click();
  await page.setViewportSize({ width: 390, height: 844 });
  await by('openStationTransposition').click();
  await panel.waitFor({ state: 'visible' });
  await wait(() => document.getElementById('transTitle').textContent.includes('Transposition'));
  check(
    (await by('transTitle').textContent()).includes('Transposition'),
    'French module controls missing'
  );
  check(
    await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    'Mobile transposition panel overflows'
  );
  check(
    await by('transViewport').evaluate((el) => el.clientHeight > 125),
    'Mobile preview collapsed'
  );
  await by('transClose').click();
  const reopened = await page.evaluate(async () => {
    const work = window.viewer.sim.stationTransposition;
    const first = work.open();
    const waited = work.opening && work.open() === first;
    work.close();
    const next = work.open();
    const [cancelled, opened] = await Promise.all([first, next]);
    const active = work.active && !work.opening;
    work.close();
    return waited && !cancelled && opened && active;
  });
  check(reopened, 'A cancelled window load disturbed the newer transposition request');
  return { historical: 'WT dedicated, MT backup', current: 'WT forward → side', mobile: true };
}
