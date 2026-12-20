import * as THREE from 'three';
import { CAR_TYPES, CONFIG } from './config.js';
import { clamp, damp, angleDiff, lerp, radialTexture, canvasTexture, escapeHTML } from './util.js';
import { buildVehicle } from './kenney.js';

// ------------------------------------------------------------ gemeinsame Materialien
let MATS = null;
function mats() {
  if (MATS) return MATS;
  const shadowTex = radialTexture(128, 'rgba(0,0,0,0.85)', 'rgba(0,0,0,0)', 0.25);
  shadowTex.userData.shared = true;
  MATS = {
    shadow: new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: 0.55 }),
    beam: new THREE.MeshBasicMaterial({
      map: beamTexture(), color: 0xffe2b0, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.32,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    }),
    beamDay: new THREE.MeshBasicMaterial({
      map: beamTexture(), color: 0xfff0d0, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.14,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    }),
    wetRed: new THREE.MeshBasicMaterial({
      map: streakTexture(), color: 0xff2a1a, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.55,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, toneMapped: false,
    }),
    wetWhite: new THREE.MeshBasicMaterial({
      map: streakTexture(), color: 0xfff0c8, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.35,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, toneMapped: false,
    }),
    lamp: new THREE.SpriteMaterial({ map: radialTexture(64, 'rgba(255,250,235,1)', 'rgba(255,240,200,0)', 0.1), color: 0xfff3d6, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }),
    tail: new THREE.SpriteMaterial({ map: radialTexture(64, 'rgba(255,80,60,1)', 'rgba(255,30,20,0)', 0.1), color: 0xff3020, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }),
  };
  for (const k in MATS) { MATS[k].userData.shared = true; if (MATS[k].map) MATS[k].map.userData.shared = true; }
  return MATS;
}

function streakTexture() {
  const t = canvasTexture(64, 256, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, 'rgba(255,255,255,0.9)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.filter = 'blur(6px)';
    ctx.fillRect(w * 0.2, 0, w * 0.6, h);
  }, { clamp: true });
  t.userData.shared = true;
  return t;
}

function beamTexture() {
  const t = canvasTexture(128, 256, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h, 0, w / 2, h, h);
    g.addColorStop(0, 'rgba(255,255,255,0.9)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.3)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.filter = 'blur(10px)';
    ctx.beginPath();
    ctx.moveTo(w * 0.38, h); ctx.lineTo(w * 0.62, h); ctx.lineTo(w * 0.9, h * 0.08); ctx.lineTo(w * 0.1, h * 0.08); ctx.closePath();
    ctx.fill();
  }, { clamp: true });
  t.userData.shared = true;
  return t;
}

// Maße der Kenney-Modelle (Modell-Einheiten, vorne = +Z)
const DIMS = {
  truck: { len: 2.8, wid: 1.5, hgt: 1.3, front: 1.45, rear: -1.4, axleF: 0.857, axleR: -0.657, wheelX: 0.55, wheelR: 0.3 },
  bike: { len: 2.3, wid: 0.9, hgt: 1.2, front: 1.25, rear: -1.1, axleF: 0.857, axleR: -0.657, wheelX: 0.0, wheelR: 0.3 },
};

// ------------------------------------------------------------ Auto (Physik + Darstellung)
const PRJ = {};
const PRJ2 = {};

