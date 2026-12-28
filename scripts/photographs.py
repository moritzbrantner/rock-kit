"""Fetch the CC0 photographs of rock and write colour and normal maps for the kit.

    python3 -I scripts/photographs.py .kit/photographs-out     # needs Pillow and numpy

`tone` moves the average colour to a linear RGB, `sat` scales how colourful it is. `even` takes out the slow changes of
light and colour across a photograph, which would show as a repeating pattern on a cliff.
"""
import hashlib, io, json, pathlib, sys, urllib.request, zipfile
import numpy as np
from PIL import Image

F = {
    # name: (place, asset, metres the picture spans, options)
    "limestone-face": ("acg", "Rock023", 2.0, dict(tone=(.42, .405, .37), sat=.9, even=.6)),
    "limestone-plane": ("ph", "rock_boulder_dry", 2.0, dict(tone=(.44, .425, .385), even=.6)),
    "sandstone-face": ("ph", "cliff_side", 2.0, dict(tone=(.36, .155, .072), even=.5)),
    "sandstone-plane": ("ph", "worn_rock_natural_01", 2.0, dict(tone=(.37, .17, .085), even=.6)),
    "granite-face": ("acg", "Rock005", 1.5, dict(tone=(.35, .325, .30), sat=.8, even=.8)),
    "granite-plane": ("acg", "Rock043L", 2.0, dict(tone=(.36, .34, .315), even=.6)),
    "basalt-face": ("ph", "dark_rock", 2.0, dict(tone=(.062, .062, .066), even=.7)),
    "basalt-plane": ("acg", "Rock050", 2.0, dict(tone=(.085, .08, .08), sat=.6, even=.7)),
    "slate-face": ("ph", "lichen_rock", 2.0, dict(tone=(.095, .108, .125), sat=.6, even=.7)),
    "slate-plane": ("acg", "Rock041", 2.0, dict(tone=(.105, .118, .135), sat=.7, even=.8)),
    "moss": ("acg", "Moss002", 1.0, dict(even=.8, tone=(.075, .10, .018), sat=.9)),
    "lichen": ("acg", "Rock046S", 1.5, dict(even=.8)),
    "sand": ("ph", "coast_sand_04", 4.0, dict(even=.7)),
    "scree": ("ph", "gray_rocks", 2.0, dict(even=.7)),
    "turf": ("ph", "aerial_grass_rock", 6.0, dict(even=.5, tone=(.105, .115, .035), sat=.8)),
    "flowstone": ("acg", "Rock004", 1.5, dict(tone=(.56, .46, .33), even=.8)),
    "silt": ("ph", "brown_mud_rocks_01", 2.0, dict(even=.8, tone=(.20, .155, .11))),
}
SIZE = 1024
cache = pathlib.Path(".kit/photographs")
agent = {"User-Agent": "asset-kit"}

def fetch(url, path):
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(urllib.request.urlopen(urllib.request.Request(url, headers=agent), timeout=180).read())
    return path.read_bytes()

def picture(data):
    return np.asarray(Image.open(io.BytesIO(data)).convert("RGB").resize((SIZE, SIZE), Image.LANCZOS)).astype(np.float32) / 255

def photograph(place, asset):
    if place == "acg":
        data = fetch(f"https://ambientcg.com/get?file={asset}_1K-JPG.zip", cache / f"{asset}.zip")
        archive = zipfile.ZipFile(io.BytesIO(data))
        read = lambda kind: next(archive.read(n) for n in archive.namelist() if n.endswith(f"_{kind}.jpg"))
        return picture(read("Color")), picture(read("NormalGL")), hashlib.sha256(data).hexdigest(), f"https://ambientcg.com/a/{asset}"
    files = json.loads(fetch(f"https://api.polyhaven.com/files/{asset}", cache / f"{asset}.json"))
    colour = fetch(files["Diffuse"]["1k"]["jpg"]["url"], cache / f"{asset}-color.jpg")
    normal = fetch(files["nor_gl"]["1k"]["jpg"]["url"], cache / f"{asset}-normal.jpg")
    return picture(colour), picture(normal), hashlib.sha256(colour).hexdigest(), f"https://polyhaven.com/a/{asset}"

def blur(pixels, radius):
    # In the frequency domain the picture repeats, as it does on the rock.
    way = np.fft.fftfreq(SIZE)
    soft = np.exp(-2 * (np.pi * radius) ** 2 * (way[:, None] ** 2 + way[None, :] ** 2))
    return np.stack([np.fft.ifft2(np.fft.fft2(pixels[..., c]) * soft).real for c in range(3)], -1).astype(np.float32)

def bake(name, place, asset, span, options):
    colour, normal, digest, page = photograph(place, asset)
    colour = colour ** 2.2
    if "even" in options:
        slow = blur(colour, 110)
        colour = colour * (1 + options["even"] * (colour.mean((0, 1)) / np.maximum(slow, 1e-4) - 1))
    if "sat" in options:
        grey = colour.mean(-1, keepdims=True)
        colour = grey + (colour - grey) * options["sat"]
    if "tone" in options:
        colour = colour * (np.array(options["tone"], np.float32) / colour.mean((0, 1)))
    return np.clip(colour, 0, 1) ** (1 / 2.2), normal, dict(name=name, span=span, page=page, sha256=digest, mean=[round(float(v), 4) for v in colour.mean((0, 1))])

def save(pixels, path, quality):
    Image.fromarray((np.clip(pixels, 0, 1) * 255 + .5).astype(np.uint8)).save(path, quality=quality, subsampling=0, optimize=True)

out = pathlib.Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
index = []
for name, (place, asset, span, options) in F.items():
    colour, normal, entry = bake(name, place, asset, span, options)
    save(colour, out / f"{name}-color.jpg", 82)
    save(normal, out / f"{name}-normal.jpg", 84)
    index.append(entry)
    print(entry)
(out / "photographs.json").write_text(json.dumps(index, indent=1))
