import assert from 'node:assert/strict';

// Dispatch two real entry buttons in one event turn, before a lazy module can resolve.
export async function inspectStationWorkEntry(page) {
  const by = (id) => page.locator('#' + id);
  await page.waitForFunction(() => window.viewer?.sim?.eva, null, { timeout: 150000 });
  if (await by('welcomeDialog').evaluate((dialog) => dialog.open)) await by('skipTour').click();
  const section = page.locator('[aria-controls="settings-assembly"]');
  if ((await section.getAttribute('aria-expanded')) !== 'true') await section.click();
  const modes = [
    ['openStationArm', 'stationArms', 'armClose'],
    ['openStationTransposition', 'stationTransposition', 'transClose'],
    ['openStationEva', 'eva', 'evaEnd'],
  ];
  for (const [first, owner, close] of modes) {
    const rivals = modes.filter(([id]) => id !== first).map(([id]) => id);
    const active = await page.evaluate(
      async ({ first, rivals }) => {
        const click = (id) => document.getElementById(id).onclick();
        await Promise.all([click(first), ...rivals.map(click)]);
        const sim = window.viewer.sim;
        return ['stationArms', 'stationTransposition', 'eva'].filter((id) => sim[id].active);
      },
      { first, rivals }
    );
    assert.deepEqual(active, [owner], 'Only the first station operation may open');
    await page.evaluate(() => {
      location.hash = 'free-flight';
    });
    await page.waitForFunction(() => location.hash === '#free-flight');
    // A later task runs after hashchange, and also exercises the toolbar entry.
    await by('openFreeFlight').evaluate((button) => button.click());
    assert.equal(await by('freeFlightLauncher').evaluate((el) => el.open), false);
    await page.evaluate(() => {
      location.hash = '';
    });
    await by(close).click();
    await page.waitForFunction((id) => !window.viewer.sim[id].active, owner);
  }
  await by('openFreeFlight').click();
  await by('freeFlightLauncher').waitFor();
  const refused = await page.evaluate(async () => {
    const sim = window.viewer.sim;
    return Promise.all([sim.eva.open(), sim.stationArms.open(), sim.stationTransposition.open()]);
  });
  assert.deepEqual(refused, [false, false, false]);
  await by('freeFlightLauncher').locator('[data-start]').click();
  await by('freeFlightPanel').waitFor();
  assert.equal(await page.evaluate(async () => window.viewer.sim.eva.open()), false);
  await by('freeFlightPanel').locator('[data-flight-action="exit"]').click();
  const pilot = page.locator('[data-fly-port="TH_FORWARD"]');
  await pilot.click();
  await by('freeFlightPanel').waitFor();
  await by('freeFlightPanel').locator('[data-flight-action="exit"]').click();
  assert(
    await pilot.evaluate((button) => button === document.activeElement),
    'Return focus to the selected ship'
  );
  await by('openStationEva').click();
  await by('stationEvaPanel').waitFor();
  await by('evaExit').click();
  await page.keyboard.press('Home');
  await page.waitForFunction(
    () => document.getElementById('stationEvaPanel').dataset.mode === 'inside'
  );
  await by('evaExit').click();
  await by('evaEnd').click();
  await by('stationEvaPanel').waitFor({ state: 'hidden' });
  return { exclusiveWorkspaces: modes.length, flightLauncher: true, interruptedEvaReturn: true };
}
