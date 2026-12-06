// UI урсгал, камер (MindAR), аудио ба цагийн удирдлага.
import { MindARThree } from '../vendor/mindar/mindar-image-three.prod.js';
import { createExperience, INTRO_DUR } from './experience.js';

const $ = (id) => document.getElementById(id);
const ui = {
  start: $('start'), startBtn: $('startBtn'), loading: $('loading'), scan: $('scan'),
  hud: $('hud'), mute: $('muteBtn'), replay: $('replayBtn'), error: $('error'),
  errorMsg: $('errorMsg'), errorCode: $('errorCode'), inapp: $('inappNote'), loadingMsg: $('loadingMsg'),
  sound: $('soundBtn'),
};
const audio = $('inviteAudio');
const show = (el, on = true) => el.classList.toggle('hidden', !on);

// Тестийн скрипт уншдаг төлөв (window.__ar)
const state = {
  phase: 'idle', t: 0, g: 0, visible: false, grace: false, drawn: false, env: 0, voiceDur: 25.1, fps: 0, particles: 0,
  audio: 'idle', audioTime: 0,
};
window.__ar = state;

let exp = null;
let envData = null;
let muted = false;

// Facebook / Messenger / Instagram доторх хөтөч камерыг ихэвчлэн хаадаг
if (/FBAN|FBAV|FB_IAB|FBIOS|Instagram|Line\//i.test(navigator.userAgent)) show(ui.inapp, true);

// ------------------------------------------------------------------ Audio
// Ая ба үг НЭГ файлд (assets/invite.mp3): 0–6с ая, дараа нь үг. Нэг л удаа эхлүүлнэ.
// (Тусдаа хоёр файл байхад үгийг 6 дахь секундэд товшилтгүйгээр эхлүүлэх шаардлагатай болж,
//  утасны хөтчүүд үүнийг хориглодог байсан — үг зөвхөн «Дахин үзэх» дарсны дараа гардаг байв.)
// Хөдөлгөөний цаг (state.g) аудионы цагийг дагана; аудио ачаалагдаж/саатаж байвал хөдөлгөөн түр хүлээнэ.
const AUDIO_WAIT_MAX = 3000; // мс — аудио эхлэхгүй бол дуугүйгээр үргэлжилнэ
const RESUME_WAIT_MAX = 400; // мс — түр зогсоосон аудиог үргэлжлүүлэхэд (өгөгдөл ачаалагдсан) удаан хүлээхгүй
let unlocking = false;
let waitSince = 0;
let waitMax = AUDIO_WAIT_MAX;

function unlockAudio() {
  // Товшилтын дотор чимээгүй тоглуулаад зогсооно → iOS дээр элемент "нээгдэж", файл ачаалж эхэлнэ
  unlocking = true;
  audio.muted = true;
  const p = audio.play();
  const done = () => {
    if (unlocking) {
      audio.pause();
      try { audio.currentTime = 0; } catch { /* ачаалагдаагүй */ }
      unlocking = false;
    }
    audio.muted = muted;
  };
  if (p && p.then) p.then(done, done); else done();
}
function playAudio(from, maxWait = AUDIO_WAIT_MAX) {
  unlocking = false;
  if (from != null) { try { audio.currentTime = from; } catch { /* ачаалагдаагүй */ } }
  audio.muted = muted;
  state.audio = 'starting';
  waitSince = performance.now();
  waitMax = maxWait;
  const p = audio.play();
  if (p && p.catch) {
    p.catch((e) => {
      // AbortError = play() дуусахаас өмнө pause() дуудагдсан (карт алдагдсан г.м); хориг биш
      if (e && e.name === 'AbortError') return;
      console.warn('audio play blocked:', e && e.name);
      state.audio = 'blocked';
      if (state.visible && (state.phase === 'intro' || state.phase === 'voice')) show(ui.sound, true);
    });
  }
}
function pauseAudio() {
  unlocking = false;
  audio.pause();
  if (state.audio !== 'blocked') state.audio = 'paused';
}
audio.addEventListener('playing', () => {
  if (unlocking) return;
  // Хоцорч эхэлсэн бол аудиог хөдөлгөөний цаг руу шилжүүлнэ (хөдөлгөөн ухрахгүй)
  if (state.audio === 'late' && Math.abs(audio.currentTime - state.g) > 0.3) audio.currentTime = state.g;
  state.audio = 'playing';
  show(ui.sound, false);
});
audio.addEventListener('waiting', () => {
  if (state.audio === 'playing') { state.audio = 'starting'; waitSince = performance.now(); waitMax = AUDIO_WAIT_MAX; }
});
audio.addEventListener('ended', () => finish());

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
  state.g = 0;
  exp.reset();
  show(ui.replay, false);
  playAudio(0);
}
function finish() {
  if (state.phase !== 'intro' && state.phase !== 'voice') return;
  state.phase = 'done';
  state.t = 0;
  show(ui.replay, true);
  show(ui.sound, false);
}

