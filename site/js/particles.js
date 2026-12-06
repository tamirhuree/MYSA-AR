// Цасан ширхэг ба гялбааны бөөмийн систем (THREE.Points + өөрийн шейдер).
// Бүх координат anchor-ийн нэгжээр: картын өргөн = 1, төв = (0,0), y дээш.
import * as THREE from 'three';

const VERT = /* glsl */ `
attribute vec3 aColor;
attribute float aAlpha;
attribute float aSize;
attribute float aRot;
attribute float aKind;
uniform float uPxScale;
varying vec3 vColor;
varying float vAlpha;
varying float vRot;
varying float vKind;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float worldScale = length(modelViewMatrix[0].xyz);
  gl_PointSize = aSize * worldScale * uPxScale * projectionMatrix[1][1] / max(-mv.z, 1e-4);
  vColor = aColor;
  vAlpha = aAlpha;
  vRot = aRot;
  vKind = aKind;
}`;

const FRAG = /* glsl */ `
uniform sampler2D map;
uniform vec3 uOutline;
uniform vec3 uGlow;
varying vec3 vColor;
varying float vAlpha;
varying float vRot;
varying float vKind;
void main() {
  if (vAlpha <= 0.003) discard;
  vec2 p = gl_PointCoord - 0.5;
  float c = cos(vRot), s = sin(vRot);
  p = vec2(c * p.x - s * p.y, s * p.x + c * p.y) + 0.5;
  if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0) discard;
  vec2 uv = vec2((p.x + vKind) * 0.5, 1.0 - p.y);
  vec4 t = texture2D(map, uv);
  vec3 rim = mix(uOutline, uGlow, vKind);
  vec3 col = mix(rim, vColor, t.g);
  float a = max(t.r, t.g) * vAlpha;
  if (a < 0.01) discard;
  gl_FragColor = vec4(col, a);
}`;

export const KIND_SNOW = 0;
export const KIND_SPARK = 1;

