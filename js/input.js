import { clamp, angleDiff } from './util.js';

const KEYMAP = {
  ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down',
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
  Space: 'hand', ShiftLeft: 'hand', ShiftRight: 'hand',
};
const ACTIONS = { KeyR: 'reset', KeyC: 'cam', Escape: 'pause', KeyP: 'pause', KeyM: 'mute', Backspace: 'reset' };

const approach = (v, t, d) => (v < t ? Math.min(t, v + d) : Math.max(t, v - d));

/**
 * Eingabe: Tastatur, Controller und Touch.
 * Touch arbeitet mit großen Zonen: linke Bildschirmhälfte = Lenken, rechte Hälfte = Pedale
 * (der Finger wählt jeweils das nächstgelegene Pedal, Wechseln durch Wischen ist möglich).
 */
export class Input {
  constructor() {
    this.keys = new Set();
    this.edges = new Set();
    this.kbSteer = 0;
    this.touchRaw = { steer: 0, gas: false, brake: false, drift: false, steering: false, sx: 0, sy: 0, mag: 0 };
    this.view = { fx: -0.7071, fz: -0.7071 };  // Blickrichtung der Kamera (für den Richtungs-Joystick)
    this.tSteer = 0;
    this.touchActive = false;
    this.touchEnabled = false;
    this.touchLayout = 'buttons';
    this.autoGas = false;
    this.assist = false;
    this.gp = { steer: 0, gas: 0, brake: 0, hand: false };
    this.gpPrev = [];
    this.state = { throttle: 0, brake: 0, steer: 0, handbrake: false };
    this.lastDevice = 'keyboard';
    this.touches = new Map();
    this.rects = null;
    const typing = (e) => e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA');
    window.addEventListener('keydown', (e) => {
      if (typing(e)) return;
      const k = KEYMAP[e.code];
      if (k) { this.keys.add(k); e.preventDefault(); this.lastDevice = 'keyboard'; }
      const a = ACTIONS[e.code];
      if (a && !e.repeat) this.edges.add(a);
    });
    window.addEventListener('keyup', (e) => {
      const k = KEYMAP[e.code];
      if (k) this.keys.delete(k);
    });
    window.addEventListener('blur', () => { this.keys.clear(); this.releaseTouch(); });
    window.addEventListener('resize', () => { this.rects = null; });
    window.addEventListener('orientationchange', () => { this.rects = null; this.releaseTouch(); });
    // iOS: Zoom-Gesten unterbinden
    document.addEventListener('gesturestart', (e) => e.preventDefault());
  }

  consume(a) {
    if (this.edges.has(a)) { this.edges.delete(a); return true; }
    return false;
  }

  clearEdges() { this.edges.clear(); }

  releaseTouch() {
    this.touches.clear();
    this.touchRaw.steer = 0; this.touchRaw.sx = this.touchRaw.sy = this.touchRaw.mag = 0;
    this.touchRaw.gas = this.touchRaw.brake = this.touchRaw.drift = this.touchRaw.steering = false;
    this.tSteer = 0;
    if (this.els) this.paintTouch();
  }

  setTouchEnabled(on) {
    this.touchEnabled = on;
    this.rects = null;
    if (!on) this.releaseTouch();
  }

  setLayout(layout) {
    this.touchLayout = layout === 'slider' || layout === 'buttons' ? layout : 'stick';
    if (this.els) {
      for (const k of ['slider', 'buttons', 'stick']) this.els.layer.classList.toggle('layout-' + k, this.touchLayout === k);
      if (this.els.hint) {
        this.els.hint.textContent = this.touchLayout === 'stick'
          ? 'Links: in die gewünschte Richtung ziehen · rechts: Bremse & Drift'
          : 'Linke Hälfte: lenken · rechte Hälfte: Pedale';
      }
    }
    this.rects = null;
  }

  setAutoGas(on) {
    this.autoGas = on;
    if (this.els) this.els.layer.classList.toggle('auto-gas', on);
    this.rects = null;
  }

