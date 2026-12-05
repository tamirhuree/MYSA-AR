// UI урсгал, камер (MindAR), аудио ба цагийн удирдлага.
import { MindARThree } from '../vendor/mindar/mindar-image-three.prod.js';
import { createExperience, INTRO_DUR } from './experience.js';

const $ = (id) => document.getElementById(id);
const ui = {
  start: $('start'), startBtn: $('startBtn'), loading: $('loading'), scan: $('scan'),
  hud: $('hud'), mute: $('muteBtn'), replay: $('replayBtn'), error: $('error'),
  errorMsg: $('errorMsg'), errorCode: $('errorCode'), inapp: $('inappNote'), loadingMsg: $('loadingMsg'),
};
const audio = { intro: $('introAudio'), voice: $('voiceAudio') };
const show = (el, on = true) => el.classList.toggle('hidden', !on);

// Тестийн скрипт уншдаг төлөв (window.__ar)
const state = { phase: 'idle', t: 0, visible: false, env: 0, voiceDur: 25.1, fps: 0, particles: 0 };
window.__ar = state;

let exp = null;
let envData = null;
let muted = false;

// Facebook / Messenger / Instagram доторх хөтөч камерыг ихэвчлэн хаадаг
if (/FBAN|FBAV|FB_IAB|FBIOS|Instagram|Line\//i.test(navigator.userAgent)) show(ui.inapp, true);

// ------------------------------------------------------------------ Audio
// iOS/Android дээр дууг хэрэглэгчийн товшилтоор "нээх" шаардлагатай
const unlocking = new Set();
function unlockAudio() {
  for (const a of Object.values(audio)) {
    a.muted = true;
    unlocking.add(a);
    const p = a.play();
    const done = () => {
      if (unlocking.has(a)) { a.pause(); a.currentTime = 0; unlocking.delete(a); }
      a.muted = muted;
    };
    if (p && p.then) p.then(done, done); else done();
  }
}
function playAudio(a, from) {
  unlocking.delete(a);
  if (from != null) { try { a.currentTime = from; } catch { /* ачаалагдаагүй */ } }
  a.muted = muted;
  const p = a.play();
  if (p && p.catch) p.catch((e) => console.warn('audio play blocked:', e && e.name));
}
function pauseAll() {
  for (const a of Object.values(audio)) { unlocking.delete(a); a.pause(); }
}
const currentAudio = () => (state.phase === 'intro' ? audio.intro : state.phase === 'voice' ? audio.voice : null);

function envAt(t) {
  if (!envData) return 0.5;
  const v = envData.values;
  const i = t * envData.fps;
  const i0 = Math.floor(i);
  if (i0 < 0) return 0;
  if (i0 >= v.length - 1) return v[v.length - 1] || 0;
  return v[i0] + (v[i0 + 1] - v[i0]) * (i - i0);
}

// ------------------------------------------------------------------ Phases
function startIntro() {
  state.phase = 'intro';
  state.t = 0;
  exp.reset();
  audio.voice.pause();
  playAudio(audio.intro, 0);
  show(ui.replay, false);
}
function startVoice() {
  state.phase = 'voice';
  state.t = 0;
  audio.intro.pause();
  playAudio(audio.voice, 0);
}
function finish() {
  if (state.phase !== 'voice') return;
  state.phase = 'done';
  state.t = 0;
  show(ui.replay, true);
}
audio.voice.addEventListener('ended', finish);

function advance(dt) {
  if (!state.visible || document.hidden || state.phase === 'idle') return 0;
  state.t += dt;
  // Дүрсийг дуутай тааруулна (дуу тоглож байвал түүний цагийг баримжаална)
  const a = currentAudio();
  if (a && !a.paused && a.readyState >= 2 && !a.seeking) {
    const at = a.currentTime;
    if (Math.abs(at - state.t) > 0.15) state.t = at;
  }
  if (state.phase === 'intro' && state.t >= INTRO_DUR) startVoice();
  else if (state.phase === 'voice' && state.t >= state.voiceDur + 0.3) finish();
  return dt;
}

function onFound() {
  state.visible = true;
  show(ui.scan, false);
  if (state.phase === 'idle') startIntro();
  else { const a = currentAudio(); if (a) playAudio(a); }
}
function onLost() {
  state.visible = false;
  show(ui.scan, true);
  pauseAll();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pauseAll();
  else if (state.visible) { const a = currentAudio(); if (a) playAudio(a); }
});

