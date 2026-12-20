import * as THREE from 'three';
import { canvasTexture, radialTexture, clamp, damp, RNG } from './util.js';
import { Particles } from './effects.js';
import { CONFIG } from './config.js';
import { makeBush, CELL } from './vegetation.js';

const HW = CONFIG.HW;
const rnd = (a, b) => a + Math.random() * (b - a);
const _q = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _e = new THREE.Euler();

/** Wetter- und Umgebungseffekte: Regen, Aufprall-Kringel, Blitze, Schnee, Böen, Nebel, Blätter, Glühwürmchen … */
export class WeatherFX {
  constructor(world) {
    this.w = world;
    this.scene = world.scene;
    this.hi = world.qname === 'high';
    this.lo = world.qname === 'low';
    this.W = world.W;
    this.t = 0;
    this.events = [];
    const a = new RNG(world.seed * 11 + 3).range(0, Math.PI * 2);
    this.windDir = new THREE.Vector2(Math.cos(a), Math.sin(a));
    this.wind = new THREE.Vector2();
    this.windOff = new THREE.Vector2();
    this.gust = 0; this.gustTarget = 0; this.gustT = rnd(3, 6);
    this.flash = 0;
    this.baseFog = world.scene.fog ? world.scene.fog.density : 0;
    this.baseHemi = world.hemi.intensity;
    if (world.rain) { this.buildRain(); this.buildSplashes(); }
    if (world.snow) this.buildSnow();
    if (this.W.mist || world.storm || world.blizzard) this.buildMist();
    if (world.storm) this.initLightning();
    this.buildAmbient();
  }

