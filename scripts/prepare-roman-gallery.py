"""Prepare the reviewed Roman First Images edition using the original publications and AVM."""
import concurrent.futures
import html
import io
import json
import math
import re
import subprocess
import tempfile
from pathlib import Path
from xml.etree import ElementTree as ET

from PIL import Image, ImageCms, ImageDraw, ImageOps

ROOT = Path(__file__).resolve().parents[1]
DEST = ROOT / "assets/roman"
GALLERY = "https://www.stsci.edu/roman/news-and-events/roman-first-images"
VIDEO_PAGE = "https://science.nasa.gov/missions/roman-space-telescope/nasas-roman-successfully-masks-glare-of-nearby-star-beta-carinae/"
VIDEO = "https://assets.science.nasa.gov/content/dam/science/missions/rst/science/first-images/beta-carinae/Coronagraph%20CLIP.mp4"
# Uncropped publication renditions, with their AVM reference frame. Sources are reviewed before inclusion.
EDITIONS = {
    "Orion Nebula": ("orion", "猎户座星云 M42", ["M42", "NGC 1976"], "01M912197P56F57W76FA1F75HH"),
    "Carina Nebula": ("carina", "船底座星云与 Gum 31", ["Gum 31", "NGC 3324", "Carina Nebula Complex"], "01M9127D0NP9VQR3GVYXKY7AYM"),
    "Fornax A": ("fornax", "天炉座 A 星系", ["NGC 1316", "NGC 1317"], "01M90ZZTSTZEH4SZN6SVCJZVN4"),
    "LMC Core": ("lmc", "大麦哲伦云中心", ["LMC", "Large Magellanic Cloud"], "01M912A0QA0JKBN3A99GAVHWZQ"),
    "Milky Way Core": ("galactic-center", "银河系中心", ["银心", "Galactic Center", "Sagittarius A*"], "01M91239P2E7R443PXVB8R7Y3H"),
    "Abell 3128": ("abell-3128", "阿贝尔 3128 星系团", ["Abell 3128", "ACO 3128"], "01M8YEM6DKGDVYNZAXYC0F3DBX"),
}

def get(url, *args):
    return subprocess.check_output(["curl", "-fsSL", "--retry", "3", "--max-time", "120", *args, url])

def calibration(buf):
    packet = re.search(rb"<x:xmpmeta.*?</x:xmpmeta>", buf, re.S)
    if not packet:
        raise ValueError("Missing AVM packet")
    tags = {}
    for node in ET.fromstring(packet[0]).iter():
        if "}Spatial." in node.tag:
            tags[node.tag.split("}Spatial.")[1]] = " ".join(node.itertext()).split()
    if [tags[k][0].lower() for k in ("CoordinateFrame", "CoordsystemProjection", "Quality")] != ["icrs", "tan", "full"]:
        raise ValueError("Incomplete or unsupported astrometry")
    numbers = lambda key: list(map(float, tags[key]))
    if "CDMatrix" in tags:
        cd = numbers("CDMatrix")
    else:
        sx, sy = numbers("Scale")
        theta = math.radians(numbers("Rotation")[0])
        cd = [sx*math.cos(theta), -sy*math.sin(theta), sx*math.sin(theta), sy*math.cos(theta)]
    return numbers("ReferenceDimension") + numbers("ReferenceValue") + numbers("ReferencePixel") + cd

