"""
Урилгын PDF-ийг AR дээр "амилуулах" давхаргууд болгон задлах.
Эх файл: CARD_PDF орчны хувьсагч, анхдагч нь "Final (4) (1).pdf" (QR кодтой хувилбар).

Canva-гийн PDF-д арын зураг (тууз, гацуур, бөмбөлөг, бэлэг, лавр, дүрс тэмдэгт) нэг хавтгай зураг,
харин бичвэрүүд нь вектор хэлбэртэй. Тиймээс:
  • card-bg.jpg  — бичвэргүй арын зураг; хөдөлгөөнт элементүүдийн доор талбайг нөхсөн
  • card/*.png   — хөдөлгөөнт sprite-ууд (бичвэр: вектор давхаргаас, чимэглэл: арын зургаас маскаар)
  • card.json    — sprite бүрийн байрлал (anchor координатаар), эргэлтийн цэг
  • twinkle-points (card.json) — хөх хэсгүүд дээрх гялбааны цэгүүд

Координат: pt (PDF 567×1190) → anchor: x = pt_x/567 − 0.5,  y = 1.05 − pt_y/567   (картын өргөн = 1)

    python -I tools/prepare_card_layers.py
"""
import json
import os

import cv2
import numpy as np
import pymupdf
from scipy import ndimage as ndi

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
OUT = os.path.join(ROOT, "site", "assets", "card")
BUILD = os.path.join(ROOT, "tools", "build")
os.makedirs(OUT, exist_ok=True)
W = 1400
PT = 567.0
K = W / PT  # px / pt
LOGO = {"x": 0.0, "y": 0.7405, "d": 0.3371}

# ---------------------------------------------------------------- sprite definitions (pt)
# Бичвэр (вектор давхаргаас). rect = хайх хүрээ; бүрэлдэхүүн хэсгийн төв аль rect-д орохоор хуваарилна.
TEXT = [
    ("header", (100, 312, 462, 356)),
    ("shildeg", (76, 358, 322, 448)),
    ("hundred", (322, 334, 482, 472)),
    ("subtitle", (30, 448, 530, 498)),
    ("badge", (150, 480, 420, 560)),
    ("para1", (50, 671, 510, 700)),
    ("para2", (50, 700, 510, 725)),
    ("para3", (50, 725, 510, 751)),
    ("para4", (50, 751, 510, 782)),
    ("date", (92, 826, 208, 862)),
    ("time", (266, 826, 332, 862)),
    ("place", (386, 826, 537, 860)),
    ("hall", (395, 860, 528, 890)),
    ("urilga", (90, 528, 425, 694)),  # сүүлд: мөрүүд түрүүлж өөрсдийн хэсгийг авна
]
# 2027-ийн тэмдгийн 2 цасан ширхэг (xref 50) — тусдаа эргэнэ
BADGE_FLAKES = [("badgeflakeL", (184, 500, 227, 543)), ("badgeflakeR", (352, 500, 395, 543))]
SKIP = [(186, 78, 382, 274)]  # лого (тусад нь боловсруулдаг)
# QR код ба тайлбар бичиг: хөдөлгөөнгүй, уншигдах ёстой тул арын зураг руу шингээнэ
STATIC = [(168, 895, 400, 1082)]
CARD_PDF = os.environ.get("CARD_PDF", "Final (4) (1).pdf")

# Арын зургаас маскаар салгах чимэглэл. kind: 'cream' — цөцгий дэвсгэр дээрх алтлаг зүйл (өнгөөр ялгана);
# 'circle' — тойрог + малгай + утас (гарын авлагаар)
ART = {
    "flakeA": dict(kind="cream", rect=(376, 70, 444, 150), pivot=(410, 44), string=((410, 40), (410, 76))),
    "flakeB": dict(kind="cream", rect=(490, 194, 560, 285), pivot=(526, 197), clip=(525, 244, 35), thresh=42,
                   string=((526, 197), (526, 212))),
    "bauble": dict(kind="circle", rect=(440, 30, 532, 206), circle=(487, 156, 41), cap=(478, 100, 498, 122),
                   string=((489, 30), (489, 102)), pivot=(489, 32)),
    "laurelL": dict(kind="cream", rect=(26, 346, 96, 452), pivot=(86, 446)),
    "laurelR": dict(kind="cream", rect=(471, 346, 541, 452), pivot=(481, 446)),
    "icoCal": dict(kind="cream", rect=(48, 820, 92, 866), pivot=(70, 865), fill="all"),
    "icoClock": dict(kind="cream", rect=(224, 822, 268, 866), pivot=(246, 865), fill="all"),
    "icoPin": dict(kind="cream", rect=(353, 822, 387, 866), pivot=(370, 865), fill="all"),
    "bauble2": dict(kind="circle", rect=(96, 1080, 192, 1188), circle=(143.5, 1140, 41.5), cap=(137, 1087, 150, 1101),
                    pivot=(143, 1182)),
}


