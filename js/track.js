import * as THREE from 'three';
import { RNG, clamp, angleDiff } from './util.js';
import { CONFIG } from './config.js';
import { KENNEY } from './kenney.js';

// ------------------------------------------------------------
//  Strecken aus Kenney-Kacheln (wie die GridMap im "Starter Kit Racing")
//  Gerade, 90°-Kurve, Start/Ziel – auf einem Raster zu einem Rundkurs gelegt
// ------------------------------------------------------------

const HW = CONFIG.HW, TILE = CONFIG.TILE, TS = CONFIG.TS, BASE_Y = CONFIG.BASE_Y;
export const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]]; // 0:+x 1:+z 2:-x 3:-z
const ckey = (i, j) => `${i},${j}`;

function dirOf(a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  if (dx === 1) return 0;
  if (dz === 1) return 1;
  if (dx === -1) return 2;
  return 3;
}

/**
 * Bestimmt für jede Zelle Kacheltyp und Drehung.
 * rot = Vielfache von 90° um Y (three.js), passend zu Kenneys Modellen:
 * Gerade verläuft entlang Z, Kurve verbindet die +Z- und die -X-Kante.
 */
export function analyzeCells(cells) {
  const n = cells.length;
  const out = [];
  for (let k = 0; k < n; k++) {
    const prev = cells[(k - 1 + n) % n], cur = cells[k], next = cells[(k + 1) % n];
    const din = dirOf(prev, cur), dout = dirOf(cur, next);
    let type, rot, turn = 0;
    if (din === dout) {
      type = 'S';
      rot = din % 2 === 0 ? 1 : 0;
    } else {
      type = 'C';
      const ein = (din + 2) % 4, eout = dout;
      const p = (eout - ein + 4) % 4 === 1 ? ein : eout;
      rot = (1 - p + 4) % 4;
      turn = (dout - din + 4) % 4 === 1 ? 1 : -1;
    }
    out.push({ k, i: cur[0], j: cur[1], cx: cur[0] * TILE, cz: cur[1] * TILE, din, dout, type, rot, turn });
  }
  return out;
}

/** Mittellinie einer Zelle (ohne Endpunkt) */
function cellPath(t, step) {
  const h = TILE / 2;
  const [dix, diz] = DIRS[t.din], [dox, doz] = DIRS[t.dout];
  const ax = t.cx - dix * h, az = t.cz - diz * h;
  const bx = t.cx + dox * h, bz = t.cz + doz * h;
  const pts = [];
  if (t.type === 'S') {
    const m = Math.ceil(TILE / step);
    for (let q = 0; q < m; q++) { const u = q / m; pts.push([ax + (bx - ax) * u, az + (bz - az) * u]); }
  } else {
    const ox = t.cx + (dox - dix) * h, oz = t.cz + (doz - diz) * h;
    const a0 = Math.atan2(az - oz, ax - ox), a1 = Math.atan2(bz - oz, bx - ox);
    let da = a1 - a0;
    while (da > Math.PI) da -= Math.PI * 2;
    while (da < -Math.PI) da += Math.PI * 2;
    const m = Math.ceil((Math.PI / 2) * h / step);
    for (let q = 0; q < m; q++) { const a = a0 + (da * q) / m; pts.push([ox + Math.cos(a) * h, oz + Math.sin(a) * h]); }
  }
  return pts;
}

// ------------------------------------------------------------ Generator
function rectLoop(w, h) {
  const c = [];
  for (let i = 0; i < w; i++) c.push([i, 0]);
  for (let j = 1; j < h; j++) c.push([w - 1, j]);
  for (let i = w - 2; i >= 0; i--) c.push([i, h - 1]);
  for (let j = h - 2; j >= 1; j--) c.push([0, j]);
  return c;
}

