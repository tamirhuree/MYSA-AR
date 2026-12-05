"""
MYSA AR — эх файлуудаас вэбд хэрэгтэй asset-уудыг бэлтгэнэ.

Ажиллуулах (төслийн үндсэн хавтаснаас):
    python -I tools/prepare_assets.py

Үүсгэх зүйлс:
    tools/build/card.png          — MindAR target болгох картын зураг (CARD_PDF-ээс)
    site/assets/fig-*.png         — event.png-ийн хөдөлгөөнт давхаргууд (бие, гар, од, зураас)
    site/assets/figure.json       — давхаргуудын байрлал, эргэлтийн тэнхлэг
    site/assets/logo-ring.png     — голын дүрсгүй, дугуй тунгалаг хүрээтэй лого
    site/assets/logo.png          — бүтэн лого (дугуй тунгалаг), эхлэлийн дэлгэцэнд
    site/assets/invite.mp3        — ая (intro.mp3-ийн эхний 6с) + үг (2.m4a) нэг файлд
    site/assets/voice-env.json    — дуу хоолойн далайцын муруй (анимешныг дуутай уялдуулна)

Картын бусад элементүүдийн давхаргыг tools/prepare_card_layers.py үүсгэнэ.
"""
import json
import os
import subprocess
import sys

import cv2
import numpy as np
import pymupdf
from scipy import ndimage as ndi

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
SRC = ROOT
OUT = os.path.join(ROOT, "site", "assets")
BUILD = os.path.join(ROOT, "tools", "build")
os.makedirs(OUT, exist_ok=True)
os.makedirs(BUILD, exist_ok=True)

# Урилгын PDF (хэвлэгдэх хувилбар). Орчны хувьсагчаар сольж болно.
CARD_PDF = os.environ.get("CARD_PDF", "Final (4) (1).pdf")

# event.png нь logo.png-ийн голын хэсэг (1:1 масштаб). Template matching-ээр олсон шилжилт:
EVENT_OFFSET_IN_LOGO = (270, 373)


def save_rgba(path, rgb, alpha):
    bgra = np.dstack([rgb[..., 2], rgb[..., 1], rgb[..., 0], alpha]).astype(np.uint8)
    cv2.imwrite(path, bgra, [cv2.IMWRITE_PNG_COMPRESSION, 9])


# ---------------------------------------------------------------- 1. Card target
def render_card():
    doc = pymupdf.open(os.path.join(SRC, CARD_PDF))
    page = doc[0]
    zoom = 700 / page.rect.width
    pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), alpha=False)
    out = os.path.join(BUILD, "card.png")
    pix.save(out)
    print(f"card.png {pix.width}x{pix.height}  aspect(H/W)={pix.height / pix.width:.4f}")


# ---------------------------------------------------------------- 2. Figure layers
def ink_alpha(rgb):
    """Цөцгий өнгийн дэвсгэр дээрх бэхний тунгалаг байдлыг G сувгаас тооцоолно."""
    G = rgb[..., 1]
    bgG = ndi.maximum_filter(G, size=31)
    bgG = cv2.GaussianBlur(bgG, (0, 0), 15)
    a = np.clip((bgG - G) / np.maximum(bgG - 35.0, 1.0), 0, 1)
    a = np.clip((a - 0.07) / 0.78, 0, 1)  # JPEG-ийн чимээ арилгаад голыг нь бүрэн болгоно
    return a