def to_anchor(x, y):
    return [round(x / PT - 0.5, 5), round(1.05 - y / PT, 5)]


def save_rgba(path, bgr, alpha):
    cv2.imwrite(path, np.dstack([bgr, alpha]).astype(np.uint8), [cv2.IMWRITE_PNG_COMPRESSION, 9])


def render_layers():
    def render(doc, alpha):
        p = doc[0]
        pix = p.get_pixmap(matrix=pymupdf.Matrix(K, K), alpha=alpha)
        n = 4 if alpha else 3
        arr = np.frombuffer(pix.samples, np.uint8).reshape(pix.height, pix.width, n)
        return cv2.cvtColor(arr, cv2.COLOR_RGBA2BGRA if alpha else cv2.COLOR_RGB2BGR)

    src = os.path.join(ROOT, CARD_PDF)
    doc = pymupdf.open(src)
    p = doc[0]
    # арын зураг = хуудсыг бүтэн бүрхсэн хамгийн том зураг (xref дугаар хувилбар бүрт өөр)
    page_area = p.rect.width * p.rect.height
    placed = [(im[0], max((r & p.rect).get_area() for r in p.get_image_rects(im[0])))
              for im in p.get_images(full=True) if p.get_image_rects(im[0])]
    bg_xref = max(placed, key=lambda x: x[1])[0]
    assert max(placed, key=lambda x: x[1])[1] > 0.9 * page_area, "арын зураг олдсонгүй"
    print("source", CARD_PDF, "background xref", bg_xref)
    for xref, _ in placed:
        if xref != bg_xref:
            p.delete_image(xref)
    p.add_redact_annot(p.rect)
    p.apply_redactions(images=pymupdf.PDF_REDACT_IMAGE_NONE, graphics=pymupdf.PDF_REDACT_LINE_ART_NONE,
                       text=pymupdf.PDF_REDACT_TEXT_REMOVE)
    bg = render(doc, False)
    doc = pymupdf.open(src)
    doc[0].delete_image(bg_xref)
    # хуудасны цагаан дэвсгэр (вектор тэгш өнцөгт) болон логоны ард байгаа хөх тойргийг хасна, бичвэрийг үлдээнэ
    doc[0].add_redact_annot(doc[0].rect)
    doc[0].apply_redactions(images=pymupdf.PDF_REDACT_IMAGE_NONE,
                            graphics=pymupdf.PDF_REDACT_LINE_ART_REMOVE_IF_TOUCHED,
                            text=pymupdf.PDF_REDACT_TEXT_NONE)
    fg = render(doc, True)
    print("fg opaque fraction", round(float((fg[..., 3] > 3).mean()), 3))
    return bg, fg


def rect_px(r, pad=0):
    x0, y0, x1, y1 = r
    return (max(int(x0 * K) - pad, 0), max(int(y0 * K) - pad, 0), int(np.ceil(x1 * K)) + pad, int(np.ceil(y1 * K)) + pad)


def crop_sprite(name, bgr, alpha, manifest, pivot=None, group=None):
    ys, xs = np.where(alpha > 3)
    x0, x1, y0, y1 = xs.min() - 2, xs.max() + 3, ys.min() - 2, ys.max() + 3
    x0, y0 = max(x0, 0), max(y0, 0)
    crop_a = alpha[y0:y1, x0:x1]
    crop_c = bgr[y0:y1, x0:x1].copy()
    # тунгалаг хэсгийн өнгийг ойрын бүрэн пикселээр дүүргэнэ (mipmap-ийн бараан хүрээнээс сэргийлнэ)
    solid = crop_a > 128
    if solid.any() and (~solid).any():
        idx = ndi.distance_transform_edt(~solid, return_distances=False, return_indices=True)
        crop_c = crop_c[idx[0], idx[1]]
    fn = f"{name}.png"
    save_rgba(os.path.join(OUT, fn), crop_c, crop_a)
    cx, cy = (x0 + x1) / 2 / K, (y0 + y1) / 2 / K
    entry = {"file": f"card/{fn}", "center": to_anchor(cx, cy),
             "size": [round((x1 - x0) / W, 5), round((y1 - y0) / W, 5)]}
    if pivot:
        entry["pivot"] = to_anchor(*pivot)
    if group:
        entry["group"] = group
    manifest[name] = entry
    return entry