ui.replay.addEventListener('click', () => {
  pauseAll();
  if (state.visible) startIntro();
  else { state.phase = 'idle'; exp.reset(); show(ui.replay, false); }
});
ui.mute.addEventListener('click', () => {
  muted = !muted;
  for (const a of Object.values(audio)) a.muted = muted;
  ui.mute.classList.toggle('muted', muted);
  ui.mute.setAttribute('aria-label', muted ? 'Дуу асаах' : 'Дуу хаах');
});

// ------------------------------------------------------------------ Camera
// MindAR камерын алдааг дамжуулдаггүй тул getUserMedia-г ороож жинхэнэ шалтгааныг хадгална.
// Мөн Android дээр ойрын зайд бүдгэрэхгүйн тулд тасралтгүй автомат фокусыг асаана.
let camError = null;
if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
  const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (constraints) => {
    try {
      const stream = await gum(constraints);
      const track = stream.getVideoTracks()[0];
      try {
        const caps = track && track.getCapabilities ? track.getCapabilities() : {};
        if (caps.focusMode && caps.focusMode.includes('continuous')) {
          await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] });
        }
      } catch { /* дэмжихгүй төхөөрөмж */ }
      return stream;
    } catch (e) {
      camError = e;
      throw e;
    }
  };
}

const CAMERA_ERRORS = {
  NotAllowedError: 'Камер ашиглах зөвшөөрөл олгогдоогүй байна. Хаягийн мөрний 🔒 (эсвэл «аА») тэмдэг дээр дарж Камер → Зөвшөөрөх болгоод хуудсыг дахин ачаална уу.',
  SecurityError: 'Камер ашиглах зөвшөөрөл олгогдоогүй байна. Хаягийн мөрний 🔒 тэмдэг дээр дарж Камер → Зөвшөөрөх болгоод хуудсыг дахин ачаална уу.',
  NotFoundError: 'Энэ төхөөрөмж дээр камер олдсонгүй.',
  OverconstrainedError: 'Тохирох камер олдсонгүй.',
  NotReadableError: 'Камерыг өөр апп ашиглаж байна. Камер ашиглаж буй бусад апп-аа (видео дуудлага г.м) хаагаад дахин оролдоно уу.',
  AbortError: 'Камер нээгдэх үед тасалдлаа. Дахин оролдоно уу.',
};

function showError(msg, code) {
  show(ui.loading, false);
  show(ui.scan, false);
  show(ui.hud, false);
  ui.errorMsg.textContent = msg;
  ui.errorCode.textContent = code ? `Алдааны код: ${code}` : '';
  show(ui.error, true);
}

// Tracking-ийн шүүлтүүр (OneEuro). minCF бага → тайван үед чичиргээ багасна; beta их → хөдлөхөд хоцрогдол багасна.
// Туршихдаа URL-аар өөрчилж болно: ?minCF=0.001&beta=10
const params = new URLSearchParams(location.search);
const num = (k, d) => (params.has(k) && !Number.isNaN(+params.get(k)) ? +params.get(k) : d);
const TRACKING = {
  filterMinCF: num('minCF', 0.001),
  filterBeta: num('beta', 10),
  missTolerance: num('miss', 10),
  warmupTolerance: num('warmup', 4),
};

// ?stats — тестийн скриптэд зориулсан tracking-ийн хэмжилт (энгийн хэрэглээнд идэвхгүй)
const STATS = params.has('stats');
if (STATS) state.stats = { frames: [], found: 0, lost: 0, firstFoundMs: null, startMs: 0, track: [] };

