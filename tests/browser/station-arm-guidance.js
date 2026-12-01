import assert from 'node:assert/strict';

// A fresh browser context, the normal full assembly and the shared workbench
// controls. Fast-forward only the already requested arm animation.
export async function inspectArmGuidance(page) {
  const by = (id) => page.locator('#' + id);
  const until = (fn, arg) => page.waitForFunction(fn, arg, { timeout: 90000 });
  const panel = by('stationArmWindow');
  const disclosure = async (id) => {
    if (!(await by(id).evaluate((node) => node.open))) await by(id).locator('summary').click();
  };
  const tab = async (name) => {
    const button = page.locator('[aria-controls="settings-' + name + '"]');
    if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
  };
  async function finish() {
    await page.evaluate(async () => {
      const service = await window.viewer.sim.stationArms.loadEva();
      for (let batch = 0; service.relocationSnapshot().job && batch < 100; batch++)
        for (let i = 0; i < 20; i++) service.tickEva(0.35);
    });
    await until(() => document.querySelector('#stationArmWindow').dataset.motion === 'idle');
    assert(
      !(await by('armNotice').evaluate((node) => node.hasAttribute('data-error'))),
      await by('armNotice').textContent()
    );
  }
  await until(() => !!window.viewer?.sim?.stationArms);
  if (await by('welcomeDialog').evaluate((node) => node.open)) await by('skipTour').click();
  await tab('solar');
  for (const id of ['TH', 'TH_WENTIAN', 'TH_MENGTIAN']) {
    await by('target').selectOption(id);
    await by('zero').click();
  }
  await tab('assembly');
  await by('openStationArm').click();
  await panel.waitFor();
  await by('armSelect').selectOption('TH_WENTIAN');
  await by('armDriveStart').click();
  await finish();
  await disclosure('armCapturePanel');
  const target = by('armCaptureTarget'),
    armed = by('armCaptureArmed');
  const chosen = 'TH_WENTIAN:WT_DORSAL';
  await target.selectOption(chosen);
  assert(!(await armed.isChecked()));
  await armed.check();
  await by('armCaptureNearest').click();
  await until(() => document.getElementById('armCaptureStatus').textContent.includes('附近没有'));
  assert.equal(await target.inputValue(), chosen);
  assert(await armed.isChecked(), 'A failed search must preserve a manually armed choice');
  await armed.uncheck();
  await by('armHome').click();
  await finish();

  await by('armSelect').selectOption('TH');
  await by('armModePair').click();
  await by('armFieldAction').click();
  await finish();
  await until(() => document.getElementById('stationArmWindow').dataset.combined === 'true');
  await by('armGroupWrist').click();
  await disclosure('armCapturePanel');
  await by('armCaptureNearest').click();
  assert.equal(
    await target.inputValue(),
    'TH_WENTIAN:home-base',
    'The combined tool uses the small shoulder'
  );
  assert(!(await armed.isChecked()));
  assert.equal(await by('armCaptureDegrees').getAttribute('max'), '4');
  await by('armCaptureGuide').waitFor();
  const keyAtEnd = / · ([IJKLHNWSADQE])$/;
  const output = by('armCaptureGuideMove');
  assert(keyAtEnd.test(await output.textContent()), 'No usable wrist-direction key');
  await disclosure('armBasisPanel');
  await by('armBasis').selectOption('launch');
  await until(() => !/ · [A-Z]$/.test(document.getElementById('armCaptureGuideMove').textContent));
  await by('armBasis').selectOption('camera');
  await until(() => / · [A-Z]$/.test(document.getElementById('armCaptureGuideMove').textContent));
  await by('armViewport').focus();
  for (
    let i = 0;
    i < 30 && !(await by('armCaptureStatus').evaluate((n) => n.hasAttribute('data-ready')));
    i++
  ) {
    const info = [await by('armCaptureGuideTurn').textContent(), await output.textContent()];
    const key = info.map((value) => keyAtEnd.exec(value)?.[1]).find(Boolean);
    assert(key, 'No direction before the capture window: ' + info);
    await page.keyboard.down('Key' + key);
    await page.evaluate(() => window.viewer.sim.stationArms.tick(performance.now() + 100, 0.08));
    await page.keyboard.up('Key' + key);
  }
  assert(
    await by('armCaptureStatus').evaluate((n) => n.hasAttribute('data-ready')),
    'Pilot keys missed the capture window'
  );
  const snap = () => page.evaluate(() => window.viewer.sim.stationArms.relocationSnapshot());
  assert(
    !(await snap()).arms.TH_WENTIAN.contact,
    'The nearest button must not capture automatically'
  );
  await by('armViewport').focus();
  await page.keyboard.press('KeyG');
  await finish();
  assert.equal((await snap()).arms.TH_WENTIAN.contact, 'TH_WENTIAN:home-base');
  await by('armHome').click();
  await finish();
  await by('armClose').click();
  return { noVisibleSite: true, manualChoicePreserved: true, combinedWristCapture: true };
}
