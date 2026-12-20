import { BIOMES, TIMES, WEATHERS, CAR_TYPES, CAR_COLORS, QUALITY, CONFIG } from './config.js';
import { fmtTime, escapeHTML } from './util.js';
import { generateLayout, drawLayoutPreview } from './track.js';
import { CAM_MODES } from './camera.js';
import { renderCarThumb, KENNEY } from './kenney.js';

const $ = (id) => document.getElementById(id);

function seg(el, options, value, onChange, disabled = false) {
  el.innerHTML = options.map((o) => `<button type="button" class="seg-b${String(o.v) === String(value) ? ' on' : ''}" data-v="${escapeHTML(o.v)}"${disabled ? ' disabled' : ''}>${escapeHTML(o.label)}</button>`).join('');
  el.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b || disabled) return;
    el.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    onChange(b.dataset.v);
  };
}

function stepper(el, value, min, max, onChange, disabled = false) {
  el.innerHTML = `<button type="button" data-d="-1"${disabled ? ' disabled' : ''} aria-label="weniger">−</button><span>${value}</span><button type="button" data-d="1"${disabled ? ' disabled' : ''} aria-label="mehr">+</button>`;
  let v = value;
  el.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b || disabled) return;
    v = Math.max(min, Math.min(max, v + Number(b.dataset.d)));
    el.querySelector('span').textContent = v;
    onChange(v);
  };
}

export class UI {
  constructor(game) {
    this.game = game;
    this.els = {};
    this.flashT = null;
    this.msgQueue = [];
    this.lastHud = {};
    this.bindMenu();
    this.bindOverlays();
    this.mini = $('minimap');
    this.miniCtx = this.mini.getContext('2d');
    this.miniBg = null;
  }

  // ------------------------------------------------------------ Bildschirme
  showLoading(text) {
    $('loading').classList.add('show');
    this.setLoading(0, text);
  }
  setLoading(p, text) {
    $('load-bar').style.width = `${Math.round(p * 100)}%`;
    if (text) $('load-text').textContent = text;
  }
  hideLoading() { $('loading').classList.remove('show'); }

  showMenu(panel = 'p-main') {
    $('menu').classList.add('show');
    document.body.classList.remove('racing');
    this.go(panel);
    this.showHUD(false);
    this.showTouch(false);
  }
  hideMenu() { $('menu').classList.remove('show'); }

  go(id) {
    document.querySelectorAll('#menu .panel').forEach((p) => p.classList.toggle('show', p.id === id));
    this.panel = id;
    if (id === 'p-solo') this.renderRaceForm($('solo-form'), this.game.settings.race, (r) => { this.game.settings.race = r; this.game.saveSettings(); }, false);
    if (id === 'p-settings') this.renderSettings();
    if (id === 'p-mp') {
      $('mp-status').textContent = '';
      const code = $('in-code');
      if (!code.value && this.game.pendingRoom) code.value = this.game.pendingRoom;
    }
    const scroller = document.querySelector('#menu .menu-side');
    if (scroller) scroller.scrollTop = 0;
  }

  showHUD(on) { $('hud').classList.toggle('hidden', !on); document.body.classList.toggle('racing', on); }
  showTouch(on) {
    $('touch').classList.toggle('hidden', !on);
    this.game.input.rects = null;
    const hint = $('t-hint');
    if (on) {
      hint.classList.remove('gone');
      clearTimeout(this.hintT);
      this.hintT = setTimeout(() => hint.classList.add('gone'), 5000);
    }
  }

