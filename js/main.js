import * as THREE from 'three';
import { EffectComposer } from '../lib/addons/postprocessing/EffectComposer.js';
import { RenderPass } from '../lib/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from '../lib/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from '../lib/addons/postprocessing/OutputPass.js';
import { Game, loadSettings, resolveQuality } from './game.js';
import { loadAssets } from './assets.js';
import { loadKenney, fetchKenneySounds } from './kenney.js';
import { QUALITY } from './config.js';
import { isTouchDevice } from './util.js';

function showError(text) {
  const el = document.getElementById('err');
  if (!el) return;
  el.textContent = text;
  el.classList.remove('hidden');
}

window.addEventListener('error', (e) => {
  console.error(e.error || e.message);
  if (!window.__lprBooted) showError(`Fehler beim Start: ${e.message}`);
});
window.addEventListener('unhandledrejection', (e) => {
  console.error(e.reason);
  if (!window.__lprBooted) showError(`Fehler beim Start: ${(e.reason && e.reason.message) || e.reason}`);
});

function webgl2() {
  try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; }
}

function makePost(renderer) {
  const size = renderer.getSize(new THREE.Vector2());
  const sp = new URLSearchParams(location.search).get('samples');
  const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: sp != null ? Number(sp) : 4 });
  const composer = new EffectComposer(renderer, rt);
  const rp = new RenderPass(new THREE.Scene(), new THREE.PerspectiveCamera());
  const bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.2, 0.5, 1.05);
  // NaN/Inf aus dem HDR-Bild fernhalten, sonst verschmiert der Bloom sie über das Bild
  const hp = bloom.materialHighPassFilter;
  hp.fragmentShader = hp.fragmentShader.replace('vec4 texel = texture2D( tDiffuse, vUv );',
    'vec4 texel = texture2D( tDiffuse, vUv );\n\t\t\tif (any(isnan(texel)) || any(isinf(texel))) texel = vec4(0.0);\n\t\t\ttexel = min(texel, vec4(30.0));');
  hp.needsUpdate = true;
  composer.addPass(rp);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  return {
    composer, bloom,
    setScene(scene, cam) { rp.scene = scene; rp.camera = cam; },
    setSize(w, h) { composer.setSize(w, h); },
    setPixelRatio(pr) { composer.setPixelRatio(pr); },
    render() { composer.render(); },
  };
}

async function boot() {
  if (!webgl2()) {
    showError('Dein Browser unterstützt kein WebGL2. Bitte einen aktuellen Chrome, Edge, Firefox oder Safari verwenden.');
    document.getElementById('loading').classList.remove('show');
    return;
  }
  const params = new URLSearchParams(location.search);
  const testMode = params.has('test');
  const settings = loadSettings();
  let qname = resolveQuality(params.get('q') || settings.quality, isTouchDevice());
  const q = QUALITY[qname];
  const canvas = document.getElementById('c');
  const renderer = new THREE.WebGLRenderer({
    canvas, antialias: q.aa && !q.post, powerPreference: 'high-performance', stencil: false,
    preserveDrawingBuffer: testMode,
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pixelRatio));
  renderer.setSize(window.innerWidth, window.innerHeight);
  const post = q.post ? makePost(renderer) : null;
  const game = new Game(renderer, { msaa: q.aa, post });
  if (params.get('q')) { game.quality = qname; game.applyRendererQuality(); }
  window.__game = game;
  try {
    const hot = window.claude && window.claude.hot;
    if (hot && hot.snapshot) hot.snapshot(() => ({ settings: game.settings }));
  } catch { /* egal */ }

  const room = (params.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (room) game.pendingRoom = room;

  game.ui.showLoading('Lade Texturen …');
  fetchKenneySounds();
  await Promise.all([
    loadAssets(renderer, (p) => game.ui.setLoading(p * 0.2, 'Lade Texturen …')),
    loadKenney((p) => game.ui.setLoading(0.2 + p * 0.1, 'Lade Kenney-Modelle …')),
  ]);
  game.ui.renderGarage();
  window.__lprBooted = true;

  if (testMode) {
    window.__lpr = {
      game,
      step(sec, fps = 60) { const dt = 1 / fps; const n = Math.round(sec * fps); game.skipRender = true; for (let i = 0; i < n; i++) game.tick(dt); game.skipRender = false; },
      render() { game.render(); },
    };
    await game.startAttract();
    window.__lprReady = true;
    return;
  }

  await game.startAttract();
  let last = performance.now();
  const frame = (now) => {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    try { game.tick(dt); } catch (e) { console.error(e); }
  };
  requestAnimationFrame(frame);
}

boot().catch((e) => { console.error(e); showError(`Start fehlgeschlagen: ${e.message || e}`); });
