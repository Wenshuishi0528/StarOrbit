"""Package only runtime files; exclude raw textures, dependencies and build caches."""
from pathlib import Path
import argparse
import zipfile
import json
from documents import portable_documents

root = Path(__file__).resolve().parents[1]
app = json.loads((root / 'package.json').read_text())
version = app.get('displayVersion', app['version'])
parser = argparse.ArgumentParser()
parser.add_argument('output', type=Path)
parser.add_argument('--macos-launcher',type=Path)
parser.add_argument('--allow-oversize', action='store_true', help='Package this release even when its uncompressed size exceeds the usual budget.')
args = parser.parse_args()
files = ['StarOrbit.html', 'StarOrbitPro.html', '启动星轨.command',
         'scripts/serve.py', 'scripts/cloud_service.py', 'scripts/satcorps.py', 'scripts/cloud_quality.py', 'scripts/cloud_history.py', 'scripts/gmgsi.py', 'scripts/himawari.py', 'scripts/cloud_history_service.py', 'scripts/cloud_versions.py', 'scripts/http_download.py', 'scripts/cloud-requirements.txt']
files.append('scripts/balcony_motion.py')
files.append('scripts/solar_service.py')
files.extend(['scripts/cloud_versions.py', 'scripts/cloud_coverage.py', 'scripts/cloud_worker.py', 'scripts/cloud_library_delete.py'])
# Explicit document entry points and their references, including asset provenance.
# New unlinked engineering notes and temporary evidence are not silently distributed.
files = sorted(set(files + portable_documents(root)))
launcher_files = [p for p in args.macos_launcher.rglob('*') if p.is_file()] if args.macos_launcher else []
# Keep the offline art references and Earth manifests compact inside the ZIP.
packed_documents = {}
for name in files:
    art_reference = name.startswith('assets/chinese-sky/art/') and name.endswith('.json')
    earth_manifest = name.startswith('assets/earth/') and name.endswith('/manifest.json')
    if art_reference or earth_manifest:
        document = json.loads((root / name).read_bytes())
        packed_documents[name] = json.dumps(document, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
size = sum(len(packed_documents[name]) if name in packed_documents else (root / name).stat().st_size for name in files)
size += sum(p.stat().st_size for p in launcher_files)
# Native day/night imagery is retained; large JSON is split into bounded inert blocks.
if size > 1_200_000_000 and not args.allow_oversize:
    raise SystemExit(f'Runtime package is {size} bytes, exceeding the 1200 MB budget')
args.output.parent.mkdir(parents=True, exist_ok=True)
with zipfile.ZipFile(args.output, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as z:
    for name in files:
        if name.endswith('.command'):
            entry = zipfile.ZipInfo.from_file(root / name, '星轨/' + name)
            entry.create_system = 3
            entry.external_attr = 0o100755 << 16
            z.writestr(entry, (root / name).read_bytes().replace(b'\r\n', b'\n'), compress_type=zipfile.ZIP_DEFLATED)
        elif name in packed_documents:
            z.writestr('星轨/' + name, packed_documents[name])
        else:
            z.write(root / name, '星轨/' + name)
    for p in launcher_files:
        relative = p.relative_to(args.macos_launcher).as_posix()
        entry = zipfile.ZipInfo.from_file(p, '星轨/星轨.app/' + relative)
        # A Windows checkout cannot express the launcher's Unix executable bit.
        entry.create_system = 3
        entry.external_attr = (0o100755 if relative.startswith('Contents/MacOS/') else 0o100644) << 16
        z.writestr(entry, p.read_bytes(), compress_type=zipfile.ZIP_DEFLATED)
    z.writestr('星轨/先读我.txt', f'''星轨 · 航天与轨道模拟 v{version} / StarOrbit · Space & Orbit Simulator
作者 / Author: {app['author']}

直接打开「StarOrbit.html」即可离线运行。
直接打开「StarOrbitPro.html」，对比两套 24 小时轨道任务的电量、温度与影像交付。
macOS 可双击包内「星轨.app」（若已包含），或运行「启动星轨.command」。
应用启动器需与运行文件保持在同一文件夹；本地服务会在后台运行。
其他系统可安装Python 3后运行：python3 scripts/serve.py --open
同一浏览器和地址会记住设置，切换file/localhost时各自独立保存。
浏览器下载的历史云图/极光缓存可在软件内另行管理和清理。
使用说明.md 是当前操作手册；docs/README.md 是技术、数据格式和验证资料入口。
文档与素材署名可离线阅读；标为源码参考的外部链接需要联网。
场景文件不包含全部用户模型、音乐、下载缓存或自由飞行存档。

Open the HTML file in a recent Chrome, Edge, or Safari for offline use.
Open StarOrbitPro.html to compare energy, temperature and image delivery for two 24-hour mission plans.
On macOS, run 启动星轨.command or use the app launcher if included.
Keep the app next to the HTML; the launcher supports Intel and Apple Silicon.
For the local update relay on other systems, run python3 scripts/serve.py --open.
This portable edition includes all runtime assets inside the HTML.
Development sources, raw EXR data and build dependencies are excluded.
The separate developer sections of the manual apply to the source checkout.
Start with 使用说明.md (Chinese manual) or README.en.md (English overview).
Linked local documentation and asset credits are included; pinned source links need network access.
A scene export is not a backup of imported files, downloaded caches or free-flight saves.
''')
print(f'Runtime files: {size / 1e6:.1f} MB; ZIP: {args.output.stat().st_size / 1e6:.1f} MB')
print(args.output)
