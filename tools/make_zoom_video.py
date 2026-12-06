"""
Камерыг картаас холдуулж, ойртуулахыг давтсан тестийн видео (480x640 portrait, 30fps).
Нэг мөчлөг (12с):
  0-2с   хэвийн зай (карт кадрын 62% өндөртэй)
  2-4с   холдоно → 16% (хэт хол: танигдахгүй байж болно)
  4-5с   хол хэвээр
  5-8с   ойртоно → 170% (хэт ойр: картын зөвхөн голын хэсэг харагдана)
  8-9с   ойр хэвээр
  9-11с  хэвийн зай руу буцна
  11-12с хэвийн зай
Гарт барьсан мэт бага зэрэг чичирч, хазайна. Мөчлөгийг CYCLES удаа давтана.

ZOOM=enter: карт кадрын гаднаас (доороос) гулсаж орж ирээд 37с барина, гарч явна, 3с хоосон, дахин орно
(нийт 60с, нэг удаа) — бүтэн урсгал, дахин олдох, «Дахин үзэх»-ийг tools/flow-ar.mjs-ээр шалгахад.

ZOOM=hard: бодит утас шиг — хурдан хөдөлгөөн (10с мөчлөг, 1с-д холдох/ойртох), хөдөлгөөний бүдгэрэл
(кадрын доторх 3 дэд кадрын дундаж), автомат фокус хоцорч ойрын зайд бүдгэрэх, ойртоход гэрэл багасах,
хэт хол (7%) ба хэт ойр (190%) — tracking алдагдаж, дахин олдох ёстой.

Кадр бүрийн дээд зүүн буланд 12 битийн дугаарын код (хар/цагаан нүд) зурна. Тестийн скрипт
MindAR-д орж буй кадрын дугаарыг уншиж, картын жинхэнэ булангуудтай (zoom.json) харьцуулна.

    python -I tools/make_zoom_video.py              → tools/build/zoom.mjpeg, zoom.json
    ZOOM=hard python -I tools/make_zoom_video.py    → tools/build/zoom-hard.mjpeg, zoom-hard.json
    ZOOM=enter python -I tools/make_zoom_video.py   → tools/build/zoom-enter.mjpeg, zoom-enter.json
"""
import json
import os
import subprocess
import tempfile

import cv2
import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
BUILD = os.path.join(ROOT, "tools", "build")
W, H, FPS = 480, 640, 30
CYCLE = 12.0
CYCLES = int(os.environ.get("CYCLES", "6"))
CODE_BITS, CODE_CELL = 12, 10  # дугаарын код: 12 нүд, 10px

card = cv2.imread(os.path.join(BUILD, "card.png"))
ch, cw = card.shape[:2]
src = np.float32([[0, 0], [cw, 0], [cw, ch], [0, ch]])

