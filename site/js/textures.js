// Ажиллах үедээ canvas дээр зурж үүсгэдэг текстурууд (нэмэлт файл татахгүй).
import * as THREE from 'three';

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function drawSnowflake(ctx, cx, cy, R, lineWidth) {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = lineWidth;
  ctx.strokeStyle = '#fff';
  for (let k = 0; k < 6; k++) {
    const a = (k * Math.PI) / 3 - Math.PI / 2;
    const at = (r) => [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(...at(R));
    ctx.stroke();
    for (const [r0, len] of [[R * 0.4, R * 0.32], [R * 0.66, R * 0.24]]) {
      const [bx, by] = at(r0);
      for (const s of [-1, 1]) {
        const b = a + (s * Math.PI) / 4;
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.lineTo(bx + Math.cos(b) * len, by + Math.sin(b) * len);
        ctx.stroke();
      }
    }
  }
  ctx.beginPath();
  for (let k = 0; k < 6; k++) {
    const a = (k * Math.PI) / 3;
    const x = cx + Math.cos(a) * R * 0.17;
    const y = cy + Math.sin(a) * R * 0.17;
    k ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  }
  ctx.closePath();
  ctx.stroke();
}

function sparklePath(ctx, cx, cy, R, pinch) {
  ctx.beginPath();
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2 - Math.PI / 2;
    const tip = [cx + Math.cos(a) * R, cy + Math.sin(a) * R];
    const mid = a + Math.PI / 4;
    const next = a + Math.PI / 2;
    if (k === 0) ctx.moveTo(...tip);
    ctx.quadraticCurveTo(cx + Math.cos(mid) * R * pinch, cy + Math.sin(mid) * R * pinch,
      cx + Math.cos(next) * R, cy + Math.sin(next) * R);
  }
  ctx.closePath();
}

/**
 * 256×128 атлас: зүүн тал — цасан ширхэг, баруун тал — гялбаа (4 салаат од).
 * R суваг = хүрээ/гэрэлтэлт, G суваг = гол дүүргэлт. Өнгийг шейдер өгнө.
 */
export function makeParticleAtlas() {
  const S = 128;
  const fill = makeCanvas(S * 2, S);
  const rim = makeCanvas(S * 2, S);
  const f = fill.getContext('2d');
  const r = rim.getContext('2d');

  drawSnowflake(f, 64, 64, 50, 5.5);
  r.shadowColor = '#fff';
  r.shadowBlur = 3;
  drawSnowflake(r, 64, 64, 50, 11);

  const g = r.createRadialGradient(192, 64, 0, 192, 64, 46);
  g.addColorStop(0, 'rgba(255,255,255,0.95)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.4)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  r.shadowBlur = 0;
  r.fillStyle = g;
  r.fillRect(S, 0, S, S);
  r.fillStyle = '#fff';
  sparklePath(r, 192, 64, 60, 0.18);
  r.fill();
  f.fillStyle = '#fff';
  sparklePath(f, 192, 64, 46, 0.1);
  f.fill();

  const out = makeCanvas(S * 2, S);
  const o = out.getContext('2d');
  const A = f.getImageData(0, 0, S * 2, S).data;
  const B = r.getImageData(0, 0, S * 2, S).data;
  const img = o.createImageData(S * 2, S);
  for (let i = 0; i < A.length; i += 4) {
    img.data[i] = B[i + 3];
    img.data[i + 1] = A[i + 3];
    img.data[i + 2] = 0;
    img.data[i + 3] = 255;
  }
  o.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(out);
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}

/** Цагаан → тунгалаг радиал градиент (гэрэлтэлт, сүүдэрт). */
export function makeRadialTexture({ inner = 0, soft = 1 } = {}) {
  const S = 128;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, `rgba(255,255,255,${inner ? 0 : 1})`);
  if (inner) g.addColorStop(inner, 'rgba(255,255,255,1)');
  g.addColorStop(Math.min(1, inner + (1 - inner) * 0.35 * soft), 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  return new THREE.CanvasTexture(c);
}

/** Нимгэн гэрэлтэх цагираг (долгион мэт тэлэх эффектэд). */
export function makeRingTexture() {
  const S = 256;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  ctx.strokeStyle = '#fff';
  ctx.shadowColor = '#fff';
  ctx.shadowBlur = 14;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, S / 2 - 20, 0, Math.PI * 2);
  ctx.stroke();
  ctx.stroke();
  return new THREE.CanvasTexture(c);
}
