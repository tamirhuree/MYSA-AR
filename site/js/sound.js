// Урилгын дуу (assets/invite.mp3: 0–6с ая, дараа нь үг).
//
// «AR урилгыг нээх» дарахад файлыг БҮТНЭЭР нь татаж, Web Audio-д decode хийнэ. Ингэснээр:
//  - iPhone дээр карт олдох үед (товшилтгүйгээр) дуу гарна. AudioContext-ийг товшилтын дотор асаасан тул
//    дараа нь хэзээ ч эхлүүлж болно. <audio> элементийн play()-г товшилтгүй дуудахад iOS дуу гаргадаггүй,
//    currentTime нь гацдаг байсан → хөдөлгөөн эхэндээ хөлдөж, шидэт саваа ажиллахгүй байв.
//  - Сүлжээнээс урсгаж тоглуулдаггүй тул дуу саатахгүй. Түр зогсоож, үргэлжлүүлэх, дахин эхлүүлэх нь шууд.
//  - ctx.currentTime нарийвчлалтай тул хөдөлгөөнийг дуутай яг тааруулна.
// Web Audio байхгүй эсвэл decode амжилтгүй бол <audio> элементээр (татсан файлын blob-оор) тоглуулна.
const AC = window.AudioContext || window.webkitAudioContext;
const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

// iOS-ийн дуугүй горимын товчлуур Web Audio-г чимээгүй болгодог. Шинэ iOS дээр audioSession.type = 'playback',
// хуучин дээр чимээгүй <audio>-г давтан тоглуулж байх нь (хуудас «тоглуулагч» болж) дууг товчлуураас чөлөөлнө.
function silentWavUrl() {
  const n = 4000; // 0.5с, 8кГц, 8 бит
  const b = new DataView(new ArrayBuffer(44 + n));
  const str = (o, s) => [...s].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); b.setUint32(4, 36 + n, true); str(8, 'WAVEfmt ');
  b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
  b.setUint32(24, 8000, true); b.setUint32(28, 8000, true); b.setUint16(32, 1, true); b.setUint16(34, 8, true);
  str(36, 'data'); b.setUint32(40, n, true);
  for (let i = 0; i < n; i++) b.setUint8(44 + i, 128);
  return URL.createObjectURL(new Blob([b.buffer], { type: 'audio/wav' }));
}

