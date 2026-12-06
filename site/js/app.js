// UI урсгал, камер (MindAR), аудио ба цагийн удирдлага.
import { MindARThree } from '../vendor/mindar/mindar-image-three.prod.js';
import { createExperience, INTRO_DUR } from './experience.js';
import { createSound } from './sound.js';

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
  phase: 'idle', t: 0, g: 0, visible: false, grace: false, drawn: false, waitAudio: false, env: 0, voiceDur: 25.1,
  fps: 0, particles: 0, audio: 'idle', audioTime: 0,
};
window.__ar = state;

let exp = null;
let envData = null;
let muted = false;

// Facebook / Messenger / Instagram доторх хөтөч камерыг ихэвчлэн хаадаг
if (/FBAN|FBAV|FB_IAB|FBIOS|Instagram|Line\//i.test(navigator.userAgent)) show(ui.inapp, true);

// ------------------------------------------------------------------ Audio
// Дуу (ая 0–6с + үг) нэг файлд. sound.js: «AR урилгыг нээх» дарахад бүтнээр нь татаж Web Audio-оор тоглуулна.
//
// Хөдөлгөөний цаг (state.g) өөрийн цагаар (кадрын dt) урагшилна. Дуу тоглож байвал түүний байрлалыг баримжаалж
// жижиг зөрүүг зөөлөн засна, хэзээ ч гэнэт ухрахгүй. (Өмнө нь цагийг <audio>.currentTime руу 0.15с-ийн зөрүүгээр
// татдаг байсан. iPhone дээр currentTime гацаж/алхмаар шинэчлэгддэг тул хөдөлгөөн хөлдөж, гацаж байв.)
const AUDIO_WAIT_MAX = 2500; // мс — шат эхлэхэд дуу бэлэн болоогүй бол хүлээх дээд хугацаа, дараа нь дуугүй үргэлжилнэ
const sound = createSound('assets/invite.mp3', audio);
let waitSince = 0;

const running = () => state.phase === 'intro' || state.phase === 'voice';
const wantSound = () => running() && (state.visible || state.grace) && !document.hidden;

function syncSound(dt) {
  if (sound.blocked) sound.tryResume();
  if (!sound.ready || sound.blocked) return;
  if (!sound.playing) { sound.play(state.g); return; }
  const pos = sound.position();
  if (pos == null) return;
  const err = pos - state.g;
  if (err > 0.5) state.g = pos; // кадр удаан саатсан → дууг гүйцнэ
  else if (err < -0.5) sound.play(state.g); // дуу хоцорсон (түр тасарсан г.м) → дууг хөдөлгөөн рүү шилжүүлнэ
  else state.g += Math.max(err * Math.min(1, dt * (err > 0 ? 8 : 2)), -0.5 * dt); // зөөлөн засвар, ухрахгүй
}

// Дуу хориглогдсон үед (жишээ нь апп-аас буцаж ирэхэд iOS контекстийг зогсоосон) аль ч товшилт дууг сэргээнэ
function tapUnlock() {
  sound.unlock();
  if (wantSound() && sound.ready) sound.play(state.g);
}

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
let ready = false; // бүх зүйл (камер, зураг, дуу) бэлэн болсон
function startIntro(soft = false) {
  state.phase = 'intro';
  state.t = 0;
  state.g = 0;
  state.waitAudio = true;
  waitSince = performance.now();
  sound.pause();
  if (soft) exp.restart(); else exp.reset();
  show(ui.replay, false);
}
function finish() {
  if (!running()) return;
  state.phase = 'done';
  state.t = 0;
  sound.pause();
  show(ui.replay, true);
}

function advance(dt) {
  if ((!state.visible && !state.grace) || document.hidden || state.phase === 'idle') return 0;
  if (state.phase === 'done') { state.t += dt; return dt; }
  if (state.waitAudio) {
    // Дуу бэлэн болтол (ихэвчлэн аль хэдийн бэлэн) эхлэлийг хүлээнэ — ая хөдөлгөөнтэй зэрэг эхэлнэ
    if (sound.ready || sound.failed || performance.now() - waitSince > AUDIO_WAIT_MAX) state.waitAudio = false;
    else return 0;
  }
  state.g += dt;
  if (wantSound()) syncSound(dt);
  // нийт цагаас шат ба шатны цагийг гаргана
  if (state.g < INTRO_DUR) { state.phase = 'intro'; state.t = state.g; }
  else if (state.g < INTRO_DUR + state.voiceDur + 0.3) { state.phase = 'voice'; state.t = state.g - INTRO_DUR; }
  else finish();
  return dt;
}

// Камерыг холдуулж/ойртуулахад карт түр алдагдаад удалгүй дахин олддог. Карт LOST_GRACE_MS-ээс богино
// хугацаанд алдагдвал дуу, хөдөлгөөний цаг үргэлжилсээр байна (давхарга нуугдсан хэвээр).
// Удаан алдагдвал дуу зогсож, карт олдоход зогссон газраасаа үргэлжилнэ.
const LOST_GRACE_MS = 1500;
let graceTimer = 0;
function cancelGrace() {
  clearTimeout(graceTimer);
  graceTimer = 0;
  state.grace = false;
}
function onFound() {
  state.visible = true;
  cancelGrace();
  if (!ready) return;
  show(ui.scan, false);
  if (state.phase === 'idle') startIntro();
}
function onLost() {
  state.visible = false;
  cancelGrace();
  if (!ready) return;
  show(ui.scan, true);
  state.grace = true;
  graceTimer = setTimeout(() => { graceTimer = 0; state.grace = false; sound.pause(); }, LOST_GRACE_MS);
}
document.addEventListener('visibilitychange', () => { if (document.hidden) sound.pause(); });

ui.replay.addEventListener('click', () => {
  sound.unlock(); // товшилт → дуу заавал нээгдэнэ
  cancelGrace();
  if (state.visible) startIntro(true);
  else { sound.pause(); state.phase = 'idle'; exp.reset(); show(ui.replay, false); }
});
ui.sound.addEventListener('click', tapUnlock);
ui.mute.addEventListener('click', () => {
  muted = !muted;
  sound.setMuted(muted);
  ui.mute.classList.toggle('muted', muted);
  ui.mute.setAttribute('aria-label', muted ? 'Дуу асаах' : 'Дуу хаах');
});

// ------------------------------------------------------------------ Camera
// MindAR камерын алдааг дамжуулдаггүй тул getUserMedia-г ороож жинхэнэ шалтгааныг хадгална.
// Мөн Android дээр ойрын зайд бүдгэрэхгүйн тулд тасралтгүй автомат фокусыг асаана. iPhone дээр хийхгүй:
// камер өөрөө тасралтгүй фокусалдаг, applyConstraints нь камерын хэмжээг (9:16 → 3:4) сольж, дүрс зурвасаар
// хүрээлэгдэн давхарга картаас томорч зөрөх шалтгаан болдог.
const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let camError = null;
if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
  const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (constraints) => {
    try {
      const stream = await gum(constraints);
      const track = stream.getVideoTracks()[0];
      try {
        const caps = track && track.getCapabilities ? track.getCapabilities() : {};
        if (!IOS && caps.focusMode && caps.focusMode.includes('continuous')) {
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

  warmUp(renderer, scene, camera);

  anchor.onTargetFound = onFound;
  anchor.onTargetLost = onLost;

  await mindar.start();
  let overlayVisible = guardStalePose(mindar, anchor);
  if (STATS) attachStats(mindar, anchor, camera, overlayVisible);
  watchCamera(mindar, anchor, () => { overlayVisible = guardStalePose(mindar, anchor); });

  let last = performance.now();
  let fpsAcc = 0, fpsN = 0;
  let soundPill = false;
  renderer.setAnimationLoop(() => {
    const now = performance.now();
    const raw = (now - last) / 1000;
    last = now;
    fpsAcc += raw; fpsN++;
    if (fpsAcc > 1) { state.fps = Math.round(fpsN / fpsAcc); fpsAcc = 0; fpsN = 0; }
    const dt = advance(Math.min(raw, 0.1));
    state.env = state.phase === 'voice' ? envAt(state.t) : 0;
    const pos = sound.position();
    state.audioTime = pos == null ? -1 : pos;
    state.audio = !sound.ready ? (sound.failed ? 'failed' : 'loading') : sound.blocked ? 'blocked' : sound.playing ? 'playing' : 'paused';
    const needTap = ready && sound.blocked && running() && state.visible;
    if (needTap !== soundPill) { soundPill = needTap; show(ui.sound, needTap); }
    exp.update(dt, state.phase, state.t, state.env);
    state.particles = exp.particleCount;
    anchor.group.visible = state.drawn = overlayVisible();
    renderer.render(scene, camera);
  });
}

// Карт олдох мөчид гацахгүйн тулд бүх шейдерийг хөрвүүлж, зургуудыг GPU руу урьдчилан ачаална
function warmUp(renderer, scene, camera) {
  try {
    renderer.compile(scene, camera);
    scene.traverse((o) => {
      for (const m of o.material ? [].concat(o.material) : []) {
        if (m.map) renderer.initTexture(m.map);
        if (m.uniforms) for (const u of Object.values(m.uniforms)) if (u && u.value && u.value.isTexture) renderer.initTexture(u.value);
      }
    });
  } catch (e) { console.warn('warm-up skipped:', e); }
}

// Камерын дүрсний хэмжээ AR эхэлсний дараа өөрчлөгдвөл (iPhone дээр тохиолддог, мөн утсаа хэвтээ болгоход)
// MindAR хуучин хэмжээгээр tracking хийж, дүрс зурвастай болж, давхарга картаас томорч зөрдөг.
// Харьцаа өөрчлөгдвөл AR-ийг шинэ хэмжээгээр дахин эхлүүлнэ; ижил бол байрлалыг л шинэчилнэ.
function watchCamera(mindar, anchor, rehook) {
  let busy = false;
  const check = async () => {
    const v = mindar.video, c = mindar.controller;
    if (busy || !v || !c || !v.videoWidth || !v.videoHeight) return;
    if (Math.abs((v.videoWidth / v.videoHeight) / (c.inputWidth / c.inputHeight) - 1) < 0.02) { mindar.resize(); return; }
    busy = true;
    console.warn(`camera size changed ${c.inputWidth}x${c.inputHeight} -> ${v.videoWidth}x${v.videoHeight}, restarting AR`);
    try {
      mindar.stop();
      if (anchor.visible) {
        anchor.visible = false;
        anchor.group.visible = false;
        if (anchor.onTargetLost) anchor.onTargetLost();
      }
      await mindar.start();
      rehook();
      mindar.video.addEventListener('resize', check);
    } catch (e) {
      console.error('AR restart failed', e);
    } finally {
      busy = false;
    }
  };
  mindar.video.addEventListener('resize', check);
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

// Хэрэглэгч дэлгэц товшвол хориглогдсон дууг сэргээнэ
const onTap = () => { if (ready && sound.blocked) tapUnlock(); };
document.addEventListener('touchend', onTap, { passive: true });
document.addEventListener('click', onTap);

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
ui.startBtn.addEventListener('click', async () => {
  sound.unlock(); // товшилтын дотор: дууг нээнэ (iPhone)
  if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showError('Энэ хөтөч камерт хандах боломжгүй байна. Хуудсыг https:// хаягаар, Safari эсвэл Chrome дээр нээнэ үү.');
    return;
  }
  // Дуу, зураг, эффектүүдийг бүгдийг нь камертай зэрэг урьдчилан татна — карт олдоход шууд, саадгүй эхэлнэ
  const audioReady = sound.load();
  show(ui.start, false);
  show(ui.loading, true);
  let slow = false;
  const baseMsg = ui.loadingMsg.textContent;
  const msg = () => {
    if (slow) ui.loadingMsg.textContent = 'Удаан байна… Камерын зөвшөөрлийн цонх гарсан бол «Зөвшөөрөх»-ийг дарна уу. Интернэт холболтоо шалгана уу.';
    else if (!sound.ready && !sound.failed) ui.loadingMsg.textContent = `Дуу ба эффектүүдийг татаж байна… ${Math.round(sound.progress * 100)}%`;
    else ui.loadingMsg.textContent = baseMsg;
  };
  const progress = setInterval(msg, 200);
  const slowTimer = setTimeout(() => { slow = true; msg(); }, 15000);
  try {
    // дуу удаан татагдвал (сүлжээ муу) 25с-ээс хойш хүлээхгүй — дуу ирэхэд нь тухайн мөчөөс тоглоно
    await Promise.all([initAR(), Promise.race([audioReady, delay(25000)])]);
    ready = true;
    show(ui.loading, false);
    show(ui.hud, true);
    if (state.visible) startIntro(); else show(ui.scan, true);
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
    clearInterval(progress);
    clearTimeout(slowTimer);
  }
});
window.addEventListener('unhandledrejection', (ev) => console.error('unhandled', ev.reason));