export class Car {
  constructor({ id, name, type = 'pickup', color, isLocal = false, isBot = false, isRemote = false }) {
    this.id = id;
    this.name = name;
    this.type = CAR_TYPES[type] ? type : 'pickup';
    this.stats = CAR_TYPES[this.type];
    this.color = color || this.stats.color;
    this.isLocal = isLocal; this.isBot = isBot; this.isRemote = isRemote;
    const v = buildVehicle(this.type, this.color);
    this.model = v;
    const cs = CONFIG.CS;
    const D = this.stats.bike ? DIMS.bike : DIMS.truck;
    this.dim = {
      len: D.len * cs, wid: D.wid * cs, hgt: D.hgt * cs, front: D.front * cs, rear: D.rear * cs,
      axleF: D.axleF * cs, axleR: D.axleR * cs, wheelX: D.wheelX * cs, wheelR: D.wheelR * cs,
    };
    this.colR = this.stats.bike ? 0.46 : this.dim.wid * 0.47;
    this.colOff = this.stats.bike ? 0.55 : this.dim.len * 0.24;
    this.root = new THREE.Group();
    this.root.rotation.order = 'YXZ';
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(this.dim.wid * 1.3, this.dim.len * 1.12), mats().shadow);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.03;
    shadow.renderOrder = 3;
    this.shadow = shadow;
    this.root.add(shadow, v.root);
    this.root.userData.car = this;
    // Zustand
    this.x = 0; this.z = 0; this.y = 0; this.h = 0;
    this.vx = 0; this.vz = 0; this.w = 0; this.vF = 0; this.vR = 0; this.speed = 0;
    this.ls = 0;          // "linear_speed" wie im Kit: folgt dem Gaspedal
    this.acc = 0;         // geglättete Beschleunigung (Nicken, Räder)
    this.steerVis = 0; this.lean = 0; this.prevVF = 0;
    this.bumpY = 0; this.bumpPitch = 0;
    this.drifting = false; this.driftT = 0; this.driftCharge = 0; this.boost = 0; this.braking = false; this.hand = false;
    this.trackIdx = -1; this.s = 0; this.lat = 0; this.slope = 0; this.tx = 0; this.tz = 1;
    this.lap = -1; this.midFlag = true; this.lapStart = 0; this.lastLap = null; this.bestLap = Infinity; this.lapTimes = [];
    this.finished = false; this.finishTime = null; this.raceDist = 0;
    this.wheelRot = 0;
    this.skidPrev = [null, null];
    this.smokeAcc = 0; this.flameAcc = 0; this.puffAcc = 0;
    this.padCooldown = 0;
    this.wrongWayT = 0; this.stuckT = 0;
    this.snaps = [];
    this.hitStrength = 0;
    this.events = [];
    this.label = null;
    this.gripMul = 1;
    this.slipT = 0;
    this.inPuddle = false; this.onBump = false;
    this.splashT = 0;
    this.trackPrev = [null, null];
    this.vaporAcc = 0; this.dropAcc = 0;
  }

  setLabel(show) {
    if (show && !this.label) {
      const tex = canvasTexture(256, 64, (ctx, w, h) => {
        ctx.font = 'bold 30px "Exo 2", system-ui, sans-serif';
        const tw = Math.min(w - 20, ctx.measureText(this.name).width + 44);
        const x0 = (w - tw) / 2;
        ctx.fillStyle = 'rgba(10,14,22,0.72)';
        roundRect(ctx, x0, 10, tw, 44, 14); ctx.fill();
        ctx.fillStyle = this.color;
        ctx.beginPath(); ctx.arc(x0 + 20, 32, 8, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle';
        ctx.fillText(this.name, x0 + 34, 33, tw - 44);
      }, { clamp: true });
      const sm = new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, toneMapped: false });
      this.label = new THREE.Sprite(sm);
      this.label.scale.set(3.0, 0.75, 1);
      this.label.position.set(0, this.dim.hgt + 1.0, 0);
      this.label.renderOrder = 20;
      this.root.add(this.label);
    } else if (!show && this.label) {
      this.root.remove(this.label);
      this.label.material.map.dispose();
      this.label.material.dispose();
      this.label = null;
    }
  }

  addNightLights(withSpot, world) {
    const night = !world || world.night;
    const d = this.dim;
    const beam = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 8.2), night ? mats().beam : mats().beamDay);
    beam.rotation.x = -Math.PI / 2;
    beam.position.set(0, 0.05, d.front + 4.0);
    beam.renderOrder = 4;
    this.root.add(beam);
    this.beam = beam;
    // Scheinwerfer- und Rücklicht-Punkte
    const hy = d.hgt * 0.42, hx = this.stats.bike ? 0 : d.wid * 0.32;
    const lamps = new THREE.Group();
    for (const sx of this.stats.bike ? [0] : [-1, 1]) {
      const f = new THREE.Sprite(mats().lamp);
      f.scale.setScalar(night ? 0.9 : 0.55);
      f.position.set(sx * hx, hy, d.front + 0.05);
      const t = new THREE.Sprite(mats().tail);
      t.scale.setScalar(0.5);
      t.position.set(sx * hx * 1.05, hy + 0.05, d.rear - 0.05);
      lamps.add(f, t);
    }
    this.root.add(lamps);
    this.lampSprites = lamps;
    if (world && world.rain && night) {
      const tail = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 5.0), mats().wetRed);
      tail.rotation.x = -Math.PI / 2;
      tail.position.set(0, 0.045, d.rear - 2.4);
      tail.renderOrder = 4;
      const head = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 6.0), mats().wetWhite);
      head.rotation.x = -Math.PI / 2;
      head.position.set(0, 0.047, d.front + 2.6);
      head.renderOrder = 4;
      this.root.add(tail, head);
      this.wet = [tail, head];
    }
    if (withSpot && (night || world.storm)) {
      const spot = new THREE.SpotLight(0xfff0d0, 60, 38, 0.6, 0.55, 1.4);
      spot.position.set(0, 0.8, d.front);
      spot.target.position.set(0, 0, d.front + 12);
      this.root.add(spot, spot.target);
      this.spot = spot;
    }
  }

  placeAt(x, z, y, h) {
    this.x = x; this.z = z; this.y = y; this.h = h;
    this.vx = this.vz = this.w = this.vF = this.vR = 0;
    this.ls = 0; this.acc = 0;
    this.trackIdx = -1;
    this.skidPrev = [null, null];
  }

  resetToTrack(track) {
    const p = track.pointAt(this.s);
    this.placeAt(p.x, p.z, p.y, p.h);
    this.drifting = false; this.boost = 0; this.driftCharge = 0;
    this.trackIdx = p.i;
  }

  /**
   * Fahrphysik nach Kenneys Kit: Das Gaspedal stellt eine "Fahrstufe" (linear_speed) ein,
   * die Geschwindigkeit folgt ihr; die Drehrate hängt von der Fahrstufe ab (bis ~4 rad/s).
   * Seitliche Geschwindigkeit baut sich nur langsam ab -> das typische Rutschen um die Ecken.
   */
  physics(dt, inp, active) {
    const st = this.stats;
    const sinH = Math.sin(this.h), cosH = Math.cos(this.h);
    const fx = sinH, fz = cosH, rx = -cosH, rz = sinH;
    let vF = this.vx * fx + this.vz * fz;
    let vR = this.vx * rx + this.vz * rz;
    let thr = active ? inp.throttle : 0;
    const brk = active ? inp.brake : 0;
    const hand = active && inp.handbrake;
    const boosting = this.boost > 0;
    if (boosting) { this.boost = Math.max(0, this.boost - dt); if (active) thr = Math.max(thr, 0.85); }
    const want = thr - brk;

    // Fahrstufe
    if (want < 0 && vF > 0.6) this.ls = damp(this.ls, 0, 9 * Math.max(0.35, brk), dt);
    else if (want < 0) this.ls = damp(this.ls, want * 0.45, 2.2, dt);
    else this.ls = damp(this.ls, want, st.accel, dt);
    this.acc = damp(this.acc, this.ls, 1.6, dt);

    // Längsrichtung
    const vmax = st.maxSpeed * (boosting ? 1.3 : 1);
    const vT = vmax * this.ls;
    let kL;
    if (want < 0 && vF > 0.6) kL = st.brake * Math.max(0.3, brk);
    else if (vT > vF) kL = st.push * (boosting ? 1.7 : 1);
    else kL = vF < 0 && want < 0 ? 2.2 : st.coast;
    vF += (vT - vF) * (1 - Math.exp(-kL * dt));
    if (hand) vF -= Math.sign(vF) * Math.min(Math.abs(vF), 2.2 * dt);
    if (this.onBump) vF *= Math.exp(-0.55 * dt);

    // Querrichtung (Haftung)
    const sp = Math.abs(vF);
    let grip = st.grip * this.gripMul * (this.slipT > 0 ? 0.45 : 1);
    if (this.slipT > 0) this.slipT -= dt;
    if (hand && sp > 4) grip *= 0.3;
    else if (this.drifting) grip *= 0.85;
    vR *= Math.exp(-grip * dt);

    // Lenken: Drehrate hängt (wie im Kit) von der Fahrstufe ab
    const steerIn = active ? inp.steer : 0;
    const dir = vF < -0.5 || (vF < 0.5 && this.ls < -0.05) ? -1 : 1;
    let sg = Math.max(sp / 7, Math.abs(this.ls) * 0.55);
    sg = sp < 0.25 && Math.abs(this.ls) < 0.05 ? 0 : clamp(sg, 0.15, 1);
    let target = -steerIn * st.yaw * sg * dir;
    if (hand && sp > 4) target *= 1.3;
    this.w += (target - this.w) * (1 - Math.exp(-6.5 * dt));
    this.h += this.w * dt;

    this.vx = fx * vF + rx * vR;
    this.vz = fz * vF + rz * vR;
    this.x += this.vx * dt;
    this.z += this.vz * dt;
    this.prevVF = this.vF;
    this.vF = vF; this.vR = vR;
    this.speed = Math.hypot(this.vx, this.vz);
    this.braking = brk > 0.2 && vF > 1;
    this.hand = hand && sp > 4;
    this.steerVis = lerp(this.steerVis, steerIn, 1 - Math.exp(-11 * dt));

    // Drift-Boost: lange Drifts laden die Leiste
    const slip = Math.abs(vR);
    if (!this.drifting && slip > 4.0 && this.speed > 9) this.drifting = true;
    else if (this.drifting && (slip < 1.6 || this.speed < 5)) this.drifting = false;
    if (this.drifting) {
      this.driftT += dt;
      if (this.speed > 8) this.driftCharge = Math.min(2.6, this.driftCharge + dt * (this.hand ? 1.25 : 1));
    } else if (this.driftCharge > 0) {
      if (this.driftCharge > 0.9 && active) {
        this.boost = Math.max(this.boost, 0.35 + this.driftCharge * 0.4);
        this.events.push({ type: 'driftBoost', power: this.driftCharge });
      }
      this.driftCharge = 0; this.driftT = 0;
    }
    if (this.padCooldown > 0) this.padCooldown -= dt;
  }

  /** Banden-Kollision (zwei Kreise vorne/hinten) */
  collideWalls(track) {
    const lim = CONFIG.HW - this.colR;
    let hit = 0;
    const sinH = Math.sin(this.h), cosH = Math.cos(this.h);
    for (const off of [this.colOff, -this.colOff]) {
      const rX = sinH * off, rZ = cosH * off;
      track.project(this.x + rX, this.z + rZ, this.trackIdx, PRJ2);
      const pen = Math.abs(PRJ2.lat) - lim;
      if (pen > 0) {
        const sg = Math.sign(PRJ2.lat);
        const nx = PRJ2.nx * sg, nz = PRJ2.nz * sg;
        this.x -= nx * pen; this.z -= nz * pen;
        const vcx = this.vx + this.w * rZ, vcz = this.vz - this.w * rX;
        const vn = vcx * nx + vcz * nz;
        if (vn > 0) {
          const j = vn * 1.35 * 0.8;
          this.vx -= nx * j; this.vz -= nz * j;
          const Jx = -nx * j, Jz = -nz * j;
          this.w += (rZ * Jx - rX * Jz) * 0.8;
          const tx = -nz, tz = nx;
          const vt = this.vx * tx + this.vz * tz;
          const loss = Math.min(0.2, j * 0.02);
          this.vx -= tx * vt * loss; this.vz -= tz * vt * loss;
          hit = Math.max(hit, j);
          this.hitX = this.x + rX + nx * 0.5; this.hitZ = this.z + rZ + nz * 0.5;
          // Fahrstufe etwas zurücknehmen (wie der Kit-Wagen an der Wand)
          this.ls *= 1 - Math.min(0.5, j * 0.04);
        }
      }
    }
    this.w = clamp(this.w, -6, 6);
    if (hit > 0) this.hitStrength = Math.max(this.hitStrength, hit);
    return hit;
  }

  /** Fortschritt, Runden, Boost-Felder, Bodenwellen */
  updateProgress(track, dt, raceTime, laps, onEvent) {
    track.project(this.x, this.z, this.trackIdx, PRJ);
    this.trackIdx = PRJ.i;
    const prevS = this.s;
    this.s = PRJ.s; this.lat = PRJ.lat; this.y = PRJ.y; this.slope = PRJ.slope; this.tx = PRJ.tx; this.tz = PRJ.tz;
    const L = track.length;
    if (prevS > 0.75 * L && this.s < 0.25 * L) {
      if (this.midFlag) {
        this.lap++;
        this.midFlag = false;
        if (this.lap >= 1) {
          const lt = raceTime - this.lapStart;
          this.lapStart = raceTime;
          this.lastLap = lt;
          this.lapTimes.push(lt);
          const best = lt < this.bestLap;
          if (best) this.bestLap = lt;
          onEvent && onEvent(this, 'lap', { lap: this.lap, time: lt, best });
        }
        if (this.lap >= laps && !this.finished) {
          this.finished = true;
          this.finishTime = raceTime;
          onEvent && onEvent(this, 'finish', { time: raceTime });
        }
      }
    } else if (prevS < 0.25 * L && this.s > 0.75 * L) {
      this.lap--;
      this.midFlag = true;
    }
    if (this.s > 0.4 * L && this.s < 0.6 * L) this.midFlag = true;
    this.raceDist = this.lap * L + this.s;
    const along = this.vx * PRJ.tx + this.vz * PRJ.tz;
    this.wrongWayT = along < -3 ? this.wrongWayT + dt : 0;
    // Bodenwellen
    if (track.bumps.length) {
      const on = track.bumpAt(this.x, this.z) > 0.12;
      if (on && !this.onBump && this.speed > 7) this.events.push({ type: 'bump', speed: this.speed });
      this.onBump = on;
    }
    // Pfützen (Aquaplaning + Spritzer)
    if (track.puddles) {
      let inside = false;
      for (const p of track.puddles) {
        let ds = this.s - p.s;
        if (ds > L / 2) ds -= L; if (ds < -L / 2) ds += L;
        if (Math.abs(ds) < p.half && Math.abs(this.lat - p.lat) < p.halfW + 0.4) { inside = true; break; }
      }
      if (inside && !this.inPuddle && this.speed > 6) {
        this.slipT = 0.45;
        this.splashT = 0.35;
        this.events.push({ type: 'puddle', speed: this.speed });
      }
      this.inPuddle = inside;
    }
    // Boost-Felder
    if (this.padCooldown <= 0) {
      for (const p of track.boostPads) {
        let ds = this.s - p.s;
        if (ds > L / 2) ds -= L; if (ds < -L / 2) ds += L;
        if (Math.abs(ds) < p.half && Math.abs(this.lat - p.lat) < p.halfW + 0.35) {
          this.boost = Math.max(this.boost, 1.1);
          this.padCooldown = 1.0;
          this.events.push({ type: 'pad' });
        }
      }
    }
  }

  // ------------------------------------------------------------ Netzwerk
  netState() {
    const r2 = (v) => Math.round(v * 100) / 100;
    const flags = (this.drifting ? 1 : 0) | (this.boost > 0 ? 2 : 0) | (this.braking ? 4 : 0) | (this.finished ? 8 : 0) | (this.hand ? 16 : 0);
    return [this.id, r2(this.x), r2(this.z), r2(this.y), Math.round(this.h * 1000) / 1000, r2(this.vx), r2(this.vz), r2(this.steerVis), flags, this.lap, Math.round(this.s * 10) / 10, Math.round(this.ls * 100) / 100];
  }

  pushSnap(a, t) {
    this.snaps.push({ t, x: a[1], z: a[2], y: a[3], h: a[4], vx: a[5], vz: a[6], st: a[7], f: a[8], lap: a[9], s: a[10], ls: a[11] ?? 0 });
    if (this.snaps.length > 40) this.snaps.shift();
  }

  interpolate(rt) {
    const S = this.snaps;
    if (!S.length) return;
    let a = null, b = null;
    for (let i = S.length - 1; i >= 0; i--) {
      if (S[i].t <= rt) { a = S[i]; b = S[i + 1] || null; break; }
    }
    if (!a) { a = S[0]; b = null; }
    let ls;
    if (b) {
      const t = clamp((rt - a.t) / (b.t - a.t || 1), 0, 1);
      this.x = lerp(a.x, b.x, t); this.z = lerp(a.z, b.z, t); this.y = lerp(a.y, b.y, t);
      this.h = a.h + angleDiff(a.h, b.h) * t;
      this.vx = lerp(a.vx, b.vx, t); this.vz = lerp(a.vz, b.vz, t);
      this.steerVis = lerp(a.st, b.st, t);
      ls = lerp(a.ls, b.ls, t);
    } else {
      const ex = clamp((rt - a.t) / 1000, 0, 0.3);
      this.x = a.x + a.vx * ex; this.z = a.z + a.vz * ex; this.y = a.y; this.h = a.h;
      this.vx = a.vx; this.vz = a.vz; this.steerVis = a.st; ls = a.ls;
    }
    const last = S[S.length - 1];
    this.drifting = !!(last.f & 1);
    this.boost = last.f & 2 ? 0.2 : 0;
    this.braking = !!(last.f & 4);
    this.netFinished = !!(last.f & 8);
    this.hand = !!(last.f & 16);
    this.lap = last.lap;
    this.s = last.s;
    this.ls = ls;
    this.acc = damp(this.acc, ls, 1.6, 1 / 60);
    const sinH = Math.sin(this.h), cosH = Math.cos(this.h);
    this.vF = this.vx * sinH + this.vz * cosH;
    this.vR = this.vx * -cosH + this.vz * sinH;
    this.speed = Math.hypot(this.vx, this.vz);
  }

  // ------------------------------------------------------------ Darstellung + Effekte
  updateVisual(dt, world, effects = true) {
    const r = this.root, d = this.dim, M = this.model;
    const tr = world && world.track;
    const sinH = Math.sin(this.h), cosH = Math.cos(this.h);
    const fx = sinH, fz = cosH, lx = cosH, lz = -sinH;
    // Bodenwellen: Höhe an Vorder- und Hinterachse
    let by = 0, bp = 0;
    if (tr && tr.bumps.length) {
      const hf = tr.bumpAt(this.x + fx * d.axleF, this.z + fz * d.axleF);
      const hb = tr.bumpAt(this.x + fx * d.axleR, this.z + fz * d.axleR);
      by = (hf + hb) / 2;
      bp = Math.atan2(hf - hb, d.axleF - d.axleR);
    }
    this.bumpY = damp(this.bumpY, by, 22, dt);
    this.bumpPitch = damp(this.bumpPitch, bp, 18, dt);
    r.position.set(this.x, this.y + this.bumpY, this.z);
    r.rotation.y = this.h;
    r.rotation.x = -this.bumpPitch;
    this.shadow.position.y = 0.03 - this.bumpY;

    // Karosserie wie im Kit: Nicken beim Beschleunigen, Neigung in Kurven
    const vmax = this.stats.maxSpeed;
    const spN = clamp(this.speed / vmax, 0, 1);
    const leanT = this.stats.bike ? this.steerVis * 0.48 * spN : -this.steerVis * 0.13 * spN - clamp(this.vR * 0.012, -0.05, 0.05);
    this.lean = damp(this.lean, leanT, 6, dt);
    const pitch = clamp(-(this.ls - this.acc) / 7, -0.12, 0.08);
    if (M.bike) {
      M.lean.rotation.z = this.lean;
      if (M.body) M.body.rotation.x = pitch * 0.4;
    } else if (M.body) {
      M.body.rotation.z = this.lean;
      M.body.rotation.x = pitch;
    }
    this.wheelRot += (this.vF * dt) / d.wheelR;
    const steerA = -this.steerVis * (M.bike ? 0.42 : 0.6);
    for (const w of M.wheels) {
      w.node.rotation.x = this.wheelRot;
      if (w.front) w.node.rotation.y = steerA;
    }
    if (M.fork) M.fork.rotation.y = steerA;
    if (!effects || !world.smoke) return;

    const y = this.y + 0.03 + this.bumpY;
    const rearZ = d.axleR, wx = d.wheelX;
    const sliding = Math.abs(this.vR) > 2.6 && this.speed > 4;
    const spin = this.ls - this.vF / vmax > 0.45 && this.vF < 9 && this.vF > -1 && this.ls > 0.5;
    const skidding = (sliding && this.speed > 5) || (this.braking && this.vF > 8) || this.hand;
    const sides = M.bike ? [0] : [1, -1];
    for (let k = 0; k < sides.length; k++) {
      const sx = sides[k];
      const px = this.x + fx * rearZ + lx * wx * sx, pz = this.z + fz * rearZ + lz * wx * sx;
      if (skidding) {
        const prev = this.skidPrev[k];
        if (prev) {
          const dd = Math.hypot(px - prev[0], pz - prev[2]);
          if (dd > 0.35 && dd < 4) {
            world.skids.add(prev[0], prev[1], prev[2], px, y, pz, lx, lz, M.bike ? 0.16 : 0.22, Math.min(1, 0.45 + Math.abs(this.vR) * 0.07));
            this.skidPrev[k] = [px, y, pz];
          } else if (dd >= 4) this.skidPrev[k] = [px, y, pz];
        } else this.skidPrev[k] = [px, y, pz];
      } else this.skidPrev[k] = null;
    }
    // Kenney-Rauchwolken an den Hinterrädern
    if (world.puffs && (skidding || spin)) {
      const rate = (26 + Math.abs(this.vR) * 4 + (spin ? 22 : 0)) * world.puffRate;
      this.puffAcc += rate * dt * sides.length;
      const pc = world.puffColor;
      while (this.puffAcc > 1) {
        this.puffAcc -= 1;
        const sx = sides[Math.floor(Math.random() * sides.length)];
        const px = this.x + fx * (rearZ - 0.1) + lx * wx * sx, pz = this.z + fz * (rearZ - 0.1) + lz * wx * sx;
        const k = 0.94 + Math.random() * 0.08;
        world.puffs.spawn(px + (Math.random() - 0.5) * 0.25, y + 0.12 + Math.random() * 0.1, pz + (Math.random() - 0.5) * 0.25,
          this.vx * 0.15 + (Math.random() - 0.5) * 0.6, 0.35 + Math.random() * 0.45, this.vz * 0.15 + (Math.random() - 0.5) * 0.6,
          0.5 + Math.random() * 0.3, (0.55 + Math.random() * 0.4) * (1 + this.speed / 45), pc[0] * k, pc[1] * k, pc[2] * k, 0.92);
      }
    } else this.puffAcc = 0;

    // Spuren im Schnee (auch ohne Rutschen)
    if (world.tracks && this.speed > 1.5) {
      for (let k = 0; k < sides.length; k++) {
        const sx = sides[k];
        const px = this.x + fx * rearZ + lx * wx * sx, pz = this.z + fz * rearZ + lz * wx * sx;
        const prev = this.trackPrev[k];
        if (prev) {
          const dd = Math.hypot(px - prev[0], pz - prev[2]);
          if (dd > 0.6 && dd < 4) { world.tracks.add(prev[0], prev[1], prev[2], px, y - 0.003, pz, lx, lz, 0.24, 0.9); this.trackPrev[k] = [px, y - 0.003, pz]; }
          else if (dd >= 4) this.trackPrev[k] = [px, y - 0.003, pz];
        } else this.trackPrev[k] = [px, y - 0.003, pz];
      }
    } else if (world.tracks) this.trackPrev[0] = this.trackPrev[1] = null;

    // Staub / Gischt / Schneestaub
    const dust = world.dustColor;
    let rate = 0, cr = 0.9, cg = 0.9, cb = 0.92, size = 1.5, life = 1.2, alpha = 0.38;
    if (dust) { cr = dust[0]; cg = dust[1]; cb = dust[2]; if (this.speed > 12) rate = 6; if (skidding) rate = 18; }
    if (world.cold) {
      cr = cg = 0.97; cb = 1.0;
      if (world.snowRoad > 0 && this.speed > 9) { rate = Math.max(rate, 10 + this.speed * 0.8); size = 1.8; alpha = 0.48; }
    }
    if (world.rain && this.speed > 8) { rate = Math.max(rate, 24); cr = 0.86; cg = 0.88; cb = 0.92; size = 1.35; life = 0.7; alpha = 0.28; }
    this.smokeAcc += rate * dt;
    while (this.smokeAcc > 1) {
      this.smokeAcc -= 1;
      const sx = sides[Math.floor(Math.random() * sides.length)];
      const px = this.x + fx * (rearZ - 0.2) + lx * wx * sx, pz = this.z + fz * (rearZ - 0.2) + lz * wx * sx;
      const k = 0.92 + Math.random() * 0.08;
      world.smoke.spawn(px, y + 0.22, pz, -this.vx * 0.12 + (Math.random() - 0.5) * 1.3, 0.45 + Math.random() * 0.6, -this.vz * 0.12 + (Math.random() - 0.5) * 1.3,
        life * (0.8 + Math.random() * 0.5), 0.3, size * (0.8 + Math.random() * 0.5), cr * k, cg * k, cb * k, alpha);
    }
    // Wassertropfen hinter den Reifen
    if (world.drops && this.speed > 7) {
      this.dropAcc += (this.speed * 2.2 + (this.splashT > 0 ? 260 : 0)) * dt;
      while (this.dropAcc > 1) {
        this.dropAcc -= 1;
        const sx = sides[Math.floor(Math.random() * sides.length)];
        const px = this.x + fx * (rearZ - 0.1) + lx * (wx + 0.05) * sx, pz = this.z + fz * (rearZ - 0.1) + lz * (wx + 0.05) * sx;
        const up = this.splashT > 0 ? 3 + Math.random() * 4 : 1 + Math.random() * 2;
        const side = this.splashT > 0 ? 3.5 : 0.8;
        world.drops.spawn(px, y + 0.2, pz, this.vx * 0.35 + lx * sx * side * Math.random() + (Math.random() - 0.5), up, this.vz * 0.35 + lz * sx * side * Math.random() + (Math.random() - 0.5),
          0.4 + Math.random() * 0.4, 1, 0.7, 0.85, 0.9, 1.0, 0.85);
      }
    }
    if (this.splashT > 0) {
      this.splashT -= dt;
      if (Math.random() < 0.6) {
        const px = this.x - fx * 0.3, pz = this.z - fz * 0.3;
        world.smoke.spawn(px + (Math.random() - 0.5) * 1.5, y + 0.3, pz + (Math.random() - 0.5) * 1.5, this.vx * 0.2, 1.5, this.vz * 0.2, 0.7, 0.5, 2.4, 0.92, 0.95, 1.0, 0.45);
      }
    }
    // Atemwolken aus dem Auspuff bei Kälte
    if (world.cold && this.speed < 12) {
      this.vaporAcc += 7 * dt;
      while (this.vaporAcc > 1) {
        this.vaporAcc -= 1;
        world.smoke.spawn(this.x + fx * (d.rear - 0.05) + lx * 0.25, this.y + 0.28, this.z + fz * (d.rear - 0.05) + lz * 0.25, -fx * 0.6 + this.vx * 0.5, 0.4, -fz * 0.6 + this.vz * 0.5, 1.1, 0.12, 0.7, 0.96, 0.97, 1.0, 0.3);
      }
    }
    if (this.boost > 0) {
      this.flameAcc += 50 * dt;
      while (this.flameAcc > 1) {
        this.flameAcc -= 1;
        const px = this.x + fx * (d.rear - 0.05), pz = this.z + fz * (d.rear - 0.05);
        const t = Math.random();
        world.flames.spawn(px + (Math.random() - 0.5) * 0.2, this.y + 0.3 + this.bumpY, pz + (Math.random() - 0.5) * 0.2,
          -fx * 6 + this.vx * 0.6, 0.3, -fz * 6 + this.vz * 0.6, 0.18 + Math.random() * 0.12, 0.9, 0.2, 1.0, 0.55 + t * 0.35, 0.12, 1);
      }
    }
    if (this.hitStrength > 3 && this.hitX !== undefined) {
      const n = Math.min(24, Math.round(this.hitStrength * 1.6));
      for (let i = 0; i < n; i++) {
        world.sparks.spawn(this.hitX, this.y + 0.35, this.hitZ, (Math.random() - 0.5) * 9 + this.vx * 0.4, 2 + Math.random() * 4, (Math.random() - 0.5) * 9 + this.vz * 0.4,
          0.25 + Math.random() * 0.35, 1, 0.6, 1.0, 0.75 + Math.random() * 0.2, 0.3, 1);
      }
    }
    this.hitStrength = 0;
  }

  dispose() {
    this.model.mat.dispose();
    this.shadow.geometry.dispose();
    this.setLabel(false);
    if (this.beam) this.beam.geometry.dispose();
    if (this.wet) for (const m of this.wet) m.geometry.dispose();
    if (this.spot) this.spot.dispose();
  }
}

