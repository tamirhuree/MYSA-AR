"""
Тестэд зориулсан хуурамч камерын видео: ширээн дээрх урилгын карт бага зэрэг хөдөлж байгаа мэт.
Chrome-ийн --use-file-for-fake-video-capture тугт өгнө.

    python -I tools/make_test_video.py
    → tools/build/fake-camera.mjpeg (720x1280, 15fps, 4с давталт)
"""
import os
import subprocess
import tempfile

import cv2
import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
BUILD = os.path.join(ROOT, "tools", "build")
W, H, FPS, SECONDS = 720, 1280, 15, 4

card = cv2.imread(os.path.join(BUILD, "card.png"))
ch, cw = card.shape[:2]

rng = np.random.default_rng(7)
noise = rng.normal(0, 1, (H // 8, W // 8)).astype(np.float32)
noise = cv2.resize(noise, (W, H), interpolation=cv2.INTER_CUBIC)
grain = cv2.GaussianBlur(rng.normal(0, 1, (H, W)).astype(np.float32), (0, 0), 1.2)
yy = np.linspace(0, 1, H)[:, None]
base = np.dstack([40 + 12 * yy + 0 * noise, 52 + 10 * yy + 0 * noise, 70 + 8 * yy + 0 * noise])
bg = np.clip(base + noise[..., None] * 6 + grain[..., None] * 4, 0, 255).astype(np.uint8)
bg = np.ascontiguousarray(bg)

src = np.float32([[0, 0], [cw, 0], [cw, ch], [0, ch]])
with tempfile.TemporaryDirectory() as tmp:
    n = FPS * SECONDS
    for i in range(n):
        ph = 2 * np.pi * i / n
        scale = 0.78 + 0.03 * np.sin(ph)
        card_h = H * scale
        card_w = card_h * cw / ch
        cx = W / 2 + 18 * np.sin(ph)
        cy = H / 2 + 14 * np.cos(ph)
        rot = np.deg2rad(4 * np.sin(ph))
        tilt = 0.06 * np.sin(ph + 1.0)  # дээд талыг бага зэрэг нарийсгана (перспектив)
        hw, hh = card_w / 2, card_h / 2
        pts = np.array([[-hw * (1 - tilt), -hh], [hw * (1 - tilt), -hh], [hw * (1 + tilt * 0.5), hh],
                        [-hw * (1 + tilt * 0.5), hh]])
        R = np.array([[np.cos(rot), -np.sin(rot)], [np.sin(rot), np.cos(rot)]])
        dst = (pts @ R.T + [cx, cy]).astype(np.float32)
        M = cv2.getPerspectiveTransform(src, dst)
        frame = bg.copy()
        warped = cv2.warpPerspective(card, M, (W, H), flags=cv2.INTER_LINEAR)
        mask = cv2.warpPerspective(np.full((ch, cw), 255, np.uint8), M, (W, H))
        shadow = cv2.GaussianBlur(cv2.warpPerspective(np.full((ch, cw), 255, np.uint8),
                                                      M @ np.array([[1, 0, 6], [0, 1, 10], [0, 0, 1]]), (W, H)),
                                  (0, 0), 12)
        frame = (frame * (1 - 0.45 * shadow[..., None] / 255)).astype(np.uint8)
        m = mask[..., None] / 255.0
        lighting = 0.93 + 0.07 * np.linspace(1, 0, W)[None, :, None]
        frame = (frame * (1 - m) + warped * m * lighting).astype(np.uint8)
        frame = cv2.GaussianBlur(frame, (0, 0), 0.6)
        cv2.imwrite(os.path.join(tmp, f"f{i:03d}.jpg"), frame, [cv2.IMWRITE_JPEG_QUALITY, 92])
    out = os.path.join(BUILD, "fake-camera.mjpeg")
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-framerate", str(FPS), "-i", os.path.join(tmp, "f%03d.jpg"),
                    "-c:v", "mjpeg", "-q:v", "3", "-f", "mjpeg", out], check=True)
    cv2.imwrite(os.path.join(BUILD, "fake-camera-frame0.jpg"), cv2.imread(os.path.join(tmp, "f000.jpg")))
print("written", out, os.path.getsize(out) // 1024, "KB")
