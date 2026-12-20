import { KENNEY, fetchKenneySounds } from './kenney.js';

// Motor, Rutschen und Aufprall: Sounds aus Kenneys Kit. Wetter, Signale usw.: synthetisch.
export class AudioFX {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.volume = 0.7;
    this.ready = false;
    this.engineKind = 'truck';
    this.buf = {};
    this.sampled = false;
  }

  /** Kenney-Sounds dekodieren und Schleifen starten */
  loadSamples() {
    const c = this.ctx;
    fetchKenneySounds().then(() => Promise.all(Object.entries(KENNEY.audio).map(([k, ab]) => new Promise((res) => {
      if (!ab) { res(); return; }
      try {
        c.decodeAudioData(ab.slice(0), (b) => { this.buf[k] = b; res(); }, () => res());
      } catch { res(); }
    })))).then(() => {
      if (!this.buf.engine) return;
      this.engS = this.loopNode(this.engineKind === 'moto' && this.buf.engineMoto ? this.buf.engineMoto : this.buf.engine, 0.06);
      if (this.buf.skid) this.skidS = this.loopNode(this.buf.skid, 0.05);
      this.sampled = true;
      this.engGain.gain.setTargetAtTime(0, c.currentTime, 0.05);
    }).catch(() => {});
  }

  loopNode(buffer, trim) {
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.loopStart = Math.min(trim, buffer.duration * 0.1);
    src.loopEnd = Math.max(src.loopStart + 0.1, buffer.duration - trim);
    const g = c.createGain();
    g.gain.value = 0;
    src.connect(g).connect(this.master);
    src.start(0, src.loopStart);
    return { src, g };
  }

  setEngine(kind) {
    if (kind === this.engineKind) return;
    this.engineKind = kind;
    if (!this.sampled || !this.engS) return;
    const b = kind === 'moto' && this.buf.engineMoto ? this.buf.engineMoto : this.buf.engine;
    try { this.engS.src.stop(); } catch { /* egal */ }
    this.engS.src.disconnect(); this.engS.g.disconnect();
    this.engS = this.loopNode(b, 0.06);
  }

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try { this.ctx = new AC(); } catch { return; }
    const c = this.ctx;
    this.master = c.createGain();
    this.master.gain.value = this.enabled ? this.volume : 0;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4;
    this.master.connect(comp).connect(c.destination);

    // Motor: Sägezahn + Rechteck durch Tiefpass
    this.engGain = c.createGain(); this.engGain.gain.value = 0;
    this.engFilter = c.createBiquadFilter(); this.engFilter.type = 'lowpass'; this.engFilter.frequency.value = 600; this.engFilter.Q.value = 2.5;
    this.osc1 = c.createOscillator(); this.osc1.type = 'sawtooth';
    this.osc2 = c.createOscillator(); this.osc2.type = 'square';
    this.osc3 = c.createOscillator(); this.osc3.type = 'sine';
    const g2 = c.createGain(); g2.gain.value = 0.35;
    const g3 = c.createGain(); g3.gain.value = 0.6;
    this.osc1.connect(this.engFilter); this.osc2.connect(g2).connect(this.engFilter); this.osc3.connect(g3).connect(this.engFilter);
    this.engFilter.connect(this.engGain).connect(this.master);
    this.osc1.start(); this.osc2.start(); this.osc3.start();

    // Rauschen für Reifen / Wind
    const len = c.sampleRate * 2;
    const buf = c.createBuffer(1, len, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;
    const mk = (type, f, q) => {
      const src = c.createBufferSource(); src.buffer = buf; src.loop = true;
      const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q;
      const g = c.createGain(); g.gain.value = 0;
      src.connect(fl).connect(g).connect(this.master);
      src.start();
      return { g, fl };
    };
    this.skid = mk('bandpass', 2100, 3.5);
    this.wind = mk('lowpass', 450, 0.7);
    this.rainN = mk('highpass', 3000, 0.4);
    this.rainLow = mk('lowpass', 380, 0.6);
    this.storm = mk('lowpass', 260, 1.2);
    this.ready = true;
    this.loadSamples();
  }

  setEnabled(on) {
    this.enabled = on;
    if (this.master) this.master.gain.setTargetAtTime(on ? this.volume : 0, this.ctx.currentTime, 0.05);
  }

  setVolume(v) {
    this.volume = v;
    if (this.master && this.enabled) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }

  /** speedN 0..1, thr 0..1, slip 0..1 */
  /** Wettergeräusche: rain 0..1.6, wind 0..1 */
  weather(rain, wind, ambient) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const k = ambient ? 1 : 0.4;
    this.rainN.g.gain.setTargetAtTime(rain * 0.045 * k, t, 0.5);
    this.rainLow.g.gain.setTargetAtTime(rain * 0.07 * k, t, 0.5);
    this.storm.g.gain.setTargetAtTime(wind * 0.16 * k, t, 0.6);
    this.storm.fl.frequency.setTargetAtTime(200 + wind * 380, t, 0.6);
  }

  thunder(power = 1) {
    if (!this.ready) return;
    const c = this.ctx, t = c.currentTime;
    const src = c.createBufferSource(); src.buffer = this.noiseBuf; src.loop = true;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1200, t); lp.frequency.exponentialRampToValueAtTime(110, t + 2.8);
    const g = c.createGain();
    const v = Math.min(0.7, 0.5 * power);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(v, t + 0.05);
    let tt = t + 0.25;
    for (let i = 0; i < 6; i++) { g.gain.setTargetAtTime(v * (0.25 + Math.random() * 0.6), tt, 0.12); tt += 0.2 + Math.random() * 0.45; }
    g.gain.setTargetAtTime(0.0001, tt, 0.9);
    src.connect(lp).connect(g).connect(this.master);
    src.start(t, Math.random() * 1.5); src.stop(tt + 4.5);
  }

  splash() {
    if (!this.ready) return;
    const c = this.ctx, t = c.currentTime;
    const src = c.createBufferSource(); src.buffer = this.noiseBuf;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 0.9;
    bp.frequency.setValueAtTime(1800, t); bp.frequency.exponentialRampToValueAtTime(500, t + 0.35);
    const g = c.createGain();
    g.gain.setValueAtTime(0.26, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
    src.connect(bp).connect(g).connect(this.master);
    src.start(t, Math.random()); src.stop(t + 0.5);
  }

  gust() {
    if (!this.ready) return;
    const c = this.ctx, t = c.currentTime;
    const src = c.createBufferSource(); src.buffer = this.noiseBuf; src.loop = true;
    const lp = c.createBiquadFilter(); lp.type = 'bandpass'; lp.Q.value = 0.7;
    lp.frequency.setValueAtTime(250, t); lp.frequency.exponentialRampToValueAtTime(900, t + 1.0); lp.frequency.exponentialRampToValueAtTime(260, t + 2.4);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.18, t + 0.7); g.gain.exponentialRampToValueAtTime(0.0001, t + 2.6);
    src.connect(lp).connect(g).connect(this.master);
    src.start(t, Math.random()); src.stop(t + 2.7);
  }

  update(speedN, thr, slip, boost, active) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    if (this.sampled) {
      // wie im Kit: Tonhöhe folgt der Geschwindigkeit, Lautstärke Tempo + Gas
      const rate = 0.55 + Math.min(1.2, speedN) * 1.75 + (thr > 0.1 ? 0.18 : 0) + (boost ? 0.12 : 0);
      const db = -15 + Math.min(1.5, speedN + thr * 0.5) / 1.5 * 10;
      this.engS.src.playbackRate.setTargetAtTime(active ? rate : 0.5, t, 0.12);
      this.engS.g.gain.setTargetAtTime(active ? Math.pow(10, db / 20) * 0.9 : 0, t, 0.1);
      if (this.skidS) {
        this.skidS.g.gain.setTargetAtTime(active ? Math.min(0.55, slip * 0.6) : 0, t, slip > 0 ? 0.04 : 0.09);
        this.skidS.src.playbackRate.setTargetAtTime(0.9 + Math.min(1, speedN) * 0.35, t, 0.1);
      }
      this.skid.g.gain.setTargetAtTime(0, t, 0.05);
      this.wind.g.gain.setTargetAtTime(active ? speedN * speedN * 0.07 : 0, t, 0.2);
      return;
    }
    const gears = [0, 0.18, 0.36, 0.55, 0.75, 1.0];
    let g = 0;
    while (g < gears.length - 2 && speedN > gears[g + 1]) g++;
    const inGear = (speedN - gears[g]) / (gears[g + 1] - gears[g]);
    const rpm = active ? Math.min(1.1, 0.22 + inGear * 0.78 + thr * 0.06) : 0.2;
    const f = 42 + rpm * 120 + (boost ? 14 : 0);
    this.osc1.frequency.setTargetAtTime(f, t, 0.03);
    this.osc2.frequency.setTargetAtTime(f * 0.5, t, 0.03);
    this.osc3.frequency.setTargetAtTime(f * 0.25, t, 0.03);
    this.engFilter.frequency.setTargetAtTime(380 + rpm * 1300 + thr * 700, t, 0.05);
    this.engGain.gain.setTargetAtTime(active ? 0.06 + thr * 0.07 + speedN * 0.03 : 0.0, t, 0.08);
    this.skid.g.gain.setTargetAtTime(active ? Math.min(0.2, slip * 0.22) : 0, t, 0.05);
    this.wind.g.gain.setTargetAtTime(active ? speedN * speedN * 0.12 : 0, t, 0.2);
  }

  /** dumpfer Schlag (Bodenwelle) */
  thump(power = 1) {
    if (!this.ready) return;
    const c = this.ctx, t = c.currentTime;
    if (this.buf.impact) { this.playBuf(this.buf.impact, 0.12 + power * 0.25, 0.6); return; }
    const o = c.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(120, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.18);
    const g = c.createGain();
    g.gain.setValueAtTime(0.25 * power, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    o.connect(g).connect(this.master);
    o.start(t); o.stop(t + 0.25);
  }

  playBuf(buffer, vol, rate = 1) {
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = rate;
    const g = c.createGain();
    g.gain.value = vol;
    src.connect(g).connect(this.master);
    src.start();
  }

  impact(strength) {
    if (!this.ready) return;
    const c = this.ctx, t = c.currentTime;
    if (this.buf.impact) {
      // Kit: Lautstärke -20..0 dB je nach Aufprallgeschwindigkeit
      const db = Math.max(-20, Math.min(0, -20 + strength / 6 * 20));
      this.playBuf(this.buf.impact, Math.pow(10, db / 20) * 0.9, 0.92 + Math.random() * 0.16);
      return;
    }
    const src = c.createBufferSource(); src.buffer = this.noiseBuf;
    const fl = c.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.value = 500 + strength * 60;
    const g = c.createGain();
    const v = Math.min(0.5, 0.06 + strength * 0.025);
    g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
    src.connect(fl).connect(g).connect(this.master);
    src.start(t, Math.random()); src.stop(t + 0.3);
  }

  beep(freq, dur = 0.18, vol = 0.18) {
    if (!this.ready) return;
    const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator(); o.type = 'square'; o.frequency.value = freq;
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t); o.stop(t + dur + 0.02);
  }

  whoosh() {
    if (!this.ready) return;
    const c = this.ctx, t = c.currentTime;
    const src = c.createBufferSource(); src.buffer = this.noiseBuf;
    const fl = c.createBiquadFilter(); fl.type = 'bandpass'; fl.Q.value = 1.2;
    fl.frequency.setValueAtTime(400, t); fl.frequency.exponentialRampToValueAtTime(3000, t + 0.4);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.08); g.gain.exponentialRampToValueAtTime(0.001, t + 0.6);
    src.connect(fl).connect(g).connect(this.master);
    src.start(t); src.stop(t + 0.65);
  }

  fanfare() {
    if (!this.ready) return;
    [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => this.beep(f, 0.22, 0.14), i * 140));
  }
}
