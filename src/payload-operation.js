import { makePayload, makeAirlock, disposePayload } from './payload-model.js';
import { planPayloadArm } from './payload-arm.js';
import { payloadSpec } from './payload-catalog.js';
import { siteKey } from './payload-snapshot.js';
import { placeObject } from './payload-view.js';

export function planOperation(view, { action, device, target, method, airOwner }) {
  const { api, models, sites } = view;
  const fromSite = sites.get(siteKey(device)),
    install = action === 'install',
    retrieve = action === 'retrieve',
    transfer = install || retrieve;
  const spec = payloadSpec(device),
    payload = install ? makePayload(spec) : models.get(device.id);
  const module = api.groups[airOwner];
  let door, arm;
  function dispose() {
    arm?.dispose?.();
    door?.dispose();
    if (install) {
      payload.removeFromParent();
      disposePayload(payload);
    } else if (payload && fromSite) placeObject(payload, fromSite.world);
    view.refresh();
  }
  try {
    if (install) api.model.add(payload);
    if (transfer) door = makeAirlock(module);
    const air = door && {
      type: 'airlock',
      deck: 'airlock',
      owner: airOwner,
      id: 'airlock',
      world: module.matrixWorld.clone().multiply(door.frame),
    };
    const source = install ? air : fromSite,
      end = retrieve ? air : target;
    placeObject(payload, source.world);
    arm = planPayloadArm({
      api,
      from: source.world,
      to: end.world,
      fromSite: source,
      toSite: end,
      payload,
      spec,
      obstacles: [...models.values()].filter((g) => g !== payload),
    });
    if (!arm.ok) {
      dispose();
      return { error: arm.reason };
    }
    const deploy = transfer ? 32 : 0,
      duration = arm.seconds,
      total = 2 * deploy + duration + 10;
    const targetInverse = end.world.clone().invert();
    let assisting,
      delta,
      cameraChosen = false;
    let t = 0,
      paused = false,
      manual = false,
      step = -1,
      pose,
      alignment = 0,
      trim = { x: 0, y: 0, z: 0, roll: 0 };
    const draw = () => {
      const s = t - deploy,
        f = manual ? 0.86 + alignment * 0.14 : Math.min(1, Math.max(0, s / duration));
      const doorPhase = deploy ? Math.min(1, t / deploy, (total - t) / deploy) : 0;
      const tray = door && module.matrixWorld.clone().multiply(door.pose(Math.max(0, doorPhase)));
      pose = arm.pose(f, { ...trim, release: Math.max(0, Math.min(1, (s - duration) / 10)) });
      if ((s < 0 && install) || (s >= duration + 10 && retrieve)) pose = { ...pose, matrix: tray };
      if (s < 0 || s >= duration + 10) pose = { ...pose, speed: 0, torque: 0, vibration: 0 };
      const next =
        s < 0
          ? 'extend'
          : s >= duration + 10
            ? 'retract'
            : s >= duration
              ? 'latch'
              : f < 0.12
                ? 'grapple'
                : f < 0.32
                  ? 'lift'
                  : f < 0.76
                    ? 'transfer'
                    : f < 0.86
                      ? 'approach'
                      : 'align';
      placeObject(payload, pose.matrix);
      const actual = targetInverse.clone().multiply(pose.matrix).elements;
      delta = {
        x: actual[12] * 200,
        y: actual[13] * 200,
        z: actual[14] * 200,
        roll: (Math.atan2(actual[1], actual[0]) * 180) / Math.PI,
      };
      view.follow(pose);
      if (step !== next) {
        step = next;
        if (!cameraChosen) {
          if (step === 'extend' || step === 'retract') view.focus('door', air);
          if (step === 'grapple') view.focus('track', source);
          if (step === 'approach') view.focus('site', end);
          if (step === 'align') view.focus('near', end);
        }
        view.refresh();
      }
    };
    draw();
    const canLock = () =>
      !assisting &&
      !pose.blocked &&
      alignment >= 0.9999 &&
      Math.hypot(delta.x, delta.y, delta.z) <= 2 &&
      Math.abs(delta.roll) <= 0.5;
    return {
      profile: { type: spec.type, action, delay: deploy, rows: arm.profile },
      selectCamera() {
        cameraChosen = true;
      },
      get data() {
        return {
          step,
          paused,
          manual,
          pose,
          alignment,
          trim,
          delta,
          assisting: !!assisting,
          elapsed: t + (manual ? alignment * 0.14 * duration : 0),
          total,
          canLock: canLock(),
          mode: pose.mode || arm.mode,
        };
      },
      tick(dt, realTime) {
        if (assisting) {
          const a = assisting;
          a.t = Math.min(1, a.t + realTime / 0.9);
          const u = a.t * a.t * (3 - 2 * a.t);
          for (const k in trim) trim[k] = a.trim[k] * (1 - Math.min(1, 2 * u));
          alignment = a.start + (1 - a.start) * Math.max(0, 2 * u - 1);
          if (a.t === 1) assisting = null;
          draw();
        }
        if (!manual && !paused) {
          const old = t;
          t = Math.min(t + dt, total);
          if (
            method !== 'auto' &&
            old < deploy + 0.86 * duration &&
            t >= deploy + 0.86 * duration
          ) {
            manual = true;
            t = deploy + 0.86 * duration;
            if (method === 'manual') trim = { x: 8, y: -5, z: 3, roll: 2 };
          }
          draw();
          if (pose.blocked && !manual) return 'blocked';
          if (t >= total) return 'done';
        }
        return '';
      },
      pause() {
        paused = !paused;
      },
      adjust(key, value) {
        if (!manual) return;
        assisting = null;
        if (key === 'advance') alignment = value;
        else if (key === 'assist') assisting = { t: 0, start: alignment, trim: { ...trim } };
        else trim[key] = value;
        draw();
      },
      lock() {
        if (manual && canLock()) {
          manual = false;
          t = deploy + duration;
          trim = { x: 0, y: 0, z: 0, roll: 0 };
          draw();
        }
      },
      dispose,
    };
  } catch (e) {
    dispose();
    throw e;
  }
}
