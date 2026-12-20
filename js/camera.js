import * as THREE from 'three';
import { angleDiff, clamp, damp, lerp } from './util.js';

// "Kenney" = feste Schrägansicht wie im Starter Kit (zoomt mit der Geschwindigkeit heraus)
export const CAM_MODES = [
  { name: 'Kenney', iso: true, dist: 21, distMax: 30, fov: 42 },
  { name: 'Verfolger', dist: 12.5, height: 9.5, ahead: 5, fov: 54 },
  { name: 'Hoch', dist: 20, height: 25, ahead: 4, fov: 46 },
  { name: 'Nah', dist: 6.6, height: 3.2, ahead: 7, fov: 64 },
];

// Blickrichtung des Kits (View-Knoten in main.tscn): von +X/+Z schräg von oben (35°)
const ISO_DIR = new THREE.Vector3(0.579228, 0.573576, 0.579228).normalize();

export class CameraRig {
  constructor(camera) {
    this.cam = camera;
    this.mode = 0;
    this.pos = new THREE.Vector3(0, 40, 40);
    this.look = new THREE.Vector3();
    this.tgt = new THREE.Vector3();
    this.yaw = 0;
    this.shake = 0;
    this.inited = false;
    this.orbit = Math.random() * 6;
    this.fov = 52;
    this.zoom = 21;
    this.focus = new THREE.Vector3();
  }

  snap() { this.inited = false; }

  get iso() { return !!CAM_MODES[this.mode].iso; }

  follow(dt, car, world) {
    const M = CAM_MODES[this.mode];
    if (M.iso) return this.followIso(dt, car, M);
    const aspect = this.cam.aspect;
    const portrait = aspect < 1;
    const k = portrait ? 1.35 : aspect < 1.4 ? 1.12 : 1;
    let yawT = car.h;
    if (car.speed > 4) {
      const vy = Math.atan2(car.vx, car.vz);
      const fwd = car.vF >= 0;
      if (fwd) yawT = car.h + angleDiff(car.h, vy) * 0.55;
    }
    if (!this.inited) { this.yaw = yawT; }
    this.yaw += angleDiff(this.yaw, yawT) * (1 - Math.exp(-3.4 * dt));
    const sx = Math.sin(this.yaw), sz = Math.cos(this.yaw);
    const dist = M.dist * k, height = M.height * k;
    const tx = car.x - sx * dist, tz = car.z - sz * dist;
    let ty = car.y + height;
    if (world) ty = Math.max(ty, world.heightAt(tx, tz) + 2.2);
    if (!this.inited) { this.pos.set(tx, ty, tz); this.inited = true; }
    const lp = 1 - Math.exp(-7.5 * dt);
    this.pos.x += (tx - this.pos.x) * lp;
    this.pos.y += (ty - this.pos.y) * lp;
    this.pos.z += (tz - this.pos.z) * lp;
    this.look.set(car.x + sx * M.ahead, car.y + 0.6, car.z + sz * M.ahead);
    this.focus.set(car.x + sx * 12, car.y, car.z + sz * 12);
    this.apply(dt);
    const sp = clamp(car.speed / 22, 0, 1);
    const fovT = M.fov + (portrait ? 10 : 0) + sp * 6 + (car.boost > 0 ? 5 : 0);
    this.setFov(dt, fovT);
  }

  /** Kenney-Kamera: folgt dem Auto weich, Richtung bleibt fest */
  followIso(dt, car, M) {
    const aspect = this.cam.aspect;
    const k = aspect < 0.8 ? 1.55 : aspect < 1.1 ? 1.3 : aspect < 1.45 ? 1.1 : 1;
    const sp = clamp(car.speed / 21, 0, 1);
    const zT = lerp(M.dist, M.distMax, sp) + (car.boost > 0 ? 2 : 0);
    // etwas vorausschauen, damit man sieht, was kommt
    const lead = 0.42;
    const tx = car.x + car.vx * lead, tz = car.z + car.vz * lead;
    if (!this.inited) { this.tgt.set(tx, car.y, tz); this.zoom = zT; this.inited = true; }
    this.zoom = damp(this.zoom, zT, 1.1, dt);
    this.tgt.x = damp(this.tgt.x, tx, 4.5, dt);
    this.tgt.z = damp(this.tgt.z, tz, 4.5, dt);
    this.tgt.y = damp(this.tgt.y, car.y + 0.4, 4, dt);
    this.pos.copy(this.tgt).addScaledVector(ISO_DIR, this.zoom * k);
    this.look.copy(this.tgt);
    this.focus.copy(this.tgt);
    this.apply(dt);
    this.setFov(dt, M.fov + (aspect < 0.8 ? 6 : 0));
  }

  apply(dt) {
    this.cam.position.copy(this.pos);
    if (this.shake > 0.001) {
      const s = this.shake;
      this.cam.position.x += (Math.random() - 0.5) * s;
      this.cam.position.y += (Math.random() - 0.5) * s;
      this.cam.position.z += (Math.random() - 0.5) * s;
      this.shake = damp(this.shake, 0, 9, dt);
    }
    this.cam.lookAt(this.look);
  }

  setFov(dt, fovT) {
    this.fov = damp(this.fov, fovT, 4, dt);
    if (Math.abs(this.cam.fov - this.fov) > 0.01) { this.cam.fov = this.fov; this.cam.updateProjectionMatrix(); }
  }

  /** Kamerafahrt fürs Menü / Zuschauen */
  cinematic(dt, car, world) {
    this.orbit += dt * 0.1;
    const r = 20, h = 14;
    const tx = car.x + Math.sin(this.orbit) * r, tz = car.z + Math.cos(this.orbit) * r;
    let ty = car.y + h;
    if (world) ty = Math.max(ty, world.heightAt(tx, tz) + 3);
    if (!this.inited) { this.pos.set(tx, ty, tz); this.look.set(car.x, car.y, car.z); this.inited = true; }
    const lp = 1 - Math.exp(-2.2 * dt);
    this.pos.x += (tx - this.pos.x) * lp; this.pos.y += (ty - this.pos.y) * lp; this.pos.z += (tz - this.pos.z) * lp;
    this.look.x += (car.x - this.look.x) * lp * 2; this.look.y += (car.y + 0.5 - this.look.y) * lp * 2; this.look.z += (car.z - this.look.z) * lp * 2;
    this.focus.copy(this.look);
    this.cam.position.copy(this.pos);
    this.cam.lookAt(this.look);
    const fovT = this.cam.aspect < 1 ? 62 : 48;
    if (Math.abs(this.cam.fov - fovT) > 0.01) { this.cam.fov = fovT; this.cam.updateProjectionMatrix(); }
  }

  bump(strength) { this.shake = Math.min(0.9, this.shake + strength); }
}
