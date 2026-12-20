// Bildschirm-Effekte: Regentropfen auf der Kamera, Frost am Rand, Blitz, Boost-Linien, Aufprall
function dropSprite() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(32, 34, 4, 32, 32, 30);
  g.addColorStop(0, 'rgba(255,255,255,0.10)');
  g.addColorStop(0.6, 'rgba(210,225,240,0.16)');
  g.addColorStop(0.86, 'rgba(30,40,55,0.32)');
  g.addColorStop(1, 'rgba(30,40,55,0)');
  x.fillStyle = g;
  x.beginPath(); x.arc(32, 32, 30, 0, Math.PI * 2); x.fill();
  const h = x.createRadialGradient(24, 22, 0, 24, 22, 11);
  h.addColorStop(0, 'rgba(255,255,255,0.85)');
  h.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = h;
  x.beginPath(); x.arc(24, 22, 11, 0, Math.PI * 2); x.fill();
  x.strokeStyle = 'rgba(255,255,255,0.25)';
  x.lineWidth = 2;
  x.beginPath(); x.arc(32, 32, 25, 0.6, 2.4); x.stroke();
  return c;
}

function frostImage() {
  const w = 512, h = 512;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = c.getContext('2d');
  const edge = (px, py) => Math.min(px, py, w - px, h - py);
  x.lineCap = 'round';
  for (let k = 0; k < 260; k++) {
    let px, py;
    const side = Math.floor(Math.random() * 4);
    const t = Math.random();
    if (side === 0) { px = t * w; py = Math.random() * 40; }
    else if (side === 1) { px = t * w; py = h - Math.random() * 40; }
    else if (side === 2) { px = Math.random() * 40; py = t * h; }
    else { px = w - Math.random() * 40; py = t * h; }
    let a = Math.atan2(h / 2 - py, w / 2 - px) + (Math.random() - 0.5) * 1.6;
    const len = 18 + Math.random() * 70;
    x.strokeStyle = `rgba(235,245,255,${0.25 + Math.random() * 0.35})`;
    x.lineWidth = 0.6 + Math.random() * 1.4;
    for (let s = 0; s < 4; s++) {
      const l = len / (s + 1.5);
      const nx = px + Math.cos(a) * l, ny = py + Math.sin(a) * l;
      if (edge(nx, ny) > 140) break;
      x.beginPath(); x.moveTo(px, py); x.lineTo(nx, ny); x.stroke();
      for (const b of [-0.8, 0.8]) {
        x.beginPath(); x.moveTo((px + nx) / 2, (py + ny) / 2);
        x.lineTo((px + nx) / 2 + Math.cos(a + b) * l * 0.45, (py + ny) / 2 + Math.sin(a + b) * l * 0.45); x.stroke();
      }
      px = nx; py = ny; a += (Math.random() - 0.5) * 0.9;
    }
  }
  const g = x.createRadialGradient(w / 2, h / 2, w * 0.25, w / 2, h / 2, w * 0.72);
  g.addColorStop(0, 'rgba(230,240,255,0)');
  g.addColorStop(1, 'rgba(230,240,255,0.55)');
  x.fillStyle = g;
  x.fillRect(0, 0, w, h);
  return c.toDataURL('image/png');
}

export class ScreenFX {
  constructor() {
    this.el = document.getElementById('fx');
    this.cv = document.getElementById('fx-drops');
    this.ctx = this.cv.getContext('2d');
    this.frost = document.getElementById('fx-frost');
    this.flashEl = document.getElementById('fx-flash');
    this.speedEl = document.getElementById('fx-speed');
    this.hitEl = document.getElementById('fx-hit');
    this.sprite = dropSprite();
    this.drops = [];
    this.rain = 0;
    this.enabled = true;
    this.scale = 0.6;
    this.acc = 0;
    this.hitV = 0;
    this.frame = 0;
    this.frostUrl = null;
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    this.cv.width = Math.max(1, Math.round(window.innerWidth * this.scale));
    this.cv.height = Math.max(1, Math.round(window.innerHeight * this.scale));
  }