def main():
    bg, fg = render_layers()
    H = bg.shape[0]
    manifest = {}

    # ------------------------------------------------ text sprites (fg)
    a = fg[..., 3]
    bgr_fg = fg[..., :3]
    # логог болон хөдөлгөөнгүй хэсгийг (QR) sprite-аас хасна
    for r in SKIP + STATIC:
        x0, y0, x1, y1 = rect_px(r)
        a = a.copy()
        a[y0:y1, x0:x1] = 0
    # 2027-ийн цасан ширхгүүдийг тусад нь
    for name, r in BADGE_FLAKES:
        x0, y0, x1, y1 = rect_px(r)
        sub = np.zeros_like(a)
        # цасан ширхэг = тэмдгийн хөх дэвсгэрээс ялгарах алтлаг пиксел
        c = bgr_fg[y0:y1, x0:x1].astype(int)
        gold = ((c[..., 2] - c[..., 0]) > 50) & (a[y0:y1, x0:x1] > 0)
        gold = cv2.dilate(gold.astype(np.uint8), np.ones((3, 3), np.uint8)) > 0
        sub[y0:y1, x0:x1] = np.where(gold, a[y0:y1, x0:x1], 0)
        cx, cy = (r[0] + r[2]) / 2, (r[1] + r[3]) / 2
        crop_sprite(name, bgr_fg, sub, manifest, pivot=(cx, cy), group="badge")
    # бүрэлдэхүүн хэсгүүдийг rect-ээр хуваарилна
    lab, n = ndi.label(cv2.dilate((a > 3).astype(np.uint8), np.ones((3, 3), np.uint8)))
    centers = ndi.center_of_mass(np.ones_like(lab), lab, range(1, n + 1))
    owner = np.zeros(n + 1, int) - 1
    for i, (cy, cx) in enumerate(centers, 1):
        px, py = cx / K, cy / K
        for ti, (name, (x0, y0, x1, y1)) in enumerate(TEXT):
            if x0 <= px <= x1 and y0 <= py <= y1:
                owner[i] = ti
                break
    unassigned = [(i, centers[i - 1]) for i in range(1, n + 1) if owner[i] < 0 and (lab == i).sum() > 30]
    if unassigned:
        print("unassigned fg components:", [(round(c[1] / K), round(c[0] / K)) for _, c in unassigned])
    for ti, (name, r) in enumerate(TEXT):
        sel = np.isin(lab, np.where(owner == ti)[0])
        alpha = np.where(sel, a, 0)
        if name == "badge":  # тусдаа эргэх цасан ширхгүүдийг тэмдгийн зургаас арилгаж, хөх өнгөөр нөхнө
            fm = np.zeros(a.shape, np.uint8)
            for _, fr in BADGE_FLAKES:
                x0, y0, x1, y1 = rect_px(fr)
                c = bgr_fg[y0:y1, x0:x1].astype(int)
                fm[y0:y1, x0:x1] = ((c[..., 2] - c[..., 0]) > 30).astype(np.uint8)
            fm = cv2.dilate(fm, np.ones((5, 5), np.uint8))
            bgr_fg = bgr_fg.copy()
            bgr_fg[:] = cv2.inpaint(bgr_fg, fm, 5, cv2.INPAINT_TELEA)
        if alpha.max() == 0:
            print("empty text sprite", name)
            continue
        crop_sprite(name, bgr_fg, alpha, manifest, group="text")

    # ------------------------------------------------ art sprites (bg) + holes
    holes = np.zeros(bg.shape[:2], np.uint8)
    for name, d in ART.items():
        x0, y0, x1, y1 = rect_px(d["rect"])
        mask = np.zeros(bg.shape[:2], np.float32)
        roi = bg[y0:y1, x0:x1].astype(int)
        if d["kind"] == "cream":
            b, g, rr = roi[..., 0], roi[..., 1], roi[..., 2]
            score = (rr - b - d.get("thresh", 28)) / 60.0  # цөцгий ≈ 13, алт ≥ 80
            m = np.clip(score, 0, 1)
            raw = m > 0.5
            holes_in = ndi.binary_fill_holes(raw) & ~raw
            hl, hn = ndi.label(holes_in)
            small = np.isin(hl, [i + 1 for i, sz in enumerate(ndi.sum(holes_in, hl, range(1, hn + 1))) if sz < 400])
            core = raw | small  # зөвхөн жижиг нүх (гэрэлтэлт) дүүргэнэ; салаа хоорондох дэвсгэр орохгүй
            if d.get("fill") == "all":  # битүү дүрс (дүрс тэмдэгт): дотор талыг бүхэлд нь авна
                core = ndi.binary_fill_holes(raw)
            core = cv2.morphologyEx(core.astype(np.uint8), cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
            lab2, n2 = ndi.label(core)
            if n2 > 1:  # зөвхөн хамгийн том бүрэлдэхүүн (ойролцоох толбо, туузыг хасна)
                sizes = ndi.sum(core, lab2, range(1, n2 + 1))
                core = (lab2 == int(np.argmax(sizes)) + 1).astype(np.uint8)
            soft = np.maximum(m, cv2.GaussianBlur(core.astype(np.float32), (0, 0), 0.8))
            soft = soft * (cv2.dilate(core, np.ones((5, 5), np.uint8)) > 0)
            mask[y0:y1, x0:x1] = soft
            if "clip" in d:  # тойргоор хязгаарлана
                ccx, ccy, cr = d["clip"]
                clipm = np.zeros_like(mask)
                cv2.circle(clipm, (int(ccx * K), int(ccy * K)), int(cr * K), 1.0, -1, lineType=cv2.LINE_AA)
                mask *= clipm
        else:
            cx, cy, r = d["circle"]
            cv2.circle(mask, (int(cx * K), int(cy * K)), int(r * K), 1.0, -1, lineType=cv2.LINE_AA)
            c0, c1, c2, c3 = rect_px(d["cap"])
            cv2.rectangle(mask, (c0, c1), (c2, c3), 1.0, -1)
            mask = cv2.GaussianBlur(mask, (0, 0), 0.7)
        if "string" in d:
            (sx0, sy0), (sx1, sy1) = d["string"]
            cv2.line(mask, (int(sx0 * K), int(sy0 * K)), (int(sx1 * K), int(sy1 * K)), 1.0, 4, lineType=cv2.LINE_AA)
        alpha = (np.clip(mask, 0, 1) * 255).astype(np.uint8)
        crop_sprite(name, bg, alpha, manifest, pivot=d["pivot"], group="art")
        grow = 25 if d["kind"] == "circle" else 7  # бөмбөлгийн гэрэлтэлт/сүүдрийг ч хамруулна
        holes |= (cv2.dilate((mask > 0.05).astype(np.uint8), np.ones((grow, grow), np.uint8)) > 0).astype(np.uint8)

    # ------------------------------------------------ background: QR шингээх, logo disc → cream, holes → inpaint
    for r in STATIC:
        x0, y0, x1, y1 = rect_px(r)
        fa = fg[y0:y1, x0:x1, 3:].astype(np.float32) / 255
        bg[y0:y1, x0:x1] = (fg[y0:y1, x0:x1, :3] * fa + bg[y0:y1, x0:x1] * (1 - fa)).astype(np.uint8)
    bg2 = bg.copy()
    cx, cy = W / 2 + LOGO["x"] * W, (1.05 - LOGO["y"]) * W
    R = LOGO["d"] * W / 2
    yy, xx = np.mgrid[0:H, 0:W]
    rr = np.hypot(xx - cx, yy - cy)
    th = np.arctan2(yy - cy, xx - cx)
    nb = 180
    bins = ((th + np.pi) / (2 * np.pi) * nb).astype(int) % nb
    ring = (rr > R + 8) & (rr < R + 30)
    edge = np.array([np.median(bg[ring & (bins == b_)], axis=0) for b_ in range(nb)], np.float32)
    kk = 9
    pad = np.concatenate([edge[-kk:], edge, edge[:kk]])
    edge = np.stack([np.convolve(pad[:, c], np.ones(2 * kk + 1) / (2 * kk + 1), mode="same")[kk:-kk] for c in range(3)], 1)
    fill = edge.mean(0) * (1 - np.clip(rr / (R + 8), 0, 1)[..., None] ** 2) + edge[bins] * np.clip(rr / (R + 8), 0, 1)[..., None] ** 2
    t = np.clip((R + 6 - rr) / 5.0, 0, 1)[..., None]
    bg2 = (bg2 * (1 - t) + fill * t).astype(np.uint8)
    bg2 = cv2.inpaint(bg2, holes, 15, cv2.INPAINT_NS)
    # нөхсөн хэсгийн судал, ирмэгийг зөөлрүүлнэ
    blur = cv2.GaussianBlur(bg2, (0, 0), 6)
    hm = cv2.GaussianBlur(cv2.erode(holes, np.ones((9, 9), np.uint8)).astype(np.float32), (0, 0), 4)[..., None]
    bg2 = (bg2 * (1 - hm) + blur * hm).astype(np.uint8)
    out_bg = cv2.resize(bg2, (1024, int(round(1024 * H / W))), interpolation=cv2.INTER_AREA)
    cv2.imwrite(os.path.join(ROOT, "site", "assets", "card-bg.jpg"), out_bg, [cv2.IMWRITE_JPEG_QUALITY, 88])

    # ------------------------------------------------ twinkle points on navy areas
    hsv = cv2.cvtColor(bg, cv2.COLOR_BGR2HSV)
    navy = (bg[..., 0].astype(int) > bg[..., 2].astype(int) + 25) & (hsv[..., 2] < 140)
    navy &= rr > R + 20
    navy = cv2.erode(navy.astype(np.uint8), np.ones((9, 9), np.uint8)) > 0
    ys, xs = np.where(navy)
    rng = np.random.default_rng(5)
    pick = rng.choice(len(xs), size=min(400, len(xs)), replace=False)
    pts = [[round(xs[i] / W - 0.5, 4), round(1.05 - ys[i] / W, 4)] for i in pick]

    data = {"aspect": round(H / W, 5), "bg": "card-bg.jpg", "sprites": manifest, "twinkles": pts}
    with open(os.path.join(ROOT, "site", "assets", "card.json"), "w", encoding="utf-8") as f:
        json.dump(data, f, separators=(",", ":"))

    # ------------------------------------------------ debug preview: bg + sprites outlined
    dbg = bg2.copy()
    for name, e in manifest.items():
        cxp, cyp = (e["center"][0] + 0.5) * W, (1.05 - e["center"][1]) * W
        wv, hv = e["size"][0] * W, e["size"][1] * W
        col = (0, 0, 255) if e.get("group") == "art" else (255, 0, 0)
        cv2.rectangle(dbg, (int(cxp - wv / 2), int(cyp - hv / 2)), (int(cxp + wv / 2), int(cyp + hv / 2)), col, 2)
        cv2.putText(dbg, name, (int(cxp - wv / 2), int(cyp - hv / 2) - 4), cv2.FONT_HERSHEY_SIMPLEX, 0.7, col, 2)
        if "pivot" in e:
            pxp, pyp = (e["pivot"][0] + 0.5) * W, (1.05 - e["pivot"][1]) * W
            cv2.circle(dbg, (int(pxp), int(pyp)), 6, (0, 160, 0), -1)
    for x, y in pts[:150]:
        cv2.circle(dbg, (int((x + 0.5) * W), int((1.05 - y) * W)), 3, (0, 255, 255), -1)
    cv2.imwrite(os.path.join(BUILD, "card_layers_debug.jpg"), cv2.resize(dbg, None, fx=0.45, fy=0.45))
    print("sprites:", len(manifest), "twinkle points:", len(pts))
    total = sum(os.path.getsize(os.path.join(OUT, f)) for f in os.listdir(OUT))
    print(f"card sprites {total // 1024} KB, bg {os.path.getsize(os.path.join(ROOT, 'site', 'assets', 'card-bg.jpg')) // 1024} KB")


if __name__ == "__main__":
    main()
