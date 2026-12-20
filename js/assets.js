import * as THREE from 'three';

const FILES = {
  grass: ['assets/ground_grass.jpg', true],
  dirt: ['assets/ground_dirt.jpg', true],
  rock: ['assets/ground_rock.jpg', true],
  rockN: ['assets/ground_rock_n.jpg', false],
  sand: ['assets/ground_sand.jpg', true],
  snow: ['assets/ground_snow.jpg', true],
  bark: ['assets/bark.jpg', true],
  barkN: ['assets/bark_n.jpg', false],
  waterN: ['assets/water_n.jpg', false],
  foliage: ['assets/foliage.webp', true],
};

export const TEX = {};

export function loadAssets(renderer, onProgress) {
  const loader = new THREE.TextureLoader();
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const keys = Object.keys(FILES);
  let done = 0;
  return Promise.all(keys.map((k) => new Promise((resolve, reject) => {
    const [url, srgb] = FILES[k];
    loader.load(url, (t) => {
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = k === 'foliage' ? 2 : aniso;
      t.userData.shared = true;
      TEX[k] = t;
      done++;
      onProgress && onProgress(done / keys.length);
      resolve(t);
    }, undefined, () => reject(new Error('Textur fehlt: ' + url)));
  }))).then(() => {
    TEX.foliage.wrapS = TEX.foliage.wrapT = THREE.ClampToEdgeWrapping;
    return TEX;
  });
}