/** Schiebt ein gerades Stück seitlich heraus (bleibt ein geschlossener Kurs ohne Kreuzungen) */
function bulge(cells, occ, rng, W, H) {
  const n = cells.length;
  const k = rng.int(0, n - 1);
  const m = rng.int(2, 5);
  if (m >= n - 2) return null;
  const A = [];
  for (let t = 0; t < m; t++) A.push(cells[(k + t) % n]);
  const ex = A[1][0] - A[0][0], ez = A[1][1] - A[0][1];
  for (let t = 2; t < m; t++) if (A[t][0] - A[t - 1][0] !== ex || A[t][1] - A[t - 1][1] !== ez) return null;
  const sg = rng.chance(0.5) ? 1 : -1;
  const dx = -ez * sg, dz = ex * sg;
  const B = A.map(([i, j]) => [i + dx, j + dz]);
  for (const [i, j] of B) {
    if (i < 0 || j < 0 || i >= W || j >= H) return null;
    if (occ.has(ckey(i, j))) return null;
  }
  const rot = cells.slice(k).concat(cells.slice(0, k));
  const out = [rot[0], ...B, ...rot.slice(m - 1)];
  for (let t = 1; t < m - 1; t++) occ.delete(ckey(A[t][0], A[t][1]));
  for (const [i, j] of B) occ.add(ckey(i, j));
  return out;
}

function straightRuns(tiles) {
  const n = tiles.length;
  let s0 = tiles.findIndex((t) => t.type === 'C');
  if (s0 < 0) return [];
  const runs = [];
  let cur = null;
  for (let q = 1; q <= n; q++) {
    const k = (s0 + q) % n;
    if (tiles[k].type === 'S') {
      if (!cur) cur = { start: k, len: 0 };
      cur.len++;
    } else if (cur) { runs.push(cur); cur = null; }
  }
  if (cur) runs.push(cur);
  return runs;
}

function finalize(cells, seed) {
  const n = cells.length;
  if (n < 20 || n > 44) return null;
  const tiles = analyzeCells(cells);
  let maxC = 0, cur = 0, corners = 0;
  for (let q = 0; q < n * 2; q++) {
    if (tiles[q % n].type === 'C') { cur++; maxC = Math.max(maxC, cur); } else cur = 0;
  }
  if (maxC > 4) return null;
  for (const t of tiles) if (t.type === 'C') corners++;
  if (corners < 6 && n > 18) return null; // nur Rechteck ist zu langweilig
  const occ = new Set(cells.map((c) => ckey(c[0], c[1])));
  const runs = straightRuns(tiles).sort((a, b) => b.len - a.len);
  let fin = -1;
  for (const r of runs) {
    if (r.len < 3) break;
    const cand = [];
    for (let q = 2; q < r.len; q++) cand.push(q);
    cand.sort((a, b) => Math.abs(a - 3) - Math.abs(b - 3));
    for (const q of cand) {
      const t = tiles[(r.start + q) % n];
      const [fx, fz] = DIRS[t.dout];
      // Torbogen ragt seitlich über die Kachel -> Nachbarzellen müssen frei sein
      if (occ.has(ckey(t.i + fz, t.j - fx)) || occ.has(ckey(t.i - fz, t.j + fx))) continue;
      fin = t.k;
      break;
    }
    if (fin >= 0) break;
  }
  if (fin < 0) return null;
  let C = cells.slice(fin).concat(cells.slice(0, fin));
  // zentrieren
  let mi = Infinity, ma = -Infinity, mj = Infinity, mb = -Infinity;
  for (const [i, j] of C) { mi = Math.min(mi, i); ma = Math.max(ma, i); mj = Math.min(mj, j); mb = Math.max(mb, j); }
  const oi = Math.round((mi + ma) / 2), oj = Math.round((mj + mb) / 2);
  C = C.map(([i, j]) => [i - oi, j - oj]);
  return makeLayout(C, seed, new RNG((seed * 131 + 7) >>> 0));
}