def export_frames(original, folder):
    original.thumbnail((4096, 4096), Image.Resampling.LANCZOS)
    # Only the near-black padding connected to the exterior is transparent.
    mask = original.convert("L").point(lambda p: 0 if p < 5 else 255)
    frame = ImageOps.expand(mask, border=1, fill=0)
    ImageDraw.floodfill(frame, (0, 0), 128)
    original.putalpha(frame.crop((1, 1, frame.width-1, frame.height-1)).point(lambda p: 0 if p == 128 else 255))
    preview = original.copy()
    preview.thumbnail((960, 960), Image.Resampling.LANCZOS)
    preview.save(folder / "preview.webp", quality=86)
    levels = [original.size]
    while max(levels[-1]) > 256:
        levels.append(tuple((v+1)//2 for v in levels[-1]))
    count = 0
    for level, size in enumerate(reversed(levels)):
        layer = original if size == original.size else original.resize(size, Image.Resampling.LANCZOS)
        for y in range(0, layer.height, 256):
            for x in range(0, layer.width, 256):
                tile = layer.crop((x, y, min(x+256, layer.width), min(y+256, layer.height)))
                tile.save(folder / f"{level}-{x//256}-{y//256}.webp", quality=89, method=4)
                count += 1
    return [*original.size], count

def prepare(target, staging):
    dzi, path, name = target
    slug, title, aliases, asset = EDITIONS[name]
    source = "https://www.stsci.edu"+path
    page = html.unescape(get(source).decode())
    xml = ET.fromstring(get(dzi))
    shape = next(iter(xml)).attrib
    href = "https://stsci-opo.org/STScI-"+asset+".jpg"
    if asset not in page:
        raise ValueError("Publication rendition changed: "+name)
    # Use reference metadata from the official large uncropped image. Smaller JPGs
    # can omit AVM entirely. Confirm that both products share the full frame.
    first = re.search(r'href="(//stsci-opo.org/[^"]+\.jpe?g)"', page.split('id="h3-download-options"')[1], re.I)[1]
    wcs = calibration(get("https:"+first, "--range", "0-262143", "--max-filesize", "524288"))
    if list(map(int, wcs[:2])) != [int(shape[k]) for k in ("Width", "Height")]:
        raise ValueError("AVM and tile manifest disagree: "+name)
    plain = " ".join(re.sub(r"<[^>]+>", " ", page.split('id="h3-credits"')[1]).split())
    credit = re.search(r"Credits Image (.+?) Image Processing (.+?) (?:Writer|Keywords)", plain)
    observed = re.search(r"Exposure Dates (.+?) Filters", plain)[1]
    filters = re.search(r"Filters (.+?) About The Image", plain)[1]
    original = Image.open(io.BytesIO(get(href)))
    if abs(original.width-original.height*wcs[0]/wcs[1]) > 1.5:
        raise ValueError("Rendition has a different crop: "+name)
    if original.info.get("icc_profile"):
        original = ImageCms.profileToProfile(original, io.BytesIO(original.info["icc_profile"]),
                                              ImageCms.createProfile("sRGB"), outputMode="RGB")
    folder = staging / slug
    folder.mkdir(parents=True, exist_ok=True)
    size, count = export_frames(original.convert("RGB"), folder)
    print(name, size, count, flush=True)
    return dict(id=slug, title=name, titleZh=title, aliases=aliases, sourceUrl=source, rendition=href,
                dzi=dzi, observed=observed, bands=filters, instruments=["WFI"],
                credit=credit[1]+" · "+credit[2], plate=[*size, *wcs, count])

def main():
    page = get(GALLERY).decode()
    targets = re.findall(r'(https://stsci-opo\.org/STScI-[A-Z0-9]+/manifest\.dzi).*?href="(/contents/media/images/\w+)[^"]*"[^>]*>\s*View Image Details:\s*([^<]+)', page, re.S)
    if {t[2] for t in targets} != EDITIONS.keys() or len(targets) != len(EDITIONS):
        raise ValueError("Official gallery changed; review the edition list")
    DEST.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=DEST.parent) as temp:
        staging = Path(temp)
        build_edition(targets, staging)
        files = sorted(staging.rglob("*"), key=lambda path: path.name == "catalog.json")
        for file in files:
            if file.is_file():
                target = DEST / file.relative_to(staging)
                target.parent.mkdir(parents=True, exist_ok=True)
                file.replace(target)

def build_edition(targets, staging):
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        records = list(pool.map(lambda t: prepare(t, staging), targets))
    folder = staging / "beta-carinae"
    folder.mkdir(exist_ok=True)
    (folder / "observation.mp4").write_bytes(get(VIDEO))
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-ss", "1", "-i", str(folder / "observation.mp4"),
                    "-frames:v", "1", "-vf", "scale=640:-1", str(folder / "preview.webp")], check=True)
    records.append(dict(id="beta-carinae", title="Beta Carinae", titleZh="船底座 β 星（日冕仪视频）",
                        aliases=["南船五", "Miaplacidus", "Beta Car", "β Car", "日冕仪"], instruments=["Coronagraph Instrument"],
                        sourceUrl=VIDEO_PAGE, video="observation.mp4", rendition=VIDEO, bands="Coronagraph",
                        credit="NASA, JPL, Caltech/IPAC, STScI · Garreth Ruane (JPL), Joon Seo (JPL), Robert Hurt (Caltech/IPAC)"))
    (staging / "catalog.json").write_text(json.dumps(records, indent=2, ensure_ascii=False)+"\n", encoding="utf-8", newline="\n")

if __name__ == "__main__":
    main()
