import { Matrix4, Quaternion, Vector3 } from 'three';
import { deriveFreeFlightInstruments, createFlightNavball } from './free-flight-instruments.js';
import { t } from './i18n.js';

// Map the shared ball's -X, +Y, +Z to helmet forward, right and up.
// All directions remain in station coordinates regardless of camera orbit.
const helmet = new Quaternion().setFromRotationMatrix(
  new Matrix4().makeBasis(new Vector3(0, 0, -1), new Vector3(-1, 0, 0), new Vector3(0, 1, 0))
);
export function evaInstruments(s) {
  const target = s.targetFoot ? s.footVector : s.hatchVector;
  const ship = {
    quaternion: new Quaternion().fromArray(s.quaternion).multiply(helmet).normalize().toArray(),
    position: [0, 0, 0],
    velocity: s.velocity,
    angularVelocity: new Vector3()
      .fromArray(s.angularVelocity)
      .applyQuaternion(helmet.clone().invert())
      .toArray(),
  };
  const nav = deriveFreeFlightInstruments(ship, {
    quaternion: ship.quaternion,
    position: target,
    port: target,
  });
  return { ship, nav };
}

export function evaDisplay(el, put) {
  let ball,
    last = -Infinity;
  const degrees = (value) => (value == null ? '—' : Math.round(value) + '°');
  return (s, force) => {
    const now = performance.now();
    if (!force && now - last < 50) return;
    last = now;
    ball ??= createFlightNavball(el.evaBall, ['X', 'Y', 'Z']);
    const { ship, nav } = evaInstruments(s);
    ball.draw(ship, nav);
    const attitude = t('航向 {heading} · 俯仰 {pitch} · 滚转 {roll}', {
      heading: degrees(nav.heading == null ? null : Math.round(nav.heading) % 360),
      pitch: degrees(nav.pitch),
      roll: degrees(nav.roll),
    });
    put(el.evaAngles, attitude);
    el.evaBall.setAttribute('aria-label', t('站体导航球') + ' · ' + attitude);
    put(el.evaSpin, Math.hypot(...nav.angularRate).toFixed(1) + ' °/s');
    put(el.evaTarget, '◇ ' + t(s.targetFoot ? '脚限位器' : '舱门'));
  };
}