/** Zusätze: Bodenwellen, Zelte, Tribünenseite */
function makeLayout(cells, seed, rng, preset = {}) {
  const tiles = analyzeCells(cells);
  const n = cells.length;
  const occ = new Set(cells.map((c) => ckey(c[0], c[1])));
  const t0 = tiles[0];
  const [fx, fz] = DIRS[t0.dout];
  const nx = fz, nz = -fx; // Normale nach links (wie bei den Streckenpunkten)
  // Tribüne: Seite, auf der neben Start/Ziel drei Zellen frei sind
  let stand = 0;
  for (const side of rng.chance(0.5) ? [1, -1] : [-1, 1]) {
    let ok = true;
    for (const k of [n - 1, 0, 1]) {
      const t = tiles[k];
      if (occ.has(ckey(t.i + nx * side, t.j + nz * side))) ok = false;
    }
    if (ok) { stand = side; break; }
  }
  const blocked = new Set(occ);
  for (const side of [1, -1]) blocked.add(ckey(t0.i + nx * side, t0.j + nz * side));
  if (stand) for (const k of [n - 1, 0, 1]) blocked.add(ckey(tiles[k].i + nx * stand, tiles[k].j + nz * stand));

  // Zelte (Kenney "decoration-tents") neben der Strecke, bevorzugt nahe Start/Ziel
  let deco = preset.deco || null;
  if (!deco) {
    deco = [];
    const want = rng.int(1, 3);
    const order = [];
    for (let q = 2; q < n - 1; q++) order.push(q);
    order.sort((a, b) => Math.min(a, n - a) - Math.min(b, n - b) + (rng.next() - 0.5) * 6);
    for (const q of order) {
      if (deco.length >= want) break;
      const t = tiles[q];
      const opts = [0, 1, 2, 3].map((d) => [t.i + DIRS[d][0], t.j + DIRS[d][1]]).filter(([i, j]) => !blocked.has(ckey(i, j)));
      if (!opts.length) continue;
      const [i, j] = rng.pick(opts);
      deco.push([i, j, rng.int(0, 3)]);
      blocked.add(ckey(i, j));
      for (const [di, dj] of DIRS) blocked.add(ckey(i + di, j + dj));
    }
  }
  // Bodenwellen (Kenney "track-bump") auf einigen Geraden
  let bumps = preset.bumps || null;
  if (!bumps) {
    bumps = [];
    const cand = [];
    for (let k = 3; k < n - 3; k++) if (tiles[k].type === 'S') cand.push(k);
    const nb = Math.min(cand.length, rng.int(0, 3));
    for (let b = 0; b < nb; b++) {
      const k = cand.splice(rng.int(0, cand.length - 1), 1)[0];
      bumps.push([k, Math.round(rng.range(1.5, 2.3) * (rng.chance(0.5) ? 1 : -1) * 10) / 10]);
    }
  }
  return { v: 2, seed, cells, bumps, deco, stand };
}

const KENNEY_CELLS = [
  [0, 0], [0, 1], [0, 2], [-1, 2], [-2, 2], [-2, 1], [-2, 0], [-2, -1],
  [-3, -1], [-3, -2], [-3, -3], [-2, -3], [-1, -3], [0, -3], [0, -2], [0, -1],
];

/** Der Original-Kurs aus Kenneys Starter Kit */
export function kenneyLayout() {
  const cells = KENNEY_CELLS.map(([i, j]) => [i + 1, j]);
  return makeLayout(cells, 0, new RNG(5), { deco: [[-3, -2, 2], [0, -4, 3], [0, 1, 3]], bumps: [[11, 1.8]] });
}

export function generateLayout(seed) {
  seed = Math.floor(Number(seed) || 0) >>> 0;
  if (seed === 0) return kenneyLayout();
  const rng = new RNG((seed * 7919 + 13) >>> 0);
  for (let attempt = 0; attempt < 600; attempt++) {
    const W = rng.int(7, 11), H = rng.int(6, 9);
    const w0 = rng.int(4, Math.min(7, W - 1)), h0 = rng.int(3, Math.min(6, H - 1));
    const ox = rng.int(0, W - w0), oz = rng.int(0, H - h0);
    let cells = rectLoop(w0, h0).map(([i, j]) => [i + ox, j + oz]);
    const occ = new Set(cells.map((c) => ckey(c[0], c[1])));
    const moves = rng.int(4, 13);
    let made = 0;
    for (let t = 0; t < 120 && made < moves; t++) {
      const res = bulge(cells, occ, rng, W, H);
      if (res) { cells = res; made++; }
    }
    if (made < 2) continue;
    if (rng.chance(0.5)) cells.reverse();
    const lay = finalize(cells, seed);
    if (lay) { lay.attempt = attempt; return lay; }
  }
  const k = kenneyLayout();
  k.seed = seed;
  return k;
}

