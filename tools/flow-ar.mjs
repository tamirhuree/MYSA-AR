// Бүтэн урсгалын тест: карт кадрын гаднаас орж ирэх → intro (шидэт саваа) → үг → дуусах → «Дахин үзэх».
// Утасны нөхцөлийг дуурайна: дуу хориглох бодит бодлого (товшилтгүй play() хориотой), CPU удаан, сүлжээ удаан.
//   ZOOM=enter python -I tools/make_zoom_video.py
//   node tools/flow-ar.mjs [--throttle=4] [--net=400] [--seconds=75] [--out=dir] [--query=a=1]
//   --net=N  сүлжээний хурд KB/с (0 = хязгааргүй), 150мс хоцрогдолтой
//
// Хэмжих зүйлс: товчноос бэлэн болох хүртэлх хугацаа, карт олдсоноос дуу эхлэх хүртэл, хөдөлгөөний цаг ухарсан/
// зогссон эсэх, дуу ба хөдөлгөөний зөрүү, «Дахин үзэх»-ийн дараа давхарга алга болсон эсэх.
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
const throttle = Number(arg('throttle', 1));
const net = Number(arg('net', 0));
const query = arg('query', '');
const outDir = path.resolve(arg('out', path.join(here, 'build', 'flow-shots')));
const video = path.join(here, 'build', `${arg('video', 'zoom-enter')}.mjpeg`);
fs.mkdirSync(outDir, { recursive: true });

