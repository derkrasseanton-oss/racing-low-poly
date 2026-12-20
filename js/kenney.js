// ------------------------------------------------------------
//  Assets aus Kenneys "Starter Kit Racing" (CC0, https://kenney.nl)
//  Streckenkacheln, Fahrzeuge, Rauch-Sprite und Sounds
// ------------------------------------------------------------
import * as THREE from 'three';
import { GLTFLoader } from '../lib/addons/loaders/GLTFLoader.js';
import { CAR_TYPES, CONFIG } from './config.js';

const BASE = 'kenney/';
const MODELS = [
  'track-straight', 'track-corner', 'track-finish', 'track-bump', 'decoration-tents',
  'vehicle-truck-yellow', 'vehicle-truck-red', 'vehicle-truck-green', 'vehicle-truck-purple', 'vehicle-motorcycle',
];
const SOUNDS = { engine: 'engine.mp3', engineMoto: 'engine-motorcycle.mp3', skid: 'skid.mp3', impact: 'impact.mp3' };

export const KENNEY = { ready: false, geo: {}, vehicles: {}, audio: {}, mats: {} };

function loadTexture(url, srgb) {
  return new Promise((resolve, reject) => {
    new THREE.TextureLoader().load(url, (t) => {
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      t.userData.shared = true;
      resolve(t);
    }, undefined, () => reject(new Error('Datei fehlt: ' + url)));
  });
}

/** Alle Meshes eines Modells zu einer Geometrie (Modell-Einheiten) zusammenfassen */
function bakeGeometry(scene) {
  scene.updateMatrixWorld(true);
  const parts = [];
  scene.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry.clone();
    g.applyMatrix4(o.matrixWorld);
    parts.push(g.index ? g.toNonIndexed() : g);
  });
  let total = 0;
  for (const g of parts) total += g.attributes.position.count;
  const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), uv = new Float32Array(total * 2);
  let o = 0;
  for (const g of parts) {
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array.subarray(0, n * 3), o * 3);
    nor.set(g.attributes.normal.array.subarray(0, n * 3), o * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array.subarray(0, n * 2), o * 2);
    o += n;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return out;
}

/** Dreiecke entfernen, deren Mittelpunkt die Bedingung nicht erfüllt (nicht indizierte Geometrie) */
function filterTriangles(geo, keep) {
  const P = geo.attributes.position.array, N = geo.attributes.normal.array, U = geo.attributes.uv.array;
  const tri = P.length / 9;
  const pos = [], nor = [], uv = [];
  for (let t = 0; t < tri; t++) {
    const b = t * 9;
    const cx = (P[b] + P[b + 3] + P[b + 6]) / 3, cy = (P[b + 1] + P[b + 4] + P[b + 7]) / 3, cz = (P[b + 2] + P[b + 5] + P[b + 8]) / 3;
    if (!keep(cx, cy, cz)) continue;
    for (let k = 0; k < 9; k++) { pos.push(P[b + k]); nor.push(N[b + k]); }
    for (let k = 0; k < 6; k++) uv.push(U[t * 6 + k]);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.dispose();
  return out;
}

/** aEdge: 0 = Fahrbahnmitte, 1 = Bande (für Schnee am Rand) */
function addEdgeAttribute(geo, corner) {
  const P = geo.attributes.position.array;
  const n = P.length / 3;
  const e = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = P[i * 3], z = P[i * 3 + 2];
    e[i] = corner ? Math.abs(Math.hypot(x + 5, z - 5) - 5) / 4.5 : Math.abs(x) / 4.5;
  }
  geo.setAttribute('aEdge', new THREE.BufferAttribute(e, 1));
}