  // ------------------------------------------------------------ Touch
  bindTouch(els) {
    this.els = els;
    const L = els.layer;
    const opt = { passive: false };
    L.addEventListener('touchstart', (e) => {
      e.preventDefault();
      if (!this.touchEnabled) return;
      for (const t of e.changedTouches) this.touchBegin(t.identifier, t.clientX, t.clientY);
      this.updateTouch();
    }, opt);
    L.addEventListener('touchmove', (e) => {
      e.preventDefault();
      for (const t of e.changedTouches) {
        const tr = this.touches.get(t.identifier);
        if (tr) { tr.x = t.clientX; tr.y = t.clientY; }
      }
      this.updateTouch();
    }, opt);
    const end = (e) => {
      e.preventDefault();
      for (const t of e.changedTouches) this.touches.delete(t.identifier);
      this.updateTouch();
    };
    L.addEventListener('touchend', end, opt);
    L.addEventListener('touchcancel', end, opt);
    L.addEventListener('contextmenu', (e) => e.preventDefault());
    // Maus (zum Testen am PC)
    L.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse' || !this.touchEnabled) return;
      try { L.setPointerCapture(e.pointerId); } catch { /* egal */ }
      this.touchBegin('m' + e.pointerId, e.clientX, e.clientY);
      this.updateTouch();
    });
    L.addEventListener('pointermove', (e) => {
      const t = this.touches.get('m' + e.pointerId);
      if (!t) return;
      t.x = e.clientX; t.y = e.clientY;
      this.updateTouch();
    });
    const mEnd = (e) => { if (this.touches.delete('m' + e.pointerId)) this.updateTouch(); };
    L.addEventListener('pointerup', mEnd);
    L.addEventListener('pointercancel', mEnd);
    this.setLayout(this.touchLayout);
    this.setAutoGas(this.autoGas);
  }

  measure() {
    const e = this.els;
    const r = (el) => { const b = el.getBoundingClientRect(); return { cx: b.left + b.width / 2, cy: b.top + b.height / 2, rad: Math.max(b.width, b.height) / 2, b, show: b.width > 0 }; };
    this.rects = { pad: r(e.pad), gas: r(e.gas), brake: r(e.brake), drift: r(e.drift), stick: e.stick ? r(e.stick) : null };
    return this.rects;
  }

  touchBegin(id, x, y) {
    const role = x < window.innerWidth * 0.5 ? 'steer' : 'pedal';
    // Joystick: Mittelpunkt dort, wo der Finger aufsetzt (schwebender Stick)
    this.touches.set(id, { role, x, y, x0: x, y0: y, t0: performance.now() });
    this.touchActive = true;
    this.lastDevice = 'touch';
  }

  nearestPedal(x, y, R) {
    let best = null, bd = Infinity;
    for (const name of ['gas', 'brake', 'drift']) {
      const p = R[name];
      if (!p.show) continue;
      const d = Math.hypot(x - p.cx, y - p.cy) / p.rad;
      if (d < bd) { bd = d; best = name; }
    }
    return bd < 2.4 ? best : null;
  }

  updateTouch() {
    const R = this.rects || this.measure();
    let steer = 0, steering = false, gas = false, brake = false, drift = false, newest = -1;
    for (const t of this.touches.values()) {
      if (t.role === 'steer') {
        if (t.t0 < newest) continue;
        newest = t.t0;
        steering = true;
        const pad = R.pad;
        if (this.touchLayout === 'stick') {
          const rad = Math.max(44, Math.min(70, window.innerHeight * 0.09));
          let dx = t.x - t.x0, dy = t.y - t.y0;
          const d = Math.hypot(dx, dy);
          if (d > rad * 1.25) { // Stick wandert mit dem Finger mit
            const k = (d - rad * 1.25) / d;
            t.x0 += dx * k; t.y0 += dy * k;
            dx = t.x - t.x0; dy = t.y - t.y0;
          }
          const m = Math.min(1, Math.hypot(dx, dy) / rad);
          const T0 = this.touchRaw;
          T0.mag = m;
          T0.sx = m > 0.01 ? dx / Math.hypot(dx, dy) : 0;
          T0.sy = m > 0.01 ? dy / Math.hypot(dx, dy) : 0;
          T0.ox = t.x0; T0.oy = t.y0; T0.rad = rad;
          steer = 0;
        } else if (this.touchLayout === 'slider') {
          let v = (t.x - pad.cx) / (pad.b.width * 0.38);
          if (Math.abs(v) < 0.1) v = 0;
          steer = clamp(v, -1, 1);
        } else {
          steer = t.x < pad.cx ? -1 : 1;
        }
      } else {
        const p = this.nearestPedal(t.x, t.y, R);
        if (p === 'gas') gas = true;
        else if (p === 'brake') brake = true;
        else if (p === 'drift') drift = true;
      }
    }
    const T = this.touchRaw;
    T.steer = steer; T.steering = steering; T.gas = gas; T.brake = brake; T.drift = drift;
    if (!steering) T.mag = T.sx = T.sy = 0;
    this.paintTouch();
  }

  paintTouch() {
    const e = this.els, T = this.touchRaw;
    if (!e) return;
    e.left.classList.toggle('on', T.steering && T.steer < -0.05);
    e.right.classList.toggle('on', T.steering && T.steer > 0.05);
    e.gas.classList.toggle('on', T.gas);
    e.brake.classList.toggle('on', T.brake);
    e.drift.classList.toggle('on', T.drift);
    if (e.knob) {
      const w = this.rects ? this.rects.pad.b.width : 200;
      e.knob.style.transform = `translate(calc(-50% + ${(T.steering ? T.steer : 0) * w * 0.36}px), -50%)`;
    }
    if (e.stick && this.touchLayout === 'stick') {
      const on = T.steering && T.ox != null;
      e.stick.classList.toggle('on', on);
      e.stick.style.left = on ? `${T.ox}px` : '';
      e.stick.style.top = on ? `${T.oy}px` : '';
      const r = T.rad || 56;
      e.sknob.style.transform = `translate(calc(-50% + ${T.sx * T.mag * r}px), calc(-50% + ${T.sy * T.mag * r}px))`;
    }
  }

  // ------------------------------------------------------------ Controller
  pollGamepad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    let pad = null;
    for (const p of pads) if (p && p.connected) { pad = p; break; }
    if (!pad) { this.gp.steer = 0; this.gp.gas = 0; this.gp.brake = 0; this.gp.hand = false; return; }
    const ax = pad.axes[0] || 0;
    const b = (i) => (pad.buttons[i] ? pad.buttons[i].value || (pad.buttons[i].pressed ? 1 : 0) : 0);
    this.gp.steer = Math.abs(ax) > 0.14 ? (ax - Math.sign(ax) * 0.14) / 0.86 : 0;
    this.gp.gas = Math.max(b(7), b(0));
    this.gp.brake = Math.max(b(6), b(2));
    this.gp.hand = b(1) > 0.5 || b(5) > 0.5;
    const edge = (i, a) => { const v = b(i) > 0.5; if (v && !this.gpPrev[i]) this.edges.add(a); this.gpPrev[i] = v; };
    edge(9, 'pause'); edge(3, 'cam'); edge(8, 'reset');
    if (this.gp.gas || this.gp.brake || this.gp.steer) this.lastDevice = 'gamepad';
  }

  /** car (optional) wird für die Lenkhilfe gebraucht */
  read(dt, car) {
    this.pollGamepad();
    const k = this.keys;
    const target = (k.has('right') ? 1 : 0) - (k.has('left') ? 1 : 0);
    const rate = target === 0 ? 8 : (Math.sign(target) !== Math.sign(this.kbSteer) && this.kbSteer !== 0 ? 9 : 4.8);
    this.kbSteer = approach(this.kbSteer, target, rate * dt);
    const T = this.touchRaw;
    const tRate = this.touchLayout === 'slider' ? 10 : (T.steer === 0 ? 9 : (Math.sign(T.steer) !== Math.sign(this.tSteer) && this.tSteer !== 0 ? 10 : 5.5));
    this.tSteer = approach(this.tSteer, T.steering ? T.steer : 0, tRate * dt);

    let steer = this.kbSteer;
    if (Math.abs(this.tSteer) > Math.abs(steer)) steer = this.tSteer;
    if (Math.abs(this.gp.steer) > Math.abs(steer)) steer = this.gp.steer;
    let thr = Math.max(k.has('up') ? 1 : 0, T.gas ? 1 : 0, this.gp.gas);
    const brk = Math.max(k.has('down') ? 1 : 0, T.brake ? 1 : 0, this.gp.brake);
    const hand = k.has('hand') || T.drift || this.gp.hand;
    if (this.autoGas && this.lastDevice === 'touch' && this.touchActive && brk === 0) thr = 1;
    // Richtungs-Joystick: Fahrzeug dreht in die gezeigte Bildschirmrichtung
    if (this.touchLayout === 'stick' && T.steering && T.mag > 0.2 && car) {
      const fx = this.view.fx, fz = this.view.fz;
      const rx = -fz, rz = fx;  // Bildschirm rechts
      const dx = rx * T.sx - fx * T.sy, dz = rz * T.sx - fz * T.sy;
      const want = Math.atan2(dx, dz);
      const fwd = car.vF > -1;
      let err = angleDiff(car.h, want);
      if (!fwd) err = angleDiff(car.h, want + Math.PI);
      const st = clamp(-err * 2.3, -1, 1) * (fwd ? 1 : -1);
      steer = Math.abs(steer) > Math.abs(st) ? steer : st;
      if (!this.autoGas && brk === 0) thr = Math.max(thr, clamp((T.mag - 0.2) / 0.55, 0, 1));
    }

    // Lenkhilfe: weniger Lenkeinschlag bei hohem Tempo + automatisches Gegenlenken beim Rutschen
    if (this.assist && car) {
      // (Kenney-Fahrphysik: Rutschen gehört zum Kurvenfahren -> nur sanft eingreifen)
      const sp = clamp(car.speed / (car.stats ? car.stats.maxSpeed : 21), 0, 1);
      steer *= 1 - 0.18 * sp * sp;
      if (!hand && car.speed > 6 && Math.abs(steer) < 0.25) steer += clamp(car.vR * 0.04, -0.25, 0.25);
    }
    const s = this.state;
    s.throttle = thr;
    s.brake = brk;
    s.steer = clamp(steer, -1, 1);
    s.handbrake = hand;
    return s;
  }
}
