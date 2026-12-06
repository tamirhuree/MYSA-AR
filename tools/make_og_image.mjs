// Холбоос хуваалцахад (Messenger, Facebook, Telegram, Viber г.м) харагдах зураг: site/assets/og.jpg (1200x630).
// Эхлэлийн дэлгэцийн загвартай ижил: хар хөх дэвсгэр, алтан хүрээ, лого, гарчиг.
//   node tools/make_og_image.mjs
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { serve } from './serve.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const site = path.resolve(here, '..', 'site');
const out = path.join(site, 'assets', 'og.jpg');

const html = `<!doctype html><html lang="mn"><head><meta charset="utf-8"><style>
* { margin: 0; padding: 0; box-sizing: border-box; }
body { width: 1200px; height: 630px; overflow: hidden; font-family: "Segoe UI", Roboto, Arial, sans-serif; color: #f6f1e4;
  background: radial-gradient(90% 120% at 30% 30%, #21438a 0%, #0b1a3d 55%, #050c1f 100%); position: relative; }
.frame { position: absolute; inset: 22px; border: 2px solid rgba(230,180,80,.55); border-radius: 26px; }
.frame::after { content: ""; position: absolute; inset: 8px; border: 1px solid rgba(230,180,80,.22); border-radius: 20px; }
.wrap { position: absolute; inset: 0; display: flex; align-items: center; gap: 50px; padding: 0 64px 0 80px; }
.logo { width: 290px; height: 290px; border-radius: 50%; flex: none;
  box-shadow: 0 0 0 5px rgba(230,180,80,.85), 0 0 0 16px rgba(230,180,80,.13), 0 18px 50px rgba(0,0,0,.55), 0 0 110px rgba(230,180,80,.35); }
.txt { display: flex; flex-direction: column; align-items: flex-start; }
.kicker { font-size: 27px; letter-spacing: .05em; color: #fbe3a0; }
h1 { margin-top: 14px; font-family: Georgia, "Times New Roman", serif; font-weight: 700; line-height: 1.02;
  background: linear-gradient(180deg, #fff6d6 0%, #e6b450 58%, #b8832c 100%); -webkit-background-clip: text; background-clip: text; color: transparent; }
h1 .big { font-size: 92px; white-space: nowrap; }
h1 .sub { display: block; margin-top: 12px; font-size: 37px; letter-spacing: .01em; white-space: nowrap; }
.year { margin-top: 22px; padding: 4px 30px; border: 2px solid rgba(230,180,80,.75); border-radius: 12px;
  font-family: Georgia, serif; font-style: italic; font-weight: 700; font-size: 44px; color: #fff; background: rgba(11,26,61,.6); }
.meta { margin-top: 24px; font-size: 26px; white-space: nowrap; color: rgba(246,241,228,.85); }
.star { position: absolute; color: #fbe3a0; text-shadow: 0 0 18px rgba(251,227,160,.9); }
</style></head><body>
<div class="frame"></div>
<span class="star" style="left:1080px;top:70px;font-size:40px">✦</span>
<span class="star" style="left:1120px;top:130px;font-size:22px">✦</span>
<span class="star" style="left:70px;top:520px;font-size:26px">✦</span>
<div class="wrap">
  <img class="logo" src="/assets/logo.png" alt="">
  <div class="txt">
    <p class="kicker">Монголын залуу эрдэмтдийн холбоо</p>
    <h1><span class="big">ШИЛДЭГ 100</span><span class="sub">ЗАЛУУ ЭРДЭМТДИЙН ЦЭНГҮҮН</span></h1>
    <p class="year">2027</p>
    <p class="meta">2026.12.10 · 18:00 · Blue Sky Hotel · AR урилга</p>
  </div>
</div>
</body></html>`;

const server = await serve({ '/': site });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.route('**/og.html', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: html }));
  await page.goto(`http://127.0.0.1:${server.address().port}/og.html`);
  await page.waitForFunction(() => document.querySelector('.logo').complete);
  await page.screenshot({ path: out, type: 'jpeg', quality: 88 });
  console.log('written', out);
} finally {
  await browser.close();
  server.close();
}
