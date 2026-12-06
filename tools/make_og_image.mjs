// Холбоос хуваалцахад (Messenger, Facebook, Telegram, Viber г.м) харагдах зураг: site/assets/og.jpg (1200x630).
// Урилгын картыг хэвтээ байдлаар дахин зохион байгуулна: картын PDF-ийг өндөр нарийвчлалаар зурж (tools/build/card_hi.png),
// булангийн чимэглэл (алтан тууз, нарс, бөмбөлөг, бэлэг), лого, гарчгийн хэсэг, огнооны мөрийг тайрч цөцгий дэвсгэр дээр байрлуулна.
//   node tools/make_og_image.mjs            (CARD_PDF орчны хувьсагчаар PDF-ийг сольж болно)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { serve } from './serve.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const site = path.join(root, 'site');
const build = path.join(here, 'build');
const out = path.join(site, 'assets', 'og.jpg');
const pdf = process.env.CARD_PDF || 'Final (5).pdf';
const hi = path.join(build, 'card_hi.png');

// Картыг 2000px өргөнтэй зурна (1 картын нэгж = 2000px)
if (!fs.existsSync(hi) || fs.statSync(hi).mtimeMs < fs.statSync(path.join(root, pdf)).mtimeMs) {
  execFileSync('python', ['-I', '-c', `import pymupdf,sys
p=pymupdf.open(sys.argv[1])[0]; z=2000/p.rect.width
p.get_pixmap(matrix=pymupdf.Matrix(z,z),alpha=False).save(sys.argv[2])`, path.join(root, pdf), hi], { stdio: 'inherit' });
}
const CW = 2000, CH = 4199; // card_hi.png-ийн хэмжээ

// Картын хэсэг (px): [x0, y0, x1, y1] → хуудсан дээрх байрлал, масштаб, ирмэгийн бүдэгрүүлэлт
const piece = (cls, [x0, y0, x1, y1], left, top, scale, mask = '') => {
  const w = (x1 - x0) * scale, h = (y1 - y0) * scale;
  return `<div class="pc ${cls}" style="left:${left}px;top:${top}px;width:${w}px;height:${h}px;` +
    `background-size:${CW * scale}px ${CH * scale}px;background-position:${-x0 * scale}px ${-y0 * scale}px;${mask}"></div>`;
};
const fade = (a, b) => `-webkit-mask-image:linear-gradient(${a}),linear-gradient(${b});-webkit-mask-composite:source-in;mask-composite:intersect;`;
const S = 0.3; // булангийн масштаб
const T = 0.27; // гарчгийн масштаб
const W = 1200, H = 630;
const title = [100, 1090, 1900, 2390]; // «Монголын залуу эрдэмтдийн холбоо» → «Урилга»
const date = [100, 2895, 1900, 3135]; // огноо · цаг · байршил
const tw = (title[2] - title[0]) * T, th = (title[3] - title[1]) * T, dh = (date[3] - date[1]) * T;
const tx = 560, ty = Math.round((H - (th + dh + 6)) / 2);

const html = `<!doctype html><html lang="mn"><head><meta charset="utf-8"><style>
* { margin: 0; padding: 0; box-sizing: border-box; }
body { width: ${W}px; height: ${H}px; overflow: hidden; position: relative;
  background: radial-gradient(70% 90% at 55% 45%, #fdfcf9 0%, #faf9f6 60%, #f3eee2 100%); }
.pc { position: absolute; background-image: url(/build/card_hi.png); background-repeat: no-repeat; }
.frame { position: absolute; inset: 16px; border: 1.5px solid rgba(201,150,56,.75); }
.frame::after { content: ""; position: absolute; inset: 5px; border: 1px solid rgba(201,150,56,.35); }
.logo { position: absolute; left: 218px; top: ${H / 2 - 150}px; width: 300px; height: 300px; border-radius: 50%;
  background: url(/build/card_hi.png) no-repeat; background-size: ${CW * 300 / 676}px auto; background-position: ${-662 * 300 / 676}px ${-280 * 300 / 676}px;
  box-shadow: 0 0 0 4px rgba(214,165,70,.9), 0 0 0 11px rgba(214,165,70,.16), 0 14px 34px rgba(60,40,10,.22), 0 0 60px rgba(230,180,80,.35); }
.dust { position: absolute; border-radius: 50%; background: radial-gradient(circle, #fff6d0 0%, #e8b850 45%, rgba(232,184,80,0) 70%); }
.star { position: absolute; color: #e2ad48; text-shadow: 0 0 10px rgba(255,214,120,.9); font-family: "Segoe UI Symbol", sans-serif; }
</style></head><body>
<div class="frame"></div>
${piece('tl', [0, 0, 640, 1150], 0, 0, S, fade('to right,#000 70%,transparent', 'to bottom,#000 72%,transparent'))}
${piece('tr', [1540, 0, 2000, 1150], W - 460 * S, 0, S, fade('to left,#000 78%,transparent', 'to bottom,#000 72%,transparent'))}
${piece('bl', [0, 3130, 600, 4199], 0, H - 1069 * S, S, fade('to right,#000 72%,transparent', 'to top,#000 72%,transparent'))}
${piece('br', [1420, 3130, 2000, 4199], W - 580 * S, H - 1069 * S, S, fade('to left,#000 72%,transparent', 'to top,#000 72%,transparent'))}
${piece('title', title, tx, ty, T, fade('to right,transparent,#000 4%,#000 96%,transparent', 'to bottom,#000 97%,transparent'))}
${piece('date', date, tx, ty + th + 6, T, fade('to right,transparent,#000 4%,#000 96%,transparent', 'to bottom,transparent,#000 8%,#000 92%,transparent'))}
<div class="logo"></div>
<span class="star" style="left:${tx + tw - 8}px;top:${ty - 6}px;font-size:22px">✦</span>
<span class="star" style="left:520px;top:${H / 2 + 120}px;font-size:16px">✦</span>
<span class="star" style="left:196px;top:${H / 2 - 168}px;font-size:18px">✦</span>
${Array.from({ length: 26 }, (_, i) => {
    const r = (k) => { const x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return x - Math.floor(x); };
    const x = 200 + r(1) * 820, y = 30 + r(2) * 570, s = 3 + r(3) * 7;
    const nearContent = (x > 200 && x < 540 && y > 150 && y < 480) || (x > tx - 10 && x < tx + tw + 10 && y > ty && y < ty + th + dh);
    return nearContent ? '' : `<span class="dust" style="left:${x.toFixed(0)}px;top:${y.toFixed(0)}px;width:${s.toFixed(1)}px;height:${s.toFixed(1)}px;opacity:${(0.45 + r(4) * 0.5).toFixed(2)}"></span>`;
  }).join('')}
</body></html>`;

const server = await serve({ '/build/': build, '/': site });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  await page.route('**/og.html', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: html }));
  await page.goto(`http://127.0.0.1:${server.address().port}/og.html`);
  await page.evaluate(async () => {
    const img = new Image();
    img.src = '/build/card_hi.png';
    await img.decode();
  });
  await page.waitForTimeout(200);
  await page.screenshot({ path: out, type: 'jpeg', quality: 90 });
  console.log('written', out, Math.round(fs.statSync(out).size / 1024), 'KB');
} finally {
  await browser.close();
  server.close();
}