export function createSound(url, el) {
  let mode = AC ? 'webaudio' : 'element';
  let ctx = null, gain = null, buffer = null, src = null, keepAlive = null;
  let startAt = 0; // ctx.currentTime - байрлал
  let playing = false, muted = false, failed = false, ready = false;
  let progress = 0;
  let elBlocked = false, elLast = -1, elWall = 0;
  let fetchP = null, loadP = null, lastResume = 0;

  function download() {
    if (fetchP) return fetchP;
    fetchP = (async () => {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const total = +r.headers.get('content-length') || 0;
      if (!r.body || !r.body.getReader || !total) { const ab = await r.arrayBuffer(); progress = 1; return ab; }
      const reader = r.body.getReader();
      const chunks = [];
      let got = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        got += value.length;
        progress = Math.min(0.99, got / total);
      }
      const out = new Uint8Array(got);
      let o = 0;
      for (const c of chunks) { out.set(c, o); o += c.length; }
      progress = 1;
      return out.buffer;
    })();
    return fetchP;
  }

  const decode = (ab) => new Promise((res, rej) => {
    const p = ctx.decodeAudioData(ab, res, rej); // хуучин Safari зөвхөн callback хэлбэрийг дэмждэг
    if (p && p.then) p.then(res, rej);
  });

  function useElement(ab) {
    mode = 'element';
    el.src = URL.createObjectURL(new Blob([ab], { type: 'audio/mpeg' }));
    el.preload = 'auto';
    el.load();
  }

  // Товшилтын (click/touchend) дотор дуудна. Дахин дуудахад аюулгүй — дуу хориглогдсон үед товшилтоор сэргээнэ.
  function unlock() {
    if (mode === 'webaudio') {
      try {
        if (!ctx) {
          if (navigator.audioSession) { try { navigator.audioSession.type = 'playback'; } catch { /* дэмжихгүй */ } }
          ctx = new AC();
          gain = ctx.createGain();
          gain.gain.value = muted ? 0 : 1;
          gain.connect(ctx.destination);
        }
        if (ctx.state !== 'running') ctx.resume().catch(() => {});
        const s = ctx.createBufferSource(); // хуучин iOS: товшилтын дотор дуу тоглуулж байж контекст нээгдэнэ
        s.buffer = ctx.createBuffer(1, 1, 22050);
        s.connect(ctx.destination);
        s.start(0);
        if (IOS && !navigator.audioSession) {
          if (!keepAlive) { keepAlive = new Audio(silentWavUrl()); keepAlive.loop = true; keepAlive.setAttribute('playsinline', ''); }
          keepAlive.play().catch(() => {});
        }
      } catch (e) {
        console.warn('Web Audio unavailable:', e);
        mode = 'element';
      }
    }
    if (mode === 'element') {
      // Товшилтын дотор чимээгүй тоглуулаад зогсооно → элемент «нээгдэнэ»
      if (!playing) el.muted = true;
      const p = el.play();
      const done = () => { if (!playing) el.pause(); el.muted = muted; };
      if (p && p.then) p.then(() => { elBlocked = false; done(); }, done); else done();
    }
  }

  // Бүтэн файлыг татаж бэлдэнэ. unlock()-ийн дараа дуудна (decode хийхэд AudioContext хэрэгтэй).
  function load() {
    if (loadP) return loadP;
    loadP = (async () => {
      const ab = await download();
      if (mode === 'webaudio' && ctx) {
        try { buffer = await decode(ab.slice(0)); ready = true; return true; } catch (e) { console.warn('audio decode failed:', e); }
      }
      useElement(ab);
      ready = true;
      return true;
    })().catch((e) => { console.warn('audio load failed:', e); failed = true; return false; });
    return loadP;
  }

  function stopSrc() {
    if (src) { try { src.onended = null; src.stop(); } catch { /* аль хэдийн зогссон */ } src = null; }
  }

  function play(offset = 0) {
    offset = Math.max(0, offset);
    if (!ready) return false;
    if (mode === 'webaudio') {
      if (offset >= buffer.duration - 0.05) { pause(); return false; }
      stopSrc();
      if (ctx.state !== 'running') ctx.resume().catch(() => {});
      const s = ctx.createBufferSource();
      s.buffer = buffer;
      s.connect(gain);
      s.start(0, offset);
      s.onended = () => { if (src === s) { src = null; playing = false; } };
      src = s;
      startAt = ctx.currentTime - offset;
      playing = true;
      return true;
    }
    if (el.duration && offset >= el.duration - 0.05) { pause(); return false; }
    try { el.currentTime = offset; } catch { /* ачаалагдаагүй */ }
    el.muted = muted;
    elLast = -1;
    playing = true;
    const p = el.play();
    if (p && p.then) {
      p.then(() => { elBlocked = false; }, (e) => {
        if (e && e.name === 'NotAllowedError') { elBlocked = true; playing = false; }
      });
    }
    return true;
  }

  function pause() {
    playing = false;
    stopSrc();
    if (mode === 'element' && !el.paused) el.pause();
  }

  // Одоо сонсогдож буй байрлал (секунд); мэдэгдэхгүй бол null (хөдөлгөөн өөрийн цагаар үргэлжилнэ)
  function position() {
    if (!playing) return null;
    if (mode === 'webaudio') {
      if (!ctx || ctx.state !== 'running') return null;
      return ctx.currentTime - startAt - (ctx.outputLatency || 0);
    }
    if (el.paused || el.seeking) return null;
    // iOS дээр currentTime бүдүүн алхмаар шинэчлэгдэх/гацах тул сүүлд өөрчлөгдсөнөөс хойш таамаглана
    const now = performance.now();
    const ct = el.currentTime;
    if (ct !== elLast) { elLast = ct; elWall = now; }
    const since = (now - elWall) / 1000;
    return since > 0.5 ? null : ct + since;
  }

  // iOS контекстийг түр зогсоосон бол (камер асах, дуудлага г.м) товшилтгүйгээр сэргээхийг секунд тутам оролдоно
  function tryResume() {
    const now = performance.now();
    if (!ctx || ctx.state === 'running' || now - lastResume < 1000) return;
    lastResume = now;
    ctx.resume().catch(() => {});
  }

  function setMuted(m) {
    muted = m;
    if (gain) gain.gain.value = m ? 0 : 1;
    el.muted = m;
  }

  document.addEventListener('visibilitychange', () => {
    if (!keepAlive) return;
    if (document.hidden) keepAlive.pause(); else keepAlive.play().catch(() => {});
  });

  return {
    download, unlock, load, play, pause, position, setMuted, tryResume,
    get ready() { return ready; },
    get failed() { return failed; },
    get playing() { return playing; },
    get progress() { return progress; },
    get mode() { return mode; },
    // Хэрэглэгч товших хүртэл дуу гарахгүй (контекст түр зогссон / play() хориглогдсон)
    get blocked() { return mode === 'webaudio' ? !!ctx && ctx.state !== 'running' : elBlocked; },
  };
}
