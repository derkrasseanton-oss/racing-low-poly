import * as THREE from 'three';
import { Sky } from '../lib/addons/objects/Sky.js';
import { CONFIG, BIOMES, TIMES, QUALITY, WEATHERS } from './config.js';
import {
  RNG, makeNoise2D, fbm, clamp, lerp, smoothstep, nextFrame, disposeObject, canvasTexture, radialTexture, mergeGeometries,
} from './util.js';
import { Track, buildTrackMeshes, quadMesh, DIRS } from './track.js';
import { TEX } from './assets.js';
import * as VEG from './vegetation.js';
import { Particles, SkidMarks, Glows, Puffs } from './effects.js';
import { WeatherFX } from './weather.js';
import { KENNEY } from './kenney.js';

const HW = CONFIG.HW, WALL = CONFIG.WALL, TILE = CONFIG.TILE, BASE_Y = CONFIG.BASE_Y;
const MARGIN = 170;
const _v = new THREE.Vector3();

const FOG = {
  day: 0xbfd6e8, sunset: 0xe9b48c, night: 0x121a2c,
};

export class World {
  constructor(renderer, { settings, layout, quality, msaa }) {
    this.renderer = renderer;
    this.settings = settings;
    this.layout = layout;
    this.qname = quality;
    this.q = QUALITY[quality] || QUALITY.medium;
    this.msaa = !!msaa;
    this.biome = BIOMES[settings.biome] || BIOMES.meadow;
    this.biomeKey = BIOMES[settings.biome] ? settings.biome : 'meadow';
    this.tod = TIMES[settings.time] || TIMES.day;
    this.weather = WEATHERS[settings.weather] ? settings.weather : 'clear';
    this.W = WEATHERS[this.weather];
    this.rain = !!this.W.rain;
    this.storm = !!this.W.lightning;
    this.snow = !!this.W.snow;
    this.blizzard = this.weather === 'blizzard';
    this.mistW = !!this.W.mist;
    this.night = !!this.tod.night;
    this.lightsOn = this.night || this.storm || this.mistW || this.blizzard;
    this.cold = !!this.biome.ice || this.snow;
    this.grip = (this.W.grip || 1) * (this.biome.ice ? 0.94 : 1);
    this.snowRoad = this.snow ? (this.blizzard ? 0.85 : 0.68) : (this.biome.ice ? 0.4 : 0);
    this.snowDust = this.snow && !this.biome.ice ? (this.blizzard ? 0.85 : 0.62) : 0;
    this.dustColor = this.biome.canyon ? [0.82, 0.63, 0.47] : this.biomeKey === 'beach' ? [0.92, 0.88, 0.78] : null;
    this.scene = new THREE.Scene();
    this.uniforms = { uTime: { value: 0 }, uWind: { value: this.W.wind || 1 }, uFrost: { value: this.snow ? (this.biome.ice ? 0.12 : 0.5) : (this.biome.ice ? 0.1 : 0) } };
    this.time = 0;
    this.seed = (layout.seed || 1) >>> 0;
    this.lampLights = [];
  }

  async build(progress = () => {}) {
    const t0 = performance.now();
    this.track = new Track(this.layout);
    this.track.buildField(MARGIN + 24, 2, 54);
    let minY = Infinity;
    for (let i = 0; i < this.track.n; i++) minY = Math.min(minY, this.track.py[i]);
    this.track.minY = minY;
    this.buildZones();
    this.noise = makeNoise2D(this.seed * 13 + 7);
    this.noise2 = makeNoise2D(this.seed * 31 + 3);
    this.noise3 = makeNoise2D(this.seed * 57 + 11);
    this.waterLevel = Math.min(this.biome.water, minY - 2.2);
    progress(0.06); await nextFrame();
    this.setupCoast();
    this.computeHeights();
    progress(0.18); await nextFrame();
    this.mats = VEG.makeFoliageMaterials(this.uniforms, this.msaa);
    this.placeVegetation();
    progress(0.32); await nextFrame();
    this.buildTerrain();
    progress(0.45); await nextFrame();
    this.buildWater();
    this.buildLighting();
    progress(0.55); await nextFrame();
    this.buildTrack();
    this.buildVegetationMeshes();
    progress(0.75); await nextFrame();
    this.buildProps();
    progress(0.88); await nextFrame();
    this.buildEffects();
    progress(1);
    this.buildMs = Math.round(performance.now() - t0);
  }

  // ------------------------------------------------------------ flache Bereiche (Zelte, Tribüne)
  buildZones() {
    const tr = this.track, h = TILE / 2;
    this.zones = [];
    for (const d of tr.deco) this.zones.push({ x: d.cx, z: d.cz, hx: h, hz: h, kind: 'deco' });
    // Tribüne neben Start/Ziel: bevorzugt auf der Seite, die von der Kenney-Kamera abgewandt ist
    const n = tr.tiles.length;
    const [fx, fz] = DIRS[tr.tiles[0].dout];
    const nx = fz, nz = -fx;
    this.camSide = nx + nz > 0 ? 1 : -1;
    const decoSet = new Set(tr.deco.map((d) => `${d.i},${d.j}`));
    this.standSide = 0;
    for (const side of [-this.camSide, this.camSide]) {
      let ok = true;
      for (const k of [n - 1, 0, 1]) {
        const t = tr.tiles[k], i = t.i + nx * side, j = t.j + nz * side;
        if (!tr.cellFree(i, j) || decoSet.has(`${i},${j}`)) ok = false;
      }
      if (ok) { this.standSide = side; break; }
    }
    if (this.standSide) {
      for (const k of [n - 1, 0, 1]) {
        const t = tr.tiles[k];
        this.zones.push({ x: t.cx + nx * this.standSide * TILE * 1.15, z: t.cz + nz * this.standSide * TILE * 1.15, hx: h + 1, hz: h + 1, kind: 'stand' });
      }
    }
  }

  /** Abstand außerhalb der flachen Bereiche (0 = innerhalb) */
  zoneDist(x, z) {
    let best = Infinity;
    for (const r of this.zones) {
      const dx = Math.max(Math.abs(x - r.x) - r.hx, 0), dz = Math.max(Math.abs(z - r.z) - r.hz, 0);
      const d = Math.hypot(dx, dz);
      if (d < best) best = d;
    }
    return best;
  }

  // ------------------------------------------------------------ Gelände
  setupCoast() {
    this.coast = null;
    if (!this.biome.coast) return;
    const rng = new RNG(this.seed * 3 + 1);
    const a = rng.range(0, Math.PI * 2);
    const cx = Math.cos(a), cz = Math.sin(a);
    let maxP = -Infinity;
    const t = this.track;
    for (let i = 0; i < t.n; i++) maxP = Math.max(maxP, t.px[i] * cx + t.pz[i] * cz);
    this.coast = { cx, cz, shore: maxP + 36 };
  }

  naturalHeight(x, z) {
    const b = this.biome;
    let h = fbm(this.noise, x * 0.0042, z * 0.0042, 4) * b.hill + fbm(this.noise2, x * 0.017, z * 0.017, 3) * b.hill * 0.16 + 2.0;
    if (b.canyon) {
      const r = 1 - Math.abs(this.noise3(x * 0.0065, z * 0.0065));
      h += Math.pow(r, 4) * 10 - 2.5;
    }
    if (this.coast) {
      const p = x * this.coast.cx + z * this.coast.cz - this.coast.shore;
      const deep = this.waterLevel - 2.0 - Math.max(0, p) * 0.08;
      h = lerp(h, deep, smoothstep(-34, 26, p));
    }
    return h;
  }

  computeHeights() {
    const b = this.track.bounds, cell = this.q.cell;
    const x0 = b.minX - MARGIN, z0 = b.minZ - MARGIN;
    const nx = Math.ceil((b.maxX - b.minX + 2 * MARGIN) / cell), nz = Math.ceil((b.maxZ - b.minZ + 2 * MARGIN) / cell);
    const h = new Float32Array((nx + 1) * (nz + 1));
    const dist = new Float32Array((nx + 1) * (nz + 1));
    const f = {};
    const tr = this.track;
    for (let j = 0; j <= nz; j++) {
      for (let i = 0; i <= nx; i++) {
        const x = x0 + i * cell, z = z0 + j * cell;
        tr.fieldAt(x, z, f);
        const nat = this.naturalHeight(x, z);
        let hh = nat;
        if (f.i >= 0) {
          let wN = smoothstep(HW + WALL + 0.7, HW + WALL + 24, f.d);
          if (this.zones.length) wN = Math.min(wN, smoothstep(0.6, 14, this.zoneDist(x, z)));
          hh = lerp(BASE_Y - 0.04, nat, wN);
        }
        const k = j * (nx + 1) + i;
        h[k] = hh; dist[k] = f.d;
      }
    }
    this.hg = { x0, z0, cell, nx, nz, h, dist };
  }

