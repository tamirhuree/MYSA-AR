"""
Бодит утасны камерыг дуурайсан стресс тестийн видео (480x640 portrait — утасны анхдагч нягтрал).
20 секундын давталт, 5 хэсэг (хэсэг хоорондоо 0.6с-д зөөлөн шилжинэ):
  S1  0-4с   хөдөлгөөнгүй, бага зэрэг гар чичиргээ        (чичиргээ хэмжих)
  S2  4-8с   гарт барьсан хөдөлгөөн (шилжилт, эргэлт, хазайлт)
  S3  8-12с  хол: карт кадрын 42% өндөртэй
  S4  12-16с хазгай өнцөг: 38° хазайлт
  S5  16-20с бүдэг гэрэл + чимээ + бага зэрэг бүдэг фокус, хөдөлгөөнтэй

    python -I tools/make_stress_video.py  → tools/build/stress.mjpeg
"""
import os
import subprocess
import tempfile

import cv2
import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
BUILD = os.path.join(ROOT, "tools", "build")
W, H, FPS, LOOP = 480, 640, 30, 20.0

card = cv2.imread(os.path.join(BUILD, "card.png"))
ch, cw = card.shape[:2]
src = np.float32([[0, 0], [cw, 0], [cw, ch], [0, ch]])

rng = np.random.default_rng(3)
tex = cv2.resize(rng.normal(0, 1, (H // 6, W // 6)).astype(np.float32), (W, H), interpolation=cv2.INTER_CUBIC)
yy = np.linspace(0, 1, H)[:, None, None]
bg = np.clip(np.array([92, 104, 118])[None, None] * (0.85 + 0.25 * yy) + tex[..., None] * 9, 0, 255).astype(np.float32)

# Хэсэг бүрийн параметр: frac=картын өндөр/кадр, tilt=X тэнхлэгийн хазайлт(°), yaw, roll, motion=хөдөлгөөний далайц,
# light=гэрэлтэлт, noise, blur(σ)
SEG = [
    dict(frac=0.62, tilt=8, yaw=0, roll=2, motion=0.0, light=1.0, noise=2, blur=0.6),
    dict(frac=0.62, tilt=10, yaw=0, roll=0, motion=1.0, light=1.0, noise=2, blur=0.7),
    dict(frac=0.42, tilt=8, yaw=0, roll=0, motion=0.5, light=1.0, noise=2, blur=0.7),
    dict(frac=0.60, tilt=38, yaw=12, roll=0, motion=0.35, light=1.0, noise=2, blur=0.7),
    dict(frac=0.60, tilt=12, yaw=0, roll=0, motion=0.7, light=0.55, noise=7, blur=1.3),
]
HARD = os.environ.get("STRESS") == "hard"
if HARD:  # хүнд нөхцөл: илүү хол, илүү хазгай, хурдан хөдөлгөөн, хүчтэй бүдэгрэлт
    SEG = [
        dict(frac=0.62, tilt=8, yaw=0, roll=2, motion=0.0, light=1.0, noise=3, blur=1.0),
        dict(frac=0.62, tilt=10, yaw=0, roll=0, motion=2.2, light=1.0, noise=3, blur=1.0),
        dict(frac=0.30, tilt=10, yaw=0, roll=0, motion=0.6, light=1.0, noise=3, blur=0.9),
        dict(frac=0.58, tilt=52, yaw=18, roll=0, motion=0.4, light=1.0, noise=3, blur=0.9),
        dict(frac=0.60, tilt=12, yaw=0, roll=0, motion=1.2, light=0.4, noise=10, blur=2.0),
    ]
SEG_LEN = LOOP / len(SEG)
BLEND = 0.6


def params_at(t):
    i = int(t // SEG_LEN) % len(SEG)
    local = t - i * SEG_LEN
    p = dict(SEG[i])
    if local > SEG_LEN - BLEND:  # дараагийн хэсэг рүү зөөлөн шилжинэ
        k = (local - (SEG_LEN - BLEND)) / BLEND
        k = k * k * (3 - 2 * k)
        q = SEG[(i + 1) % len(SEG)]
        p = {key: p[key] * (1 - k) + q[key] * k for key in p}
    return i, p


def rot(rx, ry, rz):
    rx, ry, rz = np.deg2rad([rx, ry, rz])
    Rx = np.array([[1, 0, 0], [0, np.cos(rx), -np.sin(rx)], [0, np.sin(rx), np.cos(rx)]])
    Ry = np.array([[np.cos(ry), 0, np.sin(ry)], [0, 1, 0], [-np.sin(ry), 0, np.cos(ry)]])
    Rz = np.array([[np.cos(rz), -np.sin(rz), 0], [np.sin(rz), np.cos(rz), 0], [0, 0, 1]])
    return Rz @ Ry @ Rx


f = 0.9 * H  # ~ 59° босоо харах өнцөг
n = int(LOOP * FPS)
with tempfile.TemporaryDirectory() as tmp:
    for fi in range(n):
        t = fi / FPS
        seg, p = params_at(t)
        w2 = 2 * np.pi
        m = p["motion"]
        # гарт барьсан хөдөлгөөн: удаан (0.35-0.6Hz) + чичиргээ (7Hz)
        dx = m * 34 * np.sin(w2 * 0.43 * t) + 0.8 * np.sin(w2 * 7.1 * t)
        dy = m * 26 * np.sin(w2 * 0.31 * t + 1) + 0.8 * np.sin(w2 * 6.3 * t + 2)
        droll = m * 7 * np.sin(w2 * 0.37 * t + 0.5)
        dtilt = m * 9 * np.sin(w2 * 0.29 * t + 2)
        dyaw = m * 9 * np.sin(w2 * 0.41 * t + 1.3)
        dz = 1 + m * 0.08 * np.sin(w2 * 0.23 * t)

        h3 = 1.0
        w3 = h3 * cw / ch
        dist = f * h3 / (p["frac"] * H) * dz
        corners = np.array([[-w3 / 2, h3 / 2, 0], [w3 / 2, h3 / 2, 0], [w3 / 2, -h3 / 2, 0], [-w3 / 2, -h3 / 2, 0]])
        R = rot(p["tilt"] + dtilt, p["yaw"] + dyaw, p["roll"] + droll)
        P = corners @ R.T + [0, 0, dist]
        dst = np.stack([W / 2 + f * P[:, 0] / P[:, 2] + dx, H / 2 - f * P[:, 1] / P[:, 2] + dy], 1).astype(np.float32)
        M = cv2.getPerspectiveTransform(src, dst)

        warped = cv2.warpPerspective(card, M, (W, H), flags=cv2.INTER_AREA).astype(np.float32)
        mask = cv2.warpPerspective(np.full((ch, cw), 255, np.uint8), M, (W, H)).astype(np.float32)[..., None] / 255
        shade = 0.9 + 0.1 * np.linspace(1, 0, W)[None, :, None]  # жигд бус гэрэл
        frame = bg * (1 - mask * 0.0) * (1 - mask) + warped * mask * shade
        frame *= p["light"]
        if p["blur"] > 0:
            frame = cv2.GaussianBlur(frame, (0, 0), p["blur"])
        frame += rng.normal(0, p["noise"], frame.shape)
        cv2.imwrite(os.path.join(tmp, f"f{fi:04d}.jpg"), np.clip(frame, 0, 255).astype(np.uint8),
                    [cv2.IMWRITE_JPEG_QUALITY, 85])
        if fi % int(SEG_LEN * FPS) == int(SEG_LEN * FPS) // 2:
            cv2.imwrite(os.path.join(BUILD, f"stress{'-hard' if HARD else ''}-S{seg + 1}.jpg"), np.clip(frame, 0, 255).astype(np.uint8))
    out = os.path.join(BUILD, "stress-hard.mjpeg" if HARD else "stress.mjpeg")
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-framerate", str(FPS), "-i", os.path.join(tmp, "f%04d.jpg"),
                    "-c:v", "mjpeg", "-q:v", "4", "-f", "mjpeg", out], check=True)
print("written", out, os.path.getsize(out) // 1024, "KB")