  setWeather(world, quality) {
    this.scale = quality === 'low' ? 0.45 : quality === 'high' ? 0.75 : 0.6;
    this.maxDrops = quality === 'low' ? 30 : quality === 'high' ? 90 : 55;
    this.resize();
    this.drops.length = 0;
    this.rain = world && world.rain ? (world.storm ? 1.6 : 1) : 0;
    let frost = 0;
    if (world) {
      if (world.blizzard) frost = 0.95;
      else if (world.snow) frost = 0.6;
      else if (world.biome.ice) frost = 0.3;
    }
    if (frost > 0 && !this.frostUrl) {
      this.frostUrl = frostImage();
      this.frost.style.backgroundImage = `url(${this.frostUrl})`;
    }
    this.frostLevel = frost;
    this.apply();
  }

  setEnabled(on) { this.enabled = on; this.apply(); }

  apply() {
    const on = this.enabled;
    this.frost.style.opacity = on ? String(this.frostLevel || 0) : '0';
    this.cv.style.display = on && this.rain > 0 ? 'block' : 'none';
    if (!on) { this.flashEl.style.opacity = '0'; }
  }

  show(on) { this.el.classList.toggle('hidden', !on); if (!on) { this.drops.length = 0; this.ctx.clearRect(0, 0, this.cv.width, this.cv.height); } }

  flash(v) { this.flashEl.style.opacity = this.enabled ? String(Math.min(0.75, v * 0.6)) : '0'; }

  hit(strength) {
    this.hitV = Math.min(1, Math.max(this.hitV, strength * 0.08));
  }

  splash(n = 22) {
    if (!this.enabled || !this.rain) return;
    const W = this.cv.width, H = this.cv.height, s = this.scale;
    for (let i = 0; i < n; i++) this.addDrop(Math.random() * W, H * (0.35 + Math.random() * 0.65), (6 + Math.random() * 18) * s);
  }

  addDrop(x, y, r) {
    if (this.drops.length >= this.maxDrops * 1.5) this.drops.shift();
    this.drops.push({ x, y, r, life: 0, max: 2 + Math.random() * 3.5, vx: 0, vy: 0, slide: Math.random() < 0.4 });
  }

  update(dt, speedN, boosting, active) {
    this.frame++;
    this.speedEl.classList.toggle('on', this.enabled && boosting && active);
    if (this.hitV > 0.01) { this.hitV *= Math.exp(-5 * dt); this.hitEl.style.opacity = this.enabled ? this.hitV.toFixed(2) : '0'; }
    else if (this.hitEl.style.opacity !== '0') this.hitEl.style.opacity = '0';
    if (!this.enabled || !this.rain) return;
    const W = this.cv.width, H = this.cv.height, s = this.scale;
    if (active) {
      this.acc += this.rain * (5 + speedN * 9) * dt;
      while (this.acc > 1) {
        this.acc -= 1;
        if (this.drops.length < this.maxDrops) this.addDrop(Math.random() * W, Math.random() * H * 0.9, (4 + Math.random() * 12) * s);
      }
    }
    const cx = W / 2, cy = H * 0.45;
    const D = this.drops;
    let w = 0;
    for (let i = 0; i < D.length; i++) {
      const d = D[i];
      d.life += dt;
      if (speedN > 0.25) {
        const dx = d.x - cx, dy = d.y - cy, l = Math.hypot(dx, dy) || 1;
        const k = (speedN - 0.2) * 1100 * s * dt;
        d.vx += (dx / l) * k; d.vy += (dy / l) * k;
      } else if (d.slide) {
        d.vy = Math.min(d.vy + 40 * s * dt, 90 * s);
      }
      d.x += d.vx * dt; d.y += d.vy * dt;
      if (d.life < d.max && d.x > -40 && d.x < W + 40 && d.y > -40 && d.y < H + 40) D[w++] = d;
    }
    D.length = w;
    if (this.frame % 2 && D.length) return;
    const c = this.ctx;
    c.clearRect(0, 0, W, H);
    for (const d of D) {
      const a = Math.min(1, d.life / 0.15) * Math.min(1, (d.max - d.life) / 0.6);
      c.globalAlpha = a;
      const sp = Math.hypot(d.vx, d.vy);
      if (sp > 40 * s) {
        const stretch = Math.min(4, 1 + sp / (120 * s));
        c.save();
        c.translate(d.x, d.y);
        c.rotate(Math.atan2(d.vy, d.vx));
        c.drawImage(this.sprite, -d.r * stretch, -d.r * 0.8, d.r * 2 * stretch, d.r * 1.6);
        c.restore();
      } else c.drawImage(this.sprite, d.x - d.r, d.y - d.r, d.r * 2, d.r * 2);
    }
    c.globalAlpha = 1;
  }
}