def prepare_figure():
    im = cv2.imread(os.path.join(SRC, "event.png"), cv2.IMREAD_UNCHANGED)
    rgb = cv2.cvtColor(im[:, :, :3], cv2.COLOR_BGR2RGB).astype(np.float32)
    H, W = rgb.shape[:2]
    a = ink_alpha(rgb)

    # Өнгийг дэвсгэрээс салгаж (unmix) улаан/хөх гэж ангилна
    bg = np.array([254.6, 254.5, 230.9], np.float32)
    aa = np.maximum(a, 1e-3)[..., None]
    unmixed = np.clip((rgb - (1 - aa) * bg) / aa, 0, 255)
    is_red = (unmixed[..., 0] - unmixed[..., 2]) > 30

    core_blue = rgb[(a > 0.95) & ~is_red].mean(0)
    core_red = rgb[(a > 0.95) & is_red].mean(0)
    # Бага зэрэг тод, цэвэр өнгө болгоно (логоны өнгөнд ойртуулж)
    blue = np.array([24, 28, 168], np.float32)
    red = np.array([214, 38, 46], np.float32)
    print("measured core blue", core_blue.round(), "red", core_red.round())

    color = np.where(is_red[..., None], red, blue)
    alpha8 = (a * 255).round().astype(np.uint8)

    yy, xx = np.mgrid[0:H, 0:W]

    # --- Улаан хэсгүүд: од + 3 хурдны зураас
    lab, n = ndi.label(is_red & (a > 0.15), structure=np.ones((3, 3)))
    sizes = ndi.sum(np.ones_like(lab), lab, range(1, n + 1))
    comps = [i + 1 for i, s in enumerate(sizes) if s > 300]
    red_layers = {}
    for c in comps:
        ys, xs = np.where(lab == c)
        cx, cy = xs.mean(), ys.mean()
        if cx < 300 and cy < 250:
            red_layers["star"] = c
        else:
            red_layers.setdefault("lines", []).append((cy, c))
    line_comps = [c for _, c in sorted(red_layers["lines"])]
    # Улаан бүрэлдэхүүн бүрийн эргэн тойронд antialias ирмэгийг багтаана
    red_any = is_red & (a > 0.0)
    red_owner = np.zeros((H, W), np.int32)
    dist_masks = {}
    for c in [red_layers["star"]] + line_comps:
        d = ndi.distance_transform_edt(lab != c)
        dist_masks[c] = d
    stack = np.stack([dist_masks[c] for c in dist_masks], 0)
    keys = list(dist_masks.keys())
    nearest = np.array(keys)[np.argmin(stack, 0)]
    near_red = np.min(stack, 0) < 7
    red_owner = np.where((red_any | ((~is_red) & (a > 0))) & near_red, nearest, 0)
    is_red = is_red | (red_owner > 0)
    color = np.where(is_red[..., None], red, blue)

    # --- Хөх: гар (дохиур), баруун гар, бие
    blue_any = (~is_red) & (a > 0)
    arm_poly = np.array([(120, 130), (360, 130), (366, 300), (368, 405), (386, 470),
                         (394, 532), (330, 540), (110, 320)], np.int32)
    arm_region = np.zeros((H, W), np.uint8)
    cv2.fillPoly(arm_region, [arm_poly], 1)
    arm_mask = blue_any & (arm_region > 0)
    head = (yy < 418) & (xx < 448)  # толгойн гогцоо
    rarm_mask = blue_any & (xx > 432) & (yy < 528) & ~head & ~arm_mask
    body_mask = blue_any & ~arm_mask & ~rarm_mask

    layers = {
        "body": body_mask,
        "arm": arm_mask,
        "rarm": rarm_mask,
        "star": red_owner == red_layers["star"],
        "line1": red_owner == line_comps[0],
        "line2": red_owner == line_comps[1],
        "line3": red_owner == line_comps[2],
    }
    pivots = {
        "arm": (393, 532),      # гар биетэй огтлолцох цэг
        "rarm": (418, 435),     # баруун мөр
        "star": None,           # төвийг доор тооцно
        "body": (470, 700),     # хөлийн орчим
    }

    manifest = {
        "source": "event.png",
        "size": [W, H],
        "offsetInLogo": list(EVENT_OFFSET_IN_LOGO),
        "logoSize": 1563,
        "layers": {},
    }
    pad = 3
    for name, mask in layers.items():
        ys, xs = np.where(mask & (a > 0.02))
        x0, x1 = max(xs.min() - pad, 0), min(xs.max() + pad + 1, W)
        y0, y1 = max(ys.min() - pad, 0), min(ys.max() + pad + 1, H)
        al = np.where(mask, alpha8, 0)[y0:y1, x0:x1]
        col = color[y0:y1, x0:x1]
        fn = f"fig-{name}.png"
        save_rgba(os.path.join(OUT, fn), col, al)
        entry = {"file": fn, "x": int(x0), "y": int(y0), "w": int(x1 - x0), "h": int(y1 - y0)}
        if name == "star":
            w = al.astype(np.float32)
            gy, gx = np.mgrid[y0:y1, x0:x1]
            entry["center"] = [round(float((gx * w).sum() / w.sum()), 1),
                               round(float((gy * w).sum() / w.sum()), 1)]
        elif pivots.get(name):
            entry["pivot"] = list(pivots[name])
        manifest["layers"][name] = entry
        print(f"{fn:16s} bbox=({x0},{y0}) {x1 - x0}x{y1 - y0}  px={int(mask.sum())}")

    with open(os.path.join(OUT, "figure.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)

    # Шалгах зураг: давхарга бүрийг өөр өнгөөр
    dbg = np.full((H, W, 3), 255, np.uint8)
    palette = {"body": (40, 40, 200), "arm": (0, 160, 0), "rarm": (200, 120, 0),
               "star": (220, 0, 0), "line1": (200, 0, 200), "line2": (0, 170, 200), "line3": (120, 60, 0)}
    for name, mask in layers.items():
        m = mask & (a > 0.2)
        dbg[m] = palette[name]
    for name in ("arm", "rarm"):
        px, py = pivots[name]
        cv2.circle(dbg, (px, py), 7, (0, 0, 0), 2)
    cv2.imwrite(os.path.join(BUILD, "layers_debug.png"), cv2.cvtColor(dbg, cv2.COLOR_RGB2BGR))


# ---------------------------------------------------------------- 3. Logo
def prepare_logo():
    im = cv2.imread(os.path.join(SRC, "logo.png"), cv2.IMREAD_UNCHANGED)
    bgr = im[:, :, :3].copy()
    H, W = bgr.shape[:2]
    cx, cy = (W - 1) / 2, (H - 1) / 2
    yy, xx = np.mgrid[0:H, 0:W]
    r = np.hypot(xx - cx, yy - cy)

    rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB).astype(np.float32)
    blue = (rgb[..., 2] > rgb[..., 0] + 50) & (rgb[..., 2] > rgb[..., 1] + 50)
    # Радиал профайлаар гадна/дотор цагирагийг олно
    rb = np.bincount(r.astype(int).ravel(), weights=blue.ravel().astype(float))
    rc = np.bincount(r.astype(int).ravel())
    prof = rb / np.maximum(rc, 1)
    r_outer = int(np.max(np.where(prof[:800] > 0.5)[0]))
    ring_r = [i for i in range(400, 700) if prof[i] > 0.5]
    r_inner_ring_in = min(ring_r)  # дотор цагирагийн дотор ирмэг
    print(f"logo: outer edge r={r_outer}, inner ring inner edge r={r_inner_ring_in}")

    # Дугуй тунгалаг маск
    alpha = np.clip((r_outer + 1.5 - r) / 2.0, 0, 1)

    # Бүтэн лого (эхлэлийн дэлгэц)
    full = cv2.resize(np.dstack([rgb, alpha * 255]), (512, 512), interpolation=cv2.INTER_AREA)
    save_rgba(os.path.join(OUT, "logo.png"), full[..., :3], full[..., 3])

    # Голын дүрсийг арилгана: бэх болон түүний JPEG гэрэлт хүрээг хасаад,
    # үлдсэн цэвэр дэвсгэрээс том масштабын градиентийг сэргээж голыг бөглөнө.
    a_ink = ink_alpha(rgb)
    inner_fill = r < (r_inner_ring_in - 5)
    ink = ((a_ink > 0.02) | (rgb[..., 0] - rgb[..., 1] > 30)) & (r < r_inner_ring_in - 2)
    halo = cv2.dilate(ink.astype(np.uint8), np.ones((31, 31), np.uint8)) > 0
    clean = (~halo) & (r < r_inner_ring_in - 12)
    w = clean.astype(np.float32)
    sig = 45
    num = cv2.GaussianBlur(rgb * w[..., None], (0, 0), sig)
    den = cv2.GaussianBlur(w, (0, 0), sig)[..., None]
    bg_fill = num / np.maximum(den, 1e-4)
    # дотор цагирагийн ирмэг рүү зөөлөн шилжинэ
    t = np.clip((r_inner_ring_in - 5 - r) / 4.0, 0, 1)[..., None]
    ring_rgb = rgb * (1 - t) + bg_fill * t
    out = cv2.resize(np.dstack([ring_rgb, alpha * 255]), (1024, 1024), interpolation=cv2.INTER_AREA)
    save_rgba(os.path.join(OUT, "logo-ring.png"), out[..., :3], out[..., 3])
    return {"rOuter": r_outer, "rInnerRing": r_inner_ring_in, "size": W}


# ---------------------------------------------------------------- 4. Audio
def run(cmd):
    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)