// ------------------------------------------------------------ Streckenpunkte
/** Dichte Punkte entlang der Mittellinie, s = 0 in der Mitte der Start/Ziel-Kachel */
export function buildSamples(layout) {
  const tiles = analyzeCells(layout.cells);
  const P = [];
  for (const t of tiles) for (const p of cellPath(t, 0.1)) P.push(p);
  const m = P.length;
  const cum = new Float64Array(m + 1);
  for (let i = 1; i <= m; i++) {
    const a = P[i - 1], b = P[i % m];
    cum[i] = cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  const L = cum[m];
  const n = Math.max(16, Math.round(L / CONFIG.SPACING));
  const sp = L / n;
  const px = new Float32Array(n), pz = new Float32Array(n), py = new Float32Array(n);
  const tx = new Float32Array(n), tz = new Float32Array(n), nx = new Float32Array(n), nz = new Float32Array(n);
  const s = new Float32Array(n), head = new Float32Array(n), curv = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const u = (TILE / 2 + k * sp) % L;
    let lo = 0, hi = m - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (cum[mid] <= u) lo = mid; else hi = mid - 1; }
    const a = P[lo], b = P[(lo + 1) % m];
    const seg = cum[lo + 1] - cum[lo];
    const f = seg > 0 ? (u - cum[lo]) / seg : 0;
    px[k] = a[0] + (b[0] - a[0]) * f;
    pz[k] = a[1] + (b[1] - a[1]) * f;
    py[k] = BASE_Y;
    s[k] = k * sp;
  }
  for (let i = 0; i < n; i++) {
    const a = (i - 1 + n) % n, b = (i + 1) % n;
    const dx = px[b] - px[a], dz = pz[b] - pz[a];
    const d = Math.hypot(dx, dz) || 1;
    tx[i] = dx / d; tz[i] = dz / d;
    nx[i] = tz[i]; nz[i] = -tx[i];          // Normale nach links
    head[i] = Math.atan2(tx[i], tz[i]);
  }
  for (let i = 0; i < n; i++) curv[i] = angleDiff(head[(i - 2 + n) % n], head[(i + 2) % n]) / (4 * sp);
  return { n, px, pz, py, tx, tz, nx, nz, s, head, curv, length: L };
}

