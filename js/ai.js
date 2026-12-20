import { CONFIG } from './config.js';
import { clamp, angleDiff, RNG } from './util.js';

const HW = CONFIG.HW;
const TMP = {};
const TMP2 = {};

/** KI-Fahrer: folgt der Ideallinie, bremst vor Kurven, weicht Bodenwellen und Autos aus */
export class AIDriver {
  constructor(seed, skill = 0.93) {
    this.rng = new RNG(seed);
    this.skill = skill;
    this.lane = this.rng.range(-1, 1);
    this.dodge = 0;
    this.dodgeT = 0;
    this.stuckT = 0;
    this.reverseT = 0;
    this.input = { throttle: 0, brake: 0, steer: 0, handbrake: false };
    this.wobble = this.rng.range(0, 10);
  }

  update(dt, car, cars, track, opts = {}) {
    const inp = this.input;
    const v = car.speed;
    const L = track.length;
    this.wobble += dt;
    // Ausweichen / Überholen
    this.dodgeT -= dt;
    if (this.dodgeT <= 0) this.dodge *= Math.exp(-2 * dt);
    const fx = Math.sin(car.h), fz = Math.cos(car.h);
    for (const o of cars) {
      if (o === car) continue;
      const dx = o.x - car.x, dz = o.z - car.z;
      const ahead = dx * fx + dz * fz;
      if (ahead < 0.5 || ahead > 8) continue;
      const side = dx * -fz + dz * fx; // >0 = links
      if (Math.abs(side) > 1.8) continue;
      if (o.speed < v + 1.2) {
        this.dodge = side > 0 ? -1.9 : 1.9;
        if (Math.abs(car.lat + this.dodge) > HW - 1.0) this.dodge = -this.dodge;
        this.dodgeT = 0.8;
      }
    }
    const look = 3.2 + v * 0.34;
    const tp = track.pointAt(car.s + look, TMP);
    let lat = track.racing[tp.i] * 0.9 + this.lane * 0.45 + this.dodge + Math.sin(this.wobble * 0.37) * 0.2;
    // Bodenwellen umfahren
    for (const b of track.bumps) {
      let ds = b.s - car.s;
      if (ds < -L / 2) ds += L; if (ds > L / 2) ds -= L;
      if (ds > -1 && ds < 13 && Math.abs(lat - b.lat) < b.r + 0.85) lat = b.lat > 0 ? b.lat - b.r - 0.95 : b.lat + b.r + 0.95;
    }
    lat = clamp(lat, -HW + 1.0, HW - 1.0);
    const tx = tp.x + tp.nx * lat, tz = tp.z + tp.nz * lat;
    const want = Math.atan2(tx - car.x, tz - car.z);
    const err = angleDiff(car.h, want);
    inp.steer = clamp(-err * 2.6, -1, 1);

    // Geschwindigkeit
    const ahead = track.pointAt(car.s + 2.5 + v * 0.3, TMP2);
    let target = track.safeSpeed[ahead.i] * this.skill * (opts.speedMul || 1);
    target = Math.min(target, car.stats.maxSpeed * (car.boost > 0 ? 1.3 : 1));
    if (Math.abs(err) > 0.9 && v > 8) target = Math.min(target, 8);
    if (opts.started === false) target = 0;
    if (v < target - 0.5) { inp.throttle = 1; inp.brake = 0; }
    else if (v > target + 1.3) { inp.throttle = 0; inp.brake = clamp((v - target) / 6, 0.25, 1); }
    else { inp.throttle = 0.55; inp.brake = 0; }
    inp.handbrake = false;

    // Festgefahren? -> zurücksetzen
    if (opts.started !== false && v < 1.2) this.stuckT += dt; else this.stuckT = 0;
    if (this.stuckT > 2.4) {
      this.stuckT = 0;
      car.resetToTrack(track);
    }
    // falsche Richtung
    if (car.wrongWayT > 2.0) { car.resetToTrack(track); car.wrongWayT = 0; }
    return inp;
  }
}