  // ------------------------------------------------------------ Hauptmenü
  bindMenu() {
    const g = this.game;
    document.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => { g.audio.unlock(); this.go(b.dataset.go); }));
    const name = $('in-name');
    name.value = g.settings.name;
    name.addEventListener('input', () => {
      g.settings.name = name.value.replace(/[<>]/g, '').slice(0, 14) || 'Spieler';
      g.saveSettings();
      g.onCarChanged();
    });
    this.renderGarage();
    $('btn-solo-start').addEventListener('click', () => { g.audio.unlock(); g.startSolo(); });
    $('btn-host').addEventListener('click', () => { g.audio.unlock(); g.hostRoom(); });
    $('btn-join').addEventListener('click', () => { g.audio.unlock(); g.joinRoom($('in-code').value.trim()); });
    $('in-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('btn-join').click(); });
    $('in-code').addEventListener('input', (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
    $('btn-copy').addEventListener('click', () => this.copyInvite());
    $('btn-share').addEventListener('click', () => this.shareInvite());
    if (!navigator.share) $('btn-share').style.display = 'none';
    $('btn-lobby-start').addEventListener('click', () => g.hostStartRace());
    $('btn-leave').addEventListener('click', () => g.leaveRoom());
    const fs = $('btn-fullscreen');
    if (fs) {
      if (!document.fullscreenEnabled) fs.style.display = 'none';
      fs.addEventListener('click', () => g.toggleFullscreen());
    }
  }

  renderGarage() {
    const g = this.game;
    const el = $('car-types');
    el.innerHTML = Object.entries(CAR_TYPES).map(([v, t]) => `<button type="button" class="car-b${v === g.settings.carType ? ' on' : ''}" data-v="${v}" aria-label="${escapeHTML(t.label)}"><span class="thumb"></span><b>${escapeHTML(t.label)}</b></button>`).join('');
    el.onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      el.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      g.settings.carType = b.dataset.v; g.saveSettings(); g.onCarChanged();
    };
    const sw = $('car-colors');
    sw.innerHTML = CAR_COLORS.map((c) => `<button type="button" class="sw${c === g.settings.carColor ? ' on' : ''}" data-c="${c}" style="--c:${c}" aria-label="Farbe ${c}"></button>`).join('');
    sw.onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      sw.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      g.settings.carColor = b.dataset.c; g.saveSettings(); g.onCarChanged();
      this.renderThumbs();
    };
    this.renderThumbs();
  }

  /** Vorschaubilder der Kenney-Fahrzeuge in der gewählten Farbe */
  renderThumbs() {
    if (!KENNEY.ready) return;
    const g = this.game;
    clearTimeout(this.thumbT);
    this.thumbT = setTimeout(() => {
      document.querySelectorAll('#car-types .car-b').forEach((b) => {
        const url = renderCarThumb(g.renderer, b.dataset.v, g.settings.carColor);
        if (url) b.querySelector('.thumb').style.backgroundImage = `url(${url})`;
      });
    }, 30);
  }

  renderRaceForm(el, race, onChange, readOnly) {
    const r = { ...race };
    el.innerHTML = `
      <div class="field"><label>Welt</label><div class="seg wrap" data-k="biome"></div></div>
      <div class="field"><label>Tageszeit</label><div class="seg" data-k="time"></div></div>
      <div class="field"><label>Wetter</label><div class="seg wrap" data-k="weather"></div></div>
      <div class="field two">
        <div><label>Runden</label><div class="stepper" data-k="laps"></div></div>
        <div><label>KI-Gegner</label><div class="stepper" data-k="bots"></div></div>
      </div>
      <div class="field"><label>Strecke Nr.</label>
        <div class="seed"><input type="number" inputmode="numeric" min="0" max="99999" data-k="seed" ${readOnly ? 'disabled' : ''}>
        <button type="button" class="btn small" data-act="dice" ${readOnly ? 'disabled' : ''}>Zufall</button>
        <button type="button" class="btn small" data-act="orig" ${readOnly ? 'disabled' : ''} title="Original-Kurs aus Kenneys Starter Kit">Original</button>
        <canvas class="preview" width="216" height="144"></canvas></div>
        <p class="hint small" data-k="tname"></p>
      </div>`;
    const fire = () => onChange({ ...r });
    const q = (k) => el.querySelector(`[data-k="${k}"]`);
    seg(q('biome'), Object.entries(BIOMES).map(([v, b]) => ({ v, label: b.label })), r.biome, (v) => {
      r.biome = v;
      if (v === 'winter' && r.weather === 'rain') r.weather = 'snow';
      if (v === 'winter' && r.weather === 'storm') r.weather = 'blizzard';
      fire();
      this.renderRaceForm(el, r, onChange, readOnly);
    }, readOnly);
    seg(q('time'), Object.entries(TIMES).map(([v, t]) => ({ v, label: t.label })), r.time, (v) => { r.time = v; fire(); }, readOnly);
    seg(q('weather'), Object.entries(WEATHERS).map(([v, t]) => ({ v, label: t.label })), r.weather, (v) => { r.weather = v; fire(); }, readOnly);
    stepper(q('laps'), r.laps, 1, 20, (v) => { r.laps = v; fire(); }, readOnly);
    stepper(q('bots'), r.bots, 0, 7, (v) => { r.bots = v; fire(); }, readOnly);
    const seedIn = q('seed');
    seedIn.value = r.seed;
    const cv = el.querySelector('canvas.preview');
    const tname = q('tname');
    const drawPrev = () => {
      const info = this.drawPreview(cv, r.seed);
      tname.textContent = r.seed === 0 ? 'Original-Kurs aus Kenneys Starter Kit' : info ? `${info.tiles} Kacheln · ${info.corners} Kurven · ${Math.round(info.length * CONFIG.SPEED_KMH / 3.6)} m` : '';
    };
    seedIn.addEventListener('change', () => {
      r.seed = Math.max(0, Math.min(99999, Math.floor(Number(seedIn.value) || 0)));
      seedIn.value = r.seed;
      fire(); drawPrev();
    });
    el.querySelector('[data-act="dice"]').addEventListener('click', () => {
      r.seed = 1 + Math.floor(Math.random() * 99998);
      seedIn.value = r.seed;
      fire(); drawPrev();
    });
    el.querySelector('[data-act="orig"]').addEventListener('click', () => {
      r.seed = 0;
      seedIn.value = r.seed;
      fire(); drawPrev();
    });
    drawPrev();
  }

  drawPreview(cv, seed) {
    const ctx = cv.getContext('2d');
    const w = cv.width, h = cv.height;
    ctx.clearRect(0, 0, w, h);
    try {
      const lay = generateLayout(seed);
      const S = drawLayoutPreview(ctx, lay, w, h);
      const corners = lay.cells.filter((c, k, a) => {
        const p = a[(k - 1 + a.length) % a.length], n = a[(k + 1) % a.length];
        return p[0] !== n[0] && p[1] !== n[1];
      }).length;
      return { tiles: lay.cells.length, corners, length: S ? S.length : lay.cells.length * CONFIG.TILE };
    } catch (e) { console.warn(e); return null; }
  }

  renderSettings() {
    const g = this.game, s = g.settings;
    seg($('set-quality'), [{ v: 'auto', label: 'Auto' }, ...Object.entries(QUALITY).map(([v, q]) => ({ v, label: q.label }))], s.quality, (v) => { s.quality = v; g.saveSettings(); g.applyQuality(); });
    seg($('set-camera'), CAM_MODES.map((m, i) => ({ v: i, label: m.name })), s.cam, (v) => { s.cam = Number(v); g.saveSettings(); g.rig.mode = s.cam; });
    seg($('set-sound'), [{ v: 'on', label: 'An' }, { v: 'off', label: 'Aus' }], s.sound ? 'on' : 'off', (v) => { s.sound = v === 'on'; g.saveSettings(); g.audio.setEnabled(s.sound); });
    const vol = $('set-volume');
    vol.value = Math.round(s.volume * 100);
    vol.oninput = () => { s.volume = vol.value / 100; g.saveSettings(); g.audio.setVolume(s.volume); };
    seg($('set-layout'), [{ v: 'stick', label: 'Joystick' }, { v: 'buttons', label: 'Pfeiltasten' }, { v: 'slider', label: 'Schieberegler' }], s.touchLayout || 'stick', (v) => { s.touchLayout = v; g.saveSettings(); g.applyControlSettings(); });
    seg($('set-autogas'), [{ v: 'on', label: 'An' }, { v: 'off', label: 'Aus' }], s.autoGas !== false ? 'on' : 'off', (v) => { s.autoGas = v === 'on'; g.saveSettings(); g.applyControlSettings(); });
    const assistOn = s.assist == null ? g.touch : !!s.assist;
    seg($('set-assist'), [{ v: 'on', label: 'An' }, { v: 'off', label: 'Aus' }], assistOn ? 'on' : 'off', (v) => { s.assist = v === 'on'; g.saveSettings(); g.applyControlSettings(); });
    seg($('set-vibrate'), [{ v: 'on', label: 'An' }, { v: 'off', label: 'Aus' }], s.vibrate !== false ? 'on' : 'off', (v) => { s.vibrate = v === 'on'; g.saveSettings(); if (s.vibrate) g.vibrate(30); });
    seg($('set-screenfx'), [{ v: 'on', label: 'An' }, { v: 'off', label: 'Aus' }], s.screenfx !== false ? 'on' : 'off', (v) => { s.screenfx = v === 'on'; g.saveSettings(); g.screenfx.setEnabled(s.screenfx); });
    seg($('set-labels'), [{ v: 'on', label: 'An' }, { v: 'off', label: 'Aus' }], s.labels ? 'on' : 'off', (v) => { s.labels = v === 'on'; g.saveSettings(); g.applyLabels(); });
  }

  // ------------------------------------------------------------ Lobby
  showLobby() {
    this.showMenu('p-lobby');
    this.renderLobby();
  }

  renderLobby() {
    const g = this.game, L = g.lobby;
    if (!L) return;
    $('lobby-code').textContent = g.net.code || '-----';
    const me = g.myId;
    $('lobby-players').innerHTML = L.players.map((p) => `
      <li><i style="background:${escapeHTML(p.color)}"></i><span>${escapeHTML(p.name)}</span>
      <em>${p.id === 0 ? 'Host' : ''}${p.id === me ? (p.id === 0 ? ' · Du' : 'Du') : ''}</em><small>${escapeHTML((CAR_TYPES[p.type] || CAR_TYPES.pickup).label)}</small></li>`).join('');
    const host = g.net.isHost;
    this.renderRaceForm($('lobby-form'), L.settings, (r) => g.hostSetSettings(r), !host);
    $('btn-lobby-start').style.display = host ? '' : 'none';
    $('lobby-status').textContent = host
      ? `${L.players.length} Spieler im Raum. Teile den Code oder Link mit deinen Freunden.`
      : (L.state === 'racing' ? 'Rennen läuft gerade – du bist beim nächsten Rennen dabei.' : 'Warte auf den Host …');
  }

  inviteLink() {
    const u = new URL(location.href);
    u.search = '';
    u.hash = '';
    u.searchParams.set('room', this.game.net.code || '');
    return u.toString();
  }

  copyInvite() {
    const link = this.inviteLink();
    const done = () => this.toast('Link kopiert!');
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(link).then(done, () => this.toast(link, 6000));
    else this.toast(link, 6000);
  }

  shareInvite() {
    const link = this.inviteLink();
    navigator.share({ title: 'Low Poly Racer', text: `Fahr mit mir! Raum-Code: ${this.game.net.code}`, url: link }).catch(() => {});
  }

  // ------------------------------------------------------------ Overlays
  bindOverlays() {
    const g = this.game;
    $('btn-pause').addEventListener('click', () => g.togglePause());
    $('btn-resume').addEventListener('click', () => g.togglePause(false));
    $('btn-restart').addEventListener('click', () => { this.hidePause(); g.restartSolo(); });
    $('btn-cam').addEventListener('click', () => g.cycleCamera());
    $('btn-sound-toggle').addEventListener('click', () => { g.settings.sound = !g.settings.sound; g.saveSettings(); g.audio.setEnabled(g.settings.sound); this.updatePauseButtons(); });
    $('btn-quit').addEventListener('click', () => { this.hidePause(); g.quitToMenu(); });
    $('btn-autogas').addEventListener('click', () => { g.settings.autoGas = g.settings.autoGas === false; g.saveSettings(); g.applyControlSettings(); this.updatePauseButtons(); });
    $('btn-assist').addEventListener('click', () => { const cur = g.input.assist; g.settings.assist = !cur; g.saveSettings(); g.applyControlSettings(); this.updatePauseButtons(); });
    $('btn-layout').addEventListener('click', () => {
      const order = ['stick', 'buttons', 'slider'];
      g.settings.touchLayout = order[(order.indexOf(g.settings.touchLayout || 'stick') + 1) % order.length];
      g.saveSettings(); g.applyControlSettings(); this.updatePauseButtons();
    });
    $('btn-again').addEventListener('click', () => g.resultsAgain());
    $('btn-res-menu').addEventListener('click', () => g.quitToMenu());
  }

  showPause(mp) {
    $('pause').classList.add('show');
    $('btn-restart').style.display = mp ? 'none' : '';
    $('pause-note').textContent = mp ? 'Im Multiplayer läuft das Rennen weiter.' : '';
    this.updatePauseButtons();
  }
  hidePause() { $('pause').classList.remove('show'); }
  updatePauseButtons() {
    $('btn-sound-toggle').textContent = this.game.settings.sound ? 'Sound aus' : 'Sound an';
    $('btn-cam').textContent = `Kamera: ${CAM_MODES[this.game.rig.mode].name}`;
    const g = this.game;
    $('btn-autogas').textContent = `Auto-Gas: ${g.settings.autoGas !== false ? 'an' : 'aus'}`;
    $('btn-assist').textContent = `Lenkhilfe: ${g.input.assist ? 'an' : 'aus'}`;
    $('btn-layout').textContent = `Steuerung: ${{ slider: 'Schieberegler', buttons: 'Pfeiltasten' }[g.settings.touchLayout] || 'Joystick'}`;
  }

  showResults(rows, { title, status, again, mpClient }) {
    $('res-title').textContent = title || 'Ergebnis';
    const me = this.game.myId;
    $('res-body').innerHTML = rows.map((r, i) => `
      <tr class="${r.id === me ? 'me' : ''}"><td>${i + 1}</td>
      <td><i style="background:${escapeHTML(r.color || '#888')}"></i>${escapeHTML(r.name)}</td>
      <td>${r.time != null ? fmtTime(r.time) : (r.est != null ? `~${fmtTime(r.est)}` : '–')}</td>
      <td>${r.best != null && isFinite(r.best) ? fmtTime(r.best) : '–'}</td></tr>`).join('');
    $('res-status').textContent = status || '';
    $('btn-again').textContent = again || 'Nochmal';
    $('btn-again').style.display = mpClient ? 'none' : '';
    $('results').classList.add('show');
  }
  hideResults() { $('results').classList.remove('show'); }

  // ------------------------------------------------------------ HUD
  hud(d) {
    const L = this.lastHud;
    const set = (id, v) => { if (L[id] !== v) { L[id] = v; $(id).textContent = v; } };
    set('h-pos', String(d.pos));
    set('h-of', `/${d.of}`);
    set('h-lap', `${d.lap}/${d.laps}`);
    set('h-time', fmtTime(d.time));
    set('h-best', d.best != null && isFinite(d.best) ? `Beste ${fmtTime(d.best)}` : '');
    set('h-speed', String(Math.round(d.speed)));
    const dw = `${Math.round(Math.min(1, d.drift) * 100)}%`;
    if (L.drift !== dw) { L.drift = dw; $('h-drift').style.width = dw; }
    const boost = d.boost ? 'boost' : '';
    if (L.boost !== boost) { L.boost = boost; $('h-drift').parentElement.classList.toggle('boost', !!d.boost); }
  }

  standings(list, me) {
    const html = list.slice(0, 8).map((c, i) => `<li class="${c.id === me ? 'me' : ''}"><b>${i + 1}</b><i style="background:${escapeHTML(c.color)}"></i>${escapeHTML(c.name)}</li>`).join('');
    if (html !== this.lastStand) { this.lastStand = html; $('h-standings').innerHTML = html; }
  }

  countdown(text, go = false) {
    const el = $('countdown');
    if (!text) { el.textContent = ''; el.className = ''; return; }
    el.textContent = text;
    el.className = '';
    void el.offsetWidth;
    el.className = go ? 'pop go' : 'pop';
  }

  flash(text, cls = '', ms = 1600) {
    const el = $('h-msg');
    el.textContent = text;
    el.className = `msg show ${cls}`;
    clearTimeout(this.flashT);
    this.flashT = setTimeout(() => { el.className = 'msg'; }, ms);
  }

  toast(text, ms = 2600) {
    const el = $('toast');
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(this.toastT);
    this.toastT = setTimeout(() => el.classList.remove('show'), ms);
  }

  // ------------------------------------------------------------ Minimap
  setMinimapTrack(track) {
    const cv = this.mini;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const size = cv.clientWidth || 170;
    cv.width = size * dpr; cv.height = size * dpr;
    const w = cv.width, h = cv.height;
    const b = track.bounds;
    const sc = Math.min((w - 20 * dpr) / (b.maxX - b.minX), (h - 20 * dpr) / (b.maxZ - b.minZ));
    const ox = (w - (b.maxX - b.minX) * sc) / 2 - b.minX * sc, oz = (h - (b.maxZ - b.minZ) * sc) / 2 - b.minZ * sc;
    this.miniT = { sc, ox, oz, dpr };
    const off = document.createElement('canvas');
    off.width = w; off.height = h;
    const c = off.getContext('2d');
    const path = () => {
      c.beginPath();
      for (let i = 0; i < track.n; i += 3) {
        const x = ox + track.px[i] * sc, y = oz + track.pz[i] * sc;
        if (i === 0) c.moveTo(x, y); else c.lineTo(x, y);
      }
      c.closePath();
    };
    c.lineJoin = 'round';
    path(); c.lineWidth = 8 * dpr; c.strokeStyle = 'rgba(0,0,0,0.55)'; c.stroke();
    path(); c.lineWidth = 4.5 * dpr; c.strokeStyle = 'rgba(235,238,242,0.95)'; c.stroke();
    const p0x = ox + track.px[0] * sc, p0y = oz + track.pz[0] * sc;
    c.fillStyle = '#e8322e';
    c.fillRect(p0x - 3 * dpr, p0y - 3 * dpr, 6 * dpr, 6 * dpr);
    this.miniBg = off;
  }

  drawMinimap(cars, me) {
    if (!this.miniBg) return;
    const c = this.miniCtx, T = this.miniT;
    c.clearRect(0, 0, this.mini.width, this.mini.height);
    c.drawImage(this.miniBg, 0, 0);
    let mine = null;
    for (const car of cars) {
      if (car.id === me) { mine = car; continue; }
      c.fillStyle = car.color;
      c.beginPath(); c.arc(T.ox + car.x * T.sc, T.oz + car.z * T.sc, 3.6 * T.dpr, 0, Math.PI * 2); c.fill();
    }
    if (mine) {
      const x = T.ox + mine.x * T.sc, y = T.oz + mine.z * T.sc;
      c.lineWidth = 2.5 * T.dpr; c.strokeStyle = '#fff'; c.fillStyle = mine.color;
      c.beginPath(); c.arc(x, y, 5.5 * T.dpr, 0, Math.PI * 2); c.fill(); c.stroke();
    }
  }

  error(text) {
    const el = $('err');
    el.textContent = text;
    el.classList.remove('hidden');
  }
}

export { CONFIG };