// ------------------------------------------------------------
//  Strecke: Abfragen für Physik, KI und Deko
// ------------------------------------------------------------
export class Track {
  constructor(layout) {
    this.layout = layout;
    Object.assign(this, buildSamples(layout));
    this.tiles = analyzeCells(layout.cells);
    this.occ = new Set(layout.cells.map((c) => ckey(c[0], c[1])));
    this.hw = HW;
    this.curvS = smoothArr(this.curv, 2);
    this.curvWide = smoothArr(this.curv, 7);
    this.computeSafeSpeed();
    this.computeRacingLine();
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const t of this.tiles) {
      minX = Math.min(minX, t.cx - TILE / 2); maxX = Math.max(maxX, t.cx + TILE / 2);
      minZ = Math.min(minZ, t.cz - TILE / 2); maxZ = Math.max(maxZ, t.cz + TILE / 2);
    }
    this.bounds = { minX, maxX, minZ, maxZ };
    this.boostPads = [];
    this.standSide = layout.stand || 0;
    this.deco = (layout.deco || []).map(([i, j, r]) => ({ i, j, rot: r, cx: i * TILE, cz: j * TILE }));
    const tmp = {};
    this.bumps = (layout.bumps || []).filter(([k]) => this.tiles[k]).map(([k, lat]) => {
      const t = this.tiles[k];
      const [fx, fz] = DIRS[t.dout];
      const x = t.cx + fz * lat, z = t.cz - fx * lat;
      this.project(x, z, -1, tmp);
      return { x, z, lat, s: tmp.s, r: 1.69 * TS, h: 0.587 * TS };
    });
  }

  /** liegt (x,z) auf einer Streckenkachel? */
  occAt(x, z) { return this.occ.has(ckey(Math.round(x / TILE), Math.round(z / TILE))); }
  cellFree(i, j) { return !this.occ.has(ckey(i, j)); }

  /** Höhe einer Bodenwelle an (x,z) */
  bumpAt(x, z) {
    let h = 0;
    for (const b of this.bumps) {
      const dx = x - b.x, dz = z - b.z;
      const d2 = dx * dx + dz * dz;
      if (d2 >= b.r * b.r) continue;
      const d = Math.sqrt(d2) / b.r;
      const v = d < 0.36 ? 1 : 1 - (d - 0.36) / 0.64;
      h = Math.max(h, b.h * v * v * (3 - 2 * v));
    }
    return h;
  }

  computeSafeSpeed(aLat = 52, aBrake = 30, vCap = 26) {
    const n = this.n;
    const v = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let k = 0;
      for (let j = -2; j <= 4; j++) k = Math.max(k, Math.abs(this.curvS[(i + j + n) % n]));
      v[i] = Math.min(vCap, Math.sqrt(aLat / Math.max(k, 1e-4)));
    }
    for (let pass = 0; pass < 3; pass++) {
      for (let i = n - 1; i >= 0; i--) {
        const nxt = v[(i + 1) % n];
        v[i] = Math.min(v[i], Math.sqrt(nxt * nxt + 2 * aBrake * CONFIG.SPACING));
      }
    }
    this.safeSpeed = v;
  }

  /** Ideallinie: vor der Kurve außen, am Scheitel innen, danach wieder außen */
  computeRacingLine() {
    const n = this.n, c = this.curvWide;
    const D = 7;
    const off = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const now = c[i], pre = c[(i + D) % n], post = c[(i - D + n) % n];
      off[i] = clamp((now - 0.55 * (pre + post)) * 15, -1, 1) * (HW - 1.35);
    }
    this.racing = smoothArr(off, 3);
  }

  /** Projiziert (x,z) auf die Strecke. hint = letzter bekannter Index (lokale Suche). */
  project(x, z, hint, out) {
    const n = this.n, px = this.px, pz = this.pz;
    let best = 0, bd = Infinity;
    if (hint == null || hint < 0) {
      for (let i = 0; i < n; i++) {
        const dx = x - px[i], dz = z - pz[i];
        const d = dx * dx + dz * dz;
        if (d < bd) { bd = d; best = i; }
      }
    } else {
      for (let k = -18; k <= 18; k++) {
        const i = (hint + k + n) % n;
        const dx = x - px[i], dz = z - pz[i];
        const d = dx * dx + dz * dz;
        if (d < bd) { bd = d; best = i; }
      }
    }
    let i0 = best, i1 = (best + 1) % n;
    let ax = px[i1] - px[i0], az = pz[i1] - pz[i0];
    let t = ((x - px[i0]) * ax + (z - pz[i0]) * az) / (ax * ax + az * az || 1);
    if (t < 0) {
      i1 = i0; i0 = (best - 1 + n) % n;
      ax = px[i1] - px[i0]; az = pz[i1] - pz[i0];
      t = ((x - px[i0]) * ax + (z - pz[i0]) * az) / (ax * ax + az * az || 1);
    }
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const cx = px[i0] + ax * t, cz = pz[i0] + az * t;
    let nnx = this.nx[i0] + (this.nx[i1] - this.nx[i0]) * t;
    let nnz = this.nz[i0] + (this.nz[i1] - this.nz[i0]) * t;
    const nl = Math.hypot(nnx, nnz) || 1;
    nnx /= nl; nnz /= nl;
    out.i = best; out.i0 = i0; out.t = t;
    out.lat = (x - cx) * nnx + (z - cz) * nnz;
    const s0 = this.s[i0], s1 = i1 === 0 ? this.length : this.s[i1];
    out.s = s0 + (s1 - s0) * t;
    out.y = BASE_Y;
    out.slope = 0;
    out.nx = nnx; out.nz = nnz; out.tx = -nnz; out.tz = nnx;
    out.cx = cx; out.cz = cz;
    return out;
  }

  pointAt(s, out = {}) {
    const L = this.length, n = this.n;
    s = ((s % L) + L) % L;
    let lo = 0, hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.s[mid] <= s) lo = mid; else hi = mid - 1;
    }
    const i0 = lo, i1 = (lo + 1) % n;
    const s0 = this.s[i0], s1 = i1 === 0 ? L : this.s[i1];
    const t = s1 > s0 ? (s - s0) / (s1 - s0) : 0;
    out.x = this.px[i0] + (this.px[i1] - this.px[i0]) * t;
    out.z = this.pz[i0] + (this.pz[i1] - this.pz[i0]) * t;
    out.y = BASE_Y;
    let nnx = this.nx[i0] + (this.nx[i1] - this.nx[i0]) * t, nnz = this.nz[i0] + (this.nz[i1] - this.nz[i0]) * t;
    const nl = Math.hypot(nnx, nnz) || 1;
    out.nx = nnx / nl; out.nz = nnz / nl; out.tx = -out.nz; out.tz = out.nx;
    out.i = i0; out.t = t; out.s = s;
    out.h = Math.atan2(out.tx, out.tz);
    return out;
  }

  /** Startplatz k (0 = Pole Position) */
  gridSlot(k) {
    const row = Math.floor(k / 2), col = k % 2;
    const s = this.length - 5.2 - row * 4.4 - col * 1.5;
    const p = this.pointAt(s);
    const lat = col ? -1.6 : 1.6;
    return { x: p.x + p.nx * lat, z: p.z + p.nz * lat, y: p.y, h: p.h, s };
  }

  /** Distanzfeld: Abstand jedes Rasterpunkts zur nächsten Streckenmitte */
  buildField(margin, cell = 2, radius = 48) {
    const b = this.bounds;
    const x0 = b.minX - margin, z0 = b.minZ - margin;
    const w = Math.ceil((b.maxX - b.minX + 2 * margin) / cell) + 1;
    const h = Math.ceil((b.maxZ - b.minZ + 2 * margin) / cell) + 1;
    const dist = new Float32Array(w * h).fill(radius);
    const idx = new Int32Array(w * h).fill(-1);
    const rc = Math.ceil(radius / cell), r2 = radius * radius;
    for (let i = 0; i < this.n; i++) {
      const cx = Math.round((this.px[i] - x0) / cell), cz = Math.round((this.pz[i] - z0) / cell);
      const gz0 = Math.max(0, cz - rc), gz1 = Math.min(h - 1, cz + rc);
      const gx0 = Math.max(0, cx - rc), gx1 = Math.min(w - 1, cx + rc);
      for (let gz = gz0; gz <= gz1; gz++) {
        const dz = z0 + gz * cell - this.pz[i];
        const dz2 = dz * dz;
        if (dz2 > r2) continue;
        const row = gz * w;
        for (let gx = gx0; gx <= gx1; gx++) {
          const dx = x0 + gx * cell - this.px[i];
          const d2 = dx * dx + dz2;
          const k = row + gx;
          const cur = dist[k];
          if (d2 < cur * cur) { dist[k] = Math.sqrt(d2); idx[k] = i; }
        }
      }
    }
    this.field = { x0, z0, w, h, cell, dist, idx, radius };
  }

  /** Abstand zur Streckenmitte (interpoliert) + nächster Index */
  fieldAt(x, z, out) {
    const f = this.field;
    const fx = clamp((x - f.x0) / f.cell, 0, f.w - 1.001), fz = clamp((z - f.z0) / f.cell, 0, f.h - 1.001);
    const ix = Math.floor(fx), iz = Math.floor(fz);
    const ax = fx - ix, az = fz - iz;
    const k = iz * f.w + ix;
    const d00 = f.dist[k], d10 = f.dist[k + 1], d01 = f.dist[k + f.w], d11 = f.dist[k + f.w + 1];
    out.d = (d00 + (d10 - d00) * ax) * (1 - az) + (d01 + (d11 - d01) * ax) * az;
    out.i = f.idx[Math.round(fz) * f.w + Math.round(fx)];
    if (out.i < 0) out.i = f.idx[k];
    return out;
  }

  /** Brute-Force-Abstand zur Strecke, Teile um exclude herum ausgenommen */
  distExcluding(x, z, exclude, range) {
    let bd = Infinity;
    for (let i = 0; i < this.n; i += 2) {
      let di = Math.abs(i - exclude); di = Math.min(di, this.n - di);
      if (di < range) continue;
      const dx = x - this.px[i], dz = z - this.pz[i];
      bd = Math.min(bd, dx * dx + dz * dz);
    }
    return Math.sqrt(bd);
  }
}

