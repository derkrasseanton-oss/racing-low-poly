import * as THREE from 'three';
import { mergeGeometries } from './util.js';
import { TEX } from './assets.js';

// Atlas-Zellen (4 x 3) in assets/foliage.webp
export const CELL = {
  grass: 0, flowerBlue: 1, flowerWhite: 2, flowerYellow: 3,
  leaves: 4, pine: 5, palm: 6, twigs: 7,
  pineSnow: 8, grassDry: 9, flowerPink: 10, fern: 11,
};

function atlasUV(cell, u, v) {
  const cx = cell % 4, cy = Math.floor(cell / 4);
  u = Math.min(0.996, Math.max(0.004, u));
  v = Math.min(0.996, Math.max(0.004, v));
  return [(cx + u) / 4, 1 - (cy + 1 - v) / 3];
}

// ------------------------------------------------------------ Materialien
export function makeFoliageMaterials(uniforms, msaa) {
  const patch = (mat, key, heightExpr, atlasAttr) => {
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = uniforms.uTime;
      sh.uniforms.uWind = uniforms.uWind;
      sh.uniforms.uFrost = uniforms.uFrost || { value: 0 };
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
uniform float uTime;
uniform float uWind;
varying float vGH;
${atlasAttr ? 'attribute float aCell;' : ''}`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
#ifdef USE_INSTANCING
  vec3 ip = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
#else
  vec3 ip = vec3(0.0);
#endif
float ph = ip.x * 0.21 + ip.z * 0.17;
float sw = sin(uTime * 1.7 + ph) * 0.55 + sin(uTime * 2.9 + ph * 1.7) * 0.25 + sin(uTime * 0.6 + ph * 0.4) * 0.35;
float hf = ${heightExpr};
transformed.x += sw * hf * uWind;
transformed.z += cos(uTime * 1.3 + ph) * 0.45 * hf * uWind;
vGH = ${atlasAttr ? 'uv.y' : '1.0'};`);
      if (atlasAttr) {
        sh.vertexShader = sh.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>
{
  float cx = mod(aCell, 4.0);
  float cy = floor(aCell / 4.0 + 0.001);
  vMapUv = vec2((cx + clamp(uv.x, 0.004, 0.996)) / 4.0, 1.0 - (cy + 1.0 - clamp(uv.y, 0.004, 0.996)) / 3.0);
}`);
      }
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', ''))
        .replace('#include <common>', '#include <common>\nvarying float vGH;\nuniform float uFrost;')
        .replace('#include <map_fragment>', `#include <map_fragment>
#ifdef USE_MAP
{
  vec2 tsz = vec2(2048.0, 1536.0);
  vec2 ddx = dFdx(vMapUv * tsz), ddy = dFdy(vMapUv * tsz);
  float lod = max(0.0, 0.5 * log2(max(dot(ddx, ddx), dot(ddy, ddy))));
  diffuseColor.a *= 1.0 + lod * 0.3;
}
#endif
diffuseColor.rgb *= mix(0.68, 1.0, smoothstep(0.0, 0.7, vGH));
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.9, 0.94, 1.0), uFrost * (0.3 + 0.7 * vGH));`);
    };
    mat.customProgramCacheKey = () => key;
  };

  const base = {
    map: TEX.foliage, alphaTest: 0.42, side: THREE.DoubleSide,
  };
  const grass = new THREE.MeshLambertMaterial({ ...base });
  patch(grass, 'grassA', 'uv.y * uv.y * 0.28', true);
  const leaves = new THREE.MeshLambertMaterial({ ...base, alphaTest: 0.45 });
  patch(leaves, 'leavesW', 'max(position.y - 2.2, 0.0) * 0.018', false);
  const pine = new THREE.MeshLambertMaterial({ ...base, alphaTest: 0.4 });
  patch(pine, 'pineW', 'max(position.y - 3.0, 0.0) * 0.010', false);
  const low = new THREE.MeshLambertMaterial({ ...base, alphaTest: 0.42 });
  patch(low, 'lowW', 'max(position.y, 0.0) * 0.06', false);
  for (const m of [grass, leaves, pine, low]) {
    if (msaa) m.alphaToCoverage = true;
  }
  const bark = new THREE.MeshStandardMaterial({
    map: TEX.bark, normalMap: TEX.barkN, normalScale: new THREE.Vector2(1.2, 1.2), roughness: 0.92, metalness: 0,
  });
  const rock = new THREE.MeshStandardMaterial({
    map: TEX.rock, normalMap: TEX.rockN, normalScale: new THREE.Vector2(1.4, 1.4), roughness: 0.88, metalness: 0,
  });
  const cactus = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.65, metalness: 0 });
  const plain = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0.05 });
  return { grass, leaves, pine, low, bark, rock, cactus, plain };
}

// ------------------------------------------------------------ Bodendecker (Gras/Blumen)
export function makeGrassCardGeometry() {
  const pos = [], uv = [], nor = [], idx = [];
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI;
    const cx = Math.cos(a) * 0.5, cz = Math.sin(a) * 0.5;
    const b = pos.length / 3;
    pos.push(-cx, 0, -cz, cx, 0, cz, -cx, 1, -cz, cx, 1, cz);
    uv.push(0, 0, 1, 0, 0, 1, 1, 1);
    nor.push(0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0);
    idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

// ------------------------------------------------------------ Helfer für Karten (Quads)
class CardBuilder {
  constructor() { this.pos = []; this.uv = []; this.nor = []; this.col = []; this.idx = []; }
  /** p0..p3: Ecken (unten-links, unten-rechts, oben-links, oben-rechts), uv in Atlaszelle */
  quad(p0, p1, p2, p3, cell, n0, n1, n2, n3, c = [1, 1, 1], uvr = [0, 0, 1, 1]) {
    const b = this.pos.length / 3;
    const ps = [p0, p1, p2, p3], ns = [n0, n1, n2, n3];
    const uvs = [[uvr[0], uvr[1]], [uvr[2], uvr[1]], [uvr[0], uvr[3]], [uvr[2], uvr[3]]];
    for (let k = 0; k < 4; k++) {
      this.pos.push(ps[k].x, ps[k].y, ps[k].z);
      this.nor.push(ns[k].x, ns[k].y, ns[k].z);
      const t = atlasUV(cell, uvs[k][0], uvs[k][1]);
      this.uv.push(t[0], t[1]);
      this.col.push(c[0], c[1], c[2]);
    }
    this.idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

const V = (x, y, z) => new THREE.Vector3(x, y, z);

function leafCard(cb, center, crownC, size, rng, cell, upBias = 0.55) {
  const dir = center.clone().sub(crownC);
  if (dir.lengthSq() < 1e-4) dir.set(0, 1, 0);
  dir.normalize();
  // Karte grob nach außen gerichtet, zufällig verdreht
  const nrm = dir.clone().add(V((rng() - 0.5) * 0.9, (rng() - 0.5) * 0.9, (rng() - 0.5) * 0.9)).normalize();
  let t = new THREE.Vector3(0, 1, 0).cross(nrm);
  if (t.lengthSq() < 1e-4) t = V(1, 0, 0);
  t.normalize();
  const bt = nrm.clone().cross(t).normalize();
  const roll = rng() * Math.PI * 2;
  const tt = t.clone().multiplyScalar(Math.cos(roll)).add(bt.clone().multiplyScalar(Math.sin(roll)));
  const bb = nrm.clone().cross(tt).normalize();
  const h = size / 2;
  const corners = [
    center.clone().addScaledVector(tt, -h).addScaledVector(bb, -h),
    center.clone().addScaledVector(tt, h).addScaledVector(bb, -h),
    center.clone().addScaledVector(tt, -h).addScaledVector(bb, h),
    center.clone().addScaledVector(tt, h).addScaledVector(bb, h),
  ];
  const ns = corners.map((c) => c.clone().sub(crownC).normalize().add(V(0, upBias, 0)).normalize());
  cb.quad(corners[0], corners[1], corners[2], corners[3], cell, ns[0], ns[1], ns[2], ns[3]);
}

function taperedTrunk(h, r0, r1, seg, rng, bend = 0.15) {
  const g = new THREE.CylinderGeometry(r1, r0, h, seg, 6, true);
  g.translate(0, h / 2, 0);
  const p = g.attributes.position, uv = g.attributes.uv;
  const ph = rng() * 6.28;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    p.setX(i, p.getX(i) + Math.sin(y * 0.55 + ph) * bend * (y / h));
    p.setZ(i, p.getZ(i) + Math.cos(y * 0.4 + ph) * bend * 0.6 * (y / h));
    uv.setXY(i, uv.getX(i) * 2, uv.getY(i) * h * 0.45);
  }
  g.computeVertexNormals();
  return g;
}

function branchGeo(from, to, r0, r1) {
  const d = to.clone().sub(from);
  const len = d.length();
  const g = new THREE.CylinderGeometry(r1, r0, len, 5, 1, true);
  g.translate(0, len / 2, 0);
  const q = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d.normalize());
  g.applyQuaternion(q);
  g.translate(from.x, from.y, from.z);
  return g;
}

function mergeUV(geos) {
  // Geometrien mit position/normal/uv zusammenfügen (nicht indiziert)
  let total = 0;
  const gs = geos.map((g) => { const n = g.index ? g.toNonIndexed() : g; total += n.attributes.position.count; return n; });
  const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), uv = new Float32Array(total * 2);
  let o = 0;
  for (const g of gs) {
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array.subarray(0, n * 3), o * 3);
    nor.set(g.attributes.normal.array.subarray(0, n * 3), o * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array.subarray(0, n * 2), o * 2);
    o += n;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.computeBoundingSphere();
  out.computeBoundingBox();
  return out;
}

// ------------------------------------------------------------ Laubbaum
export function makeBroadleaf(rng, opts = {}) {
  const th = 2.6 + rng() * 1.0;
  const trunk = taperedTrunk(th, 0.36, 0.2, 8, rng);
  const parts = [trunk];
  const crownC = V(0, th + 1.6, 0);
  const R = [2.3 + rng() * 0.6, 1.8 + rng() * 0.5, 2.3 + rng() * 0.6];
  for (let b = 0; b < 4; b++) {
    const a = (b / 4) * Math.PI * 2 + rng();
    parts.push(branchGeo(V(0, th * 0.85, 0), V(Math.cos(a) * R[0] * 0.6, th + 1.2 + rng() * 0.8, Math.sin(a) * R[2] * 0.6), 0.11, 0.04));
  }
  const cb = new CardBuilder();
  const n = opts.cards || 46;
  for (let i = 0; i < n; i++) {
    const u = rng(), v = rng();
    const th2 = u * Math.PI * 2, ph = Math.acos(2 * v - 1);
    const f = 0.45 + 0.55 * Math.pow(rng(), 0.5);
    const p = V(Math.sin(ph) * Math.cos(th2) * R[0] * f, Math.cos(ph) * R[1] * f, Math.sin(ph) * Math.sin(th2) * R[2] * f).add(crownC);
    if (p.y < th + 0.2) p.y = th + 0.2 + rng() * 0.4;
    leafCard(cb, p, crownC, 1.9 + rng() * 0.9, rng, opts.cell ?? CELL.leaves);
  }
  return { trunk: mergeUV(parts), leaves: cb.geometry() };
}

// ------------------------------------------------------------ Busch / Hecke
export function makeBush(rng, opts = {}) {
  const cb = new CardBuilder();
  const crownC = V(0, opts.h ?? 0.75, 0);
  const R = opts.R || [1.2, 0.85, 1.2];
  const n = opts.cards || 18;
  for (let i = 0; i < n; i++) {
    const u = rng(), v = rng() * 0.75;
    const th2 = u * Math.PI * 2, ph = Math.acos(1 - 2 * v);
    const f = 0.5 + 0.5 * rng();
    const p = V(Math.sin(ph) * Math.cos(th2) * R[0] * f, Math.cos(ph) * R[1] * f, Math.sin(ph) * Math.sin(th2) * R[2] * f).add(crownC);
    leafCard(cb, p, crownC, 1.1 + rng() * 0.5, rng, opts.cell ?? CELL.leaves, 0.7);
  }
  return cb.geometry();
}

// ------------------------------------------------------------ Kiefer / Tanne
export function makePine(rng, opts = {}) {
  const H = 8 + rng() * 3;
  const trunk = taperedTrunk(H, 0.32, 0.08, 7, rng, 0.05);
  const cb = new CardBuilder();
  const cell = opts.snow ? CELL.pineSnow : CELL.pine;
  const y0 = 1.5, Rmax = 2.6 + rng() * 0.9;
  const layers = 10;
  for (let L = 0; L < layers; L++) {
    const t = L / (layers - 1);
    const y = y0 + t * (H - y0 - 0.9);
    const r = Rmax * Math.pow(1 - t, 0.95) + 0.45;
    const nb = 7;
    const off = rng() * 6.28;
    for (let b = 0; b < nb; b++) {
      const a = off + (b / nb) * Math.PI * 2 + (rng() - 0.5) * 0.4;
      const d = V(Math.cos(a), 0, Math.sin(a));
      const start = V(0, y + 0.15, 0).addScaledVector(d, 0.1);
      const end = V(0, y - r * 0.38, 0).addScaledVector(d, r);
      const axis = end.clone().sub(start);
      const side = V(-d.z, 0, d.x);
      const w = 0.45 + r * 0.33;
      // flache, leicht hängende Karte (von oben gut sichtbar)
      const p0 = start.clone().addScaledVector(side, -w * 0.5);
      const p1 = start.clone().addScaledVector(side, w * 0.5);
      const p2 = end.clone().addScaledVector(side, -w);
      const p3 = end.clone().addScaledVector(side, w);
      const nUp = (p) => V(p.x * 0.8, 0.9, p.z * 0.8).normalize();
      // u entlang des Asts, v quer
      cb.quad(p0, p2, p1, p3, cell, nUp(p0), nUp(p2), nUp(p1), nUp(p3));
      // zweite, senkrechte Karte für Volumen
      const up = axis.clone().cross(side).normalize().multiplyScalar(w * 0.55);
      const q0 = start.clone().sub(up), q1 = end.clone().sub(up), q2 = start.clone().add(up), q3 = end.clone().add(up);
      cb.quad(q0, q1, q2, q3, cell, nUp(q0), nUp(q1), nUp(q2), nUp(q3));
    }
  }
  // Spitze
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI;
    const dx = Math.cos(a) * 0.55, dz = Math.sin(a) * 0.55;
    const n = V(0, 1, 0);
    cb.quad(V(-dx, H - 1.3, -dz), V(dx, H - 1.3, dz), V(-dx * 0.2, H + 0.4, -dz * 0.2), V(dx * 0.2, H + 0.4, dz * 0.2), cell, n, n, n, n, [1, 1, 1], [0.0, 0.2, 0.7, 0.8]);
  }
  return { trunk: mergeUV([trunk]), leaves: cb.geometry() };
}

// ------------------------------------------------------------ Palme
export function makePalm(rng) {
  const H = 6 + rng() * 2.5;
  const lean = 0.8 + rng() * 1.6;
  const la = rng() * Math.PI * 2;
  const ldx = Math.cos(la), ldz = Math.sin(la);
  const segs = 12, rad = 8;
  const pos = [], nor = [], uv = [], idx = [];
  const centre = (t) => V(ldx * lean * t * t, H * t, ldz * lean * t * t);
  for (let s = 0; s <= segs; s++) {
    const t = s / segs;
    const c = centre(t);
    const r = 0.3 - t * 0.12 + (s % 2 ? 0.015 : 0);
    for (let k = 0; k <= rad; k++) {
      const a = (k / rad) * Math.PI * 2;
      pos.push(c.x + Math.cos(a) * r, c.y, c.z + Math.sin(a) * r);
      nor.push(Math.cos(a), 0.15, Math.sin(a));
      uv.push((k / rad) * 2, t * H * 0.7);
    }
  }
  for (let s = 0; s < segs; s++) {
    for (let k = 0; k < rad; k++) {
      const a = s * (rad + 1) + k, b = a + rad + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const tg = new THREE.BufferGeometry();
  tg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  tg.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  tg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  tg.setIndex(idx);
  const top = centre(1);
  const parts = [tg];
  for (let k = 0; k < 3; k++) {
    const s = new THREE.SphereGeometry(0.17, 6, 5);
    const a = (k / 3) * Math.PI * 2;
    s.translate(top.x + Math.cos(a) * 0.22, top.y - 0.25, top.z + Math.sin(a) * 0.22);
    parts.push(s);
  }
  const cb = new CardBuilder();
  const fronds = 13;
  for (let f = 0; f < fronds; f++) {
    const a = (f / fronds) * Math.PI * 2 + rng() * 0.3;
    const d = V(Math.cos(a), 0, Math.sin(a));
    const side = V(-d.z, 0, d.x);
    const L = 3.6 + rng() * 1.3, W = 2.3 + rng() * 0.5;
    const rise = 0.5 + rng() * 0.5;
    const nseg = 4;
    let prev = null;
    for (let s = 0; s <= nseg; s++) {
      const t = s / nseg;
      const c = top.clone().addScaledVector(d, L * t);
      c.y += rise * t * 2.2 - t * t * (2.0 + rise * 1.6);
      const w = W * (0.35 + 0.65 * Math.sin(Math.min(1, t * 1.15) * Math.PI * 0.95 + 0.1));
      const l = c.clone().addScaledVector(side, -w / 2).add(V(0, -0.12 * w, 0));
      const r = c.clone().addScaledVector(side, w / 2).add(V(0, -0.12 * w, 0));
      if (prev) {
        const n = V(0, 1, 0).addScaledVector(d, 0.3).normalize();
        cb.quad(prev.l, prev.r, l, r, CELL.palm, n, n, n, n, [1, 1, 1], [0, prev.t, 1, t]);
      }
      prev = { l, r, t };
    }
  }
  return { trunk: mergeUV(parts), leaves: cb.geometry() };
}

// ------------------------------------------------------------ Kreuzkarten (Strauch, Farn, trockener Busch)
export function makeCrossCards(cell, w, h, n = 3) {
  const cb = new CardBuilder();
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI;
    const dx = Math.cos(a) * w / 2, dz = Math.sin(a) * w / 2;
    const nr = V(0, 1, 0);
    cb.quad(V(-dx, 0, -dz), V(dx, 0, dz), V(-dx, h, -dz), V(dx, h, dz), cell, nr, nr, nr, nr);
  }
  return cb.geometry();
}

// ------------------------------------------------------------ Kaktus
export function makeCactus(rng) {
  const col = new THREE.Color(0x4f7d3c);
  const parts = [];
  const H = 2.6 + rng() * 2;
  const ribbed = (r, h) => {
    const g = new THREE.CylinderGeometry(r, r * 1.05, h, 14, 4, false);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i);
      const a = Math.atan2(z, x);
      const k = 1 + Math.cos(a * 7) * 0.06;
      p.setX(i, x * k); p.setZ(i, z * k);
    }
    return g;
  };
  const main = ribbed(0.38, H); main.translate(0, H / 2, 0); parts.push(main);
  const cap = new THREE.SphereGeometry(0.39, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2); cap.translate(0, H, 0); parts.push(cap);
  const arms = rng() < 0.3 ? 1 : 2;
  for (let a = 0; a < arms; a++) {
    const sgn = a === 0 ? 1 : -1;
    const y = H * (0.35 + rng() * 0.25), out = 0.75 + rng() * 0.3, up = 0.9 + rng() * 1.0;
    const hor = new THREE.CylinderGeometry(0.22, 0.22, out, 10); hor.rotateZ(Math.PI / 2); hor.translate(sgn * out / 2, y, 0); parts.push(hor);
    const ver = ribbed(0.23, up); ver.translate(sgn * out, y + up / 2, 0); parts.push(ver);
    const c2 = new THREE.SphereGeometry(0.235, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2); c2.translate(sgn * out, y + up, 0); parts.push(c2);
  }
  const g = mergeGeometries(parts.map((p) => {
    const n = p.toNonIndexed();
    const arr = new Float32Array(n.attributes.position.count * 3);
    for (let i = 0; i < arr.length; i += 3) { arr[i] = col.r; arr[i + 1] = col.g; arr[i + 2] = col.b; }
    n.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    return n;
  }));
  return g;
}

// ------------------------------------------------------------ Felsen
export function makeRock(rng, noise, opts = {}) {
  const g = new THREE.IcosahedronGeometry(1, opts.detail ?? 3);
  const p = g.attributes.position;
  const sx = opts.sx || 1, sy = opts.sy || 0.7, sz = opts.sz || 1;
  const seed = rng() * 100;
  const cache = new Map();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const key = `${x.toFixed(4)},${y.toFixed(4)},${z.toFixed(4)}`;
    let k = cache.get(key);
    if (k === undefined) {
      k = 1 + noise(x * 1.3 + seed, z * 1.3 + y * 0.7) * 0.28 + noise(x * 3.1 - seed, y * 3.1 + z) * 0.1;
      if (opts.flat && y > 0.3) k *= 0.85;
      cache.set(key, k);
    }
    p.setXYZ(i, x * k * sx, y * k * sy, z * k * sz);
  }
  g.computeVertexNormals();
  // Box-Projektion pro Dreieck für UVs
  const nonIdx = g.index ? g.toNonIndexed() : g;
  const P = nonIdx.attributes.position;
  const uv = new Float32Array(P.count * 2);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i < P.count; i += 3) {
    a.fromBufferAttribute(P, i); b.fromBufferAttribute(P, i + 1); c.fromBufferAttribute(P, i + 2);
    n.subVectors(c, b).cross(a.clone().sub(b)).normalize();
    const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
    for (let k = 0; k < 3; k++) {
      const v = [a, b, c][k];
      let u0, v0;
      if (ay >= ax && ay >= az) { u0 = v.x; v0 = v.z; } else if (ax >= az) { u0 = v.z; v0 = v.y; } else { u0 = v.x; v0 = v.y; }
      uv[(i + k) * 2] = u0 * 0.35; uv[(i + k) * 2 + 1] = v0 * 0.35;
    }
  }
  nonIdx.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  nonIdx.computeBoundingSphere();
  return nonIdx;
}

/** Tafelberg (Canyon) – geschichteter Felsen */
export function makeMesa(rng, noise) {
  const g = new THREE.CylinderGeometry(1, 1.25, 1, 14, 10, false);
  const p = g.attributes.position;
  const seed = rng() * 50;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const a = Math.atan2(z, x);
    const layer = Math.floor((y + 0.5) * 6) / 6;
    const k = 1 + noise(Math.cos(a) * 1.5 + seed, Math.sin(a) * 1.5 + layer * 3) * 0.22 + (layer * 7 % 1) * 0.06;
    p.setXYZ(i, x * k, y, z * k);
  }
  g.translate(0, 0.5, 0);
  g.computeVertexNormals();
  const n = g.toNonIndexed();
  const P = n.attributes.position;
  const uv = new Float32Array(P.count * 2);
  for (let i = 0; i < P.count; i++) {
    const x = P.getX(i), y = P.getY(i), z = P.getZ(i);
    uv[i * 2] = (Math.atan2(z, x) / Math.PI + 1) * 3;
    uv[i * 2 + 1] = y * 1.5;
  }
  n.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  n.computeBoundingSphere();
  return n;
}

/** Reifenstapel (3 Reifen) */
export function makeTireStack() {
  const parts = [];
  for (let k = 0; k < 3; k++) {
    const t = new THREE.TorusGeometry(0.32, 0.13, 6, 12);
    t.rotateX(Math.PI / 2);
    t.translate(0, 0.13 + k * 0.25, 0);
    parts.push(t);
  }
  const g = mergeGeometries(parts.map((p) => {
    const n = p.toNonIndexed();
    const arr = new Float32Array(n.attributes.position.count * 3).fill(0.06);
    n.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    return n;
  }));
  return g;
}