export async function loadKenney(onProgress) {
  const loader = new GLTFLoader();
  const total = MODELS.length + 2;
  let done = 0;
  const tick = () => { done++; if (onProgress) onProgress(done / total); };
  const scenes = {};
  const colormapP = loadTexture(BASE + 'models/Textures/colormap.png', true).then((t) => { tick(); return t; });
  const smokeP = loadTexture(BASE + 'sprites/smoke.png', true).then((t) => { tick(); return t; });
  // .glb = Kenneys Originaldateien; .gltf.json = dieselben Modelle als glTF-Text (für Hoster ohne .glb)
  await Promise.all(MODELS.map((name) => new Promise((resolve, reject) => {
    const tryExt = (exts) => loader.load(`${BASE}models/${name}${exts[0]}`, (g) => { scenes[name] = g.scene; tick(); resolve(); }, undefined,
      () => (exts.length > 1 ? tryExt(exts.slice(1)) : reject(new Error('Modell fehlt: ' + name))));
    tryExt(['.glb', '.gltf.json']);
  })));
  const colormap = await colormapP;
  colormap.flipY = false;
  colormap.anisotropy = 4;
  KENNEY.smokeTex = await smokeP;
  KENNEY.smokeTex.wrapS = KENNEY.smokeTex.wrapT = THREE.ClampToEdgeWrapping;

  // ein gemeinsames Material für alle Kacheln (statt zehn Kopien der Textur)
  let src = null;
  scenes['track-straight'].traverse((o) => { if (o.isMesh && !src) src = o.material; });
  const base = new THREE.MeshStandardMaterial({
    map: colormap, roughness: src && src.roughness != null ? Math.max(0.55, src.roughness) : 0.8, metalness: 0,
  });
  base.userData.shared = true;
  KENNEY.colormap = colormap;
  KENNEY.mats.base = base;
  // GLB-eigene Texturen verwerfen (werden nie hochgeladen)
  for (const name of MODELS) {
    scenes[name].traverse((o) => {
      if (o.isMesh && o.material) {
        if (o.material.map && o.material.map !== colormap) o.material.map.dispose();
        o.material.dispose();
        o.material = base;
      }
    });
  }

  // ---- Kacheln (Geometrie in Modell-Einheiten, Kachel = 10 x 10) ----
  const straight = bakeGeometry(scenes['track-straight']);
  addEdgeAttribute(straight, false);
  const finish = bakeGeometry(scenes['track-finish']);
  addEdgeAttribute(finish, false);
  // Kurve: Deko außerhalb der äußeren Bande entfernen -> dort wächst die realistische Natur
  let corner = bakeGeometry(scenes['track-corner']);
  corner = filterTriangles(corner, (x, y, z) => Math.hypot(x + 5, z - 5) < 10.03);
  addEdgeAttribute(corner, true);
  const bump = bakeGeometry(scenes['track-bump']);
  const tents = bakeGeometry(scenes['decoration-tents']);
  for (const g of [straight, finish, corner, bump, tents]) {
    g.computeBoundingSphere();
    g.userData.shared = true;
  }
  KENNEY.geo = { straight, finish, corner, bump, tents };

  // ---- Fahrzeuge ----
  for (const name of MODELS) if (name.startsWith('vehicle-')) KENNEY.vehicles[name] = scenes[name];

  KENNEY.ready = true;
  return KENNEY;
}

/** Sounds als ArrayBuffer laden (Dekodieren passiert erst nach dem ersten Antippen) */
export function fetchKenneySounds() {
  if (KENNEY.soundsP) return KENNEY.soundsP;
  KENNEY.soundsP = Promise.all(Object.entries(SOUNDS).map(([k, file]) =>
    fetch(BASE + 'audio/' + file).then((r) => (r.ok ? r.arrayBuffer() : null)).then((b) => { KENNEY.audio[k] = b; }).catch(() => { KENNEY.audio[k] = null; })));
  return KENNEY.soundsP;
}

// ------------------------------------------------------------ Fahrzeug-Material mit Umfärbung
const LUMA = new THREE.Vector3(0.2126, 0.7152, 0.0722);
const refCache = new Map();

/** mittlere Helligkeit eines Farbfelds der colormap (linear) */
function cellLuma(col, row) {
  const k = `${col},${row}`;
  if (refCache.has(k)) return refCache.get(k);
  let v = 0.25;
  try {
    const img = KENNEY.colormap.image;
    const cv = document.createElement('canvas');
    cv.width = 32; cv.height = 128;
    const cx = cv.getContext('2d', { willReadFrequently: true });
    cx.drawImage(img, col * 32 * img.width / 512, row * 128 * img.height / 512, 32 * img.width / 512, 128 * img.height / 512, 0, 0, 32, 128);
    const d = cx.getImageData(0, 0, 32, 128).data;
    let s = 0, n = 0;
    const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
    for (let i = 0; i < d.length; i += 16) { s += lin(d[i]) * LUMA.x + lin(d[i + 1]) * LUMA.y + lin(d[i + 2]) * LUMA.z; n++; }
    if (n && s > 0) v = s / n;
  } catch { /* Canvas nicht lesbar -> Schätzwert */ }
  refCache.set(k, v);
  return v;
}

export function makeCarMaterial(typeKey, color) {
  const T = CAR_TYPES[typeKey] || CAR_TYPES.pickup;
  const m = new THREE.MeshStandardMaterial({ map: KENNEY.colormap, roughness: 0.42, metalness: 0.05 });
  const [c, r] = T.body;
  const U = {
    uRect: { value: new THREE.Vector4(c / 16, r / 4, (c + 1) / 16, (r + 1) / 4) },
    uCol: { value: new THREE.Color(color || T.color) },
    uRef: { value: cellLuma(c, r) },
  };
  m.userData.recolor = U;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec4 uRect; uniform vec3 uCol; uniform float uRef;')
      .replace('#include <map_fragment>', `#include <map_fragment>
#ifdef USE_MAP
if (vMapUv.x > uRect.x && vMapUv.x < uRect.z && vMapUv.y > uRect.y && vMapUv.y < uRect.w) {
  float l = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  diffuseColor.rgb = uCol * clamp(l / uRef, 0.45, 1.55);
}
#endif`);
  };
  m.customProgramCacheKey = () => 'kcar';
  return m;
}

