// AR дүр зураг ба хөдөлгөөний цагийн хуваарь.
//
// Координат: MindAR anchor — картын өргөн = 1 нэгж, өндөр = 2.1, төв = (0,0), y дээш, z камер руу.
//
// Цагийн хуваарь
//   intro (0–6с, intro.mp3):
//     0.0–0.9  Лого цааснаас хөндийрч өргөгдөнө, алтан гэрэл гүйнэ
//     0.9–1.8  Дүрс логоноос үсрэн гарч эргэлдээд томорно
//     1.8–5.0  Шидэт дохиураа (одтой гар) даллаж, одноос цасан ширхэг цацарна
//     5.0–6.0  Том дохио → цасан ширхгийн тэсрэлт
//   voice (2.m4a, ~25с):
//     0.0–1.3  Дүрс логондоо буцаж орно, гэрэл гүйж, цагираг тэлнэ
//     1.3–төгс Лого хөвж, дуу хоолойн хэмнэлээр гэрэлтэнэ; цас орж, гялбаа гялалзана;
//              4.5с тутам дүрс дохиураа зөөлөн даллана
//   done:      Чимээгүй, зөөлөн цас + хөвөх лого (дахин үзэх товч гарна)
import * as THREE from 'three';
import { ParticleSystem, KIND_SNOW, KIND_SPARK } from './particles.js';
import { makeParticleAtlas, makeRadialTexture, makeRingTexture } from './textures.js';
import { createCardLayers } from './card.js';

export const INTRO_DUR = 6.0;
// Final.pdf дээрх логоны байрлал (tools/prepare_assets.py-ийн хэмжилтээр)
const LOGO = { x: 0, y: 0.7405, d: 0.3371 };
// Дүрс үсэрч гарсны дараах байрлал, хэмжээ (anchor нэгж)
const HERO = { x: 0, y: 0.36, z: 0.3, scale: 3.0 };