function smoothArr(a, r) {
  const n = a.length, out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = -r; k <= r; k++) s += a[(i + k + n) % n];
    out[i] = s / (2 * r + 1);
  }
  return out;
}

// ------------------------------------------------------------
//  Meshes: Kenney-Kacheln (instanziert), Bodenwellen, Zelte, Markierungen, Boost-Felder
// ------------------------------------------------------------
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);

function instancedTiles(geo, mat, list, y = BASE_Y, scale = TS) {
  const im = new THREE.InstancedMesh(geo, mat, list.length);
  list.forEach((t, i) => {
    _q.setFromAxisAngle(_up, (t.rot || 0) * Math.PI / 2 + (t.extraRot || 0));
    _p.set(t.cx, t.y ?? y, t.cz);
    _s.setScalar(scale);
    _m4.compose(_p, _q, _s);
    im.setMatrixAt(i, _m4);
  });
  im.instanceMatrix.needsUpdate = true;
  im.computeBoundingSphere();
  im.castShadow = true;
  im.receiveShadow = true;
  return im;
}

export function buildTrackMeshes(track, opts = {}) {
  const group = new THREE.Group();
  group.name = 'track';
  const G = KENNEY.geo;
  const S = [], C = [], F = [];
  track.tiles.forEach((t, k) => { (k === 0 ? F : t.type === 'S' ? S : C).push(t); });
  if (S.length) group.add(instancedTiles(G.straight, opts.tileMat, S));
  if (C.length) group.add(instancedTiles(G.corner, opts.tileMat, C));
  if (F.length) group.add(instancedTiles(G.finish, opts.tileMat, F));
  if (track.bumps.length) {
    const bm = instancedTiles(G.bump, opts.propMat, track.bumps.map((b) => ({ cx: b.x, cz: b.z, rot: 0, y: BASE_Y + 0.005 })));
    bm.castShadow = false;
    group.add(bm);
  }
  if (track.deco.length) group.add(instancedTiles(G.tents, opts.propMat, track.deco.map((d) => ({ ...d, y: BASE_Y - 0.01 }))));

  // ---- Startaufstellung (weiße Markierungen) ----
  {
    const quads = [];
    for (let k = 0; k < 8; k++) {
      const sl = track.gridSlot(k);
      const p = track.pointAt(sl.s + 1.35);
      const lat = k % 2 ? -1.6 : 1.6;
      const cx = p.x + p.nx * lat, cz = p.z + p.nz * lat;
      quads.push([cx, p.y + 0.025, cz, p.nx, p.nz, p.tx, p.tz, 0.85, 0.1]);
      const q = track.pointAt(sl.s + 0.45);
      const o = lat + (k % 2 ? -0.78 : 0.78);
      quads.push([q.x + q.nx * o, q.y + 0.025, q.z + q.nz * o, q.nx, q.nz, q.tx, q.tz, 0.07, 0.9]);
    }
    group.add(quadMesh(quads, opts.paintMat));
  }

  // ---- Boost-Felder auf Geraden (nicht auf Start, Bodenwellen) ----
  {
    const pads = [];
    const rng = new RNG(((track.layout.seed || 1) * 97 + 5) >>> 0);
    const n = track.tiles.length;
    const cand = [];
    for (let k = 2; k < n - 3; k++) {
      const t = track.tiles[k];
      if (t.type !== 'S' || track.tiles[k + 1].type !== 'S') continue;
      if (track.layout.bumps.some(([b]) => b === k || b === k + 1)) continue;
      cand.push(k);
    }
    const want = Math.min(cand.length, n > 26 ? 2 : 1);
    const tmp = {};
    for (let q = 0; q < want; q++) {
      const k = cand.splice(rng.int(0, cand.length - 1), 1)[0];
      const t = track.tiles[k];
      track.project(t.cx, t.cz, -1, tmp);
      const s = tmp.s;
      if (pads.some((p) => Math.abs(p.s - s) < TILE * 2)) continue;
      pads.push({ s, lat: Math.round(rng.range(-HW + 1.9, HW - 1.9) * 10) / 10, half: 2.2, halfW: 1.25 });
    }
    track.boostPads = pads;
    const quads = pads.map((pd) => {
      const p = track.pointAt(pd.s);
      return [p.x + p.nx * pd.lat, p.y + 0.03, p.z + p.nz * pd.lat, p.nx, p.nz, p.tx, p.tz, pd.halfW, pd.half];
    });
    if (quads.length) {
      const m = quadMesh(quads, opts.boostMat, true);
      m.renderOrder = 2;
      group.add(m);
    }
  }
  return group;
}

