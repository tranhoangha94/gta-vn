import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

// Scanned passers-by (Renderpeople free samples on Sketchfab, CC BY 4.0: Nathan, Sophia, Claudia,
// Manuel, Eric). Cut to 7k triangles each in Blender; all share Nathan's walk cycle, retargeted.
// Same interface as createHuman(): { root, animate(dt, speed) }.
const NAMES = ['nathan', 'sophia', 'claudia', 'manuel', 'eric'];
const WALK_SPEED = 1.35;   // m/s the walk clip covers at timeScale 1

let pending = null;
export function loadCrowd() {
  if (!pending) {
    const loader = new GLTFLoader();
    pending = Promise.all(NAMES.map((n) => loader.loadAsync(`${import.meta.env.BASE_URL}models/people/${n}.glb`).catch((err) => {
      console.warn(`people/${n}.glb not loaded:`, err?.message || err);
      return null;
    }))).then((list) => {
      const ok = list.filter((g) => g && g.animations.length);
      for (const g of ok) g.scene.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
      return ok;
    });
  }
  return pending;
}

export function createCrowdPerson(gltf) {
  const root = new THREE.Group();
  root.add(cloneSkinned(gltf.scene));
  const mixer = new THREE.AnimationMixer(root);
  const walk = mixer.clipAction(gltf.animations[0]);
  walk.play();
  walk.time = Math.random() * walk.getClip().duration;   // out of step with each other
  return {
    root,
    animate(dt, speed) {
      walk.timeScale = THREE.MathUtils.clamp(speed / WALK_SPEED, 0.5, 1.6);
      mixer.update(dt);
    },
  };
}