rng = np.random.default_rng(11)
tex = cv2.resize(rng.normal(0, 1, (H // 6, W // 6)).astype(np.float32), (W, H), interpolation=cv2.INTER_CUBIC)
yy = np.linspace(0, 1, H)[:, None, None]
bg = np.clip(np.array([92, 104, 118])[None, None] * (0.85 + 0.25 * yy) + tex[..., None] * 9, 0, 255).astype(np.float32)

KEYS = [(0, 0.62), (2, 0.62), (4, 0.16), (5, 0.16), (8, 1.7), (9, 1.7), (11, 0.62), (12, 0.62)]
SEGS = [["normal", 0, 2], ["zoom-out", 2, 4], ["far", 4, 5], ["zoom-in", 5, 8], ["near", 8, 9], ["back", 9, 11],
        ["normal2", 11, 12]]
HARD = os.environ.get("ZOOM") == "hard"
ENTER = os.environ.get("ZOOM") == "enter"
SLIDE = []  # (t, босоо шилжилт кадрын өндрөөр) — карт кадрын гаднаас орж/гарна
if ENTER:
    CYCLE, CYCLES = 60.0, 1
    KEYS = [(0, 0.62), (60, 0.62)]
    SLIDE = [(0, 1.3), (2.0, 1.3), (3.0, 0), (40.0, 0), (41.0, 1.3), (44.0, 1.3), (45.0, 0), (60.0, 0)]
    SEGS = [["empty", 0, 2], ["enter", 2, 3], ["hold", 3, 40], ["exit", 40, 41], ["empty2", 41, 44],
            ["enter2", 44, 45], ["hold2", 45, 60]]
if HARD:
    CYCLE = 10.0
    KEYS = [(0, 0.62), (1.5, 0.62), (2.5, 0.07), (3.5, 0.07), (4.5, 0.62), (5.0, 0.62), (6.0, 1.9), (7.0, 1.9),
            (8.0, 0.62), (10.0, 0.62)]
    SEGS = [["normal", 0, 1.5], ["zoom-out", 1.5, 2.5], ["far", 2.5, 3.5], ["back-far", 3.5, 4.5],
            ["normal2", 4.5, 5.0], ["zoom-in", 5.0, 6.0], ["near", 6.0, 7.0], ["back-near", 7.0, 8.0],
            ["normal3", 8.0, 10.0]]
NAME = "zoom-hard" if HARD else "zoom-enter" if ENTER else "zoom"


def frac_at(t):
    u = t % CYCLE
    for (t0, f0), (t1, f1) in zip(KEYS, KEYS[1:]):
        if u <= t1:
            k = (u - t0) / (t1 - t0)
            k = k * k * (3 - 2 * k)
            # зайг (1/frac) шугамаар өөрчилнө: камер жигд хурдтай хөдөлж буй мэт
            return 1 / (1 / f0 + (1 / f1 - 1 / f0) * k)
    return KEYS[-1][1]


def slide_at(t):
    if not SLIDE:
        return 0.0
    for (t0, y0), (t1, y1) in zip(SLIDE, SLIDE[1:]):
        if t <= t1:
            k = (t - t0) / (t1 - t0)
            return y0 + (y1 - y0) * k * k * (3 - 2 * k)
    return SLIDE[-1][1]


def rot(rx, ry, rz):
    rx, ry, rz = np.deg2rad([rx, ry, rz])
    Rx = np.array([[1, 0, 0], [0, np.cos(rx), -np.sin(rx)], [0, np.sin(rx), np.cos(rx)]])
    Ry = np.array([[np.cos(ry), 0, np.sin(ry)], [0, 1, 0], [-np.sin(ry), 0, np.cos(ry)]])
    Rz = np.array([[np.cos(rz), -np.sin(rz), 0], [np.sin(rz), np.cos(rz), 0], [0, 0, 1]])
    return Rz @ Ry @ Rx


def draw_code(img, n):
    cv2.rectangle(img, (0, 0), (CODE_BITS * CODE_CELL + 4, CODE_CELL + 4), (255, 255, 255), -1)
    for b in range(CODE_BITS):
        if (n >> b) & 1:
            x = 2 + b * CODE_CELL
            cv2.rectangle(img, (x, 2), (x + CODE_CELL - 1, 2 + CODE_CELL - 1), (0, 0, 0), -1)


f = 0.9 * H


def render(t):
    frac = frac_at(t)
    w2 = 2 * np.pi
    dx = 14 * np.sin(w2 * 0.43 * t) + 0.8 * np.sin(w2 * 7.1 * t)
    dy = 10 * np.sin(w2 * 0.31 * t + 1) + 0.8 * np.sin(w2 * 6.3 * t + 2) + slide_at(t) * H
    R = rot(8 + 4 * np.sin(w2 * 0.29 * t + 2), 4 * np.sin(w2 * 0.41 * t + 1.3), 3 * np.sin(w2 * 0.37 * t + 0.5))
    h3 = 1.0
    w3 = h3 * cw / ch
    dist = f * h3 / (frac * H)
    corners = np.array([[-w3 / 2, h3 / 2, 0], [w3 / 2, h3 / 2, 0], [w3 / 2, -h3 / 2, 0], [-w3 / 2, -h3 / 2, 0]])
    P = corners @ R.T + [0, 0, dist]
    dst = np.stack([W / 2 + f * P[:, 0] / P[:, 2] + dx, H / 2 - f * P[:, 1] / P[:, 2] + dy], 1).astype(np.float32)
    M = cv2.getPerspectiveTransform(src, dst)
    warped = cv2.warpPerspective(card, M, (W, H), flags=cv2.INTER_AREA).astype(np.float32)
    mask = cv2.warpPerspective(np.full((ch, cw), 255, np.uint8), M, (W, H)).astype(np.float32)[..., None] / 255
    return bg * (1 - mask) + warped * mask, frac, dst


n = int(CYCLE * CYCLES * FPS)
truth = []
focus = None  # автомат фокусын "тохируулсан" frac (хоцорч дагана)
with tempfile.TemporaryDirectory() as tmp:
    for fi in range(n):
        t = fi / FPS
        frame, frac, dst = render(t)
        sigma = 0.7
        if HARD:
            subs = [render(t + d)[0] for d in (-1 / 120, 1 / 120)]  # 1/60с хөшиг → хөдөлгөөний бүдгэрэл
            frame = (frame + subs[0] + subs[1]) / 3
            focus = frac if focus is None else focus + (frac - focus) * (1 - np.exp(-1 / FPS / 0.35))
            sigma = 0.7 + 3.0 * abs(frac - focus) + 3.0 * max(0.0, frac - 1.5)
            frame *= 1 - 0.3 * min(1.0, max(0.0, frac - 1.0))  # ойртоход утасны сүүдэр
        frame = cv2.GaussianBlur(frame, (0, 0), sigma) + rng.normal(0, 2 if not HARD else 4, frame.shape)
        frame = np.clip(frame, 0, 255).astype(np.uint8)
        draw_code(frame, fi)
        cv2.imwrite(os.path.join(tmp, f"f{fi:05d}.jpg"), frame, [cv2.IMWRITE_JPEG_QUALITY, 88])
        truth.append({"t": round(t, 4), "frac": round(float(frac), 4), "corners": dst.round(2).tolist()})
    out = os.path.join(BUILD, NAME + ".mjpeg")
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-framerate", str(FPS), "-i", os.path.join(tmp, "f%05d.jpg"),
                    "-c:v", "mjpeg", "-q:v", "3", "-f", "mjpeg", out], check=True)
with open(os.path.join(BUILD, NAME + ".json"), "w") as fp:
    json.dump({"fps": FPS, "cycle": CYCLE, "size": [W, H], "bits": CODE_BITS, "cell": CODE_CELL, "segs": SEGS,
               "frames": truth}, fp)
print("written", out, os.path.getsize(out) // 1024, "KB,", n, "frames")