function orientedTriangles(pos, nor, tris) {
  const out = [];
  for (let k = 0; k < tris.length; k += 3) {
    const a = tris[k], b = tris[k + 1], c = tris[k + 2];
    const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
    const e1x = pos[b * 3] - ax, e1y = pos[b * 3 + 1] - ay, e1z = pos[b * 3 + 2] - az;
    const e2x = pos[c * 3] - ax, e2y = pos[c * 3 + 1] - ay, e2z = pos[c * 3 + 2] - az;
    const cx = e1y * e2z - e1z * e2y, cy = e1z * e2x - e1x * e2z, cz = e1x * e2y - e1y * e2x;
    const nx = nor[a * 3] + nor[b * 3] + nor[c * 3];
    const ny = nor[a * 3 + 1] + nor[b * 3 + 1] + nor[c * 3 + 1];
    const nz = nor[a * 3 + 2] + nor[b * 3 + 2] + nor[c * 3 + 2];
    if (cx * nx + cy * ny + cz * nz < 0) out.push(a, c, b); else out.push(a, b, c);
  }
  return out;
}

/** Erzeugt flache Rechtecke auf der Fahrbahn: [x,y,z, nx,nz, tx,tz, halbBreite, halbLänge] */
export function quadMesh(quads, mat, uvs = false) {
  const pos = [], nor = [], uv = [], idx = [];
  quads.forEach((q, i) => {
    const [x, y, z, nx, nz, tx, tz, hw, hl] = q;
    pos.push(
      x + nx * hw - tx * hl, y, z + nz * hw - tz * hl,
      x - nx * hw - tx * hl, y, z - nz * hw - tz * hl,
      x + nx * hw + tx * hl, y, z + nz * hw + tz * hl,
      x - nx * hw + tx * hl, y, z - nz * hw + tz * hl,
    );
    nor.push(0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0);
    uv.push(0, 0, 1, 0, 0, 1, 1, 1);
    const b = i * 4;
    idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
  });
  const g = new THREE.BufferGeometry();
  const P = new Float32Array(pos), N = new Float32Array(nor);
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  if (uvs) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
  g.setIndex(orientedTriangles(P, N, idx));
  g.computeBoundingSphere();
  const m = new THREE.Mesh(g, mat);
  m.receiveShadow = true;
  return m;
}