const server = await serve({ '/': path.join(root, 'site') });
const port = server.address().port;
const browser = await chromium.launch({
  channel: 'chrome', headless: true,
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
    `--use-file-for-fake-video-capture=${video}`, '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const errors = [];
let log;
const marks = {};
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, permissions: ['camera'] });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(`[${m.type()}]`, m.text()); if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => { console.log('[pageerror]', e.message); errors.push(e.message); });
  const cdp = await ctx.newCDPSession(page);
  if (throttle > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });
  if (net > 0) {
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: net * 1024, uploadThroughput: 100 * 1024 });
  }
  await page.goto(`http://127.0.0.1:${port}/?stats${query ? '&' + query : ''}`);
  await page.waitForTimeout(500);
  // кадр бүрийн апп-ын төлөвийг бичнэ
  await page.evaluate(() => {
    const L = (window.__flow = { frames: [] });
    const tick = () => {
      const s = window.__ar;
      const loading = !document.getElementById('loading').classList.contains('hidden');
      L.frames.push([performance.now() | 0, s.phase, +s.t.toFixed(3), +s.g.toFixed(3), s.audio, +(s.audioTime ?? -1).toFixed(3),
        s.drawn ? 1 : 0, s.visible ? 1 : 0, loading ? 1 : 0, s.particles]);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const t0 = Date.now();
  await page.tap('#startBtn');
  marks.click = await page.evaluate(() => performance.now() | 0);
  await page.waitForFunction(() => document.getElementById('loading').classList.contains('hidden'), null, { timeout: 120000 });
  marks.ready = await page.evaluate(() => performance.now() | 0);
  console.log(`бэлэн болсон: товчноос ${((marks.ready - marks.click) / 1000).toFixed(1)}с`);

  const shot = async (name) => page.screenshot({ path: path.join(outDir, `${name}.png`) });
  await page.waitForFunction(() => window.__ar.phase !== 'idle', null, { timeout: 90000 });
  marks.found = await page.evaluate(() => performance.now() | 0);
  for (const [name, t] of [['intro-0.3', 0.3], ['intro-1.5', 1.5], ['intro-3.0', 3.0], ['intro-5.5', 5.5]]) {
    await page.waitForFunction((tt) => window.__ar.phase !== 'intro' || window.__ar.t >= tt, t, { timeout: 60000, polling: 16 });
    await shot(name);
  }
  // дуусах хүртэл хүлээгээд «Дахин үзэх» дарна (карт харагдаж байх үед)
  await page.waitForFunction(() => window.__ar.phase === 'done' && window.__ar.visible, null, { timeout: 90000 });
  await page.waitForTimeout(1500);
  await shot('done');
  await page.tap('#replayBtn');
  marks.replay = await page.evaluate(() => performance.now() | 0);
  for (const ms of [60, 250, 500, 900, 3000]) {
    await page.waitForFunction(([m0, m]) => performance.now() - m0 >= m, [marks.replay, ms], { polling: 10 });
    await shot(`replay-${ms}ms`);
  }
  while (Date.now() - t0 < seconds * 1000) await page.waitForTimeout(500);
  log = await page.evaluate(() => window.__flow.frames);
} finally {
  await browser.close();
  server.close();
}

// ------------------------------------------------------------------ анализ
const F = log.map(([ms, phase, t, g, audio, at, drawn, vis, loading, parts]) => ({ ms, phase, t, g, audio, at, drawn, vis, loading, parts }));
const after = (m) => F.filter((f) => f.ms >= m);
const firstAudio = (m) => after(m).find((f) => f.audio === 'playing');
const fa = firstAudio(marks.found);
console.log(`карт олдсоноос дуу эхлэх: ${fa ? ((fa.ms - marks.found) / 1000).toFixed(2) + 'с' : 'ЭХЛЭЭГҮЙ'}`);
const fr = firstAudio(marks.replay);
console.log(`«Дахин үзэх»-ээс дуу эхлэх: ${fr ? ((fr.ms - marks.replay) / 1000).toFixed(2) + 'с' : 'ЭХЛЭЭГҮЙ'}`);

function clockStats(from, to) {
  const seg = F.filter((f) => f.ms >= from && f.ms < to && (f.phase === 'intro' || f.phase === 'voice'));
  let back = 0, backMax = 0, stall = 0, stallMax = 0, errSum = 0, errN = 0, errMax = 0;
  for (let i = 1; i < seg.length; i++) {
    const a = seg[i - 1], b = seg[i];
    if (b.phase !== a.phase && b.g < a.g) continue;
    if (b.g < a.g - 1e-3) { back++; backMax = Math.max(backMax, a.g - b.g); }
    if (b.vis && a.vis && b.g === a.g) { stall += b.ms - a.ms; stallMax = Math.max(stallMax, stall); } else stall = 0;
    if (b.audio === 'playing' && b.at >= 0) { const e = Math.abs(b.at - b.g); errSum += e; errN++; errMax = Math.max(errMax, e); }
  }
  return { frames: seg.length, back, backMax: +backMax.toFixed(3), stallMax_s: +(stallMax / 1000).toFixed(2),
    audioErrAvg_ms: errN ? Math.round(1000 * errSum / errN) : '-', audioErrMax_ms: errN ? Math.round(1000 * errMax) : '-',
    audioPlaying: `${Math.round(100 * seg.filter((f) => f.audio === 'playing').length / Math.max(1, seg.length))}%` };
}
console.log('\nхөдөлгөөний цаг:');
console.table({ 'эхний үзэлт': clockStats(marks.found, marks.replay), 'дахин үзэлт': clockStats(marks.replay, Infinity) });
const rp = F.filter((f) => f.ms >= marks.replay && f.ms < marks.replay + 1500);
console.log(`«Дахин үзэх»-ийн дараах 1.5с: давхарга нуугдсан кадр ${rp.filter((f) => !f.drawn).length}/${rp.length}, ` +
  `хөдөлгөөн зогссон кадр ${rp.filter((f, i) => i && f.g === rp[i - 1].g).length}`);
const pl = F.filter((f) => f.ms >= marks.found && f.phase === 'intro');
console.log(`intro-ийн үеийн хамгийн их бөөмийн тоо: ${Math.max(0, ...pl.map((f) => f.parts))} (шидэт савааны цас)`);
fs.writeFileSync(path.join(outDir, 'log.json'), JSON.stringify({ marks, log }));
console.log(errors.length ? `ERRORS: ${errors.length}` : 'no page errors');