  heightAt(x, z) {
    const g = this.hg;
    let fx = (x - g.x0) / g.cell, fz = (z - g.z0) / g.cell;
    fx = clamp(fx, 0, g.nx - 0.0001); fz = clamp(fz, 0, g.nz - 0.0001);
    const i = Math.floor(fx), j = Math.floor(fz);
    const u = fx - i, v = fz - j;
    const W = g.nx + 1;
    const ha = g.h[j * W + i], hb = g.h[j * W + i + 1], hc = g.h[(j + 1) * W + i], hd = g.h[(j + 1) * W + i + 1];
    if (u + v <= 1) return ha + (hb - ha) * u + (hc - ha) * v;
    return hd + (hc - hd) * (1 - u) + (hb - hd) * (1 - v);
  }

  slopeAt(x, z) {
    const e = 1.2;
    const dx = this.heightAt(x + e, z) - this.heightAt(x - e, z);
    const dz = this.heightAt(x, z + e) - this.heightAt(x, z - e);
    return Math.hypot(dx, dz) / (2 * e);
  }

  // ------------------------------------------------------------ Vegetation (Positionen)
  placeVegetation() {
    const B = this.biome, q = this.q, tr = this.track;
    const rng = new RNG(this.seed * 101 + 9);
    const g = this.hg;
    const X0 = g.x0, Z0 = g.z0, X1 = g.x0 + g.nx * g.cell, Z1 = g.z0 + g.nz * g.cell;
    const f = {};
    const wl = this.waterLevel;
    const treeGrid = new Map();
    const gkey = (x, z) => `${Math.floor(x / 3.4)},${Math.floor(z / 3.4)}`;
    const trees = [];
    const area = (X1 - X0) * (Z1 - Z0);
    const target = Math.round((area / 820) * q.trees * B.treeDensity);
    const coastDist = (x, z) => (this.coast ? this.coast.shore - (x * this.coast.cx + z * this.coast.cz) : 999);
    for (let a = 0; a < target * 6 && trees.length < target; a++) {
      const x = rng.range(X0 + 4, X1 - 4), z = rng.range(Z0 + 4, Z1 - 4);
      tr.fieldAt(x, z, f);
      let species = rng.weighted(B.trees);
      if (this.coast && coastDist(x, z) < 45 && rng.chance(0.55)) species = 'palm';
      const small = species.startsWith('bush') || species === 'cactus';
      if (f.d < HW + WALL + (small ? 1.8 : 4.2)) continue;
      if (this.zoneDist(x, z) < (small ? 1.5 : 3.5)) continue;
      const h = this.heightAt(x, z);
      if (h < wl + 0.7) continue;
      if (this.slopeAt(x, z) > 0.55) continue;
      const forest = fbm(this.noise3, x * 0.011, z * 0.011, 3);
      let p = 0.1 + 0.9 * smoothstep(0.02, 0.38, forest);
      if (f.d < HW + 16) p *= small ? 0.8 : 0.3;
      if (!rng.chance(p)) continue;
      const k = gkey(x, z);
      if (treeGrid.has(k)) continue;
      treeGrid.set(k, 1);
      trees.push({ species, x, y: h - 0.08, z, ry: rng.range(0, 6.28), s: rng.range(0.8, 1.25), v: rng.int(0, 1), tint: rng.range(0.85, 1.1) });
    }
    this.trees = trees;

    // Felsen
    const rocks = [];
    const rockN = Math.round((area / 3200) * B.rocks * (0.6 + 0.4 * q.trees));
    for (let a = 0; a < rockN * 5 && rocks.length < rockN; a++) {
      const x = rng.range(X0, X1), z = rng.range(Z0, Z1);
      tr.fieldAt(x, z, f);
      if (f.d < HW + WALL + 2.5) continue;
      if (this.zoneDist(x, z) < 2.5) continue;
      const h = this.heightAt(x, z);
      const sl = this.slopeAt(x, z);
      if (h < wl - 1) continue;
      if (!rng.chance(0.25 + sl * 1.5)) continue;
      const s = rng.range(0.5, 2.2) * (rng.chance(0.15) ? 2 : 1);
      rocks.push({ x, y: h - s * 0.25, z, ry: rng.range(0, 6.28), s, v: rng.int(0, 2) });
    }
    this.rocks = rocks;
    this.mesas = [];
    if (B.mesas) {
      for (let a = 0; a < 200 && this.mesas.length < 9; a++) {
        const x = rng.range(X0 + 30, X1 - 30), z = rng.range(Z0 + 30, Z1 - 30);
        tr.fieldAt(x, z, f);
        if (f.d < 46) continue;
        const r = rng.range(9, 22);
        if (this.mesas.some((m) => Math.hypot(m.x - x, m.z - z) < m.r + r + 10)) continue;
        this.mesas.push({ x, z, y: this.heightAt(x, z) - 1.5, r, h: rng.range(10, 26), ry: rng.range(0, 6.28) });
      }
    }

    // Bodendecker (Gras/Blumen) – dichter an der Strecke
    const ground = [];
    const gTarget = Math.round(82000 * q.grass * B.grassDensity);
    const flowerPal = B.flowers || [];
    const biomeKey = this.biomeKey;
    for (let a = 0; a < gTarget * 3 && ground.length < gTarget; a++) {
      let x, z;
      if (rng.chance(0.72)) {
        const i = rng.int(0, tr.n - 1);
        const side = rng.chance(0.5) ? 1 : -1;
        const off = HW + WALL + 0.45 + Math.abs(gauss(rng)) * 15;
        x = tr.px[i] + tr.nx[i] * side * off + rng.range(-1, 1);
        z = tr.pz[i] + tr.nz[i] * side * off + rng.range(-1, 1);
      } else {
        x = rng.range(X0, X1); z = rng.range(Z0, Z1);
      }
      tr.fieldAt(x, z, f);
      if (f.d < HW + WALL + 0.35) continue;
      if (tr.occAt(x, z) && f.d < HW + WALL + 0.9) continue;
      if (this.zoneDist(x, z) < 0.4) continue;
      const h = this.heightAt(x, z);
      if (h < wl + 0.35) continue;
      const nearShore = h < wl + 2.0;
      if (this.slopeAt(x, z) > 0.62) continue;
      const patch = fbm(this.noise2, x * 0.024, z * 0.024, 2);
      let cell = VEG.CELL.grass, tint = [1.08, 1.08, 1.0], hs = rng.range(0.5, 1.0), ws = rng.range(1.0, 1.6);
      const r = rng.next();
      if (biomeKey === 'meadow') {
        if (patch > 0.28 && r < 0.72) { cell = VEG.CELL.flowerBlue; hs *= 1.35; }
        else if (patch < -0.3 && r < 0.65) { cell = VEG.CELL.flowerWhite; hs *= 1.3; }
        else if (r < 0.05) { cell = VEG.CELL.flowerYellow; hs *= 1.25; }
        else if (r < 0.08) { cell = VEG.CELL.fern; hs *= 1.1; ws *= 1.2; }
      } else if (biomeKey === 'beach') {
        if (nearShore) { if (r > 0.25) continue; cell = VEG.CELL.grassDry; tint = [1.05, 1.02, 0.9]; }
        else if (r < 0.07) { cell = VEG.CELL.flowerPink; hs *= 1.25; }
        else if (r < 0.12) { cell = VEG.CELL.flowerYellow; hs *= 1.2; }
        else tint = [1.06, 1.05, 0.9];
      } else if (biomeKey === 'autumn') {
        if (r < 0.38) { cell = VEG.CELL.grassDry; tint = [1.0, 0.92, 0.82]; }
        else if (r < 0.46) { cell = VEG.CELL.flowerYellow; hs *= 1.2; }
        else if (r < 0.54) { cell = VEG.CELL.fern; tint = [1.25, 1.0, 0.55]; ws *= 1.2; }
        else tint = [1.12, 1.0, 0.7];
      } else if (biomeKey === 'winter') {
        cell = VEG.CELL.grassDry; tint = [0.9, 0.92, 0.96]; hs *= 0.8;
      } else if (biomeKey === 'canyon') {
        cell = r < 0.88 ? VEG.CELL.grassDry : VEG.CELL.flowerYellow; tint = [1.08, 0.95, 0.8];
      }
      const br = rng.range(0.82, 1.1);
      ground.push({ x, y: h - 0.04, z, ry: rng.range(0, 6.28), ws, hs, cell, r: tint[0] * br, g: tint[1] * br, b: tint[2] * br });
      void flowerPal;
    }
    this.ground = ground;
  }