/** Zeichnet den Kurs als Kachelraster (Vorschau im Menü) */
export function drawLayoutPreview(ctx, layout, w, h) {
  const cells = layout.cells;
  let mi = Infinity, ma = -Infinity, mj = Infinity, mb = -Infinity;
  for (const [i, j] of cells) { mi = Math.min(mi, i); ma = Math.max(ma, i); mj = Math.min(mj, j); mb = Math.max(mb, j); }
  const cs = Math.min((w - 10) / (ma - mi + 1), (h - 10) / (mb - mj + 1));
  const ox = (w - (ma - mi + 1) * cs) / 2, oy = (h - (mb - mj + 1) * cs) / 2;
  const S = buildSamples(layout);
  const tx = (x) => ox + (x / TILE - mi + 0.5) * cs, ty = (z) => oy + (z / TILE - mj + 0.5) * cs;
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  for (const [i, j] of cells) ctx.fillRect(ox + (i - mi) * cs + 0.5, oy + (j - mj) * cs + 0.5, cs - 1, cs - 1);
  ctx.beginPath();
  for (let k = 0; k < S.n; k += 2) {
    const x = tx(S.px[k]), y = ty(S.pz[k]);
    if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.lineWidth = Math.max(3, cs * 0.42); ctx.strokeStyle = '#3a3d46'; ctx.lineJoin = 'round'; ctx.stroke();
  ctx.lineWidth = Math.max(1.2, cs * 0.12); ctx.strokeStyle = '#ffcf1a'; ctx.stroke();
  ctx.fillStyle = '#e8322e';
  ctx.beginPath(); ctx.arc(tx(S.px[0]), ty(S.pz[0]), Math.max(3, cs * 0.2), 0, Math.PI * 2); ctx.fill();
  return S;
}
