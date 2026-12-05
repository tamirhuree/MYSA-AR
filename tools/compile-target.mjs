// tools/build/card.png → site/assets/targets.mind
//   node tools/compile-target.mjs [--track=256] [--out=path]
//
// MindAR-ийн runtime tracker нь trackingData[1] keyframe-ийг ашигладаг. Стандарт compiler нь түүнийг
// зургийн БОГИНО талыг 128px болгож бэлтгэдэг. Манай урилга урт, нарийн (1:2.1) тул карт 128×269px
// болж, ердөө ~39 tracking цэг үлддэг. Ийм үед tracking амархан тасарч, чичирдэг.
// --track=N нь keyframe-ийг богино талаар N px (index 0 = 2N px) болгон дахин гаргана.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { encode, decode } from '@msgpack/msgpack';
import { serve } from './serve.mjs';
import { extract } from 'mind-ar/src/image-target/tracker/extract.js';
import { resize } from 'mind-ar/src/image-target/utils/images.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const arg = (k, d) => {
  const a = process.argv.find((x) => x.startsWith(`--${k}=`));
  return a ? a.split('=')[1] : d;
};
const TRACK = Number(arg('track', 256));
const OUT = path.resolve(arg('out', path.join(root, 'site', 'assets', 'targets.mind')));

const server = await serve({ '/site/': path.join(root, 'site'), '/': here });
const port = server.address().port;
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-swiftshader'] });
let mindB64, grey;
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error('[pageerror]', e.message));
  await page.goto(`http://127.0.0.1:${port}/compile-target.html`);
  await page.waitForFunction(() => window.compilerReady === true, null, { timeout: 60000 });
  const t0 = Date.now();
  mindB64 = await page.evaluate(() => window.compileTarget('/build/card.png'));
  // Compiler-тэй яг ижил аргаар (canvas, (r+g+b)/3) саарал зургийг авна
  grey = await page.evaluate(async () => {
    const img = new Image();
    img.src = '/build/card.png';
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, img.width, img.height).data;
    const g = new Uint8Array(img.width * img.height);
    for (let i = 0; i < g.length; i++) g[i] = Math.floor((d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3);
    let bin = '';
    for (let i = 0; i < g.length; i += 0x8000) bin += String.fromCharCode(...g.subarray(i, i + 0x8000));
    return { width: img.width, height: img.height, b64: btoa(bin) };
  });
  console.log(`standard compile ${((Date.now() - t0) / 1000).toFixed(1)}s`);
} finally {
  await browser.close();
  server.close();
}

const data = decode(Buffer.from(mindB64, 'base64'));
const target = data.dataList[0];
const image = { data: new Uint8Array(Buffer.from(grey.b64, 'base64')), width: grey.width, height: grey.height };
const minDim = Math.min(image.width, image.height);

const before = target.trackingData.map((k) => `${k.width}x${k.height}:${k.points.length}pts`).join(', ');
if (TRACK !== 128) {
  target.trackingData = [TRACK * 2, TRACK].map((px) => {
    const scale = px / minDim;
    const im = scale >= 1 ? { data: image.data, width: image.width, height: image.height } : resize({ image, ratio: scale });
    const points = extract({ ...im, scale });
    return { data: im.data, scale, width: im.width, height: im.height, points };
  });
}
const after = target.trackingData.map((k) => `${k.width}x${k.height}:${k.points.length}pts`).join(', ');
console.log(`tracking keyframes: [${before}] -> [${after}]  (runtime uses index 1)`);

fs.writeFileSync(OUT, encode(data));
console.log(`${path.relative(root, OUT)} ${(fs.statSync(OUT).size / 1024).toFixed(0)} KB`);
