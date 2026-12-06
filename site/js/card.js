// Урилгын картын бусад элементүүдийг амилуулах давхаргууд.
//
// Хэвлэсэн картын яг дээр бичвэргүй арын зураг (card-bg.jpg) тавиад, бичвэр болон чимэглэлийг
// тусдаа sprite болгон байрлуулна. Тайван үедээ хэвлэмэлтэй ижил харагдана; хөдлөхөд доорх хэвлэмэл ил гарахгүй.
// Бүх координат anchor нэгжээр (картын өргөн = 1, төв = 0, y дээш). Өгөгдөл: tools/prepare_card_layers.py
import * as THREE from 'three';

const TAU = Math.PI * 2;
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const easeInOut = (x) => { x = clamp01(x); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
const bump = (u) => (u > 0 && u < 1 ? Math.sin(Math.PI * u) : 0); // 0→1→0
const rand = (a, b) => a + Math.random() * (b - a);

const VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

// Алтлаг пикселд гэрэл гүйх (uShine), гэрэлтэх (uGlow), зүүнээс баруун тийш ил гарах (uReveal), ирмэг зөөлрөх (uEdge)
const FRAG = /* glsl */ `
uniform sampler2D map;
uniform float opacity;
uniform float uShine;
uniform float uGlow;
uniform float uReveal;
uniform float uEdge;
uniform vec2 uOffset;
uniform vec2 uSize;
varying vec2 vUv;
void main() {
  vec4 c = texture2D(map, vUv);
  vec2 p = uOffset + (vUv - 0.5) * uSize;
  float gold = smoothstep(0.10, 0.30, c.r - c.b) * smoothstep(0.42, 0.80, c.r);
  float d = p.y + p.x * 0.45;
  float band = smoothstep(0.15, 0.0, abs(d - uShine));
  vec3 col = c.rgb + gold * band * vec3(1.0, 0.86, 0.5) * 0.8;
  col += (0.35 + 0.65 * gold) * uGlow * vec3(1.0, 0.82, 0.4) * 0.3;
  float a = c.a * opacity;
  if (uReveal < 1.5) {
    float e = vUv.x - uReveal;
    a *= 1.0 - smoothstep(-0.025, 0.0, e);
    col += vec3(1.0, 0.92, 0.65) * smoothstep(0.07, 0.0, abs(e)) * 0.9;
  }
  if (uEdge > 0.0) {
    vec2 q = min(vUv, 1.0 - vUv) / vec2(uEdge, uEdge / 2.1);
    a *= smoothstep(0.0, 1.0, min(q.x, q.y));
  }
  gl_FragColor = vec4(min(col, vec3(1.0)), a);
}`;

/**
 * @param {THREE.Group} stage  anchor-ийн дотор талын үндсэн бүлэг
 * @param {object} fx          { spark(x, y, z, opts) } — гялбаа үүсгэх функц (particles)
 */
export async function createCardLayers(stage, renderer, fx) {
  const data = await (await fetch('assets/card.json')).json();
  const loader = new THREE.TextureLoader();
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const names = Object.keys(data.sprites);
  const [bgTex, ...spriteTex] = await Promise.all([
    loader.loadAsync('assets/' + data.bg),
    ...names.map((n) => loader.loadAsync('assets/' + data.sprites[n].file)),
  ]);
  const shine = { value: -9 }; // бүх давхарга нэг гэрлийн зурвасыг хуваалцана

  const makeMat = (tex, offset, size, edge = 0) => {
    tex.colorSpace = THREE.NoColorSpace; // шейдер sRGB утгыг шууд гаргана
    tex.anisotropy = maxAniso;
    return new THREE.ShaderMaterial({
      uniforms: {
        map: { value: tex }, opacity: { value: 0 }, uShine: shine, uGlow: { value: 0 },
        uReveal: { value: 2 }, uEdge: { value: edge },
        uOffset: { value: new THREE.Vector2(...offset) }, uSize: { value: new THREE.Vector2(...size) },
      },
      vertexShader: VERT, fragmentShader: FRAG,
      transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
    });
  };

  const root = new THREE.Group();
  stage.add(root);

  const bg = new THREE.Mesh(new THREE.PlaneGeometry(1, data.aspect), makeMat(bgTex, [0, 0], [1, data.aspect], 0.012));
  bg.renderOrder = -3;
  root.add(bg);

  // Sprite бүрийг эргэлтийн цэг дээрх бүлэгт байрлуулна
  const S = {};
  const mats = [bg.material];
  names.forEach((name, i) => {
    const e = data.sprites[name];
    const mat = makeMat(spriteTex[i], e.center, e.size);
    mats.push(mat);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(e.size[0], e.size[1]), mat);
    mesh.renderOrder = e.group === 'art' ? -2 : name.startsWith('badgeflake') ? -0.5 : -1;
    const pivot = e.pivot || e.center;
    const g = new THREE.Group();
    g.position.set(pivot[0], pivot[1], 0.001);
    mesh.position.set(e.center[0] - pivot[0], e.center[1] - pivot[1], 0);
    g.add(mesh);
    S[name] = { g, mesh, mat, e, base: g.position.clone() };
  });
  // 2027-ийн цасан ширхгүүд тэмдэгтэйгээ хамт эргэлдэнэ
  for (const n of ['badgeflakeL', 'badgeflakeR']) {
    const f = S[n];
    f.g.position.sub(S.badge.base).setZ(0.0005);
    f.base = f.g.position.clone();
    S.badge.g.add(f.g);
  }
  for (const [n, s] of Object.entries(S)) if (!n.startsWith('badgeflake')) root.add(s.g);

  const twinkles = data.twinkles;
  const acc = {};
  const emit = (key, rate, dt, fn) => {
    acc[key] = (acc[key] || 0) + rate * dt;
    while (acc[key] >= 1) { acc[key] -= 1; fn(); }
  };

  // Дуу хоолой эхлэхэд дээрээс доош "сэрэх" давалгаа (секунд)
  const CASCADE = {
    header: 1.6, shildeg: 1.9, hundred: 2.1, subtitle: 2.4, badge: 2.7, urilga: 3.0,
    para1: 3.3, para2: 3.45, para3: 3.6, para4: 3.75,
    icoCal: 4.1, date: 4.1, icoClock: 4.3, time: 4.3, icoPin: 4.5, place: 4.5, hall: 4.6,
  };
  const ICON_OF = { icoCal: 'date', icoClock: 'time', icoPin: 'place' };

  function resetPose(s) {
    s.g.position.copy(s.base);
    s.g.rotation.set(0, 0, 0);
    s.g.scale.setScalar(1);
    s.mat.uniforms.uGlow.value = 0;
  }

  function sweep(t, start, dur) {
    const u = (t - start) / dur;
    return u > 0 && u < 1 ? 1.45 - 2.9 * easeInOut(u) : null;
  }

  // soft = «Дахин үзэх»: «Урилга» гэнэт алга болохгүй, гэрэлтэх үзгээр баруунаас зүүн тийш арчигдаад дахин бичигдэнэ
  function update(dt, phase, t, env, T, appear, soft = false) {
    for (const m of mats) m.uniforms.opacity.value = appear;
    for (const s of Object.values(S)) resetPose(s);
    if (appear <= 0) { shine.value = -9; return; }

    // ---------------------------------------------- тасралтгүй, зөөлөн хөдөлгөөн
    S.bauble.g.rotation.z = 0.06 * Math.sin(T * 1.6);
    S.flakeA.g.rotation.set(0, 0.9 * Math.sin(T * 0.7), 0.05 * Math.sin(T * 1.3 + 1));
    S.flakeB.g.rotation.set(0, 0.9 * Math.sin(T * 0.6 + 2), 0.04 * Math.sin(T * 1.5));
    const lb = Math.sin(T * 1.2);
    S.laurelL.g.rotation.z = 0.035 * lb;
    S.laurelR.g.rotation.z = -0.035 * lb;
    S.laurelL.g.scale.setScalar(1 + 0.02 * lb);
    S.laurelR.g.scale.setScalar(1 + 0.02 * lb);
    S.badgeflakeL.g.rotation.z = T * 0.8;
    S.badgeflakeR.g.rotation.z = -T * 0.8;
    S.bauble2.g.rotation.z = 0.03 * Math.sin(T * 1.1);

    // ---------------------------------------------- шатны үйл явдал
    let sh = null;
    const urilga = S.urilga;
    if (phase === 'intro') {
      // «Урилга» гараар бичиж буй мэт ил гарна (1.2–3.6с), үзгийн үзүүрээс гялбаа цацарна
      const r = easeInOut((t - 1.2) / 2.4);
      urilga.mat.uniforms.uReveal.value = soft && t < 0.7 ? 1 - easeInOut(t / 0.7) : t < 3.7 ? r : 2;
      if (t > 1.2 && t < 3.6 && dt > 0) {
        const e = urilga.e;
        emit('pen', 45, dt, () => fx.spark(e.center[0] - e.size[0] / 2 + r * e.size[0],
          e.center[1] + rand(-0.3, 0.3) * e.size[1], 0.02, { size: [0.02, 0.045] }));
      }
      sh = sweep(t, 5.3, 1.3); // цасан ширхгийн тэсрэлттэй зэрэг алтан гэрэл картаар гүйнэ
    } else if (phase === 'voice' || phase === 'done') {
      urilga.mat.uniforms.uReveal.value = 2;
      if (phase === 'voice') {
        for (const [name, start] of Object.entries(CASCADE)) {
          const s = S[name];
          const u = (t - start) / 0.9;
          const b = bump(u);
          if (!b) continue;
          if (ICON_OF[name]) { // дүрс тэмдэгт үсэрнэ
            s.g.position.y += 0.03 * b;
            s.g.scale.set(1 - 0.08 * b, 1 + 0.12 * b, 1);
          } else {
            s.g.position.z += 0.035 * b;
            s.g.scale.setScalar(1 + 0.07 * b);
          }
          s.mat.uniforms.uGlow.value = b;
          if (name === 'hundred') s.g.rotation.y = TAU * easeInOut(u);
          if (name === 'badge') s.g.rotation.x = TAU * easeInOut(u);
        }
        urilga.mat.uniforms.uGlow.value = Math.max(urilga.mat.uniforms.uGlow.value, 0.4 * env);
        // давтагдах зүйлс
        sh = sweep(t, 1.4, 1.4) ?? (t > 7 ? sweep((t - 7) % 7, 0, 1.6) : null);
        hop(S.hundred, (t - 9) % 8, 0.025);
        if (t > 11) for (const [i, n] of ['icoCal', 'icoClock', 'icoPin'].entries()) hop(S[n], (t - 11 - i * 0.2) % 9, 0.025, true);
      } else {
        sh = sweep(t % 8, 0.5, 1.6);
        hop(S.hundred, (t - 3) % 10, 0.02);
        for (const [i, n] of ['icoCal', 'icoClock', 'icoPin'].entries()) hop(S[n], (t - 5 - i * 0.2) % 10, 0.02, true);
      }
    }
    shine.value = sh ?? -9;

    // ---------------------------------------------- хөх хэсгүүдэд од гялалзана
    if (dt > 0) {
      emit('twinkle', phase === 'idle' ? 0 : 5, dt, () => {
        const p = twinkles[(Math.random() * twinkles.length) | 0];
        fx.spark(p[0], p[1], 0.006, { size: [0.022, 0.045], life: [0.6, 1.2], speed: 0 });
      });
      // бэлгийн боодол болон доод бөмбөлгөөс үе үе гялбаа
      emit('gift', 1.2, dt, () => fx.spark(rand(-0.46, -0.3), rand(-0.79, -0.72), 0.01, { size: [0.025, 0.045], speed: 0.03 }));
    }
  }

  function hop(s, u, h, squash = false) {
    const b = bump(u / 0.6);
    if (!b) return;
    s.g.position.y += h * b;
    if (squash) s.g.scale.set(1 - 0.06 * b, 1 + 0.1 * b, 1);
    s.mat.uniforms.uGlow.value = Math.max(s.mat.uniforms.uGlow.value, 0.6 * b);
  }

  function reset() {
    for (const k of Object.keys(acc)) delete acc[k];
    for (const s of Object.values(S)) resetPose(s);
    shine.value = -9;
  }

  return { update, reset };
}
