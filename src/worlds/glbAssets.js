import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// Models made or cleaned up in Blender (art/*), served from public/models/.
// Each file is loaded once; a missing file resolves to null so the procedural version stays.
const cache = new Map();
export function loadGLB(name) {
  if (!cache.has(name)) {
    cache.set(name, new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}models/${name}`).catch((err) => {
      console.warn(`${name} not loaded, keeping the procedural model:`, err?.message || err);
      return null;
    }));
  }
  return cache.get(name);
}