async function initAR() {
  const mindar = new MindARThree({
    container: $('ar'),
    imageTargetSrc: 'assets/targets.mind',
    uiLoading: 'no',
    uiScanning: 'no',
    uiError: 'no',
    ...TRACKING,
  });
  const { renderer, scene, camera } = mindar;
  const anchor = mindar.addAnchor(0);

  const [experience, env] = await Promise.all([
    createExperience(anchor.group, renderer),
    fetch('assets/voice-env.json').then((r) => r.json()).catch(() => null),
  ]);
  exp = experience;
  envData = env;
  if (env && env.duration) { state.voiceDur = env.duration; exp.setVoiceDuration(env.duration); }

  anchor.onTargetFound = onFound;
  anchor.onTargetLost = onLost;

  await mindar.start();
  if (STATS) attachStats(mindar, anchor, camera);

  let last = performance.now();
  let fpsAcc = 0, fpsN = 0;
  renderer.setAnimationLoop(() => {
    const now = performance.now();
    const raw = (now - last) / 1000;
    last = now;
    fpsAcc += raw; fpsN++;
    if (fpsAcc > 1) { state.fps = Math.round(fpsN / fpsAcc); fpsAcc = 0; fpsN = 0; }
    const dt = advance(Math.min(raw, 0.1));
    state.env = state.phase === 'voice' ? envAt(state.t) : 0;
    exp.update(dt, state.phase, state.t, state.env);
    state.particles = exp.particleCount;
    renderer.render(scene, camera);
  });
}

function attachStats(mindar, anchor, camera) {
  const S = state.stats;
  S.startMs = performance.now();
  const vt = () => +mindar.video.currentTime.toFixed(3);
  const ctrl = mindar.controller;
  const orig = ctrl.onUpdate;
  ctrl.onUpdate = (d) => {
    orig(d);
    if (d.type === 'processDone') S.frames.push([vt(), anchor.visible ? 1 : 0]);
  };
  const f0 = anchor.onTargetFound, l0 = anchor.onTargetLost;
  anchor.onTargetFound = () => {
    S.found++;
    if (S.firstFoundMs === null) S.firstFoundMs = Math.round(performance.now() - S.startMs);
    f0();
  };
  anchor.onTargetLost = () => { S.lost++; l0(); };
  // Картын төв ба картаас 0.3 өргөнтэй урагш гарсан цэгийн дэлгэц дээрх байрлал (чичиргээ хэмжих)
  anchor.onTargetUpdate = () => {
    if (!anchor.visible || S.track.length > 6000) return;
    const e = anchor.group.matrix.elements;
    const proj = (x, y, z) => {
      const X = e[0] * x + e[4] * y + e[8] * z + e[12];
      const Y = e[1] * x + e[5] * y + e[9] * z + e[13];
      const Z = e[2] * x + e[6] * y + e[10] * z + e[14];
      return [X / -Z, Y / -Z];
    };
    S.track.push([vt(), ...proj(0, 0, 0), ...proj(0, 0.42, 0.3)]);
  };
}

ui.startBtn.addEventListener('click', async () => {
  unlockAudio();
  if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showError('Энэ хөтөч камерт хандах боломжгүй байна. Хуудсыг https:// хаягаар, Safari эсвэл Chrome дээр нээнэ үү.');
    return;
  }
  show(ui.start, false);
  show(ui.loading, true);
  const slow = setTimeout(() => {
    ui.loadingMsg.textContent = 'Удаан байна… Камерын зөвшөөрлийн цонх гарсан бол «Зөвшөөрөх»-ийг дарна уу. Интернэт холболтоо шалгана уу.';
  }, 15000);
  try {
    await initAR();
    show(ui.loading, false);
    show(ui.hud, true);
    if (!state.visible) show(ui.scan, true);
  } catch (e) {
    console.error('AR start failed', e, camError);
    if (camError) {
      showError(CAMERA_ERRORS[camError.name] ||
        'Камер нээгдсэнгүй. Facebook/Messenger дотроос нээсэн бол Safari эсвэл Chrome дээр нээнэ үү.', camError.name);
    } else {
      showError('AR ачаалж чадсангүй. Хуудсыг дахин ачаална уу. Асуудал давтагдвал Safari эсвэл Chrome-ийн шинэ хувилбар дээр нээнэ үү.',
        e ? (e.name || '') + (e.message ? ': ' + e.message : '') : 'unknown');
    }
  } finally {
    clearTimeout(slow);
  }
});
window.addEventListener('unhandledrejection', (ev) => console.error('unhandled', ev.reason));