/**
 * Baut ein Fahrzeugmodell. Vorne = +Z (wie im Kit).
 * Rückgabe: { root, body, wheels:[{node, front}], fork, mat, bike }
 */
export function buildVehicle(typeKey, color) {
  const T = CAR_TYPES[typeKey] || CAR_TYPES.pickup;
  const tpl = KENNEY.vehicles[T.model];
  const model = tpl.clone(true);
  const mat = makeCarMaterial(typeKey, color);
  const out = { root: new THREE.Group(), body: null, wheels: [], fork: null, mat, bike: !!T.bike, model };
  model.traverse((o) => {
    if (o.isMesh) { o.material = mat; o.castShadow = true; o.receiveShadow = true; }
    const n = o.name || '';
    if (n === 'body') out.body = o;
    else if (n.startsWith('wheel-')) {
      o.rotation.order = 'YXZ';
      out.wheels.push({ node: o, front: n.includes('front'), baseY: o.position.y });
    } else if (n === 'fork') { out.fork = o; o.rotation.order = 'YXZ'; }
  });
  if (out.body) out.body.userData.baseY = out.body.position.y;
  model.scale.setScalar(CONFIG.CS);
  out.lean = new THREE.Group();     // Neigung (Motorrad) um die Bodenlinie
  out.lean.add(model);
  out.root.add(out.lean);
  return out;
}

// ------------------------------------------------------------ Vorschaubilder für die Garage
let thumbKit = null;
export function renderCarThumb(renderer, typeKey, color, w = 168, h = 104) {
  if (!KENNEY.ready) return null;
  if (!thumbKit) {
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8a90a0, 2.1));
    const d = new THREE.DirectionalLight(0xffffff, 2.4);
    d.position.set(3, 6, 4);
    scene.add(d);
    const cam = new THREE.PerspectiveCamera(30, w / h, 0.1, 50);
    const rt = new THREE.WebGLRenderTarget(w * 2, h * 2, { samples: 4 });
    thumbKit = { scene, cam, rt, buf: new Uint8Array(w * h * 16), w, h };
  }
  const K = thumbKit;
  const v = buildVehicle(typeKey, color);
  v.root.rotation.y = -0.65;
  K.scene.add(v.root);
  const box = new THREE.Box3().setFromObject(v.root);
  const c = box.getCenter(new THREE.Vector3());
  const R = box.getSize(new THREE.Vector3()).length() * 0.5;
  K.cam.position.set(c.x + R * 1.05, c.y + R * 0.8, c.z + R * 1.78);
  K.cam.lookAt(c.x, c.y - R * 0.05, c.z);
  const prev = renderer.getRenderTarget();
  const prevTM = renderer.toneMapping;
  const prevClear = renderer.getClearColor(new THREE.Color());
  const prevAlpha = renderer.getClearAlpha();
  let url = null;
  try {
    renderer.setRenderTarget(K.rt);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(K.scene, K.cam);
    renderer.readRenderTargetPixels(K.rt, 0, 0, K.w * 2, K.h * 2, K.buf);
    const cv = document.createElement('canvas');
    cv.width = K.w * 2; cv.height = K.h * 2;
    const ctx = cv.getContext('2d');
    const img = ctx.createImageData(K.w * 2, K.h * 2);
    const W = K.w * 2, H = K.h * 2;
    const enc = (x) => { x = x / 255; x = x / (1 + x * 0.15); return Math.round(255 * Math.min(1, x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055)); };
    const lut = new Uint8Array(256);
    for (let i = 0; i < 256; i++) lut[i] = enc(i);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const s = ((H - 1 - y) * W + x) * 4, t = (y * W + x) * 4;
        img.data[t] = lut[K.buf[s]]; img.data[t + 1] = lut[K.buf[s + 1]]; img.data[t + 2] = lut[K.buf[s + 2]]; img.data[t + 3] = K.buf[s + 3];
      }
    }
    ctx.putImageData(img, 0, 0);
    url = cv.toDataURL('image/png');
  } catch { url = null; }
  renderer.setRenderTarget(prev);
  renderer.toneMapping = prevTM;
  renderer.setClearColor(prevClear, prevAlpha);
  K.scene.remove(v.root);
  v.mat.dispose();
  return url;
}
