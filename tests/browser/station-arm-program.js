// Exercise the operator console against the actual assembled station and native arm meshes.
import { VIEW_UNITS_PER_METRE } from '../../src/missions.js';

export async function inspectArmPrograms(page, { captures, full = true, handoff = false } = {}) {
  const by = (id) => page.locator('#' + id);
  const panel = by('stationArmWindow');
  const check = (condition, message) => {
    if (!condition) throw Error(message);
  };
  const ready = () =>
    page.waitForFunction(() => !!window.viewer?.sim?.stationArms, null, { timeout: 150000 });
  const idle = async () => {
    await page.waitForFunction(
      () => {
        const el = document.querySelector('#stationArmWindow');
        return (
          el.dataset.motion === 'idle' || el.querySelector('#armNotice').hasAttribute('data-error')
        );
      },
      null,
      { timeout: 150000 }
    );
    const notice = by('armNotice');
    check(
      !(await notice.evaluate((el) => el.hasAttribute('data-error'))),
      (await notice.textContent()) + ' ' + ((await panel.getAttribute('data-obstruction')) || '')
    );
  };
  const capture = async (name) => {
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
    await ready();
    if (await by('welcomeDialog').evaluate((el) => el.open)) await by('skipTour').click();
    const assembly = page.locator('[aria-controls="settings-assembly"]');
    if ((await assembly.getAttribute('aria-expanded')) !== 'true') await assembly.click();
    await by('openStationArm').click();
    await panel.waitFor({ state: 'visible' });
  };
  const data = async () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('starorbit-station-arms-v1')).$operations);
  const key = async (code) => {
    await by('armViewport').focus();
    await page.keyboard.press(code);
  };
  const armPose = () =>
    page.evaluate(() => {
      const group = window.viewer.sim.api.groups.TH_WENTIAN;
      const moving = group.getObjectByName('ARM_WT_MOBILE');
      const tip = group.getObjectByName('ARM_WT_TIP');
      const shoulder = group.getObjectByName('ARM_WT_BASE_TIP');
      moving.updateWorldMatrix(true, false);
      tip.updateWorldMatrix(true, false);
      shoulder.updateWorldMatrix(true, false);
      return {
        base: moving.matrixWorld.toArray(),
        tip: tip.matrixWorld.toArray(),
        shoulder: shoulder.matrixWorld.toArray(),
        uuid: moving.uuid,
      };
    });
  const metres = (a, b) =>
    Math.hypot(a[12] - b[12], a[13] - b[13], a[14] - b[14]) / VIEW_UNITS_PER_METRE;
  await ready();
  if (await by('welcomeDialog').evaluate((el) => el.open)) await by('skipTour').click();
  const solar = page.locator('[aria-controls="settings-solar"]');
  if ((await solar.getAttribute('aria-expanded')) !== 'true') await solar.click();
  await by('autoTrack').uncheck();
  const target = await by('target').inputValue();
  for (const module of ['TH', 'TH_WENTIAN', 'TH_MENGTIAN']) {
    await by('target').selectOption(module);
    await by('zero').click();
  }
  await by('target').selectOption(target);
  await open();
  await by('armSelect').selectOption('TH');
  await by('armModeSurface').click();
  const sites = await by('armSite')
    .locator('option')
    .evaluateAll((nodes) => nodes.map((n) => n.value));
  check(
    [
      'TH:TH_NODE',
      'TH:TH_BARREL',
      'TH:TH_RESOURCE',
      'TH_WENTIAN:WT_FORE',
      'TH_WENTIAN:WT_MID',
      'TH_MENGTIAN:MT_FORE',
    ].every((s) => sites.includes(s)),
    'Three assembled module worksite sets missing: ' + sites
  );
  await by('armSite').selectOption('TH:TH_NODE');
  const pin = page.locator('#armSiteMarkers button:visible').first();
  await pin.click();
  check(
    (await pin.getAttribute('aria-pressed')) === 'true',
    'Clicking a 3D fixture marker did not select it'
  );
  await by('armSite').selectOption('TH:TH_NODE');
  await capture('01-tianhe-home');
  await by('armSiteView').click();
  check((await panel.getAttribute('data-view')) === 'site', 'Fixture camera');
  await capture('02-fixture');
  await key('KeyK');
  check(await by('armKeyPanel').isVisible(), 'Key chart did not open');
  await key('Escape');
  check(
    (await panel.isVisible()) && (await by('armKeyPanel').isHidden()),
    'Esc closed the arm console with the chart open'
  );
  await key('Digit7');
  check((await by('armJoint').inputValue()) === '6', 'Digit 7');
  const starting = Number(await by('armAngle').inputValue());
  await page.keyboard.down('KeyD');
  await page.waitForFunction(
    (s) => Number(document.querySelector('#armAngle').value) >= s + 2,
    starting,
    { timeout: 12000 }
  );
  await page.keyboard.up('KeyD');
  await key('KeyH');
  await idle();
  await key('Shift+KeyD');
  await idle();
  check(Math.abs(Number(await by('armAngle').inputValue()) - starting - 0.1) < 0.01, 'Fine jog');
  await by('armJogStep').focus();
  await page.keyboard.press('KeyA');
  check(
    Math.abs(Number(await by('armAngle').inputValue()) - starting - 0.1) < 0.01,
    'Form captured an arm shortcut'
  );
  await key('KeyH');
  await idle();
  await key('KeyG');
  await key('Space');
  check((await panel.getAttribute('data-motion')) === 'paused', 'Program pause');
  const pausedAngle = await by('armAngle').inputValue();
  await page.waitForTimeout(230);
  check((await by('armAngle').inputValue()) === pausedAngle, 'Paused arm drifted');
  await key('Space');
  await idle();
  check((await data()).arms.TH.contact === 'TH:TH_NODE', 'Free end did not secure target');
  await key('KeyG');
  await idle();
  check(
    (await data()).arms.TH.base === 'TH:TH_NODE' && (await data()).arms.TH.supportEnd === 'wrist',
    'Anchor transfer did not reverse the working end'
  );
  await key('KeyH');
  await idle();
  check(
    (await data()).arms.TH.base === 'TH:home-base' &&
      (await data()).arms.TH.supportEnd === 'shoulder',
    'Home did not recover native support'
  );
  await by('armModePair').click();
  await by('armFieldAction').click();
  await idle();
  check((await data()).couplers.TH?.stage === 'large', 'Large arm did not take the rack adapter');
  await by('armFieldAction').click();
  await idle();
  check((await panel.getAttribute('data-combined')) === 'true', 'Small arm not attached');
  const before = await armPose();
  await key('Digit1');
  await key('KeyD');
  await idle();
  const moved = await armPose();
  check(
    moved.uuid === before.uuid && metres(before.base, moved.base) > 0.002,
    'Large-arm joint did not carry the original small-arm mesh'
  );
  await by('armSelect').selectOption('TH_WENTIAN');
  await key('Digit4');
  await key('KeyD');
  await idle();
  const jogged = await armPose();
  check(
    metres(jogged.shoulder, moved.shoulder) > 0.002 && metres(jogged.tip, moved.tip) < 0.002,
    'Small-arm joints did not articulate while coupled'
  );
  await capture('03-coupled-arms');
  if (full) {
    await by('armClose').click();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await open();
    await by('armSelect').selectOption('TH');
    await by('armModePair').click();
    check((await panel.getAttribute('data-combined')) === 'true', 'Coupling lost on reload');
    check((await data()).couplers.TH.partner === 'TH_WENTIAN', 'Wrong partner restored');
    await by('armSelect').selectOption('TH_WENTIAN');
    await by('armModeSurface').click();
    await by('armSite').selectOption('TH_MENGTIAN:MT_MID');
    await by('armFieldAction').click();
    await idle();
    check(
      (await data()).arms.TH_WENTIAN.contact === 'TH_MENGTIAN:MT_MID',
      'Coupled small arm did not grapple Mengtian'
    );
    await capture('06-mengtian-contact');
    await by('armSelect').selectOption('TH');
    check(await by('armPlus').isDisabled(), 'Large arm could jog with both ends constrained');
    await by('armSelect').selectOption('TH_WENTIAN');
    if (handoff) {
      await by('armFieldAction').click();
      await idle();
      check(
        (await data()).arms.TH_WENTIAN.base === 'TH_MENGTIAN:MT_MID',
        'Small arm not delivered to Mengtian'
      );
      await capture('07-mengtian-working-base');
    } else {
      await by('armFieldRelease').click();
      await idle();
    }
    await key('KeyH');
  } else await by('armFieldAction').click();
  await idle();
  check(!(await data()).couplers.TH, 'Adapter did not return to its rack');
  await by('armSelect').selectOption('TH');
  await key('KeyH');
  await idle();
  await by('armSelect').selectOption('TH_WENTIAN');
  await key('KeyH');
  await idle();
  await by('armTool').click();
  await capture('04-wentian-wrist');
  await by('armModeSurface').click();
  if (full) {
    await page.setViewportSize({ width: 390, height: 844 });
    await by('armKeys').click();
    await capture('05-mobile-keys');
    check(
      await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      'Mobile horizontal overflow'
    );
    check(await by('armViewport').evaluate((el) => el.clientHeight > 125), 'Mobile scene unusable');
    await by('armKeys').click();
  }
  await by('armClose').click();
  return {
    sites,
    reversedBase: 'TH:TH_NODE',
    smallArmCarriedMetres: metres(before.base, moved.base),
    smallArmFreeEndMetres: metres(jogged.shoulder, moved.shoulder),
    coupledWristDriftMetres: metres(jogged.tip, moved.tip),
    full,
    handoff,
  };
}
