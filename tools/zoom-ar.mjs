// Камерыг холдуулж/ойртуулах тест: tools/build/zoom.mjpeg-ийг хуурамч камер болгоод
// MindAR-ийн гаргасан байрлалыг картын жинхэнэ байрлалтай (zoom.json) кадр бүрт харьцуулна.
//   python -I tools/make_zoom_video.py && node tools/zoom-ar.mjs [--seconds=75] [--query=a=1&b=2] [--out=dir]
//   ZOOM=hard python -I tools/make_zoom_video.py && node tools/zoom-ar.mjs --video=zoom-hard --throttle=4
//   --throttle=N  CPU-г N дахин удаашруулна (утасны хурдыг дуурайна)
//
// Хэмжих зүйлс (мөчлөгийн хэсэг тус бүрээр):
//   shown   — AR давхарга харагдаж байсан кадрын хувь
//   wrong   — харагдаж байхдаа картаас 25%-иас илүү зөрсөн кадрын хувь (давхарга буруу газар/алга)
//   err     — харагдаж байх үеийн булангийн дундаж зөрүү (картын диагоналийн %)
// Мөн апп-ын төлөв (шат, цаг, аудио), tfjs-ийн tensor тоо, WebGL context алдагдсан эсэх, алдаа.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { serve } from './serve.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const arg = (k, d) => {
  const a = process.argv.find((x) => x.startsWith(`--${k}=`));
  return a ? a.slice(k.length + 3) : d;
};
const seconds = Number(arg('seconds', 75));
const query = arg('query', '');
const outDir = path.resolve(arg('out', path.join(here, 'build', 'zoom-shots')));
const name = arg('video', 'zoom');
const throttle = Number(arg('throttle', 1));
const video = path.join(here, 'build', `${name}.mjpeg`);
const truth = JSON.parse(fs.readFileSync(path.join(here, 'build', `${name}.json`), 'utf8'));
fs.mkdirSync(outDir, { recursive: true });

