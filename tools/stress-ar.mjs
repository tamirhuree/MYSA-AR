// Tracking-ийн стресс тест: target-ийн хувилбаруудыг ижил стресс видеон дээр харьцуулна.
//   node tools/stress-ar.mjs name=path/to.mind[?query] ... [--seconds=45]
// Жишээ: node tools/stress-ar.mjs t128=tools/build/targets/t128.mind t192=tools/build/targets/t192.mind
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { serve } from './serve.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const seconds = Number((process.argv.find((a) => a.startsWith('--seconds=')) || '=45').split('=')[1]);
const variants = process.argv.slice(2).filter((a) => !a.startsWith('--')).map((a) => {
  const [name, rest] = a.split('=');
  const [file, query = ''] = rest.split('?');
  return { name, file: path.resolve(root, file), query };
});
const LOOP = 20, SEGS = ['S1 static', 'S2 handheld', 'S3 far', 'S4 angle', 'S5 dim'];
const video = path.resolve(root, (process.argv.find((a) => a.startsWith('--video=')) || '=tools/build/stress.mjpeg').split('=')[1]);

const server = await serve({ '/': path.join(root, 'site') });
const port = server.address().port;
const rows = [];
for (const v of variants) {
  const browser = await chromium.launch({
    channel: 'chrome', headless: true,
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      `--use-file-for-fake-video-capture=${video}`, '--autoplay-policy=no-user-gesture-required',
      '--enable-unsafe-swiftshader'],
  });
  try {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, permissions: ['camera'] });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => console.log(`[${v.name}] pageerror`, e.message));
    await page.route('**/assets/targets.mind', (r) => r.fulfill({ path: v.file, contentType: 'application/octet-stream' }));
    await page.goto(`http://127.0.0.1:${port}/?stats${v.query ? '&' + v.query : ''}`);
    await page.click('#startBtn');
    await page.waitForFunction(() => window.__ar && window.__ar.stats && window.__ar.stats.startMs > 0, null, { timeout: 60000 });
    await page.waitForTimeout(seconds * 1000);
    const S = await page.evaluate(() => JSON.parse(JSON.stringify(window.__ar.stats)));

    // хэсэг бүрийн "харагдсан кадрын хувь"
    const seg = SEGS.map(() => [0, 0]);
    for (const [vt, vis] of S.frames) {
      if (vt < 3) continue; // эхний ачааллыг алгасна
      const i = Math.floor((vt % LOOP) / (LOOP / SEGS.length));
      seg[i][0] += vis; seg[i][1] += 1;
    }
    // S1 (хөдөлгөөнгүй) үеийн чичиргээ: картын төв ба урагш 0.3 гарсан цэгийн дэлгэцийн байрлалын std (‰ = кадрын өндрийн 1/1000 орчим)
    const s1 = S.track.filter(([vt]) => vt > 3 && (vt % LOOP) > 0.8 && (vt % LOOP) < 3.6);
    const std = (arr) => { const m = arr.reduce((a, b) => a + b, 0) / arr.length; return Math.sqrt(arr.reduce((a, b) => a + (b - m) ** 2, 0) / arr.length); };
    const jit = (i) => (s1.length > 5 ? (Math.hypot(std(s1.map((r) => r[i])), std(s1.map((r) => r[i + 1]))) * 1000).toFixed(2) : 'n/a');
    const procFps = (S.frames.length / seconds).toFixed(1);
    const total = seg.reduce((a, b) => [a[0] + b[0], a[1] + b[1]], [0, 0]);
    rows.push({
      variant: v.name,
      firstFound: S.firstFoundMs === null ? 'never' : `${(S.firstFoundMs / 1000).toFixed(1)}s`,
      lost: S.lost,
      procFps,
      overall: `${Math.round((100 * total[0]) / Math.max(1, total[1]))}%`,
      ...Object.fromEntries(SEGS.map((n, i) => [n, seg[i][1] ? `${Math.round((100 * seg[i][0]) / seg[i][1])}%` : '-'])),
      'jitter center': jit(1),
      'jitter hero': jit(3),
    });
    console.log(`done ${v.name}`);
  } finally {
    await browser.close();
  }
}
server.close();
console.table(rows);