export class ParticleSystem {
  constructor(max, atlas) {
    this.max = max;
    const f = (n) => new Float32Array(n);
    this.pos = f(max * 3);
    this.col = f(max * 3);
    this.alpha = f(max);
    this.size = f(max);
    this.rot = f(max);
    this.kind = f(max);
    this.vel = f(max * 3);
    this.age = f(max);
    this.life = f(max);
    this.spin = f(max);
    this.base = f(max);
    this.baseAlpha = f(max);
    this.drag = f(max);
    this.grav = f(max);
    this.swayA = f(max);
    this.swayF = f(max);
    this.phase = f(max);
    this.alive = new Uint8Array(max);
    this.fading = new Uint8Array(max);
    this.fadeLeft = 0;
    this.fadeDur = 0;
    this.cursor = 0;

    const g = new THREE.BufferGeometry();
    const attr = (arr, n) => {
      const a = new THREE.BufferAttribute(arr, n);
      a.setUsage(THREE.DynamicDrawUsage);
      return a;
    };
    g.setAttribute('position', attr(this.pos, 3));
    g.setAttribute('aColor', attr(this.col, 3));
    g.setAttribute('aAlpha', attr(this.alpha, 1));
    g.setAttribute('aSize', attr(this.size, 1));
    g.setAttribute('aRot', attr(this.rot, 1));
    g.setAttribute('aKind', attr(this.kind, 1));
    this.geometry = g;

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        map: { value: atlas },
        uPxScale: { value: 400 },
        uOutline: { value: new THREE.Vector3(0.62, 0.43, 0.1) },
        uGlow: { value: new THREE.Vector3(1.0, 0.8, 0.34) },
      },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: false,
    });
    this.points = new THREE.Points(g, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 20;
  }

  get liveCount() {
    let n = 0;
    for (let i = 0; i < this.max; i++) n += this.alive[i];
    return n;
  }

  spawn(o) {
    let i = -1;
    for (let k = 0; k < this.max; k++) {
      const j = (this.cursor + k) % this.max;
      if (!this.alive[j]) { i = j; break; }
    }
    if (i < 0) i = this.cursor; // дүүрсэн бол хамгийн хуучныг дарна
    this.cursor = (i + 1) % this.max;

    const i3 = i * 3;
    this.pos[i3] = o.x; this.pos[i3 + 1] = o.y; this.pos[i3 + 2] = o.z;
    this.vel[i3] = o.vx || 0; this.vel[i3 + 1] = o.vy || 0; this.vel[i3 + 2] = o.vz || 0;
    const c = o.color || [1, 1, 1];
    this.col[i3] = c[0]; this.col[i3 + 1] = c[1]; this.col[i3 + 2] = c[2];
    this.age[i] = 0;
    this.life[i] = o.life || 2;
    this.base[i] = o.size || 0.03;
    this.baseAlpha[i] = o.alpha ?? 1;
    this.rot[i] = o.rot ?? Math.random() * Math.PI * 2;
    this.spin[i] = o.spin || 0;
    this.drag[i] = o.drag || 0;
    this.grav[i] = o.grav || 0;
    this.swayA[i] = o.swayA || 0;
    this.swayF[i] = o.swayF || 1;
    this.phase[i] = Math.random() * Math.PI * 2;
    this.kind[i] = o.kind || 0;
    this.alive[i] = 1;
    this.fading[i] = 0;
    this.size[i] = 0;
    this.alpha[i] = 0;
  }

  // Одоо байгаа бүх бөөмийг dur секундэд зөөлөн бүдгэрүүлж устгана (шинээр үүсэх бөөмст нөлөөлөхгүй)
  fadeOut(dur) {
    for (let i = 0; i < this.max; i++) this.fading[i] = this.alive[i];
    this.fadeLeft = this.fadeDur = dur;
  }

  update(dt) {
    if (dt <= 0) return;
    const { pos, vel } = this;
    if (this.fadeLeft > 0) this.fadeLeft = Math.max(0, this.fadeLeft - dt);
    const fadeK = this.fadeDur > 0 ? this.fadeLeft / this.fadeDur : 1;
    for (let i = 0; i < this.max; i++) {
      if (!this.alive[i]) continue;
      const age = (this.age[i] += dt);
      const life = this.life[i];
      if (age >= life || (this.fading[i] && fadeK <= 0)) {
        this.alive[i] = 0;
        this.alpha[i] = 0;
        this.size[i] = 0;
        continue;
      }
      const i3 = i * 3;
      const damp = Math.exp(-this.drag[i] * dt);
      vel[i3] *= damp;
      vel[i3 + 1] = vel[i3 + 1] * damp - this.grav[i] * dt;
      vel[i3 + 2] *= damp;
      const sway = this.swayA[i] * Math.cos(this.phase[i] + age * this.swayF[i]);
      pos[i3] += (vel[i3] + sway) * dt;
      pos[i3 + 1] += vel[i3 + 1] * dt;
      pos[i3 + 2] += vel[i3 + 2] * dt;
      this.rot[i] += this.spin[i] * dt;

      const k = age / life;
      const y = pos[i3 + 1];
      const bottom = Math.min(1, Math.max(0, (y + 1.25) / 0.3)); // картын доод ирмэгээс доош бүдгэрнэ
      if (this.kind[i] === 1) {
        const tw = Math.sin(Math.PI * k);
        const flicker = 0.75 + 0.25 * Math.sin(age * 23 + this.phase[i]);
        this.alpha[i] = this.baseAlpha[i] * tw * flicker * bottom;
        this.size[i] = this.base[i] * (0.45 + 0.55 * tw);
      } else {
        const fadeIn = Math.min(1, age / 0.15);
        const fadeOut = k > 0.7 ? 1 - (k - 0.7) / 0.3 : 1;
        this.alpha[i] = this.baseAlpha[i] * fadeIn * fadeOut * bottom;
        this.size[i] = this.base[i] * (0.6 + 0.4 * fadeIn);
      }
      if (this.fading[i]) this.alpha[i] *= fadeK;
    }
    const a = this.geometry.attributes;
    a.position.needsUpdate = true;
    a.aColor.needsUpdate = true;
    a.aAlpha.needsUpdate = true;
    a.aSize.needsUpdate = true;
    a.aRot.needsUpdate = true;
    a.aKind.needsUpdate = true;
  }

  clear() {
    this.alive.fill(0);
    this.fading.fill(0);
    this.fadeLeft = 0;
    this.alpha.fill(0);
    this.size.fill(0);
    const a = this.geometry.attributes;
    a.aAlpha.needsUpdate = true;
    a.aSize.needsUpdate = true;
  }
}