  // ------------------------------------------------------------ Regen
  buildRain() {
    const n = Math.round((this.hi ? 7000 : this.lo ? 2200 : 4200) * this.W.rain);
    const W = 70, H = 36;
    const pos = new Float32Array(n * 6), end = new Float32Array(n * 2), r = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const x = Math.random() * W, y = Math.random() * H, z = Math.random() * W, q = Math.random();
      pos.set([x, y, z, x, y, z], i * 6);
      end[i * 2] = 0; end[i * 2 + 1] = 1;
      r[i * 2] = q; r[i * 2 + 1] = q;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
    g.setAttribute('aRnd', new THREE.BufferAttribute(r, 1));
    this.rainU = {
      uTime: { value: 0 }, uCenter: { value: new THREE.Vector3() }, uWind: { value: new THREE.Vector2() },
      uLen: { value: this.w.storm ? 1.25 : 0.85 },
      uColor: { value: new THREE.Color(this.w.night ? 0x7d8ca3 : 0xc9d6e6) }, uOpacity: { value: this.w.night ? 0.42 : 0.55 },
    };
    const m = new THREE.ShaderMaterial({
      uniforms: this.rainU, transparent: true, depthWrite: false,
      vertexShader: `
        attribute float aEnd; attribute float aRnd;
        uniform float uTime; uniform vec3 uCenter; uniform vec2 uWind; uniform float uLen;
        varying float vA;
        void main() {
          vec3 p = position;
          float sp = 30.0 * (0.8 + aRnd * 0.45);
          float y = mod(p.y - uTime * sp, ${H.toFixed(1)});
          vec3 w;
          w.x = uCenter.x + mod(p.x - uCenter.x + uWind.x * uTime, ${W.toFixed(1)}) - ${(W / 2).toFixed(1)};
          w.z = uCenter.z + mod(p.z - uCenter.z + uWind.y * uTime, ${W.toFixed(1)}) - ${(W / 2).toFixed(1)};
          w.y = uCenter.y + y - 7.0;
          vec3 vel = normalize(vec3(uWind.x, -sp, uWind.y));
          w -= vel * aEnd * uLen * (0.6 + aRnd * 0.9);
          vec4 mv = viewMatrix * vec4(w, 1.0);
          float d = -mv.z;
          vA = (0.35 + 0.65 * (1.0 - aEnd)) * smoothstep(1.5, 6.0, d) * (1.0 - smoothstep(34.0, 58.0, d));
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: 'uniform vec3 uColor; uniform float uOpacity; varying float vA; void main(){ gl_FragColor = vec4(uColor, vA * uOpacity); }',
    });
    this.rain = new THREE.LineSegments(g, m);
    this.rain.frustumCulled = false;
    this.rain.renderOrder = 8;
    this.scene.add(this.rain);
  }

  buildSplashes() {
    const n = Math.round((this.hi ? 650 : this.lo ? 170 : 380) * Math.min(1.4, this.W.rain));
    const geo = new THREE.PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);
    const phase = new Float32Array(n);
    for (let i = 0; i < n; i++) phase[i] = Math.random();
    geo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phase, 1));
    const tex = canvasTexture(128, 128, (ctx, w, h) => {
      ctx.strokeStyle = 'rgba(255,255,255,0.95)';
      ctx.lineWidth = 7;
      ctx.filter = 'blur(1.5px)';
      ctx.beginPath(); ctx.arc(w / 2, h / 2, w * 0.36, 0, Math.PI * 2); ctx.stroke();
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(w / 2, h / 2, w * 0.2, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      for (let k = 0; k < 7; k++) {
        const a = (k / 7) * Math.PI * 2;
        ctx.beginPath(); ctx.arc(w / 2 + Math.cos(a) * w * 0.44, h / 2 + Math.sin(a) * w * 0.44, 3.5, 0, Math.PI * 2); ctx.fill();
      }
    }, { clamp: true });
    this.splashU = { uTime: { value: 0 }, uRate: { value: 1.7 } };
    const mat = new THREE.MeshBasicMaterial({
      map: tex, color: 0xdbe7f5, transparent: true, depthWrite: false, opacity: this.w.night ? 0.32 : 0.5,
      polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5,
    });
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, this.splashU);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aPhase;\nuniform float uTime;\nuniform float uRate;\nvarying float vT;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nfloat t = fract(uTime * uRate + aPhase);\ntransformed.xz *= mix(0.12, 1.0, sqrt(t));\nvT = t;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vT;')
        .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.a *= (1.0 - vT) * smoothstep(0.0, 0.06, vT);');
    };
    mat.customProgramCacheKey = () => 'splash';
    this.splash = new THREE.InstancedMesh(geo, mat, n);
    this.splash.frustumCulled = false;
    this.splash.renderOrder = 3;
    this.splashPhase = phase;
    this.splashCycle = new Int32Array(n).fill(-99);
    this.splashSize = new Float32Array(n);
    for (let i = 0; i < n; i++) this.splashSize[i] = rnd(0.3, 0.7);
    this.scene.add(this.splash);
  }

  updateSplashes(focusS) {
    const tr = this.w.track, n = this.splashPhase.length, rate = this.splashU.uRate.value;
    let dirty = false;
    const P = this._pt || (this._pt = {});
    for (let i = 0; i < n; i++) {
      const c = Math.floor(this.t * rate + this.splashPhase[i]);
      if (c === this.splashCycle[i]) continue;
      this.splashCycle[i] = c;
      tr.pointAt(focusS + rnd(-22, 48), P);
      const lat = rnd(-HW + 0.3, HW - 0.3);
      const sz = this.splashSize[i];
      _p.set(P.x + P.nx * lat, P.y + 0.05, P.z + P.nz * lat);
      _s.set(sz, 1, sz);
      _q.identity();
      _m.compose(_p, _q, _s);
      this.splash.setMatrixAt(i, _m);
      dirty = true;
    }
    if (dirty) this.splash.instanceMatrix.needsUpdate = true;
  }

  // ------------------------------------------------------------ Schnee
  buildSnow() {
    const n = Math.round((this.hi ? 6500 : this.lo ? 2000 : 3800) * this.W.snow);
    const W = 80, H = 40;
    const pos = new Float32Array(n * 3), r = new Float32Array(n);
    for (let i = 0; i < n; i++) { pos.set([Math.random() * W, Math.random() * H, Math.random() * W], i * 3); r[i] = Math.random(); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aRnd', new THREE.BufferAttribute(r, 1));
    const flake = canvasTexture(64, 64, (ctx, w, h) => {
      const gr = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.85)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = gr; ctx.fillRect(0, 0, w, h);
    }, { clamp: true });
    this.snowU = {
      uTime: { value: 0 }, uCenter: { value: new THREE.Vector3() }, uWindOff: { value: new THREE.Vector2() },
      uFall: { value: this.w.blizzard ? 5.5 : 2.4 }, uMap: { value: flake }, uPixel: { value: 1 },
      uColor: { value: new THREE.Color(this.w.night ? 0xb8c4dc : 0xffffff) },
    };
    const m = new THREE.ShaderMaterial({
      uniforms: this.snowU, transparent: true, depthWrite: false,
      vertexShader: `
        attribute float aRnd; uniform float uTime; uniform vec3 uCenter; uniform vec2 uWindOff; uniform float uFall; uniform float uPixel;
        varying float vA;
        void main() {
          vec3 p = position;
          float y = mod(p.y - uTime * uFall * (0.7 + aRnd * 0.6), ${H.toFixed(1)});
          vec3 w;
          w.x = uCenter.x + mod(p.x - uCenter.x + uWindOff.x * (0.8 + aRnd * 0.4) + sin(uTime * (0.6 + aRnd) + aRnd * 30.0) * 1.1, ${W.toFixed(1)}) - ${(W / 2).toFixed(1)};
          w.z = uCenter.z + mod(p.z - uCenter.z + uWindOff.y * (0.8 + aRnd * 0.4) + cos(uTime * 0.7 + aRnd * 21.0) * 1.1, ${W.toFixed(1)}) - ${(W / 2).toFixed(1)};
          w.y = uCenter.y + y - 8.0;
          vec4 mv = viewMatrix * vec4(w, 1.0);
          float d = -mv.z;
          gl_PointSize = clamp((1.0 + aRnd * 1.9) * uPixel * 62.0 / d, 1.2, 16.0);
          vA = smoothstep(1.5, 5.0, d) * (1.0 - smoothstep(40.0, 72.0, d));
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: 'uniform sampler2D uMap; uniform vec3 uColor; varying float vA; void main(){ vec4 t = texture2D(uMap, gl_PointCoord); gl_FragColor = vec4(uColor, t.a * vA * 0.95); }',
    });
    this.snow = new THREE.Points(g, m);
    this.snow.frustumCulled = false;
    this.snow.renderOrder = 8;
    this.scene.add(this.snow);
  }

  // ------------------------------------------------------------ Nebelschwaden
  buildMist() {
    const n = this.hi ? 46 : this.lo ? 16 : 30;
    const tex = canvasTexture(256, 256, (ctx, w, h) => {
      for (let k = 0; k < 26; k++) {
        const x = w / 2 + (Math.random() - 0.5) * w * 0.45, y = h / 2 + (Math.random() - 0.5) * h * 0.3;
        const r = w * (0.12 + Math.random() * 0.22);
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, 'rgba(255,255,255,0.22)'); g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      }
    }, { clamp: true });
    const col = this.w.fogColor ? this.w.fogColor.clone().lerp(new THREE.Color(0xffffff), 0.25) : new THREE.Color(0xdde3ea);
    const mat = new THREE.MeshBasicMaterial({ map: tex, color: col, transparent: true, depthWrite: false, opacity: this.W.mist ? 0.9 : 0.5 });
    this.mist = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), mat, n);
    this.mist.frustumCulled = false;
    this.mist.renderOrder = 7;
    this.mistItems = [];
    for (let i = 0; i < n; i++) this.mistItems.push({ x: 0, z: 0, size: rnd(16, 34), lift: rnd(0.8, 3.5), init: false });
    this.scene.add(this.mist);
  }

  updateMist(dt, focus, camera) {
    const W = this.w;
    camera.getWorldQuaternion(_q);
    this.mistItems.forEach((m, i) => {
      const dx = m.x - focus.x, dz = m.z - focus.z;
      if (!m.init || dx * dx + dz * dz > 60 * 60) {
        const a = Math.random() * Math.PI * 2, r = m.init ? rnd(38, 56) : rnd(4, 52);
        m.x = focus.x + Math.cos(a) * r; m.z = focus.z + Math.sin(a) * r;
        m.init = true;
      }
      m.x += this.wind.x * 0.35 * dt; m.z += this.wind.y * 0.35 * dt;
      const y = W.heightAt(m.x, m.z) + m.lift + m.size * 0.12;
      _p.set(m.x, y, m.z);
      _s.set(m.size, m.size * 0.55, 1);
      _m.compose(_p, _q, _s);
      this.mist.setMatrixAt(i, _m);
    });
    this.mist.instanceMatrix.needsUpdate = true;
  }

  // ------------------------------------------------------------ Gewitter
  initLightning() {
    this.nextBolt = rnd(3, 6);
    this.flashSeq = null;
    this.flashLight = new THREE.AmbientLight(0xd4e0ff, 0);
    this.scene.add(this.flashLight);
    this.boltMat = new THREE.LineBasicMaterial({ color: 0xe8f0ff, transparent: true, opacity: 1, toneMapped: false, fog: false });
  }

  strike(focus, camera) {
    const fwd = new THREE.Vector3();
    camera.getWorldDirection(fwd);
    fwd.y = 0; if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, 1); fwd.normalize();
    const dist = rnd(130, 320), side = rnd(-200, 200);
    const x0 = focus.x + fwd.x * dist - fwd.z * side, z0 = focus.z + fwd.z * dist + fwd.x * side;
    const gy = this.w.heightAt(x0, z0);
    const pts = [];
    const seg = (a, b, disp, depth) => {
      if (depth === 0) { pts.push(a, b); return; }
      const m = a.clone().lerp(b, 0.5);
      m.x += rnd(-disp, disp); m.z += rnd(-disp, disp); m.y += rnd(-disp, disp) * 0.3;
      seg(a, m, disp / 2, depth - 1); seg(m, b, disp / 2, depth - 1);
      if (depth >= 4 && Math.random() < 0.35) {
        const bEnd = m.clone().add(new THREE.Vector3(rnd(-60, 60), -rnd(40, 110), rnd(-60, 60)));
        seg(m, bEnd, disp / 2.5, depth - 2);
      }
    };
    seg(new THREE.Vector3(x0 + rnd(-30, 30), 300, z0 + rnd(-30, 30)), new THREE.Vector3(x0, gy, z0), 46, 7);
    const arr = new Float32Array(pts.length * 3);
    pts.forEach((p, i) => arr.set([p.x, p.y, p.z], i * 3));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    if (this.bolt) { this.scene.remove(this.bolt); this.bolt.geometry.dispose(); }
    this.bolt = new THREE.LineSegments(g, this.boltMat);
    this.bolt.frustumCulled = false;
    this.bolt.renderOrder = 9;
    this.scene.add(this.bolt);
    this.flashSeq = [[0, 1], [0.07, 0.25], [0.13, 0.95], [0.22, 0.12], [0.3, 0.7], [0.55, 0]];
    this.flashT = 0;
    this.events.push({ type: 'lightning', delay: clamp(dist / 170, 0.5, 2.4), power: clamp(1.4 - dist / 400, 0.4, 1.1) });
  }

  updateLightning(dt, focus, camera) {
    this.nextBolt -= dt;
    if (this.nextBolt <= 0 && focus && camera) { this.strike(focus, camera); this.nextBolt = rnd(6, 15); }
    let f = 0;
    if (this.flashSeq) {
      this.flashT += dt;
      const S = this.flashSeq;
      for (let i = 0; i < S.length - 1; i++) {
        if (this.flashT >= S[i][0] && this.flashT < S[i + 1][0]) { f = S[i][1]; break; }
      }
      if (this.flashT > S[S.length - 1][0]) {
        this.flashSeq = null;
        if (this.bolt) { this.scene.remove(this.bolt); this.bolt.geometry.dispose(); this.bolt = null; }
      }
    }
    this.flash = f;
    this.flashLight.intensity = f * 3.2;
    if (this.bolt) this.boltMat.opacity = Math.min(1, f * 1.4 + 0.15);
  }

  // ------------------------------------------------------------ Umgebung je nach Welt
  buildAmbient() {
    const w = this.w, B = w.biomeKey;
    this.leafMode = B === 'autumn' && !w.snow;
    this.pollen = B === 'meadow' && !w.night && !w.rain && !w.snow && !this.W.mist;
    this.fireflies = w.night && !w.rain && !w.snow && (B === 'meadow' || B === 'autumn' || B === 'beach');
    this.dust = B === 'canyon' && !w.rain && !w.snow;
    this.sparkle = B === 'winter' && !w.snow && !w.night;
    this.gulls = B === 'beach' && !w.night && !w.rain && !this.W.mist;
    if (this.leafMode || this.dust) {
      const geo = this.leafMode ? new THREE.PlaneGeometry(0.26, 0.18) : new THREE.IcosahedronGeometry(0.5, 1);
      this.amb = new Particles(this.scene, this.hi ? 420 : 220, { geometry: geo, drag: 0.35, emissive: this.dust ? 0x3a2a1c : 0x1a1208 });
      this.amb.mesh.material.side = THREE.DoubleSide;
      this.ambAcc = 0;
    }
    if (this.pollen || this.fireflies || this.sparkle) {
      this.glow = new Particles(this.scene, this.hi ? 260 : 140, { geometry: new THREE.OctahedronGeometry(0.06, 0), basic: true, additive: true, drag: 0.2, toneMapped: false });
      this.glowAcc = 0;
    }
    if (this.dust) this.buildTumbleweeds();
    if (this.gulls) this.buildGulls();
  }

  updateAmbient(dt, focus) {
    const w = this.w;
    if (this.amb) {
      this.ambAcc += dt * (this.leafMode ? (this.hi ? 14 : 8) : 3.5);
      while (this.ambAcc > 1) {
        this.ambAcc -= 1;
        if (this.leafMode) {
          const B = w.biome, list = [...B.leaves, ...(B.red || []), ...(B.yellow || [])];
          const c = new THREE.Color(list[Math.floor(Math.random() * list.length)]);
          const x = focus.x + rnd(-32, 32), z = focus.z + rnd(-32, 32);
          this.amb.spawn(x, w.heightAt(x, z) + rnd(9, 16), z, this.wind.x * 0.5, -rnd(0.8, 1.3), this.wind.y * 0.5, rnd(9, 13), 1, 1, c.r, c.g, c.b, 1, rnd(2, 6), rnd(0.8, 1.6));
        } else {
          const up = this.windDir;
          const x = focus.x - up.x * rnd(20, 40) + rnd(-30, 30), z = focus.z - up.y * rnd(20, 40) + rnd(-30, 30);
          this.amb.spawn(x, w.heightAt(x, z) + rnd(0.5, 2.5), z, this.wind.x * 1.6 + up.x * 6, rnd(0.2, 0.8), this.wind.y * 1.6 + up.y * 6, rnd(3, 5), 1.5, 5, 0.82, 0.62, 0.45, 0.22);
        }
      }
      this.amb.update(dt);
    }
    if (this.glow) {
      const rate = this.fireflies ? 14 : this.sparkle ? 10 : 5;
      this.glowAcc += dt * rate;
      while (this.glowAcc > 1) {
        this.glowAcc -= 1;
        const x = focus.x + rnd(-28, 28), z = focus.z + rnd(-28, 28);
        const gy = w.heightAt(x, z);
        if (this.fireflies) this.glow.spawn(x, gy + rnd(0.4, 2.5), z, rnd(-0.4, 0.4), rnd(-0.1, 0.15), rnd(-0.4, 0.4), rnd(5, 8), 1.4, 1.4, 0.75, 1.0, 0.35, 1, 0, 0.9, rnd(2.5, 4.5));
        else if (this.sparkle) this.glow.spawn(x, gy + rnd(1, 7), z, this.wind.x * 0.3, -rnd(0.1, 0.3), this.wind.y * 0.3, rnd(3, 5), 0.6, 0.6, 1, 1, 1, 1, 0, 0.3, rnd(5, 9));
        else this.glow.spawn(x, gy + rnd(0.6, 4), z, this.wind.x * 0.4, rnd(-0.05, 0.12), this.wind.y * 0.4, rnd(5, 8), 0.7, 0.7, 1, 0.98, 0.85, 0.85, 0, 0.6);
      }
      this.glow.update(dt);
    }
    if (this.tumble) this.updateTumbleweeds(dt, focus);
    if (this.gull) this.updateGulls(dt, focus);
  }

  buildTumbleweeds() {
    const geo = makeBush(Math.random, { cards: 22, R: [0.75, 0.75, 0.75], h: 0, cell: CELL.twigs });
    const mat = this.w.mats.leaves;
    this.tumble = new THREE.InstancedMesh(geo, mat, 3);
    this.tumble.frustumCulled = false;
    this.tumble.castShadow = true;
    const c = new THREE.Color(1.15, 0.95, 0.7);
    for (let i = 0; i < 3; i++) this.tumble.setColorAt(i, c);
    this.tumbleItems = [0, 1, 2].map(() => ({ x: 0, z: 0, rot: 0, init: false, sp: rnd(4, 7), ph: Math.random() * 6 }));
    this.scene.add(this.tumble);
  }

  updateTumbleweeds(dt, focus) {
    const d = this.windDir;
    this.tumbleItems.forEach((t, i) => {
      const dx = t.x - focus.x, dz = t.z - focus.z;
      if (!t.init || dx * dx + dz * dz > 75 * 75 || (dx * d.x + dz * d.y) > 55) {
        const side = rnd(-35, 35);
        t.x = focus.x - d.x * rnd(35, 55) - d.y * side; t.z = focus.z - d.y * rnd(35, 55) + d.x * side;
        t.init = true;
      }
      const sp = t.sp * (1 + this.gust);
      t.x += d.x * sp * dt; t.z += d.y * sp * dt;
      t.rot += sp * dt / 0.75;
      t.ph += dt * sp * 0.9;
      const y = this.w.heightAt(t.x, t.z) + 0.72 + Math.abs(Math.sin(t.ph)) * 0.7;
      _e.set(t.rot * d.y, 0, -t.rot * d.x);
      _q.setFromEuler(_e);
      _p.set(t.x, y, t.z); _s.set(1, 1, 1);
      _m.compose(_p, _q, _s);
      this.tumble.setMatrixAt(i, _m);
    });
    this.tumble.instanceMatrix.needsUpdate = true;
  }

  buildGulls() {
    const g = new THREE.BufferGeometry();
    const v = new Float32Array([
      0, 0, 0.2, -0.75, 0.15, -0.1, 0, 0, -0.25,
      0, 0, 0.2, 0, 0, -0.25, 0.75, 0.15, -0.1,
    ]);
    g.setAttribute('position', new THREE.BufferAttribute(v, 3));
    g.computeVertexNormals();
    const mat = new THREE.MeshLambertMaterial({ color: 0xf2f2ee, side: THREE.DoubleSide, emissive: 0x404040 });
    this.gullU = { uTime: { value: 0 } };
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = this.gullU.uTime;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nfloat ph = instanceMatrix[3][0] * 0.3 + instanceMatrix[3][2] * 0.2;\ntransformed.y += sin(uTime * 7.0 + ph) * abs(position.x) * 0.55;');
    };
    mat.customProgramCacheKey = () => 'gull';
    this.gull = new THREE.InstancedMesh(g, mat, 8);
    this.gull.frustumCulled = false;
    this.gullItems = [...Array(8)].map(() => ({ r: rnd(18, 55), h: rnd(16, 32), a: Math.random() * 6.28, sp: rnd(0.2, 0.42) * (Math.random() < 0.5 ? -1 : 1), s: rnd(1.0, 1.5), ox: rnd(-20, 20), oz: rnd(-20, 20) }));
    this.scene.add(this.gull);
  }

  updateGulls(dt, focus) {
    this.gullU.uTime.value = this.t;
    this.gullItems.forEach((g, i) => {
      g.a += g.sp * dt;
      const x = focus.x + g.ox + Math.cos(g.a) * g.r, z = focus.z + g.oz + Math.sin(g.a) * g.r;
      const heading = Math.atan2(-Math.sin(g.a) * Math.sign(g.sp), Math.cos(g.a) * Math.sign(g.sp));
      _e.set(0, heading + Math.PI / 2, Math.sign(g.sp) * 0.25);
      _q.setFromEuler(_e);
      _p.set(x, focus.y + g.h, z); _s.set(g.s, g.s, g.s);
      _m.compose(_p, _q, _s);
      this.gull.setMatrixAt(i, _m);
    });
    this.gull.instanceMatrix.needsUpdate = true;
  }

  // ------------------------------------------------------------ pro Frame
  update(dt, focus, focusS, camera, pixelRatio) {
    this.t += dt;
    const W = this.W, w = this.w;
    // Wind mit Böen
    const base = W.wind || 1;
    if (W.gusts || w.storm) {
      this.gustT -= dt;
      if (this.gustT <= 0) {
        this.gustTarget = 1; this.gustT = rnd(5, 10); this.gustHold = rnd(1.2, 2.4);
        this.events.push({ type: 'gust' });
      }
      if (this.gustHold > 0) this.gustHold -= dt; else this.gustTarget = 0;
    }
    this.gust = damp(this.gust, this.gustTarget, 2.2, dt);
    const mag = (w.blizzard ? 8 : w.snow ? 1.6 : w.rain ? 2.6 : 1.2) * base * (1 + this.gust * 1.6);
    this.wind.set(this.windDir.x * mag, this.windDir.y * mag);
    this.windOff.x += this.wind.x * dt; this.windOff.y += this.wind.y * dt;
    w.uniforms.uWind.value = base * (1 + this.gust * 0.9);
    if (w.scene.fog && w.blizzard) w.scene.fog.density = this.baseFog * (1 + this.gust * 0.9);
    if (this.rain) {
      this.rainU.uTime.value = this.t;
      this.rainU.uCenter.value.copy(camera ? lerpCam(focus, camera) : focus);
      this.rainU.uWind.value.copy(this.wind);
    }
    if (this.splash && focusS != null) { this.splashU.uTime.value = this.t; this.updateSplashes(focusS); }
    if (this.snow) {
      this.snowU.uTime.value = this.t;
      this.snowU.uCenter.value.copy(camera ? lerpCam(focus, camera) : focus);
      this.snowU.uWindOff.value.copy(this.windOff);
      this.snowU.uPixel.value = pixelRatio || 1;
    }
    if (this.mist && camera) this.updateMist(dt, focus, camera);
    if (this.flashLight) {
      this.updateLightning(dt, focus, camera);
      w.hemi.intensity = this.baseHemi * (1 + this.flash * 2.5);
    }
    this.updateAmbient(dt, focus);
  }
}

// Mittelpunkt zwischen Auto und Kamera: dort ist Niederschlag am besten sichtbar
const _c = new THREE.Vector3();
function lerpCam(focus, camera) {
  return _c.copy(focus).lerp(camera.position, 0.45);
}

export { radialTexture };