/** Kollision zwischen zwei Autos (je zwei Kreise) */
export function collideCars(a, b) {
  let any = 0;
  if (Math.abs(a.x - b.x) > 3.4 || Math.abs(a.z - b.z) > 3.4) return 0;
  const sa = Math.sin(a.h), ca = Math.cos(a.h), sb = Math.sin(b.h), cb = Math.cos(b.h);
  const minD = a.colR + b.colR;
  for (const oa of [a.colOff, -a.colOff]) {
    for (const ob of [b.colOff, -b.colOff]) {
      const ax = a.x + sa * oa, az = a.z + ca * oa;
      const bx = b.x + sb * ob, bz = b.z + cb * ob;
      const dx = bx - ax, dz = bz - az;
      const d2 = dx * dx + dz * dz;
      if (d2 >= minD * minD || d2 < 1e-6) continue;
      const d = Math.sqrt(d2), nx = dx / d, nz = dz / d, pen = minD - d;
      const ma = a.stats.mass, mb = b.stats.mass;
      const ia = a.isRemote ? 0 : 1 / ma, ib = b.isRemote ? 0 : 1 / mb;
      const sum = ia + ib;
      if (sum === 0) continue;
      a.x -= nx * pen * (ia / sum); a.z -= nz * pen * (ia / sum);
      b.x += nx * pen * (ib / sum); b.z += nz * pen * (ib / sum);
      const rvn = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz;
      if (rvn < 0) {
        const j = (-(1.3) * rvn) / sum;
        if (ia) {
          a.vx -= nx * j * ia; a.vz -= nz * j * ia;
          a.w += (ca * oa * (-nx * j) - sa * oa * (-nz * j)) * ia * 0.5;
        }
        if (ib) {
          b.vx += nx * j * ib; b.vz += nz * j * ib;
          b.w += (cb * ob * (nx * j) - sb * ob * (nz * j)) * ib * 0.5;
        }
        any = Math.max(any, j);
      }
    }
  }
  return any;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export { escapeHTML };