const server = await serve({ '/': path.join(root, 'site') });
const port = server.address().port;
const browser = await chromium.launch({
  channel: 'chrome', headless: true,
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
    `--use-file-for-fake-video-capture=${video}`, '--autoplay-policy=no-user-gesture-required',
    '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const errors = [];
let log, samples;
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, permissions: ['camera'] });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(`[${m.type()}]`, m.text()); if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => { console.log('[pageerror]', e.message); errors.push(e.message); });
  if (throttle > 1) await (await ctx.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: throttle });
  await page.goto(`http://127.0.0.1:${port}/?stats${query ? '&' + query : ''}`);
  await page.click('#startBtn');
  await page.waitForFunction(() => window.__mindar, null, { timeout: 90000 });
  await page.evaluate(({ bits, cell }) => {
    const { mindar, anchor, renderer, overlayVisible } = window.__mindar;
    const ctrl = mindar.controller;
    const v = mindar.video;
    const cv = document.createElement('canvas');
    cv.width = bits * cell + 4; cv.height = cell + 4;
    const g = cv.getContext('2d', { willReadFrequently: true });
    const readCode = () => {
      g.drawImage(v, 0, 0, cv.width, cv.height, 0, 0, cv.width, cv.height);
      const d = g.getImageData(0, 0, cv.width, cv.height).data;
      let n = 0;
      for (let b = 0; b < bits; b++) {
        const x = 2 + b * cell + (cell >> 1), y = 2 + (cell >> 1);
        const i = (y * cv.width + x) * 4;
        if (d[i] + d[i + 1] + d[i + 2] < 384) n |= 1 << b;
      }
      return n;
    };
    const L = (window.__zoom = { frames: [], samples: [], code: -1 });
    const loader = ctrl.inputLoader;
    const load0 = loader.loadInput.bind(loader);
    loader.loadInput = (src) => { L.code = readCode(); return load0(src); };
    const P = ctrl.getProjectionMatrix();
    const W = ctrl.inputWidth, H = ctrl.inputHeight;
    const proj = (M, x, y) => {
      const e = M.elements;
      const X = e[0] * x + e[4] * y + e[12], Y = e[1] * x + e[5] * y + e[13];
      const Z = e[2] * x + e[6] * y + e[14], Wc = e[3] * x + e[7] * y + e[15];
      const cx = P[0] * X + P[4] * Y + P[8] * Z + P[12] * Wc;
      const cy = P[1] * X + P[5] * Y + P[9] * Z + P[13] * Wc;
      const cw = P[3] * X + P[7] * Y + P[11] * Z + P[15] * Wc;
      return [((cx / cw) + 1) / 2 * W, (1 - cy / cw) / 2 * H];
    };
    const upd0 = ctrl.onUpdate;
    ctrl.onUpdate = (d) => {
      upd0(d);
      if (d.type !== 'processDone') return;
      const s = window.__ar;
      const vis = overlayVisible ? overlayVisible() : anchor.group.visible; // апп-ын render-тэй ижил шийдвэр
      const c = vis ? [[-0.5, 1.05], [0.5, 1.05], [0.5, -1.05], [-0.5, -1.05]].map(([x, y]) => proj(anchor.group.matrix, x, y)) : null;
      const ts = ctrl.trackingStates[0] || {};
      L.frames.push([L.code, vis ? 1 : 0, c, s.phase, +s.g.toFixed(3), s.audio, performance.now() | 0,
        ts.isTracking ? 1 : 0, ts.trackMiss | 0]);
    };
    const tf = window.MINDAR && window.MINDAR.IMAGE && window.MINDAR.IMAGE.tf;
    setInterval(() => {
      const gl = renderer.getContext();
      L.samples.push({
        ms: performance.now() | 0, code: L.code, tensors: tf ? tf.memory().numTensors : -1,
        bytes: tf ? tf.memory().numBytes : -1, ctxLost: gl.isContextLost(), phase: window.__ar.phase, g: window.__ar.g,
        audio: window.__ar.audio, fps: window.__ar.fps, particles: window.__ar.particles,
      });
    }, 1000);
  }, { bits: truth.bits, cell: truth.cell });

  // мөчлөг бүрийн төгсгөлд (хэвийн зайд) дэлгэцийн зураг авна
  const t0 = Date.now();
  let lastCycle = -1;
  while (Date.now() - t0 < seconds * 1000) {
    await page.waitForTimeout(150);
    const code = await page.evaluate(() => window.__zoom.code);
    if (code < 0 || code >= truth.frames.length) continue;
    const t = truth.frames[code].t;
    const cyc = Math.floor(t / truth.cycle);
    if (t % truth.cycle > truth.cycle - 0.8 && cyc !== lastCycle) {
      lastCycle = cyc;
      const s = await page.evaluate(() => ({ ...window.__ar, stats: undefined }));
      await page.screenshot({ path: path.join(outDir, `cycle${cyc + 1}.png`) });
      const st = await page.evaluate(() => ({ found: window.__ar.stats.found, lost: window.__ar.stats.lost }));
      console.log(`cycle ${cyc + 1}: phase=${s.phase} g=${s.g.toFixed(2)} visible=${s.visible} audio=${s.audio} particles=${s.particles} found=${st.found} lost=${st.lost}`);
    }
  }
  ({ frames: log, samples } = await page.evaluate(() => window.__zoom));
} finally {
  await browser.close();
  server.close();
}