const TAU = Math.PI * 2;
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smooth = (x) => { x = clamp01(x); return x * x * (3 - 2 * x); };
const easeInOut = (x) => { x = clamp01(x); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
const easeOutCubic = (x) => 1 - Math.pow(1 - clamp01(x), 3);
const easeOutBack = (x) => { x = clamp01(x); const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);

function keyframes(t, kf) {
  if (t <= kf[0][0]) return kf[0][1];
  for (let i = 1; i < kf.length; i++) {
    if (t <= kf[i][0]) {
      const [t0, v0] = kf[i - 1];
      const [t1, v1] = kf[i];
      return lerp(v0, v1, easeInOut((t - t0) / (t1 - t0)));
    }
  }
  return kf[kf.length - 1][1];
}

// Урилгын алтлаг өнгө аястай тааруулсан цасны өнгө (sRGB 0..1)
const SNOW_COLORS = [[1, 1, 1], [1, 0.97, 0.88], [1, 0.88, 0.58], [0.97, 0.77, 0.33]];
const SNOW_WEIGHTS = [0.34, 0.22, 0.24, 0.2];
const SPARK_COLORS = [[1, 1, 0.95], [1, 0.94, 0.72]];
function pickSnowColor() {
  let r = Math.random();
  for (let i = 0; i < SNOW_WEIGHTS.length; i++) if ((r -= SNOW_WEIGHTS[i]) <= 0) return SNOW_COLORS[i];
  return SNOW_COLORS[0];
}
const pickSpark = () => SPARK_COLORS[Math.random() < 0.5 ? 0 : 1];

function randDir(out, zScale = 0.45) {
  const u = Math.random() * 2 - 1;
  const a = Math.random() * TAU;
  const s = Math.sqrt(1 - u * u);
  return out.set(Math.cos(a) * s, Math.sin(a) * s, u * zScale);
}

const RING_VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const RING_FRAG = /* glsl */ `
uniform sampler2D map;
uniform float opacity;
uniform float shine;
varying vec2 vUv;
void main() {
  vec4 c = texture2D(map, vUv);
  float d = (vUv.x - vUv.y) * 0.7071;
  float band = smoothstep(0.13, 0.0, abs(d - shine));
  vec3 col = c.rgb + band * vec3(1.0, 0.84, 0.42) * 0.6;
  gl_FragColor = vec4(min(col, vec3(1.0)), c.a * opacity);
}`;

export async function createExperience(parent, renderer) {
  const loader = new THREE.TextureLoader();
  const manifest = await (await fetch('assets/figure.json')).json();
  const names = Object.keys(manifest.layers);
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  const [ringTex, ...layerTexList] = await Promise.all([
    loader.loadAsync('assets/logo-ring.png'),
    ...names.map((n) => loader.loadAsync('assets/' + manifest.layers[n].file)),
  ]);
  ringTex.colorSpace = THREE.NoColorSpace; // шейдер дотор sRGB утгыг шууд гаргана
  ringTex.anisotropy = maxAniso;
  const layerTex = {};
  names.forEach((n, i) => {
    const t = layerTexList[i];
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = maxAniso;
    layerTex[n] = t;
  });

  const radialTex = makeRadialTexture();
  const shockTex = makeRingTexture();
  const ps = new ParticleSystem(900, makeParticleAtlas());

  const basic = (map, opts = {}) => new THREE.MeshBasicMaterial({
    map, transparent: true, depthWrite: false, depthTest: false, opacity: 0, ...opts,
  });
  const plane = (w, h, mat, order) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    m.renderOrder = order;
    return m;
  };

  // event.png-ийн пикселийг логоны локал нэгж рүү (лого = 1×1, төв = 0)
  const LS = manifest.logoSize;
  const [ox, oy] = manifest.offsetInLogo;
  const toLogo = (px, py) => new THREE.Vector3((px + ox - LS / 2) / LS, -(py + oy - LS / 2) / LS, 0);

  // ---------------------------------------------------------------- Graph
  const stage = new THREE.Group();
  parent.add(stage);

  // Картын бусад элементүүд (бичвэргүй арын зураг + хөдөлгөөнт sprite-ууд). Арын зураг нь логоны
  // доорхыг ч цөцгий өнгөөр нөхсөн тул лого өргөгдөхөд хэвлэсэн лого ил гарахгүй.
  const sparkPos = new THREE.Vector3();
  const card = await createCardLayers(stage, renderer, {
    spark: (x, y, z, opts) => sparkAt(sparkPos.set(x, y, z), opts),
  });
  const logoShadow = plane(1, 1, basic(radialTex, { color: 0x000000 }), 1);
  const figShadow = plane(1, 1, basic(radialTex, { color: 0x0b1a3d }), 1);
  const halo = plane(1, 1, basic(radialTex, { color: 0xf3c35a }), 2);
  const shock = plane(1, 1, basic(shockTex, { color: 0xf7d98a }), 2);
  stage.add(logoShadow, figShadow, halo, shock);

  const logoGroup = new THREE.Group();
  stage.add(logoGroup);
  const ringMat = new THREE.ShaderMaterial({
    uniforms: { map: { value: ringTex }, opacity: { value: 0 }, shine: { value: -2 } },
    vertexShader: RING_VERT,
    fragmentShader: RING_FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: false,
  });
  logoGroup.add(plane(1, 1, ringMat, 3));

  const figRoot = new THREE.Group();
  logoGroup.add(figRoot);
  // Дүрс картын өмнө томорч гарах үед ард нь зөөлөн гэрэл (картын хээнээс ялгарч харагдана)
  const figGlow = plane(1, 1, basic(radialTex, { color: 0xfff6dc }), 3.5);
  figRoot.add(figGlow);
  const figMeshes = [];
  const layer = (name, order) => {
    const L = manifest.layers[name];
    const mesh = plane(L.w / LS, L.h / LS, basic(layerTex[name]), order);
    mesh.userData.center = toLogo(L.x + L.w / 2, L.y + L.h / 2);
    figMeshes.push(mesh);
    return mesh;
  };

  const lines = ['line1', 'line2', 'line3'].map((n) => {
    const m = layer(n, 4);
    m.position.copy(m.userData.center);
    m.userData.base = m.position.clone();
    figRoot.add(m);
    return m;
  });
  const body = layer('body', 5);
  body.position.copy(body.userData.center);
  figRoot.add(body);

  const rarmPivot = new THREE.Group();
  rarmPivot.position.copy(toLogo(...manifest.layers.rarm.pivot));
  figRoot.add(rarmPivot);
  const rarm = layer('rarm', 6);
  rarm.position.copy(rarm.userData.center).sub(rarmPivot.position);
  rarmPivot.add(rarm);

  // Шидэт дохиур = од барьсан гар. Эргэлтийн тэнхлэг нь гар биетэй огтлолцох цэг.
  const armPivot = new THREE.Group();
  armPivot.position.copy(toLogo(...manifest.layers.arm.pivot));
  figRoot.add(armPivot);
  const arm = layer('arm', 7);
  arm.position.copy(arm.userData.center).sub(armPivot.position);
  armPivot.add(arm);

  const starCenter = toLogo(...manifest.layers.star.center);
  const starPivot = new THREE.Group();
  starPivot.position.copy(starCenter).sub(armPivot.position);
  armPivot.add(starPivot);
  const starGlow = plane(1, 1, basic(radialTex, { color: 0xffd36b }), 8);
  starPivot.add(starGlow);
  const star = layer('star', 9);
  star.position.copy(star.userData.center).sub(starCenter);
  starPivot.add(star);

  stage.add(ps.points);

  // Дүрсийн төв (логоны локал) — үсрэх байрлалыг тооцоолоход
  const cHome = toLogo(manifest.size[0] / 2, manifest.size[1] / 2);
  figGlow.position.set(cHome.x, cHome.y, 0);
  figGlow.scale.set(1.15, 1.05, 1);

  // ---------------------------------------------------------------- State
  const st = {
    time: 0,
    acc: {},
    fired: new Set(),
    prevStar: new THREE.Vector3(),
    hasPrev: false,
    prevTheta: 0,
    voiceDur: 25,
    soft: false, // «Дахин үзэх»-ээр эхэлсэн: давхарга харагдсан хэвээр, лого/дүрс одоогийн байрлалаас шилжинэ
    from: { lift: 0, float: 0, theta: 0, halo: 0 },
    cur: { lift: 0, float: 0, theta: 0, halo: 0 },
  };
  const starPos = new THREE.Vector3();
  const starVel = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const bufSize = new THREE.Vector2();

  const once = (key) => (st.fired.has(key) ? false : (st.fired.add(key), true));
  const emit = (key, rate, dt, fn) => {
    st.acc[key] = (st.acc[key] || 0) + rate * dt;
    while (st.acc[key] >= 1) { st.acc[key] -= 1; fn(); }
  };

  function localToStage(obj, out) {
    out.set(0, 0, 0);
    for (let o = obj; o && o !== stage; o = o.parent) {
      o.updateMatrix();
      out.applyMatrix4(o.matrix);
    }
    return out;
  }

  // ---------------------------------------------------------------- Spawners
  function wandSnow(spread = 1) {
    randDir(dir);
    const sp = rand(0.12, 0.42) * spread;
    ps.spawn({
      x: starPos.x + dir.x * 0.01, y: starPos.y + dir.y * 0.01, z: starPos.z,
      vx: starVel.x * 0.5 + dir.x * sp, vy: starVel.y * 0.5 + dir.y * sp + 0.05, vz: starVel.z * 0.3 + dir.z * 0.12,
      size: rand(0.02, 0.052), life: rand(2.4, 4.2), drag: rand(1.2, 1.9), grav: rand(0.16, 0.28),
      swayA: rand(0.015, 0.05), swayF: rand(1, 2.4), spin: rand(-2.5, 2.5),
      kind: KIND_SNOW, color: pickSnowColor(), alpha: rand(0.85, 1),
    });
  }
  function sparkAt(p, { size = [0.025, 0.05], life = [0.5, 0.9], speed = 0.06 } = {}) {
    randDir(dir);
    ps.spawn({
      x: p.x + dir.x * 0.01, y: p.y + dir.y * 0.01, z: p.z,
      vx: dir.x * speed, vy: dir.y * speed, vz: dir.z * speed, drag: 2,
      size: rand(...size), life: rand(...life), spin: rand(-1, 1), kind: KIND_SPARK, color: pickSpark(),
    });
  }
  function burst(p, n, sMin, sMax) {
    for (let i = 0; i < n; i++) {
      randDir(dir, 0.35);
      const sp = rand(sMin, sMax);
      ps.spawn({
        x: p.x, y: p.y, z: p.z,
        vx: dir.x * sp, vy: dir.y * sp + 0.04, vz: dir.z * sp,
        size: rand(0.02, 0.056), life: rand(2.5, 4.5), drag: rand(1.6, 2.4), grav: rand(0.16, 0.26),
        swayA: rand(0.02, 0.05), swayF: rand(0.8, 2), spin: rand(-3, 3),
        kind: KIND_SNOW, color: pickSnowColor(), alpha: rand(0.85, 1),
      });
    }
  }
  function sparkleRing(n, ls, lz) {
    const R = LOGO.d * ls * 0.53;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + rand(-0.1, 0.1);
      ps.spawn({
        x: LOGO.x + Math.cos(a) * R, y: LOGO.y + Math.sin(a) * R, z: lz + 0.01,
        vx: Math.cos(a) * 0.12, vy: Math.sin(a) * 0.12, drag: 2.5,
        size: rand(0.03, 0.055), life: rand(0.7, 1.2), spin: rand(-1, 1), kind: KIND_SPARK, color: pickSpark(),
      });
    }
  }
  function ambientSnow(yMin = 1.08, yMax = 1.18) {
    ps.spawn({
      x: rand(-0.6, 0.6), y: rand(yMin, yMax), z: rand(0.02, 0.28),
      vx: rand(-0.02, 0.02), vy: -rand(0.09, 0.16),
      size: rand(0.018, 0.042), life: rand(16, 24),
      swayA: rand(0.02, 0.05), swayF: rand(0.6, 1.4), spin: rand(-1.2, 1.2),
      kind: KIND_SNOW, color: pickSnowColor(), alpha: rand(0.75, 1),
    });
  }
  // Картын алтлаг хэсгүүд (гарчиг, огнооны мөр) орчим илүү олон гялбаа
  const SPARK_ZONES = [
    { x: [-0.42, 0.42], y: [-1.0, 1.0], w: 0.4 },
    { x: [-0.4, 0.4], y: [0.15, 0.52], w: 0.35 },
    { x: [-0.45, 0.45], y: [-0.5, -0.38], w: 0.25 },
  ];
  function cardSparkle() {
    let r = Math.random();
    const z = SPARK_ZONES.find((zn) => (r -= zn.w) <= 0) || SPARK_ZONES[0];
    ps.spawn({
      x: rand(...z.x), y: rand(...z.y), z: 0.01,
      size: rand(0.03, 0.06), life: rand(0.6, 1.1), spin: rand(-0.8, 0.8), kind: KIND_SPARK, color: pickSpark(),
    });
  }

  // ---------------------------------------------------------------- Wand motion
  const WAVE_W = TAU * 0.95;
  const waveTheta = (t) => {
    const u = t - 1.8;
    return -0.12 + smooth(u / 0.3) * (0.3 * Math.sin(WAVE_W * u) + 0.06 * Math.sin(2 * WAVE_W * u));
  };
  const introTheta = (t) => {
    if (t < 1.8) return -0.12 * easeInOut((t - 0.9) / 0.9);
    if (t < 5.0) return waveTheta(t);
    return keyframes(t, [[5.0, waveTheta(5.0)], [5.25, -0.55], [5.55, 0.28], [5.95, 0]]);
  };
  const flick = (u) => {
    if (u < 0 || u > 0.9) return 0;
    const x = u / 0.9;
    return -0.22 * Math.sin(TAU * x) * (1 - x);
  };

  // ---------------------------------------------------------------- Update
  function update(dt, phase, t, env = 0) {
    st.time += dt;
    const T = st.time;

    let appear = 0, lift = 0, float = 0, hero = 0, heroScale = 0, spin = 0, theta = 0;
    let shine = -2, haloA = 0, shockP = -1;
    let flickKey = null;

    if (phase === 'intro') {
      appear = smooth(t / 0.35);
      lift = easeOutBack((t - 0.25) / 0.65);
      if (t > 0.4 && t < 1.35) shine = lerp(-0.9, 0.9, (t - 0.4) / 0.95);
      const lp = (t - 0.9) / 0.9;
      hero = easeInOut(lp);
      heroScale = easeOutBack(lp);
      spin = TAU * easeInOut(lp);
      theta = introTheta(t);
      haloA = 0.35 * smooth((t - 0.3) / 0.6);
      shockP = (t - 0.45) / 0.9;
    } else if (phase === 'voice' || phase === 'done') {
      appear = 1;
      lift = 1;
      const voice = phase === 'voice';
      const rp = voice ? t / 1.3 : 1;
      hero = 1 - easeInOut(rp);
      heroScale = hero;
      spin = -TAU * hero;
      float = voice ? smooth((t - 1.3) / 1.2) : 1;
      if (voice && t > 1.25 && t < 2.25) shine = lerp(-0.9, 0.9, (t - 1.25) / 1.0);
      shockP = voice ? (t - 1.3) / 0.9 : -1;
      haloA = voice ? lerp(0.35, 0.15 + 0.6 * env, smooth((t - 1.0) / 1.0)) : 0.22 + 0.06 * Math.sin(T * 1.3);
      const period = voice ? 4.5 : 6.0;
      const start = voice ? 3.0 : 1.5;
      if (t > start) {
        const n = Math.floor((t - start) / period);
        const u = t - start - n * period;
        theta = flick(u);
        if (u > 0.22) flickKey = `${phase}-flick-${n}`;
      }
    }

    // «Дахин үзэх»: эхний 0.6с-д өмнөх төлөвөөс (хөвж буй лого, гэрэлтэлт) intro руу зөөлөн шилжинэ.
    // Картын хуулбар бүдгэрч алга болохгүй (appear = 1) — хэвлэмэл карт гэнэт ил гарч «анивчдаг» байсан.
    if (phase === 'intro' && st.soft) {
      appear = 1;
      const k = smooth(t / 0.6);
      lift = lerp(st.from.lift, lift, k);
      float = lerp(st.from.float, 0, k);
      theta = lerp(st.from.theta, theta, k);
      haloA = lerp(st.from.halo, haloA, k);
    } else if (phase !== 'intro') {
      st.soft = false;
    }
    st.cur.lift = lift; st.cur.float = float; st.cur.theta = theta; st.cur.halo = haloA;

    // --- Лого
    const lz = 0.04 * lift + 0.03 * float + 0.007 * Math.sin(T * 1.6) * float;
    const ls = 1 + 0.05 * lift;
    logoGroup.position.set(LOGO.x, LOGO.y, lz);
    logoGroup.scale.setScalar(LOGO.d * ls);
    logoGroup.rotation.set(0.06 * Math.sin(T * 0.5 + 1) * float, 0.11 * Math.sin(T * 0.7) * float, 0);
    ringMat.uniforms.opacity.value = appear;
    ringMat.uniforms.shine.value = shine;

    // --- Дүрс: логоны дотор (home) ↔ картын өмнө том (hero)
    const k = LOGO.d * ls;
    const fsHero = HERO.scale / ls;
    const fs = lerp(1, fsHero, heroScale);
    const hx = (HERO.x - LOGO.x) / k - fsHero * cHome.x;
    const hy = (HERO.y - LOGO.y) / k - fsHero * cHome.y;
    const hz = (HERO.z - lz) / k;
    figRoot.position.set(
      lerp(0, hx, hero),
      lerp(0, hy, hero) + hero * 0.025 * Math.sin(T * 2.2),
      lerp(0, hz, hero) + Math.sin(Math.PI * hero) * 0.4,
    );
    figRoot.scale.setScalar(fs);
    figRoot.rotation.set(0, spin + hero * 0.12 * Math.sin(T * 1.1), hero * 0.04 * Math.sin(T * 1.7));

    armPivot.rotation.z = theta;
    rarmPivot.rotation.z = 0.07 * Math.sin(T * 2.6 + 1) * (0.3 + 0.7 * hero) + env * 0.05;
    starPivot.rotation.z = 0.35 * Math.sin(T * 2);
    star.scale.setScalar(1 + 0.12 * Math.sin(T * 7) * (0.5 + 0.5 * hero) + env * 0.25);
    starGlow.scale.setScalar(0.22 * (1 + 0.25 * Math.sin(T * 5)) + env * 0.12 + hero * 0.06);
    starGlow.material.opacity = appear * Math.min(1, 0.25 + 0.55 * hero + 0.5 * env) * (0.85 + 0.15 * Math.sin(T * 9));

    lines.forEach((m, i) => {
      const amp = 0.01 + 0.012 * hero + 0.01 * env;
      m.position.x = m.userData.base.x + amp * Math.sin(T * (5 + 2 * hero) + i * 1.1);
      m.material.opacity = appear * (0.55 + 0.45 * (0.5 + 0.5 * Math.sin(T * 6 + i * 1.4)));
    });
    for (const m of figMeshes) if (!lines.includes(m)) m.material.opacity = appear;
    figGlow.material.opacity = 0.85 * hero * appear;

    // --- Картын элементүүд
    card.update(dt, phase, t, env, T, appear, st.soft);

    // --- Сүүдэр, гэрэлтэлт
    logoShadow.position.set(LOGO.x + 0.25 * lz, LOGO.y - 0.4 * lz, 0.001);
    logoShadow.scale.setScalar(LOGO.d * ls * 1.18);
    logoShadow.material.opacity = appear * Math.min(0.42, lz * 9);
    figShadow.position.set(HERO.x + 0.03, HERO.y - 0.06, 0.003);
    figShadow.scale.set(0.62, 0.55, 1);
    figShadow.material.opacity = 0.16 * hero;
    halo.position.set(LOGO.x, LOGO.y, Math.max(0.002, lz - 0.003));
    halo.scale.setScalar(LOGO.d * ls * (1.55 + 0.14 * env + 0.03 * Math.sin(T * 2)));
    halo.material.opacity = haloA * appear;
    if (shockP > 0 && shockP < 1) {
      shock.position.set(LOGO.x, LOGO.y, lz);
      shock.scale.setScalar(LOGO.d * ls * lerp(1.0, 2.0, easeOutCubic(shockP)));
      shock.material.opacity = 0.85 * (1 - shockP);
    } else {
      shock.material.opacity = 0;
    }

    // --- Бөөмс
    localToStage(starPivot, starPos);
    if (dt > 0) {
      if (st.hasPrev) {
        starVel.subVectors(starPos, st.prevStar).divideScalar(dt);
        if (starVel.length() > 1.2) starVel.setLength(1.2);
      }
      st.prevStar.copy(starPos);
      st.hasPrev = true;
    }

    if (dt > 0 && appear > 0) {
      if (phase === 'intro') {
        if (t >= 0.5 && once('intro-ring')) sparkleRing(20, ls, lz);
        if (t > 0.9 && t < 1.9) emit('trail', 22, dt, () => sparkAt(starPos, { size: [0.02, 0.04] }));
        if (t > 1.8 && t < 5.0) {
          const dth = Math.abs(theta - st.prevTheta) / dt;
          const norm = Math.min(1.5, dth / (0.3 * WAVE_W));
          emit('wand', 16 + 85 * norm, dt, () => wandSnow());
          emit('wandSpark', 10, dt, () => sparkAt(starPos));
        }
        if (t > 5.0 && t < 5.3) emit('wand', 60, dt, () => wandSnow(1.4));
        if (t >= 5.3 && once('flourish')) {
          burst(starPos, 110, 0.45, 1.25);
          for (let i = 0; i < 40; i++) sparkAt(starPos, { speed: rand(0.2, 0.6), life: [0.6, 1.2] });
        }
      } else if (phase === 'voice') {
        if (t < 1.3) emit('trail', 26, dt, () => sparkAt(starPos, { size: [0.02, 0.04] }));
        if (t >= 1.3 && once('land')) sparkleRing(28, ls, lz);
        if (t >= 0.4 && once('seed')) for (let i = 0; i < 16; i++) ambientSnow(-0.9, 1.1);
        if (t > 0.4) emit('amb', 6, dt, () => ambientSnow());
        if (t > 1.5) emit('cardSpark', 2, dt, cardSparkle);
        if (t > st.voiceDur - 1.1 && once('closing')) {
          sparkleRing(36, ls, lz);
          burst(new THREE.Vector3(LOGO.x, LOGO.y, lz), 40, 0.25, 0.6);
        }
      } else if (phase === 'done') {
        emit('amb', 2.5, dt, () => ambientSnow());
        emit('cardSpark', 1.2, dt, cardSparkle);
      }
      if (flickKey && once(flickKey)) {
        for (let i = 0; i < (phase === 'voice' ? 16 : 10); i++) wandSnow(0.7);
        for (let i = 0; i < 6; i++) sparkAt(starPos);
      }
    }
    st.prevTheta = theta;

    renderer.getDrawingBufferSize(bufSize);
    ps.material.uniforms.uPxScale.value = bufSize.y * 0.5;
    ps.update(dt);
  }

  function reset() {
    card.reset();
    ps.clear();
    st.fired.clear();
    st.acc = {};
    st.hasPrev = false;
    st.prevTheta = 0;
    st.soft = false;
    update(0, 'idle', 0, 0);
  }

  // «Дахин үзэх»: бүгдийг гэнэт арилгахгүй — хуучин цас 0.6с-д бүдгэрч, лого/дүрс байгаа газраасаа шилжинэ
  function restart() {
    Object.assign(st.from, st.cur);
    card.reset();
    ps.fadeOut(0.6);
    st.fired.clear();
    st.acc = {};
    st.prevTheta = st.cur.theta;
    st.soft = true;
    update(0, 'intro', 0, 0);
  }

  reset();
  return {
    update,
    reset,
    restart,
    setVoiceDuration(d) { st.voiceDur = d; },
    get particleCount() { return ps.liveCount; },
  };
}
