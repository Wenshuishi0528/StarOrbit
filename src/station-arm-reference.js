import { MathUtils, Quaternion, Vector3 } from 'three';
import { getLanguage, t } from './i18n.js';
import {
  armAdapterFrame,
  armCaptureFrame,
  armCoordinatesMetres,
  armInstallationFrame,
} from './station-arm-frames.js';

export { armReferenceBasis } from './station-arm-frames.js';

const sources = [
  [
    '空间站坐标系',
    'https://openstd.samr.gov.cn/bzgk/std/newGbInfo?hcno=827CA6E08AFD228C060C3C71D0DC5A7F',
  ],
  [
    '机械臂操作对象接口',
    'https://openstd.samr.gov.cn/bzgk/std/newGbInfo?hcno=D2BEB6786790C70BBB1D1E4682A1491D',
  ],
  ['天和研制论文', 'https://doi.org/10.1360/SST-2021-0507'],
  ['大臂关节设计', 'https://patents.google.com/patent/CN115401719B/zh'],
  ['大臂照料构型研究', 'https://patents.google.com/patent/CN116408802A/zh'],
  [
    '大臂抓取试验',
    'https://www.cmse.gov.cn/dmt/cbw/zrht/2022nian/2022dlq/202302/t20230223_52833.html',
  ],
  ['问天末端机构参数', 'https://robot.sia.cn/cn/article/id/4b42db7b-180b-4531-924a-07178633af5f'],
  ['问天在轨试验', 'https://robot.hit.edu.cn/2022/0808/c277a279765/page.htm'],
  ['梦天总体设计', 'https://shht.alljournals.cn/shhten/article/abstract/20230501'],
];

export function renderArmReference(container, { rig, tool, site }) {
  container.replaceChildren();
  function line(tag, text, parent = container) {
    const node = document.createElement(tag);
    node.textContent = text;
    parent.append(node);
    return node;
  }
  const install = armInstallationFrame(rig);
  const active = armCaptureFrame(tool);
  const passive = armAdapterFrame(site);
  if (install && active) {
    const scale = rig.group.getWorldScale(new Vector3()).x;
    const position = new Vector3().setFromMatrixPosition(active);
    const digits = new Intl.NumberFormat(getLanguage(), {
      maximumFractionDigits: 3,
      minimumFractionDigits: 3,
    });
    const axes = (reference) =>
      armCoordinatesMetres(reference, position, scale)
        .toArray()
        .map((v, i) => 'XYZ'[i] + ' ' + digits.format(Math.abs(v) < 0.0005 ? 0 : v))
        .join('　');
    line('h3', t('打开资料时的末端位置'));
    const code = rig.type === 'TH' ? '114' : '206';
    line('p', t('发射安装系 {code} · 米', { code }));
    line('output', axes(install));
    if (passive) {
      const type = site.family === 'large' ? '502' : '503';
      line('p', t('所选适配器 {code} · 米', { code: type }));
      line('output', axes(passive));
      const tilt = new Quaternion()
        .setFromRotationMatrix(active)
        .angleTo(new Quaternion().setFromRotationMatrix(passive));
      line(
        'p',
        t('捕获系与适配器的姿态夹角 {angle}°', { angle: digits.format(MathUtils.radToDeg(tilt)) })
      );
    }
  }
  line('h3', t('坐标与驾驶方向'));
  line(
    'p',
    t(
      '安装系固定在发射时基座端的接合中心。天和的 +Y 指向节点舱，问天的 +Y 指向资源舱。+Z 沿初始第一关节轴指向舱外，+X 按右手系确定。换基座后仍沿用这一参考。'
    )
  );
  line(
    'p',
    t(
      '501 捕获系的 +X 指出末端端面，+Z 朝相机。502 大臂与 503 小臂适配器的 +X 指入接口，+Z 沿端面指向视觉靶。503 原点在端面中心沿 −X 偏 0.5 毫米。'
    )
  );
  line('h3', t('初始捕获与最终锁紧'));
  line(
    'p',
    t(
      '靠近已选目标时，系统分别检查横向偏差、正面的轴向间距、轴线夹角和滚转误差。进入范围后自动对中并锁紧。天和大臂采用横向 100 毫米、轴向 100 毫米，角度默认 5°，可调 1–10°。问天小臂及组合自由端采用横向 40 毫米、轴向 65 毫米，角度默认 4°，可调 1–4°。'
    )
  );
  line('h3', t('支撑、换基与组合'));
  line(
    'p',
    t(
      '两条机械臂各有七个关节。换基时自由端先抓牢新接口，原支撑端随后释放。组合时大臂通过转接件连接小臂，自由端相机位于小臂。可选两臂协同，或只动其中一臂。关节限位、舱壁和太阳翼共同限制可达方向。'
    )
  );
  line('h3', t('实物依据与星轨布置'));
  if (rig?.type === 'TH')
    line(
      'p',
      t(
        '天和大臂的肩、腕俯仰关节（J3、J5）在星轨中各可转动 ±150°。这个仿真范围经过舱外抓取和避碰验证。'
      )
    );
  line(
    'p',
    t(
      '天和研制资料记录一个基座和三个目标适配器，在轨常态停泊于资源舱。星轨按本模型设定在小柱段下方双座收纳，转接件放在后部大柱段腹侧。'
    )
  );
  line(
    'p',
    t(
      '问天在轨试验遍历四个小臂适配器。梦天配置两个大臂折叠式和四个小臂适配器。两舱近节点的腹侧位置和梦天国旗旁的接口按图像判读布置，精确落点及教学路线采用模型坐标。'
    )
  );
  const evidence = {
    'documented-section': '所选工位的舱段有研制资料佐证，精确坐标由模型估计。',
    'photo-inference': '所选工位由实拍外形与论文图对照定位。',
    'illustration-inference': '所选工位按工程图示的相对位置布置。',
    'user-preserved': '所选工位保留星轨的下方双座收纳设定。',
    'simulation-shared': '星轨将这个腕端收纳座兼作问天四个小臂爬行点之一。',
    simulated: '该工位的精确周向与轴向位置为仿真取值。',
    'user-reconstruction': '此处按星轨指定的舱面圆盖位置增设大臂抓点。',
  }[site?.object?.userData?.placementBasis];
  if (evidence) line('p', t(evidence));
  const nav = line('nav', '');
  nav.setAttribute('aria-label', t('工程资料来源'));
  for (const [label, href] of sources) {
    const link = line('a', t(label), nav);
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    nav.append(document.createTextNode('　'));
  }
}
