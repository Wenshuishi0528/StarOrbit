# 星轨 v1.83 六舱制造包

默认输入为星轨模拟器仓库内 `assets/station.glb` 和 `assets/model.json`，另需原作者的 Mac 制造档案「中国空间站_1比200_模块化」。制造档案包含 `设计/` 下 V23–V28 统一舱体与独立件，及 `制造/` 下 V06 对接帽、V15 P2S 设置、V20 附件清单与实体。`制造与几何校验.json` 记录每个实际读取源件的相对位置与 SHA-256。

在仓库根目录使用 Python 3.11+。本版使用 numpy 2.3.5、trimesh 5.2.2、manifold3d 3.5.5、rtree 1.4.1、scipy 1.18.1、shapely 2.2.0、Pillow 13.0.0 和 Bambu Studio 02.09.02.62。设置下列路径后依次运行。

```powershell
$manufacturingArchive = 'D:/模型/中国空间站_1比200_模块化'
$printKit = 'output/verification-v183/print/星轨_1比200_打印件'
$printTools = 'models/china-space-station/print-v181'
$slicer = 'C:/Program Files/Bambu Studio/bambu-studio.exe'
$python = 'python'
& $python "$printTools/build.py" --legacy $manufacturingArchive --glb assets/station.glb --metadata assets/model.json --out $printKit
& $python "$printTools/slice_plates.py" --legacy $manufacturingArchive --kit $printKit --slicer $slicer
& $python "$printTools/verify_delivery.py" --legacy $manufacturingArchive --glb assets/station.glb --metadata assets/model.json --kit $printKit
& $python "$printTools/make_guide.py" $printKit
& $python "$printTools/pack.py" --kit $printKit --license LICENSE --output 'output/verification-v183/print/星轨_六舱1比200_可打印套件_v1.83.zip'
```

`make_guide.py` 默认用 Windows 微软雅黑字体渲染中文，其他平台可用 `--font` 指定本机中文字体。`pack.py` 可额外传 `--copy-to` 指定第二个发布目录。它会核对归档内容、逐件 STL/3MF 散列、许可与成品回读，再复制并核对完整压缩包的散列。源 STL 和成品都以毫米记，散件的摆盘坐标可经逐件 `module_to_stl` 矩阵逆变换回装。

`slice_plates.py` 对每个工程同时检查实际打印实例数、刀路层数与挤出动作、3MF 内置 MD5。三舱使用原 V23/V24/V25 制造实体，只合并本批翼座和八个永久工位，成品 STL 与原件按全体积比较。问天和梦天的方形回转台及两侧盲孔从 STL 与切片工程分别测量。天舟两块翼的可编辑网格也从切片工程还原，核对四个贯穿孔与受力梁。使用新的打印配置时，请使用新的输出目录重新切片。通用 STL 与已切片 P2S 3MF 的使用方法见《先读_打印与装配.md》。 [Bambu Studio 命令行文档](https://github.com/bambulab/BambuStudio/wiki/Command-Line-Usage)
