# 星轨维护与交接 / StarOrbit handoff

v2.03 普通版新增[舱外实验](使用说明.md#舱外实验)。入口在舱体组合的舱外作业组。仪器安装、转运、仿真和记录格式见[模型说明](docs/payload-physics.md)及[验收范围](docs/verification.md)。

v2.02 更新天和、问天和梦天的三角主梁，恢复巡天十字翼，重建神舟轨道舱门，核对问天舱外接口。[资料辨析与复现](docs/station-realism.md)

v2.01 为中国空间站增加可切换的在轨外观和神十六绕飞预设，沿用现有装配图与打印源件。[参考和构建](docs/station-realism.md) · [验证](docs/verification.md)

v2.00 在星空影像加入罗曼首批七件作品。[图源与处理](assets/roman/README.md) · [核验](docs/verification.md)

v1.99 在显示层更新天和、问天、梦天的六片柔性太阳翼。回归用原始模型校验正反面、受光采样及机械臂避障范围。[结构与参考图](docs/station-wings.md)

v1.98 天和独立大臂必须天顶换座后才能上人。远景裁面随距离调整。[操作说明](使用说明.md#航天员出舱)

v1.97 分开新调姿和历史路线的翼角处理，新增无喷气上下臂与载人送返。[操作说明](使用说明.md#航天员出舱)

v1.96 简易导览共 15 页，新增机械臂与出舱练习，更新详细手册和帮助搜索。

v1.95 增加舱体扶手、作业灯、舱门开关和脚板安装方向，出舱期间轨道背景跟随主时钟。[操作说明](使用说明.md#航天员出舱)

v1.94 从天和节点舱出舱，可用 SAS 稳姿、RCS 飞行，登上单臂或组合臂进行六轴驾驶。[操作说明](使用说明.md#航天员出舱)

v1.93 普通版新增可调密度的目录恒星、按天区在线增补 Gaia、近邻星系天区中的观测点源和独立的背景星系图层。普通版从太阳系总览进入，顶部「探索尺度」直达不同范围。[操作说明](使用说明.md#太阳系视图) · [图集数据](assets/universe/README.md)

v1.92 普通版默认打开太阳系，可连续缩放到宇宙尺度。[探索操作](使用说明.md#太阳系视图)

v1.91 将暂停与收纳移到机械臂工作台顶部。

v1.90 普通版将机械臂作业所需翼角与追日控制分开保存，暂停、舱外停稳和退出工作台后短翼可追日。[操作说明](使用说明.md#机械臂作业)

v1.89 普通版「机械臂作业 → 舱面抓点」可将大臂移到天顶上方，换用腕端驾驶，再按 Home 收纳。天和短翼的固定轴套嵌入小柱段侧壁。前锥六台控制力矩陀螺以张军等论文图 3 核对单机，以神舟十六号绕飞照核对靠天顶一台的竖装姿态和斜撑。隐蔽支点与局部尺寸按缩尺估算。[模型与参考图](docs/station-arms.md#天和前锥的控制力矩陀螺) · [核验记录](docs/verification.md#v189-天和天顶作业与舱体模型)

v1.88 普通版可直接选取目的接口，自动交替支撑、跨舱接送小臂，移动途中也可在下次锁紧后改道。天和天顶接口、问天与梦天腹侧接口已回到各自中线，问天工作舱增加贴舱大臂座。专用转位机构、天和前锥陀螺、问天小臂、天和太阳翼和梦天国旗均已更新。[本版核验](docs/verification.md#v188-机械臂抓点与舱外模型)

v1.87 普通版简化腕端驾驶，增加按真实接口筛选的抓点引导与分步相机搬运。近限位时会先尝试沿指令方向减速，具体对照见[本版验收](docs/verification.md#v187-机械臂工作台)。

v1.86 复核普通版舱外作业。机械臂在抓放期间可收起教学设备或发起归位，航天员可在穿越舱口时折返。舱段转位确认后即保存装配及随舱设备。工作台加载时也会保留相机与按键的归属。[本版验收](docs/verification.md#v186-舱外作业复核)

v1.85 普通版在「中国空间站 → 舱体组合 → 舱外作业」集中提供机械臂、舱段转位和航天员出舱。问天、天和及每个神舟实例都有独立出舱口。问天气闸优先选择本舱小臂，乘员可选大臂、小臂或已连接的组合臂，回舱自动拆下脚架。三舱适配器随舱装配，可一键接合两臂并选择参与运动的关节组。作业窗顶部「技术资料」可查看坐标系与依据。[操作](使用说明.md#机械臂作业) · [三舱布置](docs/station-arms.md#小柱段初始停泊与三舱抓点)

v1.84 修复巡天两侧太阳翼三角支架的斜边。

v1.83 使用 v1.79 封存模型作为天和、问天和梦天外表的基准，巡天和机械臂以 v1.82 为基准。实验舱加粗的是两翼之间的公共双轴机构。

v1.82 更新普通版与制造模型中的天舟太阳翼连接架，左右各两个通孔。

v1.81 重做六型航天器的十二处太阳翼根部。天和使用光顺舱段，问天与梦天的尾部回转机构保留两轴。普通版见「太阳翼控制」，可编辑源为 `models/china-space-station/robot-arms/Station-Exterior.blend`。[三舱实拍与打印模型](docs/station-arms.md#三舱实拍与打印模型)

v1.80 重建四个活动舱体的外表与翼根。普通版从「舱体组合」打开机械臂作业或双臂收纳，腕端驾驶沿用飞行键位。整站可编辑源为 `models/china-space-station/robot-arms/Station-Exterior.blend`。[模型与资料](docs/station-arms.md) · [操作](使用说明.md#机械臂作业)

v1.79 将天和大臂移到小柱段下方，增加三舱抓点、换基座、原路归位、组合转接件和机械臂键位表。普通版入口为「中国空间站 → 舱体组合 → 机械臂作业」。[模型依据](docs/station-arms.md) · [操作与键位](使用说明.md#机械臂作业)

v1.78 重建天和大机械臂两端的捕获器与配套目标适配器。普通版「机械臂作业 → 末端近景」可以绕接口观察。[建模依据](docs/station-arms.md#天和末端与适配器)

v1.77 重做天和与问天机械臂，操作入口在普通版「舱体组合」。[作业说明](使用说明.md#机械臂作业)

v1.76 增加 NASA 云图日期范围与访客留言板。公开发表使用 Cloudflare Workers 免费套餐的留言接收服务，部署配置见 [留言服务](services/guestbook/README.md)。

v1.75 调整星官、星座和编号天体的叙述次序，加入逐星测量记录及目录交叉编号。[操作入口](使用说明.md#按需高清星空与影像选择) · [本版验收](docs/verification.md#v175-天体故事与观测出处)

v1.74 的天体资料直接展示文化故事、命名或观测史，西方星座目录可按星图来历、天赤道和黄道位置分组。[操作入口](使用说明.md#按需高清星空与影像选择) · [本版验收](docs/verification.md#v174-天体故事与西方星座分类)

v1.73 的右键卡片与「浏览星空影像与资料 → 天体资料」共用天体正文。[本版验收](docs/verification.md#v173-天体资料与右键阅读)记录两个入口和构建检查。

v1.72 的巡天取景与月球观测采用同一套 2K 底图和 16K 可见光切片。[月面素材](assets/moon/README.md)记录来源与制图方法，[本机验收](docs/verification.md#v172-月面高清细节)记录构建和渲染对照。

v1.71 增加四语天体和星图导读，巡天右键对准后固定十字线。目录覆盖和指向验收见[验证记录](docs/verification.md)。

v1.70 的操作见[使用手册](使用说明.md)，覆盖驾驶舱引导、巡天计划、天区定位和分视图图源。Windows 本地构建的验证范围见[验证记录](docs/verification.md)。

v1.69 本机专业版入口为 StarOrbitPro.html。浏览器和命令行共用轨道、电热与影像调度模型。用湖泊示例比较同一颗星的原图直传和在轨筛选，或用归档空间站 OEM 回放并比较轨道。工程接口和当前验收分别见[数据格式](docs/formats.md#专业版任务与结果)与[验证记录](docs/verification.md#v169-观测与数传)。

v1.67 主画面默认开启星图标注，舱段名称自动避让。网页版与本机版的 ES 模块入口及静态依赖合计约 7.33 MB。默认地理标注还会请求约 4.30 MB 的图集。大型数据与功能页按需加载，单文件版内联全部内容。`npm test` 并行运行 `tests/suite.json` 并汇总失败；`npm run lint` 为 ESLint；Python 测试优先使用 `.venv`（`npm run setup:python`）。

v1.66 地表漫游、观星主画面和地面望远镜默认开启星图标注，并按设备能力加载最高 16K 的银河。天体观测支持切换星图体系、标注和图源。地理标注和巡天取景天体标注默认开启。打开巡天取景时主相机近看望远镜，外景视锥默认 8×。星图默认显示赤道坐标网、黄道及全部已收录深空目标，标注密度为 0.95。

v1.65 优化观星主画面的大幅环顾。大窗口拖动与桌面 WebKit 的结果见 [验证记录](docs/verification.md)。

v1.64 本机版优化地表观测。山体离屏缓存、标注遮挡和地形后台生成供地表主画面与望远镜共用。

v1.63：哈勃与韦伯作品的默认色彩以官方发布图为参考，已有离线瓦片沿用原数据。

v1.62：地面望远镜小窗和展开取景横拖时保持画幅角度。

v1.61：星星观察主画面仰角可停在正上方 90°，松开再上拖可跨过天顶。

v1.60：星星观察主画面按当地方位与仰角转向，左右环顾时地平线保持水平。

v1.59：星星观察主画面与望远镜支持跨天顶连续转向。

v1.58：iPhone 与 iPad 分阶段加载天气记录、地球底图和银河，精细画质沿用局部高清地景。

v1.57：漫游架设与星星观察共用独立地面望远镜，支持连续变焦、巡天影像、观测环境和精确选点。

v1.56：地表观测新增地面望远镜、当地天体指向与跟踪、目镜、恒星视星等、共享卫星目录筛选及分级过境标注。

v1.55：共享星空影像详情加入四语图解、天体背景、成像说明及天球坐标。

v1.54：主画面、巡天与照片共用 ESA/Hubble 图集、分级瓦片和离线天区。

v1.53：8K 总览近看与地表下降、返回，地景库共享缓存、列表与批量删除。

v1.52：NASA 覆盖核查并行处理，五种云图下载共用进度显示。

v1.51：NASA 云图库使用 SatCORPS 浏览器的时次目录，并支持下载前查看官方云相图。

v1.50：韦伯红外增加可选底图，默认为原银河。

v1.49：本机版加入共享星空影像目录、取景定位和离线天区。

v1.48：网页、便携及本机版默认使用本地生成的极光。

v1.47：导览避让完整标签与操作区，手册支持定位到控件并返回原节。

v1.46：帮助包含 13 页简易导览、11 章详细手册及巡天双目标示例；完整组合含两艘神舟和一艘天舟。本次为本地改动。

v1.45：恢复原仓库公开与统一发布，更新中英文介绍及中国星官图像展廊。发布状态与检查结果见 docs/v1.45-release.md。

当前本机v1.42：恢复v0.91固定小地图配色及无描边昼夜阴影；预测默认最低仰角恢复5°，显示最高点昼夜计数。官方11月9日OEM经独立Skyfield/JPL核验：10°筛选下无夜间过境，0°有4次，5°有2次；轨道进动没有冻结。本批未发布。当前核查详见docs/v1.42-orbit-audit.md。

上一批本机v1.41：阳台与过境独立入口共用查询，新增一周、统一时间和摘要、修复历史回放。本批未发布。

本机目录已统一：本仓库是唯一开发与桌面运行根；历史展示归档工作副本在`publish/public`，受`.gitignore`隔离。原迁移目录与3D打印运行副本在完成验收后退出使用；恢复清单见`output/cleanup-current.json`指向的记录目录。目录整理后的运行基线为v1.39；上一批本机v1.40：默认500米白天地表、共享小地图、区间外摄动轨道接续、一天步进与前后高仰角搜索（默认≥60°可调、按当地昼夜筛选）。完成范围与构建摘要见docs/v1.40-validation.json；本批已获授权同步GitHub与Pages，发布状态见v1.40验收记录。

上一批次v1.39：星际导航简易／完整版、共享画布实时DPR与全幅渲染；已同步桌面、私有GitHub源码与公开Pages，线上v1.39操作和资源摘要通过；详见docs/v1.39-validation.json。


上一批 v1.37：地球观测增加NASA多光谱、昼夜地表温度、同源ETOPO海底高程及304,632条USGS MRDS历史矿点。入口为天体观测→地球。影像固定为2026-10-24至31日八日合成；矿产是独立叠加层，非现代储量统计。本批源码与公开网页版已分别推送，Pages部署成功，线上构建及新增数据摘要核验一致。线上Chrome受WebGL 2初始化限制，实际三维操作以同构建本机验收为据。验收见docs/v1.37-validation.json。

**当前文档基线：v1.45 · 作者：Wenshuishi · 核对日期：2026-11-09**

本批 v1.36 统一随视野卫星影像、高程分级加载与共享缓存，加入范围控制、分别清理和移动恢复；地表增加位置小地图并沿用主页云图设置。2025年500米夜景成为默认，保留2024和2016选项，新增AVIF资源按需加载。v1.34–v1.35的共享世界与地形遮挡修改继续保留。发布与桌面同步状态、实际验收范围以[验证指南](docs/verification.md)及本批记录为准。

## 当前接手入口

| 需要完成的工作 | 从这里开始 |
| --- | --- |
| 了解软件、运行版本和入口 | [README](README.md)、[使用手册](使用说明.md) |
| 确认当前功能与限制 | [产品基线](docs/product-scope.md) |
| 修改模块或追踪数据流 | [系统架构](docs/architecture.md) |
| 修改导入、快照或存储 | [格式与兼容](docs/formats.md) |
| 环境安装、构建、发布和恢复 | [开发与发布指南](docs/development-release.md) |
| 确认当前测试状态和未测项 | [验证总览](docs/verification.md) |
| 查找历次变化与证据 | [CHANGELOG](CHANGELOG.md)、[技术与历史索引](docs/README.md) |

当前版本与发布状态应分别核对：`package.json` 的 `displayVersion` 是源码显示版本；本机启动器实际运行目录、网站 `version.json` 和 GitHub Release 各有自己的产物。不要仅凭 README、旧交接中的版本或“正式版”标题判断它们已经同步。源码仓库的 `AGENTS.md` 更新约定继续适用；该开发指令文件不随便携包分发。

## 维护时优先核对

- 主场景导航球、自由飞行与交会对接训练的控制状态和存档各自独立。变更共同键位或姿态计算时，检查三个入口及输入焦点切换。
- 星空体系与界面语言、星空影像来源独立；星官数据采用清代整理基线，图像为现代教学意象。修改时同时核对三垣二十八宿导航、搜索／准星、旧场景默认西方及照片来源；不要给中国体系套用西方边界。
- 地球、星空和缓存供主画面、巡天和照片共用。数据切换需核对实际纹理、取消／失败恢复、资源释放及离线回退。
- 文档当前说明与历史证据分别维护。功能或默认值变更时，更新对应手册、产品条目及必要格式／架构章节；历史验证仍保留原来的版本和条件。
- 已知缺口、当前待验证项和版本证据集中在[验证总览](docs/verification.md)，发布与恢复步骤集中在[开发指南](docs/development-release.md)。本页不再逐版复制同一批测试结果。

## 历史交接记录

**以下内容是历史记录，已经不作为当前操作指令或待办。** 原文中的“继续同步”“发布”“不要推送”、当时的授权、临时端口、备份位置和测试结论，仅描述对应日期与版本。它们不授予新的发布权限，也不说明相应服务、备份或验证结果在当前仍有效。保留原文便于追溯；当前工作从上面的现行入口开始。

### 2026-10-29 — v0.79 unified date/time input

- During the authorized GitHub/web synchronization, the user requested a small date/time editing change. Merged the date and clock into one ordered field with continuous arrow-key navigation; preserved 12/24-hour preferences and UTC+8.
- v0.78 was deployed at commit 7ea544e; its public script hash matched the local web build. Continue the same synchronization request with v0.79 after validation.

### 2026-10-29 — v0.78 GitHub and web synchronization

- After local validation, the user authorized synchronizing v0.78 to GitHub and Pages. Publish the existing batch without another version increment.
- Use the main branch and its existing Pages workflow; verify the deployed version and hashed bundle against the local web build.
- The v0.78 local-validation record below and docs/v0.78-validation.json describe the pre-publication stage.

### 2026-10-29 — v0.78 DFH-1 historical reconstruction (local)

- Replaced the old three-angle historical solution with a Jiuquan launch-plane prior, newspaper pass-time reconstruction and secular plane/perigee drift. Geometry remains 439 × 2384 km / 68.5°, with the reported 114-minute period distinguished from the empirical phase period. See docs/v0.78-details.md.
- 33 pass times on Apr 25/26/29 calibrate the model; 14 other times on Apr 27/30 and May 1/2 check it. This is an empirical reconstruction, not measured ephemerides, a blind test, or an ascent simulation.
- Full tests/builds, hashed assets, modern-branch invariance, numerical derivatives and independent subagent review passed. Installed runtime and launcher are v0.78; localhost serves the matching bundle. Safari refresh was not forced while the user was actively switching pages.
- No GitHub push, Pages deployment, or Release in this batch. Retain local modifications for the next authorized publication. Backup: output/dfh1-orbit-audit/runtime-backup-v0.77.


### 2026-10-28 — v0.68 publication

- User explicitly authorized GitHub synchronization, web deployment and the latest Release after local v0.68 validation. Publish the existing batch without another version increment.
- Use the existing main/Pages workflow and package-portable script, including the macOS launcher, and update the Latest release from v0.38 to v0.68.
- Existing full tests, six SATCORPS tests, builds, browser validation and independent reviews passed; retain the previous local-validation record below.

### 2026-10-28 — v0.68 unified data resources (local)

- Reworked NASA/GitHub cloud, NOAA aurora and mission-specific orbit updates into a single Data & resources dialog, with explicit download/use actions and persistent per-source outcomes. NASA remains visible on web with the local-service requirement explained.
- Added default-on, optional FIFO cache eviction across browser resource types; protect active, pending, favorite, all-mission selected and preset-referenced records. NASA shared disk derivatives remain separately measured and retain their existing two-image policy.
- Reuse duplicate requests, HTTP validators, content hashes, unchanged GP/OEM data and NASA preflight data blocks. Throttle progress/history work and suspend hidden 3D rendering while the modal is open.
- Independent subagent reviews found and resolved NASA recovery/cleanup races, misleading partial-check states, pending texture eviction, manual-delete resurrection and history invalidation on language/mission changes. Regression tests cover these cases.
- Full npm tests, six SATCORPS tests, offline/web builds, web asset validation and diff checks passed. Browser tests used an isolated synthetic NASA helper; a real NOAA web download succeeded, while a blocked direct CSS source retained the bundled orbit and provided a fallback path. No claim that live NASA's newest product was downloaded in this batch.
- Synced sources and HTML to the installed runtime; metadata is 0.68, codesign and launcher checks passed. Reloaded the local service on port 8771 while preserving the existing NASA image. Backup: output/runtime-backup-v0.67-to-v0.68. See docs/v0.68-details.md and docs/v0.68-resources.png.
- No commit, GitHub push or deployment in this batch. Published main/Pages remains v0.67 at 301642152be6212393a791a65cbe96f657cdb7cf; portable Release remains v0.38.

### 2026-10-27 — v0.55 DFH-1 live telemetry

- Added deterministic reference Sun/IR probes, 10-second experimental commutator and 880–1320 Hz FM audio.
- Kept historical recording as an independent backend; complete music+telemetry cycle is future work.
- Integrated simulation attitude/time gating and waveform panel; all four languages supplied.
- Numerical and lifecycle tests are included in npm test. See docs/v0.55-details.md for scientific assumptions and source links.
- Local build/runtime synchronization and browser checks are recorded in docs/v0.55-validation.md.
- No push or release authorized in this batch.


### 2026-10-27 — v0.56 city labels

- Added cumulative city tiers with tier 1 selected by default, using the pinned Natural Earth populated-places source.
- Shared capital/city anchors retain the Beijing star and avoid duplicate names; boundaries and regions are unchanged.
- Reuses existing glyph atlas, batch, layout throttling and label cap. Settings and scene imports include city preferences.
- Builds and local runtime updated to v0.56; v0.55 telemetry changes retained. No GitHub push requested in this batch.

### 2026-10-27 — v0.57 soft layered aurora

- 4K retains the original nine shells. 8K uses three bounded polar height surfaces, broad diffuse emission, narrow bright arcs and faint upper red glow.
- Shared 8 KiB base noise, one draw batch, 24,576 triangles; adaptive path uses 16,384 triangles. Source changes rebuild geometry; off/4K releases high-only resources.
- Numerical, lifecycle and browser checks cover local/NOAA/empty data, pause/seek, effective speed, HDR fallback and repeated quality changes. Code and visual subagent reviews completed.
- See docs/v0.57-details.md and docs/v0.57-performance.json for methods, sources and measurements.
- Source/web/local app use v0.57. GitHub remains at the previously published version; no push requested in this batch.
- Final validation: npm test, targeted aurora tests, offline/web builds, web-build asset validation and git diff --check passed. Final browser run passed all 21 checks with no GL errors.
- Synced 43 changed/new files and generated HTML to the installed runtime with SHA-256 equality checks. Updated application metadata to 0.57; ad-hoc signature verification and launcher --check passed at port 8771.

### 2026-10-27 — v0.58 volumetric aurora

- Replaced the experimental horizontal/curtain meshes with a bounded emissive-volume pass, controlled by a cached two-hemisphere footprint and altitude profile. Removed the superseded mesh source/tests.
- Green veils curl and spread with height; faint upper red and localized lower pink-violet emission share the volume. Original 4K shells remain intact.
- 1024×512 RGBA8 footprint with mipmaps; volume buffer capped at 960×640, at most 24 samples per visible shell segment (16 under adaptive protection). Static camera/time reuses integrated light; footprint updates at most 4 Hz during playback.
- Research and five orbital image/video references: docs/aurora-research.md. Current tests and measurements: docs/v0.58-details.md.
- Code/performance and visual subagent reviews applied: hemisphere mip seam guard, fixed shell-top fade, local secondary arcs and height-dependent spreading.
- No GitHub push or Release requested in this batch; published web remains v0.54.
- Final validation: npm test, offline/web builds, web asset validation and git diff --check passed; 26 browser checks passed, including midnight continuity. Local GPU measurements are saved in docs/v0.58-performance.json.
- Synced 49 changed/new files and generated HTML to the installed runtime with SHA-256 verification. Application metadata is 0.58; codesign verification and launcher --check passed on port 8771.

### 2026-10-28 — GitHub and Pages publication

- User authorized publishing the complete v0.58 source, including the v0.55 telemetry and v0.56 city-label work. Main-branch publication uses the existing Pages workflow. The portable release remains v0.38.

### 2026-10-28 — v0.59 music isolation

- Music initialization waits for the restored mission before autoplay. DFH-1 never starts the randomly selected library track during boot.
- Media end events require the current resource to have ended; repeat callbacks validate their playback generation. The original audio element is retained for Safari autoplay authorization.
- Added actual-player lifecycle tests and a browser playback trace covering DFH-1 repeats, the five-second gap, pause, library resume and stale end events.

### 2026-10-28 — v0.60 complete orbit geometry

- Replaced the fixed 5,600-second overview trail with the active orbital ellipse, sampled geometrically at 360 eccentric-anomaly angles and rendered as a LineLoop. This follows the user's request to draw one full orbit without a time window.
- Historical orbit uses the existing historical ellipse; sampled ephemerides use the instantaneous osculating ellipse; propagation uses its endpoint ellipse. The year-2000 transition replaces the whole loop. Time-based ground tracks and physics are unchanged.
- Numerical regressions and six browser scenarios cover both missions, historical/current boundary, closure, marker alignment, long-period and eccentric imports. Full tests, offline/web builds and web asset checks passed. See docs/v0.60-details.md and docs/v0.60-validation.json.
- Local-only batch; published web remains v0.59 and portable Release v0.38.
- Synced 16 source/build/document files to the installed runtime with SHA-256 checks, updated app metadata to 0.60, verified the app signature and launcher on port 8771. Previous runtime files are retained under output/runtime-backup-v0.59-to-v0.60.

### 2026-10-28 — v0.61 night-side clouds

- Added `cloudNightVisible`, default false, for ordinary and 8K volumetric clouds. Checkbox under cloud/aurora settings; saved in preferences, presets and scene shares. Older saved inputs default off.
- Full unit suite, web/offline builds and 22 actual Chromium/WebGL checks passed, including pixel equality under reversed sunlight and original lighting when off. See docs/v0.61-details.md and docs/v0.61-validation.json.
- Existing v0.60 orbit changes retained; local runtime synchronized. No commit, push or deployment.

### 2026-10-28 — v0.62 physically constrained night clouds and publication

- User cancelled the separate v0.60 publication and authorized publishing the latest version after the night-cloud fixes and subagent review. v0.60 orbit geometry and v0.61 preference/preset/scene plumbing are included.
- Removed the illumination-independent white overrides. Solar lighting, self-shadowing and cloud aerial transport are retained. Optional weak night-only moonlight follows ephemeris direction, Lambert phase, inverse-square dilution, lunar eclipse and local Earth occultation. The visibility gain is bounded and not a photometric calibration.
- Day-side on/off pixels match exactly across six production rendering configurations. 48 browser checks cover HDR/fallback, Moon setting, no-light cases, visibility, persistence and saved scenes. Full unit suite and offline/web builds passed. Independent subagent code and visual review found no blocking issues.
- The user identified the missing NASA controls as the existing web-edition difference and asked to ignore it. No NASA or cache behavior was changed in v0.62.
- See docs/v0.62-details.md, v0.62-validation.json and v0.62-performance.json. Portable release remains v0.38.
- Local runtime synchronized with SHA-256 verification for 36 files; application metadata is 0.62, signature verification and launcher check passed on port 8771. Previous runtime files retained in output/runtime-backup-v0.61-to-v0.62.

### 2026-10-28 — v0.63 dark night clouds

- User clarified that night clouds should be nearly invisible/black, rather than visibly gray. Removed the 800× lunar display gain and faded the ordinary/volume ambient floor to zero in deep night.
- Corrected standard-quality browser test configuration and added final display pixel checks at maximum exposure, including the real HDR finish pass. All 54 browser checks, full unit suite and builds passed. See docs/v0.63-details.md.
- Latest-version publication remains authorized; NASA features remain outside this batch.
- Independent subagent code and screenshot review passed. Local runtime files were SHA-256 verified, app metadata/signature updated to 0.63, and launcher check passed on port 8771.

### 2026-10-28 — v0.64 cloud occlusion

- User clarified that dark night clouds must visibly obscure city lights. The option previously changed only moonlight, with identical occlusion in both states.
- Option now controls night extinction. Thick clouds suppress city emission, thin clouds transmit partially, off/zero-density restores clear night lights. Removed duplicate ground-level attenuation; retained daytime shading.
- Volume clouds use actual cloud sample depth to avoid covering foreground spacecraft. Tests cover both foreground and far-side markers.
- Full unit suite, offline/web builds, web asset checks and 109 browser checks passed; six output paths include brightest-city extinction at maximum exposure. Actual cloud-map on/off screenshots saved in output/playwright/cloud064-*.png. See docs/v0.64-details.md and validation JSON.
- User's latest-version publication authorization remains in effect; NASA features remain unchanged.
- Local runtime synced with SHA-256 checks; app version/signature and launcher verified at 0.64 on port 8771.

### 2026-10-28 — v0.65 revised DFH-1 asset

- Replaced the active v0.03 satellite asset with the confirmed v0.10 complete metre-scale model: revised waist fittings, single horizon sensor, lower L roots, two Sun sensors and planar-relief plaque.
- Preserved the existing Y-up conversion, 5 viewer units/metre, mission orbits, attitude, spin and telemetry.
- Updated real-asset geometry/axes checks and bundled-resource byte-equality verification. Full tests and offline/web builds passed. See docs/v0.65-details.md and v0.65-validation.json.
- Local source/runtime update only; no commit, push or public release requested.

### 2026-10-28 — v0.65 publication

- User explicitly authorized uploading the latest version if it was not yet on GitHub. Remote main and Pages were verified at v0.64; the local v0.65 asset update had not been committed.
- Full npm test, fresh web build, exact bundled-resource checks and git diff --check passed. Independent subagent review verified the new GLB against the confirmed metre-scale source and found no blocking issues.
- Publishing the existing v0.65 batch through main and the existing Pages workflow. Portable Release remains v0.38. The initial local validation record now labels its publication state as historical.
- Next requested development direction: pass predictions and rendezvous/docking with an onboard camera view; implementation has not started in this publication task.

### 2026-10-28 — v0.66 plaque enamel perimeter

- Replaced the v0.10 GLB with its enamel r1 material repair: a separate red-base material removes painted highlights and border duplication all around the oval; original relief artwork and all geometry remain unchanged.
- Scene triangle count remains65,472. Full-perimeter sampling and model preview inspection completed; source GLB SHA is recorded in docs/v0.66-details.md.
- Local update only; no public deployment requested.

- Plaque frame r2 supersedes enamel-only r1: connected gold frame, outer low / inner high, same outer footprint and inner opening, same triangle counts. Only model resources in the existing v0.66 builds were repackaged, preserving the concurrently completed Mission Lab build.

### 2026-10-28 — v0.66 mission lab

- Implemented site-based pass prediction (WGS84, bounded OEM or age-limited SGP4), sky tracks, optical-condition candidates, update/import controls and UTC calendar export. New GP imports retain validated source elements.
- Added isolated 400 km HCW docking training with cloned station/Shenzhou models, 50/200/500 m scenarios, body-frame thrust, ideal attitude controls, fixed centreline onboard camera, capture and approach-corridor rules. Main clock freezes while the modal is open; hide/close/blur clears held controls.
- Independent subagent review and real browser tests corrected contact-plane geometry, close-range camera parallax, stale SVG handling, multi-peak pass maxima and terminal-state wording. Full npm test, offline/web builds and resource checks passed; independent Skyfield maximum event difference 0.137 s (implementation agreement, not real-world accuracy).
- Preserved the concurrent DFH-1 plaque repair in this existing v0.66 batch. Synced the local runtime and signed application. Source, tests and documentation are uncommitted; no new publication was requested. See docs/v0.66-flight-lab.md and docs/v0.66-flight-lab-validation.json.

### 2026-10-28 — v0.67 orbit, rendering and forecast release

- User authorized GitHub and online deployment, including previously local v0.66 work. NASA cloud-source UI investigation was explicitly dropped.
- Audited the active user CSS ephemeris against all 2521 official OEM rows and independent SGP4/frame checks; bundled the verified Oct28–Nov4 snapshot.
- Fixed far-overview cloud depth quantization, repeated Previous-event navigation, and replaced the polar pass chart with direction/time stages, elevation curve and an interactive time readout.
- Full tests, offline/web builds and resource checks passed; real-browser depth A/B, 55 cloud occlusion checks, timeline, translations and 390 px layout passed. See docs/v0.67-details.md and docs/v0.67-validation.json.
- Preserve the concurrent v0.66 DFH-1 plaque frame repair (asset hash in v0.66 details). Portable Release remains v0.38.
