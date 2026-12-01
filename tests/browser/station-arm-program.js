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
  const idle = async (timeout = 150000) => {
    await page.waitForFunction(
      () => {
        const el = document.querySelector('#stationArmWindow');
        return (
          el.dataset.motion === 'idle' || el.querySelector('#armNotice').hasAttribute('data-error')
        );
      },
      null,
      { timeout }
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
  check((await panel.getAttribute('data-job')) === 'drive', 'Console did not open on manual drive');
  check(await by('armDriveStart').isVisible(), 'Manual drive entry hidden');
  const captureAngle = by('armCaptureDegrees');
  const setAngle = async (degrees) => {
    await captureAngle.focus();
    await page.keyboard.press('Home');
    for (let i = 1; i < degrees; i += 0.5) await page.keyboard.press('ArrowRight');
  };
  await by('armCapturePanel').locator('summary').click();
  check(
    (await captureAngle.inputValue()) === '5' && (await captureAngle.getAttribute('max')) === '10',
    'Large-arm capture range'
  );
  check(!(await by('armCaptureArmed').isChecked()), 'Capture armed without an explicit target');
  await setAngle(7.5);
  await by('armSelect').selectOption('TH_WENTIAN');
  check(
    (await captureAngle.inputValue()) === '4' && (await captureAngle.getAttribute('max')) === '4',
    'Small arm used the large-arm envelope'
  );
  await setAngle(3.5);
  await by('armSelect').selectOption('TH');
  check((await captureAngle.inputValue()) === '7.5', 'Large-arm angle overwritten by small arm');
  await by('armCapturePanel').locator('summary').click();
  await by('armInfo').click();
  check(await by('armInfoDialog').evaluate((el) => el.open), 'Technical reference did not open');
  check((await by('armReferenceContent').textContent()).includes('114'), 'Launch frame missing');
  await page.keyboard.press('Escape');
  check(
    (await panel.isVisible()) &&
      (await by('armInfo').evaluate((el) => el === document.activeElement)),
    'Reference did not restore focus to the workbench'
  );
  await by('armModeSurface').click();
  check(
    !(await by('armAllSites').isChecked()) &&
      (await by('armSite').locator('option[value="TH_MENGTIAN:MT_FORE_SMALL"]').count()) === 0,
    'Other end-effector family shown in the default list'
  );
  await by('armAllSites').check();
  const sites = await by('armSite')
    .locator('option')
    .evaluateAll((nodes) => nodes.map((n) => n.value));
  check(
    [
      'TH:TH_BARREL',
      'TH:TH_RESOURCE',
      'TH_WENTIAN:WT_FORE',
      'TH_WENTIAN:WT_MID',
      'TH_MENGTIAN:MT_FORE',
      'TH_MENGTIAN:MT_FLAG',
      'TH_MENGTIAN:MT_FORE_SMALL',
      'TH_MENGTIAN:MT_AFT_SMALL',
      'TH_MENGTIAN:MT_DORSAL',
      'TH_WENTIAN:WT_DORSAL',
    ].every((s) => sites.includes(s)),
    'Three assembled module worksite sets missing: ' + sites
  );
  check(!sites.includes('TH:TH_NODE'), 'Removed underside fixture still in the console');
  const wentian = 'TH_WENTIAN:WT_FORE';
  await by('armSite').selectOption(wentian);
  check(
    (await by('armSite').locator('option:checked').textContent()).includes(
      '问天近节点端腹侧 · 大臂适配器'
    ),
    'Wentian large-arm adapter is not identifiable in the station catalog'
  );
  await by('armSiteView').click();
  check(
    (await panel.getAttribute('data-view')) === 'site',
    'Could not inspect Wentian large-arm adapter directly'
  );
  await by('armExternal').click();
  const outbound = 'TH:TH_RESOURCE';
  await by('armSite').selectOption(outbound);
  check(
    !(await by('armCaptureArmed').isChecked()) &&
      (await by('armCaptureTarget').inputValue()) === outbound,
    'Selecting a worksite must synchronize its target without arming capture'
  );
  const pin = page.locator('#armSiteMarkers button:visible').first();
  await pin.click();
  check(
    (await pin.getAttribute('aria-pressed')) === 'true',
    'Clicking a 3D fixture marker did not select it'
  );
  await by('armSite').selectOption(outbound);
  check(
    !(await by('armCapturePanel').evaluate((node) => node.open)),
    'Changing a worksite expanded manual capture'
  );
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
  check((await data()).arms.TH.contact === outbound, 'Free end did not secure target');
  await key('KeyG');
  await idle();
  check(
    (await data()).arms.TH.base === outbound && (await data()).arms.TH.supportEnd === 'wrist',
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
  check((await panel.getAttribute('data-combined')) === 'true', 'Small arm not attached');
  check(await by('armGroup').isVisible(), 'Combined control group unavailable');
  await panel.locator('[data-drive-group="large"]').click();
  const before = await armPose();
  await key('Digit1');
  await key('KeyD');
  await idle();
  const moved = await armPose();
  check(
    moved.uuid === before.uuid && metres(before.base, moved.base) > 0.002,
    'Large-arm joint did not carry the original small-arm mesh'
  );
  await panel.locator('[data-drive-group="small"]').click();
  check((await by('armSelect').inputValue()) === 'TH_WENTIAN', 'Incorrect active joint set');
  await key('Digit4');
  await key('KeyD');
  await idle();
  const jogged = await armPose();
  check(
    metres(jogged.shoulder, moved.shoulder) > 0.002 && metres(jogged.tip, moved.tip) < 0.002,
    'Small-arm joints did not articulate while coupled'
  );
  await capture('03-coupled-arms');
  await panel.locator('[data-drive-group="both"]').click();
  await by('armGroupWrist').click();
  check((await panel.getAttribute('data-drive-group')) === 'both', 'Coordinated drive missing');
  check((await panel.getAttribute('data-view')) === 'wrist', 'Coupled wrist camera unavailable');
  await by('armExternal').click();
  if (full) {
    await by('armClose').click();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await open();
    await by('armSelect').selectOption('TH');
    await by('armModePair').click();
    check((await panel.getAttribute('data-combined')) === 'true', 'Coupling lost on reload');
    check(
      (await captureAngle.inputValue()) === '3.5',
      'Combined end did not restore small-arm capture tolerance'
    );
    check((await data()).couplers.TH.partner === 'TH_WENTIAN', 'Wrong partner restored');
    await by('armModeSurface').click();
    await by('armSite').selectOption('TH_MENGTIAN:MT_MID');
    check(
      (await by('armSelect').inputValue()) === 'TH' && (await by('armFieldAction').isEnabled()),
      'Combined operator could not target the small free end from the large-arm controls'
    );
    await by('armFieldAction').click();
    await idle();
    check(!(await by('armCaptureArmed').isChecked()), 'Automatic route left manual capture armed');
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
  // Returning a delivered small arm also retraces the carrier's rendezvous and rack routes.
  await idle(handoff ? 360000 : 150000);
  check(!(await data()).couplers.TH, 'Adapter did not return to its rack');
  await by('armSelect').selectOption('TH');
  check(
    (await captureAngle.inputValue()) === '7.5',
    'Large-arm capture angle did not persist across reload'
  );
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
    reversedBase: outbound,
    smallArmCarriedMetres: metres(before.base, moved.base),
    smallArmFreeEndMetres: metres(jogged.shoulder, moved.shoulder),
    coupledWristDriftMetres: metres(jogged.tip, moved.tip),
    full,
    handoff,
  };
}
