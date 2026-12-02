# 三维宇宙数据 / Universe atlas sources

太阳系使用当前模拟时刻的几何星历。近邻恒星沿用项目的日心 J2000 星表、名称与视差质量筛选。星座和星官可以绕成员中心观察，只有两端都有空间测量值的线段参与构图。参见[恒星距离说明](../stellar-distances/README.md)。

逐星目录的复现步骤、字段精度和发布来源见 [Gaia 数据说明](stellar-sources.md) 与 [河外视场数据说明](resolved/README.md)。

## 银河系的目录恒星

基础星场用 19,286 颗通过测距质量筛选的 Hipparcos 恒星。「全部目录恒星」增加 Gaia DR3 J2016.0 天体测量样本，保留正视差、视差与标准误差之比至少 5、RUWE < 1.4 且有 G 波段测光的源。图集按视差倒数估计距离（pc = 1,000 / 视差毫角秒），颜色采用可用的 BP−RP。离线样本按邻近距离和 Gaia 的 random_index 选取，按 source_id 去重。此选择更容易收录具有良好天体测量解的源。[Gaia DR3 数据表说明](https://dc.g-vo.org/tableinfo/gaia.dr3lite) · [Gaia DR3 署名与许可](https://gaia.aip.de/metadata/gaiadr3/)

本版离线收录 192,455 个 Gaia DR3 源。近邻集合含 92,588 条，收齐视差至少 25 mas 且通过上述条件的源，对 10 至 25 mas 的范围取 `random_index < 450000000`。全天集合取 `random_index < 1000000`，共 100,048 条；两个集合有 181 个相同源。与已经收录的 HIP 星表通过官方最佳邻居表对照，2,484 个 Gaia 源与基础层重复。在两层同时显示时合计 209,257 个目录对象，另有太阳。[Gaia EDR3–Hipparcos2 原始对照表](https://cdn.gea.esac.esa.int/Gaia/gedr3/cross_match/hipparcos2_best_neighbour/Hipparcos2BestNeighbour.csv.gz)

在线模式向 GAVO TAP 查询同一质量条件下的当前日心方向，以 1° 为锥半径。每页最多载入 1,500 条，以 64 位源编号排序和续查，每个天区最多六页。Gaia 数据来自 ESA Gaia 任务，由 Gaia 数据处理和分析联盟（DPAC）处理。DPAC 的经费来自参与国机构，尤其是参与 Gaia 多边协定的机构。[GAVO 数据服务](https://dc.g-vo.org/tap) · [CC BY-NC 3.0 IGO](https://creativecommons.org/licenses/by-nc/3.0/igo/)

## 近邻星系天区的单个点源

| 天区 | 目录 | 独立目录编号 | 实测数据 | 三维纵深 |
| --- | --- | ---: | --- | --- |
| M31 仙女座 | LGGS | 371,511 | 赤经、赤纬、V 星等及 B−V | 视线与星系模型盘面的交点 |
| M33 三角座 | LGGS | 146,529 | 赤经、赤纬、V 星等及 B−V | 视线与星系模型盘面的交点 |
| 大麦哲伦云 | OGLE 经典造父变星 | 4,713 | 赤经、赤纬及可用的平均 V 与 V−I | 星云标称距离 |
| 小麦哲伦云 | OGLE 经典造父变星 | 4,954 | 赤经、赤纬及可用的平均 V 与 V−I | 星云标称距离 |

Massey et al. (2006), AJ 131, 2478 提供 M31 的 371,781 条、M33 的 146,622 条视场测光记录。星轨按 LGGS 原始编号合并同名测量，分别减少 270 条与 93 条。图上保留实测天球方向，沿视线的深度缺少逐星测量。视场覆盖有限，其中包含银河系前景星，带编号的点源还有可能在望远镜分辨率内混合。[原论文](https://arxiv.org/abs/astro-ph/0602128) · [CDS/VizieR 数据表 J/AJ/131/2478](https://doi.org/10.26093/cds/vizier.51312478) · [CDS 使用条件](https://cds.unistra.fr/vizier-org/licences_vizier.html)

Soszyński et al. (2015), Acta Astron. 65, 297 与 (2017), 67, 103 描述 OGLE 麦哲伦云经典造父变星样本。图集中保留 OGLE 原始标识，星点颜色为测光色指数的视觉映射。四个天区合计 527,707 个独立编号。[OGLE 大麦哲伦云原表](https://ogle.astrouw.edu.pl/ogle/ogle4/OCVS/lmc/cep/) · [OGLE 小麦哲伦云原表](https://ogle.astrouw.edu.pl/ogle/ogle4/OCVS/smc/cep/)

## 银河与本星系群

银河模型使用银道面、约 10 万光年直径的星盘、距银心约 2.6 万光年的太阳位置和中央棒状核球。银道基向量与星际导航图相同。星系体积中的亮度、旋臂、尘带与成星区是示意重建。银河盘和可转到背面的河外星系均不使用虚构的实测逐星坐标。[Chandra 银河示意图](https://www.chandra.harvard.edu/resources/illustrations/milkyWay.html) · [ESA 银河结构](https://www.esa.int/cs/media/anatomy-of-the-milky-way)

McConnachie (2012), AJ 144, 4，2021 年 1 月修订版。读取 FITS 表中的 J2000 位置与距离模数，按目录距离模数换算为光年。114 个额外近邻星系以观测中心点显示，另外六个主要目标采用同一汇编的距离。排除了以星号标注的候选项。没有光学尺度数据的目标仅显示目录点。`nearby.json` 各列为名称、赤经度、赤纬度和光年。[目录与 FITS 下载](https://www3.cadc.hia.nrc-cnrc.gc.ca/en/community/nearby/) · [原论文](https://arxiv.org/abs/1204.1562)

M31、M81、M87 分别采用 NASA 哈勃目录的约 250 万、1160 万、5400 万光年。部分星系坐标、光学长短轴与长轴方位角来自本项目固定版本 OpenNGC，Mattia Verga 和贡献者，相关适配数据保留 CC BY-SA 4.0。外形比例用于重建可旋转的示意体积，角尺寸随波段和等光度面而异。小尺寸星系以点显示。[M31](https://science.nasa.gov/mission/hubble/science/explore-the-night-sky/hubble-messier-catalog/messier-31/) · [M81](https://science.nasa.gov/mission/hubble/science/explore-the-night-sky/hubble-messier-catalog/messier-81/) · [M87](https://science.nasa.gov/mission/hubble/science/explore-the-night-sky/hubble-messier-catalog/messier-87/) · [OpenNGC 版本与许可](../../docs/deep-sky-catalog.md)

### 仙女座盘面 / Andromeda ultraviolet and infrared maps

仙女座薄盘的紫外亮度图来自 GALEX GR6/7 的 134.4–178.6 nm 远紫外观测。它记录了明亮年轻星族所在的斑块与环段，也受到尘埃消光、前景恒星、核球恒星的影响。项目依据一个固定倾角把天空图像反投影到薄盘上，供不同视角使用；立体厚度、遮挡和可见光配色仍是示意。显示值经过非线性拉伸，仅供结构观察。[GALEX 观测档案](https://galex.stsci.edu/gr6/) · [Hubble PHAT 团队对紫外形态和近期成星区域的比较](https://doi.org/10.1088/0004-637X/805/2/183)

**Credit and reuse:** GALEX / NASA / STScI (MAST). HiPS by M. Buga (CDS), CNRS/Unistra, DOI 10.26093/cds/aladin/27bp-2en. StarOrbit adapted a cutout by foreground suppression, deprojection and intensity scaling. The CDS HiPS and this derived map are available under ODbL 1.0, independently of the application license. Projected visible colors and disk thickness are illustrative. [CDS HiPS record](https://doi.org/10.26093/cds/aladin/27bp-2en) · [CDS metadata and license](https://alasky.cds.unistra.fr/GALEX/GALEXGR6_7_FUV/properties) · [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) · [MAST data terms](https://archive.stsci.edu/publishing/data-use)

下载 [900 × 900 的 ICRS/TAN 浮点 FITS 图像](https://alasky.cds.unistra.fr/hips-image-services/hips2fits?hips=CDS%2FP%2FGALEXGR6_7%2FFUV&width=900&height=900&fov=3.6&projection=TAN&coordsys=icrs&ra=10.684792&dec=41.269056&format=fits)，然后运行 `node assets/universe/prepare-m31.mjs fuv M31-FUV.fits`。脚本校验图像像元的 SHA-256。从 ICRS 中心 (10.684792°, +41.269056°) 出发，长轴方位角取 37.7°（北向东），倾角取 77.5°，长半轴角取 177.83′ / 2。盘面 +X 指向东北，+Y 指向东南远侧。根据 FITS 头中 TAN 投影和像元尺度采样，经十字中值滤波、外场背景扣除、双线性采样和 asinh 拉伸，生成 `m31-fuv.json` 的 384² 灰度图。文件按 +Y 方向逐行储存，+X 方向逐列储存，供 WebGL 直接采样。[倾角和长轴方位角依据](https://doi.org/10.1093/mnras/sty082)

另一张图采用 AllWISE W3 的 12 µm 中红外发射。尘埃和多环芳烃在这一波段较亮。盘面纹理描出与这些成分相关的环和云团；辐射场强度、恒星连续谱与视线叠加也会影响亮度。软件用它给可见光尘带提供相对分布，显示的消光强度和盘面深度来自模型。两张图共用同一个 FITS 天球投影、盘面坐标和像元中心。[WISE 仪器和波段](https://irsa.ipac.caltech.edu/onlinehelp/wise/wise/overview.html) · [WISE 星系图集的 W3 波段解释](https://arxiv.org/abs/1210.3628)

**AllWISE acknowledgment.** Data products from WISE (UCLA and JPL/Caltech) and NEOWISE (JPL/Caltech), funded by NASA, via IPAC. AllWISE W3 HiPS by T. Boch (CDS), CNRS/Unistra. The derived disk map retains the HiPS ODbL 1.0 license. StarOrbit selected the field, suppressed isolated foreground sources, subtracted the background, deprojected and stretched the image. [AllWISE acknowledgment and citation](https://wise2.ipac.caltech.edu/docs/release/allwise/expsup/sec1_6b.html) · [CDS HiPS record](https://doi.org/10.26093/cds/aladin/na1n-03) · [CDS metadata and license](https://alasky.cds.unistra.fr/AllWISE/W3/properties) · [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/)

下载 [W3 浮点 FITS 图像](https://alasky.cds.unistra.fr/hips-image-services/hips2fits?hips=CDS%2FP%2FallWISE%2FW3&width=900&height=900&fov=3.6&projection=TAN&coordsys=icrs&ra=10.684792&dec=41.269056&format=fits)，运行 `node assets/universe/prepare-m31.mjs dust M31-W3.fits` 可复现 `m31-dust.json`。脚本分别校验两套数据的像元 SHA-256，以及公共的坐标方向、参考位置和像元尺度。

两张衍生地图可分别读取，以原始字节强度按行排列。[GALEX FUV 地图](m31-fuv.json) · [AllWISE W3 地图](m31-dust.json)

## 河外巡天

- **2MRS**。Huchra et al. (2012), ApJS 199, 26。HEASARC 的 `twomassrsc` 表，选取太阳系质心系退行速度 700–25,000 km/s，保留此区间全部 43,134 个星系的原始 2MASS 编号和 Kₛ 星等。可用完整编号搜索，或在图中点选。按低红移近似 `d = v/H₀` 使用 H₀ = 70 km/s/Mpc。星系本动使邻近天体的红移距离尤其不确定。亮度限制和遮蔽带会影响图上分布。[HEASARC 表说明](https://heasarc.gsfc.nasa.gov/W3Browse/catalog/twomassrsc.html) · [原论文](https://doi.org/10.1088/0067-0049/199/2/26)
- **DESI EDR EPO Viz v1.0**。DESI Collaboration et al. (2024), AJ 168, 58。对原始 TARGETID 作确定性抽样，保留 9,894 个星系和类星体。使用官方目录给出的现今共动直角坐标（十亿光年）及示踪天体类型。方向覆盖 20 个早期观测天区，锥体间的空白表示本样本缺少观测。数据适配保留 CC BY 4.0。完整致谢随源码和软件界面分发。[数据与坐标说明](https://data.desi.lbl.gov/doc/releases/edr/vac/epoviz/) · [论文](https://doi.org/10.3847/1538-3881/ad3217) · [DESI 原始署名与许可](https://data.desi.lbl.gov/doc/acknowledgments/) · [随包完整致谢](desi-acknowledgment.json)

2MRS 图层的点亮度参考消光校正后的 Kₛ 等光度线星等（HEASARC 字段 `ks_mag_0`），按相对太阳的估算距离连续着色，从近端的暖金色过渡到远端的蓝色。DESI 图层按官方 TRACER 字段分类着色，紫色代表类星体（QSO），青色代表发射线星系（ELG），珊瑚色代表亮红星系（LRG），金色代表亮星系样本（BGS）。这些颜色用于读图。每个点的中心对应一条记录，点的大小随画面尺度调整，密集区的柔光来自多个观测点在屏幕上的重叠。

可观测宇宙尺度的三条参考圆取今天约 463 亿光年的共动半径，以太阳附近的观测位置为原点。它们用于读尺度。切换中心不会把这些以我们为观察者测定的数据重新解释为另一位观察者的观测。[DESI 对可观测宇宙尺度的说明](https://www.desi.lbl.gov/2026/11/15/fifty-years-of-cosmic-cartography-in-your-hands/)

## 复现

- **Gaia DR3**。运行 `node assets/universe/stellar-fetch.mjs <缓存目录>` 下载两组带质量筛选的记录并自动打包。使用已有缓存时，也可直接运行 `node assets/universe/stellar-prepare.mjs <缓存目录>`。打包器将同一编号合并，并载入 ESA 的 Hipparcos2 对照表。
- **LGGS 与 OGLE**。取 VizieR 的 `J/AJ/131/2478/table4`、`table5`，按 LGGS 编号、Vmag、B−V 列顺序保存完整 TSV，命名为 `table4.tsv`、`table5.tsv`。从 OGLE 的两个目录分别保存 `ident.dat` 与各脉动模式的 `cep*.dat`，给文件名加上 `lmc-` 或 `smc-`。在同一输入目录备齐后运行 `node assets/universe/resolved/prepare.mjs <输入目录>`。

河外巡天及星系位置的复现步骤如下。

1. 下载 [DESI v1.0 原始 gzip](https://data.desi.lbl.gov/public/edr/vac/edr/epoviz/v1.0/EDR-Viz-Outreach-VAC.csv.gz) 和上述 McConnachie 目录提供的 2021 FITS 表。
2. 对 [NASA HEASARC TAP](https://heasarc.gsfc.nasa.gov/xamin/vo/tap/sync) 发送 ADQL 查询 `SELECT ra,dec,radial_velocity,ks_mag_0,name FROM twomassrsc WHERE radial_velocity BETWEEN 700 AND 25000`，设置 `MAXREC=50000` 并保存默认 BINARY VOTable 响应。这个数据发布版提供 43,134 个满足条件的观测值。
3. 在项目根目录运行 `node assets/universe/prepare.mjs EDR-Viz-Outreach-VAC.csv.gz 2mrs.xml NearbyGalaxies_Jan2021_PUBLIC.fits`。程序校验 DESI 和近邻 FITS 源的 SHA-256，继而重新生成三个 JSON。

巡天运行数据使用小端 Float32 XYZ。DESI 另附一字节的类型和八字节无符号 TARGETID，保证原始身份整数精度。网页按需加载数据，单文件离线版内置同一批记录。