// ------------------------------------------------------------------ анализ
const SEGS = truth.segs;
const acc = Object.fromEntries(SEGS.map(([n]) => [n, { n: 0, shown: 0, wrong: 0, err: 0 }]));
const perCycle = {};
const wrongRuns = [];
let run = null;
for (const [code, vis, c] of log) {
  const tr = truth.frames[code];
  if (!tr) continue;
  const u = tr.t % truth.cycle;
  const seg = SEGS.find(([, a, b]) => u >= a && u < b)[0];
  const A = acc[seg];
  A.n++;
  const cyc = Math.floor(tr.t / truth.cycle) + 1;
  const C = (perCycle[cyc] ||= { n: 0, shown: 0, wrong: 0 });
  C.n++;
  if (!vis) { if (run) { wrongRuns.push(run); run = null; } continue; }
  A.shown++; C.shown++;
  const T = tr.corners;
  const diag = Math.hypot(T[2][0] - T[0][0], T[2][1] - T[0][1]);
  const e = c.reduce((s, p, i) => s + Math.hypot(p[0] - T[i][0], p[1] - T[i][1]), 0) / 4 / diag;
  A.err += e;
  if (e > 0.25 || !Number.isFinite(e)) {
    A.wrong++; C.wrong++;
    if (!run) run = { from: tr.t, to: tr.t, max: 0 };
    run.to = tr.t; run.max = Math.max(run.max, Number.isFinite(e) ? e : 99);
  } else if (run) { wrongRuns.push(run); run = null; }
}
if (run) wrongRuns.push(run);
const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : '-');
console.log('\nсегмент бүрээр (бүх мөчлөг нийлбэр):');
console.table(Object.fromEntries(SEGS.map(([n]) => {
  const A = acc[n];
  return [n, { frames: A.n, shown: pct(A.shown, A.n), wrong: pct(A.wrong, A.shown), err: A.shown ? `${(100 * A.err / A.shown).toFixed(1)}%` : '-' }];
})));
console.log('мөчлөг бүрээр:');
console.table(Object.fromEntries(Object.entries(perCycle).map(([k, C]) => [k, { frames: C.n, shown: pct(C.shown, C.n), wrong: pct(C.wrong, C.shown) }])));
const longWrong = wrongRuns.filter((r) => r.to - r.from >= 0.2);
console.log(`буруу байрлалтай харагдсан үргэлжлэл (>=0.2с): ${longWrong.length}`);
for (const r of longWrong.slice(0, 15)) console.log(`  ${r.from.toFixed(2)}–${r.to.toFixed(2)}с (мөчлөгийн ${(r.from % truth.cycle).toFixed(1)}с), max зөрүү ${(100 * r.max).toFixed(0)}%`);
// буруу харагдсан кадрууд: tracker дагаж байсан уу (буруу байрлал) эсвэл алдагдаад сүүлийн байрлалаа барьсан уу
{
  let trk = 0, hold = 0;
  for (const [code, vis, c, , , , , isT] of log) {
    const tr = truth.frames[code];
    if (!tr || !vis) continue;
    const T = tr.corners;
    const diag = Math.hypot(T[2][0] - T[0][0], T[2][1] - T[0][1]);
    const e = c.reduce((s, p, i) => s + Math.hypot(p[0] - T[i][0], p[1] - T[i][1]), 0) / 4 / diag;
    if (e > 0.25 || !Number.isFinite(e)) { if (isT) trk++; else hold++; }
  }
  console.log(`буруу кадрууд: tracker дагаж байхад ${trk}, алдагдсан ч сүүлийн байрлалаа барьсан ${hold}`);
}

// апп-ын цаг зогссон эсэх: карт харагдаж байхад g өсөхгүй байсан хугацаа
let stall = 0, stallMax = 0;
for (let i = 1; i < log.length; i++) {
  const [, vis, , ph, g, , ms] = log[i];
  const prev = log[i - 1];
  if (vis && prev[1] && (ph === 'intro' || ph === 'voice') && g === prev[4]) { stall += ms - prev[6]; stallMax = Math.max(stallMax, stall); } else stall = 0;
}
console.log(`харагдаж байхад хөдөлгөөн зогссон хамгийн урт хугацаа: ${(stallMax / 1000).toFixed(2)}с`);
const s0 = samples[2] || samples[0], s1 = samples[samples.length - 1];
console.log(`tfjs tensors: ${s0?.tensors} → ${s1?.tensors}, bytes ${(s0?.bytes / 1e6).toFixed(1)}MB → ${(s1?.bytes / 1e6).toFixed(1)}MB; WebGL context lost: ${samples.some((s) => s.ctxLost)}`);
console.log(`эцсийн төлөв: phase=${s1?.phase} g=${s1?.g?.toFixed(2)} audio=${s1?.audio} fps=${s1?.fps}`);
fs.writeFileSync(path.join(outDir, 'log.json'), JSON.stringify({ log, samples }));
console.log(errors.length ? `ERRORS: ${errors.length}` : 'no page errors');