INTRO_DUR = 6.0  # site/js/experience.js INTRO_DUR-тэй ижил байх ёстой


def prepare_audio():
    """Ая (6с) + үг (2.m4a)-ийг НЭГ файл болгон нийлүүлнэ.

    Тусдаа хоёр файл байхад үгийг 6 дахь секундэд товшилтгүйгээр play() хийх шаардлага гардаг бөгөөд
    утасны хөтчүүд (ялангуяа iOS Safari) үүнийг хориглодог. Нэг файл бол нэг л удаа эхлүүлэхэд хангалттай.
    """
    import tempfile
    with tempfile.TemporaryDirectory() as tmp:
        intro_wav = os.path.join(tmp, "intro.wav")
        voice_wav = os.path.join(tmp, "voice.wav")
        # ая: яг 6.000с (дутвал чимээгүйгээр нөхнө), төгсгөлдөө намжина
        run(["ffmpeg", "-y", "-i", os.path.join(SRC, "intro.mp3"),
             "-af", f"atrim=0:{INTRO_DUR},afade=t=in:st=0:d=0.03,afade=t=out:st={INTRO_DUR - 0.9}:d=0.9,"
                    f"loudnorm=I=-16:TP=-1.5:LRA=11,aresample=44100,apad=whole_dur={INTRO_DUR},atrim=0:{INTRO_DUR}",
             "-ar", "44100", "-ac", "2", intro_wav])
        # үг: эхний ~0.7с чимээгүйг 0.25с болгож богиносгоод, түвшинг жигдэлнэ
        run(["ffmpeg", "-y", "-ss", "0.45", "-i", os.path.join(SRC, "2.m4a"),
             "-af", "highpass=f=70,loudnorm=I=-16:TP=-1.5:LRA=11,afade=t=in:st=0:d=0.05,aresample=44100",
             "-ar", "44100", "-ac", "2", voice_wav])
        run(["ffmpeg", "-y", "-i", intro_wav, "-i", voice_wav,
             "-filter_complex", "[0:a][1:a]concat=n=2:v=0:a=1[a]", "-map", "[a]",
             "-ar", "44100", "-ac", "2", "-b:a", "160k", os.path.join(OUT, "invite.mp3")])
        for old in ("intro.mp3", "voice.mp3"):  # хуучин тусдаа файлууд хэрэггүй
            if os.path.exists(os.path.join(OUT, old)):
                os.remove(os.path.join(OUT, old))
        env_src = voice_wav
        _write_envelope(env_src)


