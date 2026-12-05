// Headless Chrome дээр хуурамч камерын видеогоор AR-ийг бүтэн туршиж, дэлгэцийн зураг авна.
//   node tools/test-ar.mjs [гаралтын хавтас]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { serve } from './serve.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const outDir = path.resolve(process.argv[2] || path.join(here, 'build', 'shots'));
const query = process.argv[3] || '';
fs.mkdirSync(outDir, { recursive: true });
const video = path.join(here, 'build', 'fake-camera.mjpeg');

const server = await serve({ '/': path.join(root, 'site') });
const port = server.address().port;
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: [
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    `--use-file-for-fake-video-capture=${video}`,
    ...(process.env.STRICT_AUTOPLAY ? [] : ['--autoplay-policy=no-user-gesture-required']),
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
  ],
});
const errors = [];
try {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    permissions: ['camera'],
  });
  const page = await ctx.newPage();
  page.on('console', (m) => {
    const txt = m.text();
    if (m.type() === 'error' || m.type() === 'warning') console.log(`[${m.type()}]`, txt);
    if (m.type() === 'error') errors.push(txt);
  });
  page.on('pageerror', (e) => { console.log('[pageerror]', e.message); errors.push(e.message); });
  page.on('requestfailed', (r) => {
    if (r.url().startsWith('blob:')) return; // es-module-shims-ийн шалгалтын хүсэлт (хор хөнөөлгүй)
    console.log('[requestfailed]', r.url()); errors.push('requestfailed ' + r.url());
  });
  page.on('response', (r) => { if (r.status() >= 400) { console.log('[http]', r.status(), r.url()); } });

  await page.goto(`http://127.0.0.1:${port}/${query}`);
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(outDir, '00-start.png') });

  await page.click('#startBtn');
  const t0 = Date.now();
  await page.waitForFunction(() => window.__ar && window.__ar.phase !== 'idle', null, { timeout: 90000 });
  console.log(`target found after ${((Date.now() - t0) / 1000).toFixed(1)}s`);

  const shots = [
    ['intro', 0.6], ['intro', 1.4], ['intro', 2.4], ['intro', 3.4], ['intro', 5.6],
    ['voice', 0.6], ['voice', 2.4], ['voice', 3.0], ['voice', 4.4], ['voice', 8.5], ['voice', 14.0], ['done', 1.5],
  ];
  const order = { idle: 0, intro: 1, voice: 2, done: 3 };
  for (const [phase, t] of shots) {
    await page.waitForFunction(([p, tt, ord]) => {
      const s = window.__ar;
      return ord[s.phase] > ord[p] || (s.phase === p && s.t >= tt);
    }, [phase, t, order], { timeout: 120000, polling: 16 });
    const s = await page.evaluate(() => ({ ...window.__ar }));
    const name = `${String(shots.findIndex((x) => x[0] === phase && x[1] === t) + 1).padStart(2, '0')}-${phase}-${t}s.png`;
    await page.screenshot({ path: path.join(outDir, name) });
    console.log(`${name}  actual phase=${s.phase} t=${s.t.toFixed(2)} visible=${s.visible} particles=${s.particles} audio=${s.audio}@${(s.audioTime ?? 0).toFixed(2)}s`);
  }
  const replayVisible = await page.isVisible('#replayBtn');
  console.log('replay button visible:', replayVisible);
} finally {
  await browser.close();
  server.close();
}
console.log(errors.length ? `ERRORS: ${errors.length}` : 'no page errors');