  // ------------------------------------------------------------ Gelände-Mesh
  buildTerrain() {
    const g = this.hg, B = this.biome, tr = this.track;
    const W = g.nx + 1, Hn = g.nz + 1, N = W * Hn;
    const pos = new Float32Array(N * 3), splat = new Float32Array(N * 4), col = new Float32Array(N * 3);
    for (let j = 0; j < Hn; j++) for (let i = 0; i < W; i++) {
      const k = j * W + i;
      pos[k * 3] = g.x0 + i * g.cell; pos[k * 3 + 1] = g.h[k]; pos[k * 3 + 2] = g.z0 + j * g.cell;
    }
    const idx = new Uint32Array(g.nx * g.nz * 6);
    let o = 0;
    for (let j = 0; j < g.nz; j++) for (let i = 0; i < g.nx; i++) {
      const a = j * W + i, b = a + 1, c = a + W, d = c + 1;
      idx[o++] = a; idx[o++] = c; idx[o++] = b;
      idx[o++] = b; idx[o++] = c; idx[o++] = d;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeVertexNormals();
    const nrm = geo.attributes.normal.array;
    // Baum-Schatten (AO) vormerken
    const ao = new Float32Array(N).fill(1);
    for (const t of this.trees) {
      const R = t.species.startsWith('bush') || t.species === 'cactus' ? 1.6 : 3.4;
      const ci = Math.round((t.x - g.x0) / g.cell), cj = Math.round((t.z - g.z0) / g.cell);
      const rc = Math.ceil(R / g.cell);
      for (let jj = cj - rc; jj <= cj + rc; jj++) for (let ii = ci - rc; ii <= ci + rc; ii++) {
        if (ii < 0 || jj < 0 || ii >= W || jj >= Hn) continue;
        const dx = g.x0 + ii * g.cell - t.x, dz = g.z0 + jj * g.cell - t.z;
        const d = Math.hypot(dx, dz) / R;
        if (d < 1) ao[jj * W + ii] = Math.min(ao[jj * W + ii], 0.55 + 0.45 * d * d);
      }
    }
    const wl = this.waterLevel;
    const shoulder0 = HW + WALL - 0.3, shoulder1 = HW + WALL + 3.0;
    for (let k = 0; k < N; k++) {
      const x = pos[k * 3], y = pos[k * 3 + 1], z = pos[k * 3 + 2];
      const ny = nrm[k * 3 + 1];
      const d = g.dist[k];
      let rock = B.canyon ? smoothstep(0.93, 0.78, ny) : smoothstep(0.86, 0.7, ny);
      let sand = 0;
      if (this.coast || y < wl + 3) sand = smoothstep(wl + 2.3, wl + 0.8, y);
      if (B.canyon) sand = Math.max(sand, 0.35 + 0.65 * smoothstep(-0.25, 0.35, this.noise3(x * 0.02, z * 0.02)));
      let dirt = 0;
      if (d < shoulder1) dirt += 0.85 * (1 - smoothstep(shoulder0 + 0.8, shoulder1, d));
      dirt += smoothstep(0.45, 0.75, fbm(this.noise2, x * 0.03, z * 0.03, 2)) * 0.8;
      dirt += (1 - ao[k]) * 1.2;
      if (this.zones.length) { const zd = this.zoneDist(x, z); if (zd < 2.5) dirt = Math.max(dirt, 0.95 * (1 - zd / 2.5)); }
      dirt = Math.min(1, dirt);
      const rem = 1 - rock, rem2 = rem * (1 - sand);
      splat[k * 4] = rem2 * (1 - dirt);
      splat[k * 4 + 1] = rem2 * dirt;
      splat[k * 4 + 2] = rock;
      splat[k * 4 + 3] = rem * sand;
      let m = 0.86 + 0.26 * (fbm(this.noise, x * 0.02, z * 0.02, 3) * 0.5 + 0.5);
      m *= ao[k];
      if (d < HW + WALL + 1.4) m *= 0.62 + 0.38 * smoothstep(HW + WALL - 0.2, HW + WALL + 1.4, d);
      const hue = this.noise3(x * 0.008, z * 0.008) * 0.06;
      col[k * 3] = m * (1 + hue); col[k * 3 + 1] = m; col[k * 3 + 2] = m * (1 - hue);
    }
    geo.setAttribute('splat', new THREE.BufferAttribute(splat, 4));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.computeBoundingSphere();
    const mat = this.makeTerrainMaterial();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.name = 'terrain';
    mesh.matrixAutoUpdate = false;
    this.scene.add(mesh);
    this.terrain = mesh;
  }

  makeTerrainMaterial() {
    const key = this.biomeKey;
    const slots = {
      meadow: [TEX.grass, TEX.dirt, TEX.rock, TEX.sand],
      beach: [TEX.grass, TEX.dirt, TEX.rock, TEX.sand],
      autumn: [TEX.grass, TEX.dirt, TEX.rock, TEX.sand],
      winter: [TEX.snow, TEX.dirt, TEX.rock, TEX.snow],
      canyon: [TEX.sand, TEX.dirt, TEX.rock, TEX.sand],
    }[key];
    const tints = {
      meadow: [[0.86, 0.9, 0.8], [1, 1, 1], [1, 1, 1], [1, 1, 1]],
      beach: [[1.08, 1.06, 0.88], [1.15, 1.05, 0.9], [1.05, 1.0, 0.95], [1, 1, 1]],
      autumn: [[1.18, 1.0, 0.68], [1, 0.95, 0.9], [1, 1, 1], [1, 1, 1]],
      winter: [[1, 1, 1], [0.8, 0.82, 0.86], [0.92, 0.96, 1.05], [1, 1, 1]],
      canyon: [[1.12, 0.78, 0.58], [1.45, 0.82, 0.6], [1.5, 0.86, 0.62], [1.05, 0.86, 0.66]],
    }[key];
    const scales = [1 / 7, 1 / 5, 1 / 9, 1 / 6];
    const U = {
      tS0: { value: slots[0] }, tS1: { value: slots[1] }, tS2: { value: slots[2] }, tS3: { value: slots[3] },
      uScale: { value: new THREE.Vector4(...scales) },
      uTint0: { value: new THREE.Vector3(...tints[0]) }, uTint1: { value: new THREE.Vector3(...tints[1]) },
      uTint2: { value: new THREE.Vector3(...tints[2]) }, uTint3: { value: new THREE.Vector3(...tints[3]) },
      tSnow: { value: TEX.snow }, uSnowAmt: { value: this.snowDust }, uWet: { value: this.rain ? (this.storm ? 1 : 0.8) : 0 },
    };
    const useStd = this.qname !== 'low';
    const mat = useStd
      ? new THREE.MeshStandardMaterial({ vertexColors: true, roughness: this.rain ? 0.6 : 0.96, metalness: 0 })
      : new THREE.MeshLambertMaterial({ vertexColors: true });
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
attribute vec4 splat;
varying vec4 vSplat;
varying vec3 vWPos;
varying vec3 vWNrm;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
vSplat = splat;
vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
vWNrm = normalize(mat3(modelMatrix) * objectNormal);`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
uniform sampler2D tS0; uniform sampler2D tS1; uniform sampler2D tS2; uniform sampler2D tS3;
uniform vec4 uScale; uniform vec3 uTint0; uniform vec3 uTint1; uniform vec3 uTint2; uniform vec3 uTint3;
uniform sampler2D tSnow; uniform float uSnowAmt; uniform float uWet;
varying vec4 vSplat; varying vec3 vWPos; varying vec3 vWNrm;`)
        .replace('#include <map_fragment>', `
{
  vec2 wp = vWPos.xz;
  vec3 c0 = texture2D(tS0, wp * uScale.x).rgb;
  vec3 c0b = texture2D(tS0, wp * uScale.x * 0.29 + vec2(0.37, 0.71)).rgb;
  c0 = mix(c0, c0b, 0.38) * uTint0;
  vec3 c1 = mix(texture2D(tS1, wp * uScale.y).rgb, texture2D(tS1, wp * uScale.y * 0.33 + 0.5).rgb, 0.35) * uTint1;
  vec3 bw = pow(abs(normalize(vWNrm)), vec3(4.0));
  bw /= (bw.x + bw.y + bw.z);
  vec3 c2 = (texture2D(tS2, vWPos.zy * uScale.z).rgb * bw.x + texture2D(tS2, wp * uScale.z).rgb * bw.y + texture2D(tS2, vWPos.xy * uScale.z).rgb * bw.z) * uTint2;
  vec3 c3 = texture2D(tS3, wp * uScale.w).rgb * uTint3;
  vec4 hb = vec4(dot(c0, vec3(0.333)), dot(c1, vec3(0.333)), dot(c2, vec3(0.333)), dot(c3, vec3(0.333)));
  vec4 w = vSplat * (0.55 + hb);
  w = pow(max(w, vec4(1e-5)), vec4(1.8));
  w /= max(w.x + w.y + w.z + w.w, 1e-4);
  vec3 tcol = c0 * w.x + c1 * w.y + c2 * w.z + c3 * w.w;
  if (uSnowAmt > 0.0) {
    float up = smoothstep(0.5, 0.86, normalize(vWNrm).y);
    float nn = texture2D(tS1, wp * 0.043).r;
    float sm = uSnowAmt * up * smoothstep(0.2, 0.6, nn + uSnowAmt * 0.45);
    tcol = mix(tcol, texture2D(tSnow, wp * 0.125).rgb, sm);
  }
  tcol *= 1.0 - uWet * 0.26;
  diffuseColor.rgb *= tcol;
}`);
    };
    mat.customProgramCacheKey = () => 'terrain' + (useStd ? 'S' : 'L');
    return mat;
  }

  // ------------------------------------------------------------ Wasser
  buildWater() {
    const g = this.hg, wl = this.waterLevel;
    let any = !!this.coast;
    if (!any) for (let k = 0; k < g.h.length; k++) if (g.h[k] < wl - 0.2) { any = true; break; }
    if (!any) return;
    const ext = this.coast ? 520 : 0;
    const X0 = g.x0 - ext, Z0 = g.z0 - ext, X1 = g.x0 + g.nx * g.cell + ext, Z1 = g.z0 + g.nz * g.cell + ext;
    const cell = 6;
    const nx = Math.ceil((X1 - X0) / cell), nz = Math.ceil((Z1 - Z0) / cell);
    const W = nx + 1;
    const pos = [], depth = [], uv = [], idx = [];
    const vmap = new Int32Array(W * (nz + 1)).fill(-1);
    const inTerrain = (x, z) => x >= g.x0 && z >= g.z0 && x <= g.x0 + g.nx * g.cell && z <= g.z0 + g.nz * g.cell;
    const terrainH = (x, z) => {
      if (inTerrain(x, z)) return this.heightAt(x, z);
      return this.coast ? this.naturalHeight(x, z) : this.heightAt(x, z);
    };
    const D = new Float32Array(W * (nz + 1));
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) D[j * W + i] = wl - terrainH(X0 + i * cell, Z0 + j * cell);
    const vert = (i, j) => {
      const k = j * W + i;
      if (vmap[k] < 0) {
        vmap[k] = pos.length / 3;
        const x = X0 + i * cell, z = Z0 + j * cell;
        pos.push(x, wl, z);
        depth.push(D[k]);
        uv.push(x / 16, z / 16);
      }
      return vmap[k];
    };
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const mx = Math.max(D[j * W + i], D[j * W + i + 1], D[(j + 1) * W + i], D[(j + 1) * W + i + 1]);
      if (mx < -1.5) continue;
      const a = vert(i, j), b = vert(i + 1, j), c = vert(i, j + 1), d = vert(i + 1, j + 1);
      idx.push(a, c, b, b, c, d);
    }
    if (!idx.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setAttribute('aDepth', new THREE.Float32BufferAttribute(depth, 1));
    const nr = new Float32Array(pos.length);
    for (let i = 1; i < nr.length; i += 3) nr[i] = 1;
    geo.setAttribute('normal', new THREE.BufferAttribute(nr, 3));
    geo.setIndex(idx);
    geo.computeBoundingSphere();
    const B = this.biome, ice = !!B.ice;
    const U = {
      uShallow: { value: new THREE.Color(B.waterShallow) }, uDeep: { value: new THREE.Color(B.waterDeep) },
      uFoam: { value: new THREE.Color(B.foam) }, uOff1: { value: new THREE.Vector2() }, uOff2: { value: new THREE.Vector2() },
      uFoamAmt: { value: ice ? 0.0 : 1.0 }, uIce: { value: ice ? 1 : 0 },
    };
    this.waterU = U;
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff, roughness: ice ? 0.22 : 0.05, metalness: 0.0, transparent: true,
      normalMap: TEX.waterN, normalScale: new THREE.Vector2(ice ? 0.12 : 0.45, ice ? 0.12 : 0.45),
    });
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aDepth;\nvarying float vDepth;\nvarying vec3 vWP;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDepth = aDepth;\nvWP = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
uniform vec3 uShallow; uniform vec3 uDeep; uniform vec3 uFoam; uniform vec2 uOff1; uniform vec2 uOff2; uniform float uFoamAmt; uniform float uIce;
varying float vDepth; varying vec3 vWP;
vec4 waterNrm(sampler2D nm, vec2 uv) {
  vec3 a = texture2D(nm, uv + uOff1).xyz * 2.0 - 1.0;
  vec3 b = texture2D(nm, uv * 1.7 + uOff2).xyz * 2.0 - 1.0;
  return vec4(normalize(vec3(a.xy + b.xy, a.z * b.z)) * 0.5 + 0.5, 1.0);
}`)
        .replace('#include <normal_fragment_maps>', THREE.ShaderChunk.normal_fragment_maps.replace('texture2D( normalMap, vNormalMapUv )', 'waterNrm( normalMap, vNormalMapUv )'))
        .replace('#include <color_fragment>', `#include <color_fragment>
{
  float d = max(vDepth, 0.0);
  vec3 wc = mix(uShallow, uDeep, smoothstep(0.0, 7.0, d));
  float fn = texture2D(normalMap, vWP.xz * 0.09 + uOff2 * 2.0).r;
  float edge = 1.0 - smoothstep(0.0, 1.1, d);
  float foam = edge * smoothstep(0.42, 0.62, fn + edge * 0.45);
  foam += (1.0 - smoothstep(0.0, 0.22, d)) * 0.7;
  float band = smoothstep(0.0, 0.15, sin(d * 7.0 - uOff1.x * 60.0) - 0.75) * (1.0 - smoothstep(0.3, 1.6, d));
  foam = clamp(foam + band * 0.5, 0.0, 1.0) * uFoamAmt;
  diffuseColor.rgb = mix(wc, uFoam, foam);
  diffuseColor.a = mix(mix(0.5, 0.94, smoothstep(0.0, 3.0, d)), 0.95, uIce);
  diffuseColor.a = max(diffuseColor.a, foam);
}`);
    };
    mat.customProgramCacheKey = () => 'water';
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.renderOrder = 1;
    mesh.matrixAutoUpdate = false;
    this.scene.add(mesh);
    this.water = mesh;
    this.waterIce = ice;
  }

  // ------------------------------------------------------------ Licht, Himmel, Nebel, Umgebung
  buildLighting() {
    const T = this.tod, B = this.biome, q = this.q;
    const dim = this.W.sun ?? 1;
    this.sunDir = new THREE.Vector3(...T.sun).normalize();
    const sun = new THREE.DirectionalLight(T.sunColor, T.sunI * dim);
    sun.position.copy(this.sunDir).multiplyScalar(150);
    if (q.shadows) {
      sun.castShadow = true;
      sun.shadow.mapSize.set(q.shadowSize, q.shadowSize);
      const c = sun.shadow.camera;
      c.left = -56; c.right = 56; c.top = 56; c.bottom = -56; c.near = 5; c.far = 420;
      sun.shadow.bias = -0.0004;
      sun.shadow.normalBias = 0.035;
    }
    this.scene.add(sun, sun.target);
    this.sun = sun;
    const hemiSky = new THREE.Color(T.hemiSky);
    if (this.rain || this.mistW) hemiSky.lerp(new THREE.Color(0x9aa6b4), this.storm ? 0.75 : 0.6);
    this.hemi = new THREE.HemisphereLight(hemiSky, B.hemiGround, T.hemiI * (this.storm ? 0.85 : 0.95 + (this.rain ? 0 : 0.05)));
    this.scene.add(this.hemi);

    let fog = new THREE.Color(FOG[this.settings.time] ?? FOG.day);
    if (!this.night) fog.lerp(new THREE.Color(B.fogTint), 0.35);
    if (this.rain) fog.lerp(new THREE.Color(this.night ? 0x0e1420 : (this.storm ? 0x6f7a86 : 0x8e99a5)), 0.75);
    if (this.snow) fog.lerp(new THREE.Color(this.night ? 0x1a2233 : 0xd2dbe4), 0.6);
    if (this.mistW) fog.lerp(new THREE.Color(this.night ? 0x1c2433 : 0xc9cfd6), 0.8);
    this.fogColor = fog;
    this.scene.fog = new THREE.FogExp2(fog, T.fogD * (this.W.fog || 1));

    // Himmel
    if (this.night) this.buildNightSky();
    else {
      const sky = new Sky();
      sky.scale.setScalar(4200);
      const u = sky.material.uniforms;
      const sunset = this.settings.time === 'sunset';
      const overcast = (this.W.overcast || 0) > 0.6;
      u.turbidity.value = overcast ? 14 : sunset ? 6 : 3.2;
      u.rayleigh.value = overcast ? 0.35 : sunset ? 2.4 : 1.3;
      u.mieCoefficient.value = overcast ? 0.02 : 0.004;
      u.mieDirectionalG.value = overcast ? 0.6 : 0.84;
      u.sunPosition.value.copy(this.sunDir);
      u.uSkyGain = { value: this.W.gain ?? 0.62 };
      u.uOvercast = { value: this.W.overcast ?? 0.0 };
      sky.material.fragmentShader = sky.material.fragmentShader
        .replace('uniform vec3 up;', 'uniform vec3 up;\nuniform float uSkyGain;\nuniform float uOvercast;')
        .replace('gl_FragColor = vec4( retColor, 1.0 );', 'retColor = mix(retColor, vec3(dot(retColor, vec3(0.3, 0.59, 0.11))) * 0.85, uOvercast);\n\t\t\tgl_FragColor = vec4( retColor * uSkyGain, 1.0 );');
      sky.frustumCulled = false;
      this.scene.add(sky);
      this.sky = sky;
    }
    this.buildEnvironment();
    this.matchFogToSky();
    this.renderer.toneMappingExposure = T.exposure * (this.rain ? 0.95 : 1);
  }

  /** Nebelfarbe = Himmelsfarbe am Horizont (nahtloser Übergang) */
  matchFogToSky() {
    if (this.night) {
      const c = this.sky.material.uniforms.uHor.value.clone();
      this.scene.fog.color.copy(c);
      this.fogColor = c;
      return;
    }
    const r = this.renderer;
    let rt;
    try { rt = new THREE.WebGLRenderTarget(32, 16, { type: THREE.FloatType }); } catch { return; }
    const cam = new THREE.PerspectiveCamera(50, 2, 1, 20000);
    const sc = new THREE.Scene();
    const parent = this.sky.parent;
    sc.add(this.sky);
    const buf = new Float32Array(32 * 16 * 4);
    let R = 0, G = 0, B = 0, n = 0;
    const prev = r.getRenderTarget();
    try {
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * Math.PI * 2 + 0.4;
        cam.position.set(0, 0, 0);
        cam.lookAt(Math.sin(a), 0.035, Math.cos(a));
        r.setRenderTarget(rt);
        r.render(sc, cam);
        r.readRenderTargetPixels(rt, 0, 6, 32, 4, buf);
        for (let i = 0; i < 32 * 4; i++) { R += buf[i * 4]; G += buf[i * 4 + 1]; B += buf[i * 4 + 2]; n++; }
      }
    } catch { n = 0; }
    r.setRenderTarget(prev);
    parent.add(this.sky);
    rt.dispose();
    if (n && isFinite(R + G + B) && R + G + B > 0) {
      const c = new THREE.Color(R / n, G / n, B / n);
      const mx = Math.max(c.r, c.g, c.b);
      if (mx > 1.6) c.multiplyScalar(1.6 / mx);
      this.scene.fog.color.copy(c);
      this.fogColor = c;
    }
  }

  buildNightSky() {
    const geo = new THREE.SphereGeometry(3000, 32, 16);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: {
        uTop: { value: new THREE.Color(0x030713) }, uHor: { value: new THREE.Color(this.rain || this.mistW ? 0x0e141f : 0x1a2645) },
        uMoon: { value: this.sunDir.clone() },
      },
      vertexShader: 'varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position.z = gl_Position.w; }',
      fragmentShader: `uniform vec3 uTop; uniform vec3 uHor; uniform vec3 uMoon; varying vec3 vD;
        void main(){ float h = max(vD.y, 0.0); vec3 c = mix(uHor, uTop, pow(h, 0.45));
          float m = max(dot(normalize(vD), normalize(uMoon)), 0.0);
          c += vec3(0.75, 0.82, 1.0) * (smoothstep(0.9993, 0.9996, m) * 1.6 + pow(m, 60.0) * 0.12);
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const sky = new THREE.Mesh(geo, mat);
    sky.frustumCulled = false;
    this.scene.add(sky);
    this.sky = sky;
    if (!this.rain && !this.mistW && !this.snow) {
      const n = 1600, p = new Float32Array(n * 3);
      const rng = new RNG(77);
      for (let i = 0; i < n; i++) {
        const u = rng.next(), v = rng.range(0.04, 1);
        const a = u * Math.PI * 2, r = Math.sqrt(1 - v * v);
        p.set([Math.cos(a) * r * 2800, v * 2800, Math.sin(a) * r * 2800], i * 3);
      }
      const sg = new THREE.BufferGeometry();
      sg.setAttribute('position', new THREE.BufferAttribute(p, 3));
      const sm = new THREE.PointsMaterial({ color: 0xdfe8ff, size: 2.2, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.85, depthWrite: false });
      const stars = new THREE.Points(sg, sm);
      stars.frustumCulled = false;
      this.scene.add(stars);
      this.stars = stars;
    }
  }

  buildEnvironment() {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    const parent = this.sky.parent;
    envScene.add(this.sky);
    const ground = new THREE.Mesh(new THREE.CircleGeometry(5000, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(this.biome.hemiGround).multiplyScalar(this.night ? 0.15 : 0.55) }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -60;
    envScene.add(ground);
    const rt = pmrem.fromScene(envScene, 0.03, 1, 20000);
    parent.add(this.sky);
    ground.geometry.dispose(); ground.material.dispose();
    pmrem.dispose();
    this.envRT = rt;
    this.scene.environment = rt.texture;
    this.scene.environmentIntensity = this.tod.env * (this.rain ? 0.8 : this.mistW ? 0.85 : 1);
  }

  // ------------------------------------------------------------ Strecke (Kenney-Kacheln)
  makeTileMaterial(edgeSnow) {
    const m = KENNEY.mats.base.clone();
    if (this.rain) { m.roughness = this.storm ? 0.26 : 0.32; m.color.setScalar(0.8); m.envMapIntensity = 1.5; }
    if (this.mistW || this.snow) m.roughness = Math.min(m.roughness, 0.6);
    if (this.snowRoad > 0) {
      const SU = { uSnowRoad: { value: this.snowRoad } };
      m.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, SU);
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', `#include <common>
${edgeSnow ? 'attribute float aEdge;' : ''}
varying vec2 vWP2; varying float vEdge; varying float vNY;`)
          .replace('#include <begin_vertex>', `#include <begin_vertex>
{
  vec4 wp4 = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
  wp4 = instanceMatrix * wp4;
  #endif
  vWP2 = (modelMatrix * wp4).xz;
  vEdge = ${edgeSnow ? 'aEdge' : '1.0'};
  vNY = normalize(objectNormal).y;
}`);
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', `#include <common>
uniform float uSnowRoad; varying vec2 vWP2; varying float vEdge; varying float vNY;
float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y); }`)
          .replace('#include <map_fragment>', `#include <map_fragment>
{
  float n1 = vn(vWP2 * 0.2) * 0.65 + vn(vWP2 * 1.1) * 0.35;
  float lanes = smoothstep(0.12, 0.0, abs(vEdge - 0.38));
  float sn = smoothstep(0.62, 1.0, vEdge + (n1 - 0.5) * 0.5);
  sn = max(sn, smoothstep(0.6, 0.82, n1) * 0.7 * (1.0 - lanes));
  sn *= uSnowRoad * smoothstep(0.45, 0.9, vNY);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.9, 0.93, 0.98), sn);
}`);
      };
      m.customProgramCacheKey = () => 'ktileSnow' + (edgeSnow ? 'E' : '');
    }
    return m;
  }

  buildTrack() {
    const aniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    const tileMat = this.makeTileMaterial(true);
    const propMat = this.makeTileMaterial(false);
    const paintMat = new THREE.MeshStandardMaterial({ color: 0xeeeeea, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.boostTex = canvasTexture(128, 256, (ctx, w, h) => {
      ctx.fillStyle = 'rgba(255,120,0,0.55)'; ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(255,255,255,1)'; ctx.lineWidth = 16; ctx.lineJoin = 'miter';
      for (let k = 0; k < 2; k++) {
        const y = k * h / 2 + h * 0.36;
        ctx.beginPath(); ctx.moveTo(w * 0.14, y + h * 0.12); ctx.lineTo(w / 2, y - h * 0.06); ctx.lineTo(w * 0.86, y + h * 0.12); ctx.stroke();
      }
      ctx.fillStyle = 'rgba(255,200,40,1)'; ctx.fillRect(0, 0, 8, h); ctx.fillRect(w - 8, 0, 8, h);
    }, { aniso });
    const boostMat = new THREE.MeshBasicMaterial({ map: this.boostTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    const group = buildTrackMeshes(this.track, { tileMat, propMat, paintMat, boostMat });
    group.traverse((o) => { o.matrixAutoUpdate = false; o.updateMatrix(); });
    this.scene.add(group);
    this.trackGroup = group;
    this.roadMat = tileMat;
  }

  // ------------------------------------------------------------ Vegetation (Meshes)
  instanced(geo, mat, items, opts = {}) {
    const chunk = opts.chunk || 100;
    const groups = new Map();
    for (const it of items) {
      const k = `${Math.floor(it.x / chunk)},${Math.floor(it.z / chunk)}`;
      let a = groups.get(k);
      if (!a) groups.set(k, (a = []));
      a.push(it);
    }
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), e = new THREE.Euler();
    const col = new THREE.Color();
    const out = [];
    for (const list of groups.values()) {
      let g = geo;
      if (opts.cellAttr) {
        g = new THREE.BufferGeometry();
        for (const name in geo.attributes) g.setAttribute(name, geo.attributes[name]);
        g.setIndex(geo.index);
        const cells = new Float32Array(list.length);
        list.forEach((it, i) => { cells[i] = it.cell; });
        g.setAttribute('aCell', new THREE.InstancedBufferAttribute(cells, 1));
        g.boundingSphere = geo.boundingSphere;
      }
      const mesh = new THREE.InstancedMesh(g, mat, list.length);
      list.forEach((it, i) => {
        e.set(it.rx || 0, it.ry || 0, it.rz || 0);
        q.setFromEuler(e);
        const sx = it.sx ?? it.ws ?? it.s ?? 1, sy = it.sy ?? it.hs ?? it.s ?? 1, sz = it.sz ?? it.ws ?? it.s ?? 1;
        s.set(sx, sy, sz);
        p.set(it.x, it.y, it.z);
        m4.compose(p, q, s);
        mesh.setMatrixAt(i, m4);
        if (opts.color) {
          opts.color(it, col);
          mesh.setColorAt(i, col);
        }
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.castShadow = !!opts.cast;
      mesh.receiveShadow = opts.receive !== false;
      mesh.matrixAutoUpdate = false;
      this.scene.add(mesh);
      out.push(mesh);
    }
    return out;
  }

  buildVegetationMeshes() {
    const B = this.biome, M = this.mats;
    const rng = new RNG(this.seed * 7 + 3);
    const rf = () => rng.next();
    // Bodendecker
    const grassGeo = VEG.makeGrassCardGeometry();
    this.instanced(grassGeo, M.grass, this.ground, {
      chunk: 70, cellAttr: true, receive: true,
      color: (it, c) => c.setRGB(it.r, it.g, it.b),
    });
    // Bäume nach Art
    const bySpecies = {};
    for (const t of this.trees) (bySpecies[t.species] ||= []).push(t);
    const leafColors = (list) => (it, c) => { c.set(rng.pick(list)).multiplyScalar(it.tint); };
    for (const sp in bySpecies) {
      const items = bySpecies[sp];
      const variants = [0, 1].map((v) => items.filter((t) => t.v === v));
      for (let v = 0; v < 2; v++) {
        const list = variants[v];
        if (!list.length) continue;
        let geos, leafMat = M.leaves, colorFn, cast = this.q.shadows;
        if (sp === 'pine' || sp === 'pineSnow') {
          geos = VEG.makePine(rf, { snow: sp === 'pineSnow' });
          leafMat = M.pine;
          colorFn = sp === 'pineSnow' ? (it, c) => c.setRGB(0.78, 0.86, 0.84).multiplyScalar(it.tint)
            : (it, c) => c.set(rng.pick(B.pine)).multiplyScalar(2.6 * it.tint);
        } else if (sp === 'palm') {
          geos = VEG.makePalm(rf);
          colorFn = (it, c) => c.setRGB(1.0, 1.0, 0.95).multiplyScalar(it.tint);
        } else if (sp === 'roundSnow') {
          geos = VEG.makeBroadleaf(rf, { cell: VEG.CELL.twigs, cards: 30 });
          colorFn = (it, c) => c.setRGB(0.85, 0.85, 0.85).multiplyScalar(it.tint);
        } else if (sp === 'bush') {
          geos = { trunk: null, leaves: VEG.makeBush(rf) };
          colorFn = (it, c) => c.set(rng.pick(B.hedge)).multiplyScalar(1.7 * it.tint);
        } else if (sp === 'bushDry') {
          geos = { trunk: null, leaves: VEG.makeCrossCards(VEG.CELL.twigs, 2.4, 2.0) };
          leafMat = M.low;
          colorFn = (it, c) => c.setRGB(1.0, 0.92, 0.8).multiplyScalar(it.tint);
        } else if (sp === 'cactus') {
          geos = { trunk: VEG.makeCactus(rf), leaves: null, trunkMat: M.cactus };
        } else {
          let list2 = B.leaves;
          if (sp === 'roundRed') list2 = B.red || B.leaves;
          if (sp === 'roundOrange') list2 = B.leaves;
          if (sp === 'roundYellow') list2 = B.yellow || B.leaves;
          geos = VEG.makeBroadleaf(rf);
          const lc = leafColors(list2);
          colorFn = (it, c) => { lc(it, c); c.multiplyScalar(1.6); };
        }
        if (geos.trunk) {
          this.instanced(geos.trunk, geos.trunkMat || M.bark, list, {
            chunk: 120, cast,
            color: geos.trunkMat ? null : (sp === 'palm' ? (it, c) => c.setRGB(1.45, 1.3, 1.1) : (it, c) => c.setRGB(1, 1, 1)),
          });
        }
        if (geos.leaves) this.instanced(geos.leaves, leafMat, list, { chunk: 120, cast, color: colorFn });
      }
    }
    // Felsen
    if (this.rocks.length) {
      const variants = [0, 1, 2].map((v) => VEG.makeRock(rf, this.noise, { sy: 0.55 + v * 0.15, detail: this.qname === 'low' ? 2 : 3 }));
      const rockTint = new THREE.Color(B.rockColor);
      const base = new THREE.Color(0x8b867d);
      const tr = rockTint.r / base.r, tg = rockTint.g / base.g, tb = rockTint.b / base.b;
      for (let v = 0; v < 3; v++) {
        const list = this.rocks.filter((r) => r.v === v);
        if (list.length) {
          this.instanced(variants[v], this.mats.rock, list.map((r) => ({ ...r, rx: (r.s * 13) % 0.5 })), {
            chunk: 150, cast: this.q.shadows, color: (it, c) => c.setRGB(tr, tg, tb).multiplyScalar(0.9 + (it.s % 0.2)),
          });
        }
      }
    }
    if (this.mesas.length) {
      const geo = VEG.makeMesa(rf, this.noise);
      this.instanced(geo, this.mats.rock, this.mesas.map((m) => ({ x: m.x, y: m.y, z: m.z, ry: m.ry, sx: m.r, sy: m.h, sz: m.r })), {
        chunk: 400, cast: this.q.shadows, color: (it, c) => c.setRGB(1.55, 0.88, 0.62),
      });
    }
  }

  // ------------------------------------------------------------ Requisiten
  /** Punkt neben der Strecke nur, wenn dort keine andere Kachel/Zone liegt */
  freeSpot(x, z, margin = 1.2) {
    const tr = this.track, f = {};
    tr.fieldAt(x, z, f);
    if (f.d < HW + WALL + 0.3) return false;
    if (tr.occAt(x, z)) {
      // eigene Kurvenkachel (äußere Ecke) ist erlaubt, fremde Kacheln nicht
      if (f.d < HW + WALL + margin) return false;
    }
    return this.zoneDist(x, z) > margin;
  }

  buildProps() {
    const tr = this.track, B = this.biome, M = this.mats;
    const rng = new RNG(this.seed * 17 + 5);
    const rf = () => rng.next();
    const n = tr.n;
    const h = TILE / 2;
    // Reifenstapel in der äußeren Ecke jeder Kurvenkachel (dort stand bei Kenney Deko)
    const tires = [];
    for (const t of tr.tiles) {
      if (t.type !== 'C') continue;
      const [dix, diz] = DIRS[t.din], [dox, doz] = DIRS[t.dout];
      const ox = t.cx + (dox - dix) * h, oz = t.cz + (doz - diz) * h;
      const a0 = Math.atan2(t.cz - dix * h - oz, t.cx - dix * h - ox);
      const a1 = Math.atan2(t.cz + doz * h - oz, t.cx + dox * h - ox);
      let da = a1 - a0; while (da > Math.PI) da -= Math.PI * 2; while (da < -Math.PI) da += Math.PI * 2;
      const R = TILE + 0.55;
      for (const u of [0.22, 0.5, 0.78]) {
        const a = a0 + da * u;
        const x = ox + Math.cos(a) * R, z = oz + Math.sin(a) * R;
        tires.push({ x, y: BASE_Y - 0.05, z, ry: rng.range(0, 6.28), s: 0.9 });
        if (u === 0.5 && rng.chance(0.6)) tires.push({ x: ox + Math.cos(a) * (R + 0.95), y: BASE_Y - 0.05, z: oz + Math.sin(a) * (R + 0.95), ry: rng.range(0, 6.28), s: 0.9 });
      }
    }
    if (tires.length) this.instanced(VEG.makeTireStack(), M.plain, tires, { chunk: 200, cast: this.q.shadows });

    // Hecken entlang einiger Geraden
    if (!B.canyon) {
      const hedges = [];
      const sections = 4 + rng.int(0, 4);
      for (let k = 0; k < sections; k++) {
        const start = rng.int(0, n - 1), len = rng.int(10, 30), side = rng.chance(0.5) ? 1 : -1;
        for (let s = 0; s < len; s += 1.2) {
          const i = (start + Math.round(s)) % n;
          if (Math.abs(tr.curvS[i]) > 1 / 30) continue;
          const off = HW + WALL + 1.3 + rng.range(0, 0.4);
          const x = tr.px[i] + tr.nx[i] * side * off, z = tr.pz[i] + tr.nz[i] * side * off;
          if (!this.freeSpot(x, z, 1.3)) continue;
          hedges.push({ x, y: this.heightAt(x, z) - 0.15, z, ry: rng.range(0, 6.28), s: rng.range(0.8, 1.15), sy: rng.range(0.9, 1.3) });
        }
      }
      if (hedges.length) {
        const geo = VEG.makeBush(rf, { cards: 14, R: [1.0, 0.8, 1.0], h: 0.7, cell: B.ice ? VEG.CELL.twigs : VEG.CELL.leaves });
        this.instanced(geo, this.mats.leaves, hedges, {
          chunk: 150, cast: this.q.shadows,
          color: (it, c) => c.set(rng.pick(B.hedge)).multiplyScalar(B.ice ? 1.0 : 1.75),
        });
      }
    }

    // Laternen an den Geraden (leuchten nachts)
    const lampPos = [], lamps = [];
    let side = 1;
    for (let k = 2; k < tr.tiles.length - 2; k++) {
      const t = tr.tiles[k];
      if (t.type !== 'S' || (k % 2 && tr.tiles.length > 20)) continue;
      side = -side;
      const p = {};
      tr.project(t.cx, t.cz, -1, p);
      const off = HW + WALL + 0.75;
      const x = t.cx + p.nx * side * off, z = t.cz + p.nz * side * off;
      if (!this.freeSpot(x, z, 0.8)) continue;
      const y = BASE_Y - 0.1;
      lamps.push({ x, y, z, ry: Math.atan2(-p.nx * side, -p.nz * side) - Math.PI / 2, s: 1 });
      lampPos.push(x - p.nx * side * 1.55, y + 5.05, z - p.nz * side * 1.55);
    }
    if (lamps.length) {
      const pole = new THREE.CylinderGeometry(0.07, 0.11, 5.3, 7); pole.translate(0, 2.65, 0);
      const arm = new THREE.BoxGeometry(1.7, 0.08, 0.08); arm.translate(0.8, 5.2, 0);
      const head = new THREE.BoxGeometry(0.55, 0.12, 0.28); head.translate(1.55, 5.13, 0);
      const colr = (g, c) => { const nn = g.toNonIndexed(); const a = new Float32Array(nn.attributes.position.count * 3); const cc = new THREE.Color(c); for (let i = 0; i < a.length; i += 3) { a[i] = cc.r; a[i + 1] = cc.g; a[i + 2] = cc.b; } nn.setAttribute('color', new THREE.BufferAttribute(a, 3)); return nn; };
      const lampGeo = mergeGeometries([colr(pole, 0x5a5e63), colr(arm, 0x5a5e63), colr(head, this.lightsOn ? 0xfff2c0 : 0x9aa0a6)]);
      this.instanced(lampGeo, M.plain, lamps, { chunk: 300, cast: this.q.shadows });
      if (this.lightsOn) {
        this.glows = new Glows(this.scene, lampPos, 0xffd9a0, this.mistW || this.blizzard ? 7 : this.night ? 3.6 : 4.5);
        const pools = [];
        for (let i = 0; i < lampPos.length; i += 3) {
          const x = lampPos[i], z = lampPos[i + 2];
          const p = {}; tr.project(x, z, -1, p);
          pools.push([x, p.y + 0.06, z, p.nx, p.nz, p.tx, p.tz, this.rain ? 3.0 : 4.6, this.rain ? 8.5 : 4.6]);
        }
        const poolTex = radialTexture(128, this.rain ? 'rgba(255,214,150,0.5)' : 'rgba(255,214,150,0.32)', 'rgba(255,214,150,0)', 0.05);
        const poolMat = new THREE.MeshBasicMaterial({ map: poolTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
        const pm = quadMesh(pools, poolMat, true);
        pm.renderOrder = 3;
        this.scene.add(pm);
      }
    }

    // Startampel unter Kenneys Zielbogen
    this.buildStartLights();
    // Tribüne mit Zuschauern
    this.buildGrandstand(rng);
    // vorhandene Bremsspuren in Kurven
    this.buildOldSkids(rng);
    // Pfützen bei Regen
    if (this.rain) this.buildPuddles(rng);
  }

  buildStartLights() {
    const tr = this.track, p = tr.pointAt(0);
    const grp = new THREE.Group();
    grp.position.set(p.x, BASE_Y, p.z);
    grp.rotation.y = Math.atan2(p.tx, p.tz);
    const metal = new THREE.MeshStandardMaterial({ color: 0x2b2f36, roughness: 0.45, metalness: 0.5 });
    const y = 5.6 * CONFIG.TS;
    const rod = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.9, 0.08), metal);
    rod.position.set(0, y + 0.75, 0);
    grp.add(rod);
    this.startLights = [];
    const housing = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.66, 0.3), metal);
    housing.position.set(0, y, -0.1);
    grp.add(housing);
    for (let k = 0; k < 3; k++) {
      const m = new THREE.MeshStandardMaterial({ color: 0x220606, emissive: 0x000000, roughness: 0.3 });
      const l = new THREE.Mesh(new THREE.SphereGeometry(0.2, 14, 10), m);
      l.position.set((k - 1) * 0.62, y, -0.28);
      grp.add(l);
      this.startLights.push(m);
    }
    grp.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    this.scene.add(grp);
  }

  setStartLights(state) { // 0..3 rot, 4 = grün, -1 aus
    if (!this.startLights) return;
    this.startLights.forEach((m, k) => {
      if (state === 4) { m.color.set(0x0a3d12); m.emissive.set(0x22ff55); m.emissiveIntensity = 3; }
      else if (state > k) { m.color.set(0x3d0a0a); m.emissive.set(0xff2a1a); m.emissiveIntensity = 3; }
      else { m.color.set(0x220606); m.emissive.set(0x000000); }
    });
  }

  buildGrandstand(rng) {
    const tr = this.track;
    for (const side of this.standSide ? [this.standSide] : []) {
      const p = tr.pointAt(0);
      const grp = new THREE.Group();
      const off = HW + WALL + 6.0;
      grp.position.set(p.x + p.nx * side * off, BASE_Y - 0.25, p.z + p.nz * side * off);
      grp.rotation.y = Math.atan2(p.tx, p.tz) + (side > 0 ? 0 : Math.PI);
      const conc = new THREE.MeshStandardMaterial({ color: 0x8e9398, roughness: 0.9, map: TEX.rock });
      const roofM = new THREE.MeshStandardMaterial({ color: 0xd23b2f, roughness: 0.5, metalness: 0.2 });
      const L = 26;
      for (let r = 0; r < 5; r++) {
        const step = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.7 + r * 0.7, L), conc);
        step.position.set(-2.8 + r * 1.4, (0.7 + r * 0.7) / 2, 0);
        step.castShadow = true; step.receiveShadow = true;
        grp.add(step);
      }
      // Dach nur, wenn es der Kenney-Kamera nicht die Sicht nimmt
      if (side !== this.camSide) {
        const roof = new THREE.Mesh(new THREE.BoxGeometry(8.5, 0.25, L + 1), roofM);
        roof.position.set(0, 7.2, 0); roof.rotation.z = 0.12; roof.castShadow = true;
        grp.add(roof);
        for (const z of [-L / 2 + 0.5, 0, L / 2 - 0.5]) {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.25, 7.4, 0.25), conc);
          post.position.set(3.6, 3.6, z); grp.add(post);
        }
      }
      // Zuschauer
      const crowd = [];
      const cols = [0xb5443a, 0x3b6ea5, 0xd9b44a, 0x4f8a5b, 0xe8e6e1, 0x6b5b95, 0xc7783a, 0x2f3b4c, 0x8c8c8c, 0x2a2a2a, 0x9e2f2f];
      for (let r = 0; r < 5; r++) for (let z = -L / 2 + 0.8; z < L / 2 - 0.5; z += 0.75) {
        if (rng.chance(0.18)) continue;
        crowd.push({ x: -2.8 + r * 1.4 + rng.range(-0.2, 0.2), y: 0.7 + r * 0.7, z: z + rng.range(-0.15, 0.15), c: rng.pick(cols) });
      }
      const body = new THREE.CapsuleGeometry(0.16, 0.36, 2, 6); body.translate(0, 0.38, 0);
      const head = new THREE.SphereGeometry(0.12, 8, 6); head.translate(0, 0.8, 0);
      const cm = new THREE.InstancedMesh(body, new THREE.MeshStandardMaterial({ roughness: 0.85 }), crowd.length);
      const hm = new THREE.InstancedMesh(head, new THREE.MeshStandardMaterial({ roughness: 0.7 }), crowd.length);
      const skins = [0xf1c7a5, 0xd9a47e, 0xa8714f, 0x7a4b33, 0xf5d5bd];
      const m4 = new THREE.Matrix4(), c = new THREE.Color();
      crowd.forEach((it, i) => {
        m4.makeTranslation(it.x, it.y, it.z);
        cm.setMatrixAt(i, m4); cm.setColorAt(i, c.set(it.c));
        hm.setMatrixAt(i, m4); hm.setColorAt(i, c.set(skins[i % skins.length]));
      });
      cm.castShadow = true;
      grp.add(cm, hm);
      this.scene.add(grp);
      this.crowd = cm;
      break;
    }
  }

  buildOldSkids(rng) {
    const tr = this.track;
    const sk = new SkidMarks(this.scene, 2600, 0.33);
    const n = tr.n;
    for (let i = 0; i < n; i += 1) {
      if (Math.abs(tr.curvS[i]) < 1 / 40) continue;
      if (!rng.chance(0.07)) continue;
      const len = rng.int(14, 36);
      const lat0 = tr.racing[i] + rng.range(-1.6, 1.6);
      const wob = rng.range(0.3, 1.2), ph = rng.range(0, 6);
      for (const w of [-0.46, 0.46]) {
        let prev = null;
        for (let s = 0; s <= len; s++) {
          const k = (i + s) % n;
          const lat = clamp(lat0 + w + Math.sin(s * 0.18 + ph) * wob, -HW + 0.4, HW - 0.4);
          const x = tr.px[k] + tr.nx[k] * lat, z = tr.pz[k] + tr.nz[k] * lat, y = tr.py[k] + 0.035;
          if (prev) sk.add(prev[0], prev[1], prev[2], x, y, z, tr.nx[k], tr.nz[k], 0.24, 0.35 + 0.65 * Math.sin((s / len) * Math.PI));
          prev = [x, y, z];
        }
      }
    }
    sk.update();
    this.oldSkids = sk;
  }

  buildPuddles(rng) {
    const tr = this.track;
    const quads = [];
    const puddles = [];
    const count = this.storm ? 60 : 42;
    for (let k = 0; k < count; k++) {
      const s = rng.range(70, tr.length - 20);
      const p = tr.pointAt(s);
      const lat = rng.range(-HW + 1, HW - 1);
      const hw = rng.range(0.8, 2.2), hl = rng.range(1.2, 3.6);
      quads.push([p.x + p.nx * lat, p.y + 0.03, p.z + p.nz * lat, p.nx, p.nz, p.tx, p.tz, hw, hl]);
      puddles.push({ s, lat, halfW: hw * 0.75, half: hl * 0.75 });
    }
    tr.puddles = puddles;
    const tex = canvasTexture(128, 128, (ctx, w, h) => {
      const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.65, 'rgba(255,255,255,0.9)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.beginPath();
      for (let a = 0; a <= 24; a++) { const t = (a / 24) * Math.PI * 2, r = w * (0.38 + 0.1 * Math.sin(t * 3) + 0.05 * Math.cos(t * 5)); ctx.lineTo(w / 2 + Math.cos(t) * r, h / 2 + Math.sin(t) * r); }
      ctx.fill();
    }, { clamp: true });
    this.puddleU = { uOff1: { value: new THREE.Vector2() }, uOff2: { value: new THREE.Vector2() } };
    const mat = new THREE.MeshStandardMaterial({
      color: 0x1d2530, roughness: 0.04, metalness: 0.85, alphaMap: tex, transparent: true, depthWrite: false,
      normalMap: TEX.waterN, normalScale: new THREE.Vector2(0.35, 0.35),
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, envMapIntensity: 1.7,
    });
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, this.puddleU);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
uniform vec2 uOff1; uniform vec2 uOff2;
vec4 puddleNrm(sampler2D nm, vec2 uv) {
  vec3 a = texture2D(nm, uv * 2.5 + uOff1).xyz * 2.0 - 1.0;
  vec3 b = texture2D(nm, uv * 4.1 + uOff2).xyz * 2.0 - 1.0;
  return vec4(normalize(vec3(a.xy + b.xy, a.z * b.z)) * 0.5 + 0.5, 1.0);
}`)
        .replace('#include <normal_fragment_maps>', THREE.ShaderChunk.normal_fragment_maps.replace('texture2D( normalMap, vNormalMapUv )', 'puddleNrm( normalMap, vNormalMapUv )'));
    };
    mat.customProgramCacheKey = () => 'puddle';
    const m = quadMesh(quads, mat, true);
    m.renderOrder = 2;
    this.scene.add(m);
  }

  // ------------------------------------------------------------ Effekte
  buildEffects() {
    const hi = this.qname === 'high', lo = this.qname === 'low';
    this.smoke = new Particles(this.scene, hi ? 800 : lo ? 300 : 450, { drag: 1.5, emissive: this.night ? 0x1c1f26 : 0x5c5c5c });
    this.sparks = new Particles(this.scene, 200, { geometry: new THREE.BoxGeometry(0.05, 0.05, 0.3), basic: true, additive: true, gravity: 16, drag: 0.5, toneMapped: false });
    this.flames = new Particles(this.scene, 160, { geometry: new THREE.OctahedronGeometry(0.2, 0), basic: true, additive: true, drag: 3.2, toneMapped: false });
    this.confetti = new Particles(this.scene, 300, { geometry: new THREE.PlaneGeometry(0.18, 0.1), basic: true, gravity: 2.4, drag: 0.9 });
    this.confetti.mesh.material.side = THREE.DoubleSide;
    this.skids = new SkidMarks(this.scene, hi ? 6000 : 3000, 0.5);
    if (this.rain) this.drops = new Particles(this.scene, hi ? 500 : 250, { geometry: new THREE.OctahedronGeometry(0.045, 0), basic: true, gravity: 15, drag: 0.5 });
    if (this.snowRoad > 0) this.tracks = new SkidMarks(this.scene, hi ? 6000 : 3000, 0.2);
    // Kenney-Rauchwolken (Reifenqualm beim Driften)
    this.puffs = new Puffs(this.scene, hi ? 900 : lo ? 320 : 560, KENNEY.smokeTex);
    const tod = this.settings.time;
    const pk = this.night ? 0.2 : tod === 'sunset' ? 0.58 : 0.9;
    const wk = this.rain ? (this.storm ? 0.62 : 0.7) : this.mistW ? 0.82 : 1;
    this.puffColor = this.cold ? [0.95 * pk, 0.97 * pk, pk] : [0.86 * pk * wk, 0.86 * pk * wk, 0.9 * pk * wk];
    this.puffRate = lo ? 0.45 : hi ? 1 : 0.7;
    this.fx = new WeatherFX(this);
    this.shadowFocus = new THREE.Vector3();
  }

  // ------------------------------------------------------------ pro Frame
  update(dt, focus, focusS = null, camera = null, pixelRatio = 1) {
    this.time += dt;
    this.uniforms.uTime.value = this.time;
    if (this.waterU && !this.waterIce) {
      this.waterU.uOff1.value.set(this.time * 0.011, this.time * 0.007);
      this.waterU.uOff2.value.set(-this.time * 0.008, this.time * 0.012);
    }
    if (this.puddleU) {
      this.puddleU.uOff1.value.set(this.time * 0.05, this.time * 0.03);
      this.puddleU.uOff2.value.set(-this.time * 0.04, this.time * 0.06);
    }
    if (this.boostTex) this.boostTex.offset.y = -((this.time * 1.4) % 1);
    if (focus) this.updateShadow(focus);
    this.smoke.update(dt);
    this.sparks.update(dt);
    this.flames.update(dt);
    this.confetti.update(dt);
    this.puffs.update(dt);
    if (this.drops) this.drops.update(dt);
    this.skids.update();
    if (this.tracks) this.tracks.update();
    if (this.fx && focus) this.fx.update(dt, focus, focusS, camera, pixelRatio);
  }

  updateShadow(focus) {
    const sun = this.sun;
    const dir = this.sunDir;
    if (!sun.castShadow) {
      sun.target.position.copy(focus);
      sun.position.copy(focus).addScaledVector(dir, 150);
      return;
    }
    // in Lichtraum einrasten -> kein Flimmern
    const texel = (sun.shadow.camera.right - sun.shadow.camera.left) / sun.shadow.mapSize.x;
    if (!this._lm) {
      this._lm = new THREE.Matrix4().lookAt(new THREE.Vector3(), dir.clone().negate(), new THREE.Vector3(0, 1, 0));
      this._lmi = this._lm.clone().invert();
    }
    _v.copy(focus).applyMatrix4(this._lmi);
    _v.x = Math.round(_v.x / texel) * texel;
    _v.y = Math.round(_v.y / texel) * texel;
    _v.applyMatrix4(this._lm);
    sun.target.position.copy(_v);
    sun.position.copy(_v).addScaledVector(dir, 150);
    sun.target.updateMatrixWorld();
  }

  dispose() {
    disposeObject(this.scene);
    if (this.envRT) this.envRT.dispose();
    this.scene.environment = null;
  }
}

function gauss(rng) {
  let u = 0, v = 0;
  while (u === 0) u = rng.next();
  while (v === 0) v = rng.next();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