def _write_envelope(voice_path):
    # Далайцын муруй (30 fps)
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", voice_path,
                          "-ac", "1", "-ar", "12000", "-f", "f32le", "-"],
                         check=True, capture_output=True).stdout
    pcm = np.frombuffer(raw, np.float32)
    fps, sr = 30, 12000
    hop = sr // fps
    n = len(pcm) // hop
    rms = np.sqrt(np.mean(pcm[: n * hop].reshape(n, hop) ** 2, axis=1) + 1e-12)
    db = 20 * np.log10(rms)
    lo, hi = np.percentile(db, 12), np.percentile(db, 98)
    print(f"voice dB p12={lo:.1f} p50={np.percentile(db, 50):.1f} p98={hi:.1f}")
    v = np.clip((db - lo) / (hi - lo), 0, 1) ** 1.3
    env = np.zeros_like(v)
    for i in range(n):  # хурдан өсөлт, удаан бууралт
        prev = env[i - 1] if i else 0
        k = 0.6 if v[i] > prev else 0.12
        env[i] = prev + (v[i] - prev) * k
    dur = len(pcm) / sr
    with open(os.path.join(OUT, "voice-env.json"), "w") as f:
        json.dump({"fps": fps, "introDuration": INTRO_DUR, "duration": round(dur, 3),
                   "values": [round(float(x), 3) for x in env]}, f, separators=(",", ":"))
    print(f"voice duration={dur:.2f}s, env frames={n}, mean env={env.mean():.2f}")


if __name__ == "__main__":
    render_card()
    prepare_figure()
    info = prepare_logo()
    prepare_audio()
    print("logo info", info)
    print("done")