function advance(dt) {
  if ((!state.visible && !state.grace) || document.hidden || state.phase === 'idle') return 0;
  if (state.phase === 'done') { state.t += dt; return dt; }
  if (state.audio === 'starting') {
    if (performance.now() - waitSince < waitMax) return 0; // аудиог хүлээнэ
    state.audio = 'late';
  }
  state.g += dt;
  if (state.audio === 'playing' && !audio.paused && !audio.seeking) {
    const at = audio.currentTime;
    if (Math.abs(at - state.g) > 0.15) state.g = at;
  }
  // нийт цагаас шат ба шатны цагийг гаргана
  if (state.g < INTRO_DUR) { state.phase = 'intro'; state.t = state.g; }
  else if (state.g < INTRO_DUR + state.voiceDur + 0.3) { state.phase = 'voice'; state.t = state.g - INTRO_DUR; }
  else finish();
  return dt;
}

// Камерыг холдуулж/ойртуулахад карт түр алдагдаад удалгүй дахин олддог. Тэр бүрт аудиог зогсоож,
// дахин эхлүүлбэл дуу тасалдаж, аудио эхлэх хүртэл хөдөлгөөн хөлддөг байсан. Иймд карт LOST_GRACE_MS-ээс
// богино хугацаанд алдагдвал аудио, хөдөлгөөний цаг үргэлжилсээр байна (давхарга нуугдсан хэвээр).
const LOST_GRACE_MS = 1500;
let graceTimer = 0;
function cancelGrace() {
  const was = state.grace;
  clearTimeout(graceTimer);
  graceTimer = 0;
  state.grace = false;
  return was;
}
const resumeIfRunning = () => {
  if (state.phase === 'intro' || state.phase === 'voice') playAudio(null, RESUME_WAIT_MAX);
};
function onFound() {
  state.visible = true;
  show(ui.scan, false);
  const inGrace = cancelGrace();
  if (state.phase === 'idle') startIntro();
  else if (!inGrace || audio.paused) resumeIfRunning();
}
function onLost() {
  state.visible = false;
  show(ui.scan, true);
  cancelGrace();
  state.grace = true;
  graceTimer = setTimeout(() => { graceTimer = 0; state.grace = false; pauseAudio(); }, LOST_GRACE_MS);
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pauseAudio();
  else if (state.visible) resumeIfRunning();
});

ui.replay.addEventListener('click', () => {
  cancelGrace();
  pauseAudio();
  if (state.visible) startIntro();
  else { state.phase = 'idle'; exp.reset(); show(ui.replay, false); }
});
ui.sound.addEventListener('click', () => playAudio(state.g)); // товшилт → хориг арилна
ui.mute.addEventListener('click', () => {
  muted = !muted;
  audio.muted = muted;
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
  const overlayVisible = guardStalePose(mindar, anchor);
  if (STATS) attachStats(mindar, anchor, camera, overlayVisible);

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
    state.audioTime = audio.currentTime;
    exp.update(dt, state.phase, state.t, state.env);
    state.particles = exp.particleCount;
    anchor.group.visible = state.drawn = overlayVisible();
    renderer.render(scene, camera);
  });
}

// MindAR картыг алдсаны дараа missTolerance кадрын турш (утсан дээр ~0.5с) сүүлийн байрлалыг харуулсаар байдаг.
// Манай давхарга картын хуулбар тул камер хурдан холдох/ойртох үед хөдөлж буй картын хажууд хөлдсөн хуулбар
// «алдаа» мэт харагддаг байв. Tracker MISS_HIDE кадраас удаан алдвал давхаргыг нууна (доорх хэвлэмэл ижил харагдана).
// Tracking сэргэхэд OneEuro шүүлтүүрийг шинэчилнэ, эс бөгөөс давхарга хуучин байрлалаас гулсаж ирдэг.
// Туршихад: ?hide=0 — энэ хамгаалалтыг унтраана (MindAR-ийн анхны үйлдэл).
const MISS_HIDE = num('hide', 2);
function guardStalePose(mindar, anchor) {
  const ts = mindar.controller && mindar.controller.trackingStates && mindar.controller.trackingStates[0];
  if (!MISS_HIDE || !ts || !ts.filter || typeof ts.filter.filter !== 'function') return () => anchor.visible;
  const f = ts.filter;
  const filter0 = f.filter.bind(f);
  let prevMiss = 0;
  f.filter = (time, m) => {
    if (ts.isTracking && prevMiss >= MISS_HIDE) f.reset();
    prevMiss = ts.trackMiss | 0;
    return filter0(time, m);
  };
  return () => anchor.visible && !(ts.showing && !ts.isTracking && ts.trackMiss >= MISS_HIDE);
}

function attachStats(mindar, anchor, camera, overlayVisible) {
  window.__mindar = { mindar, anchor, renderer: mindar.renderer, overlayVisible }; // tools/zoom-ar.mjs ашиглана
  const S = state.stats;
  S.startMs = performance.now();
  const vt = () => +mindar.video.currentTime.toFixed(3);
  const ctrl = mindar.controller;
  const orig = ctrl.onUpdate;
  ctrl.onUpdate = (d) => {
    orig(d);
    if (d.type === 'processDone') S.frames.push([vt(), overlayVisible() ? 1 : 0]);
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
