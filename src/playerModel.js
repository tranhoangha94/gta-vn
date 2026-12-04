import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

// Rigged player model made in Blender (art/player.blend -> public/models/player.glb):
// the "CEO" in a black suit and sunglasses, 1.78 m ("Indian Man in suit" by ar.jethin on Sketchfab, CC BY 4.0,
// modified: arms lowered, skinned to our 21-bone rig, reduced to 28k triangles), feet at y = 0, facing +Z,
// with the "idle", "walk" and "run" clips authored in place.
// Loaded once; if the file is missing the game keeps the procedural createHuman() figure.

const URL_ = `${import.meta.env.BASE_URL}models/player.glb`;
const WALK_SPEED = 1.4;   // m/s the walk clip covers at timeScale 1
const RUN_SPEED = 3.6;

let pending = null;
export function loadPlayerModel() {
  if (!pending) {
    pending = new GLTFLoader().loadAsync(URL_).then((gltf) => {
      gltf.scene.traverse((o) => {
        if (o.isMesh) {
          o.castShadow = true;
          o.receiveShadow = true;
          o.frustumCulled = false;   // skinned bounds don't follow the animation
          const m = o.material;
          if (m) m.side = THREE.DoubleSide;   // a few open edges (cuffs, collar)
        }
      });
      return gltf;
    }).catch((err) => {
      console.warn('player.glb not loaded, using the procedural figure:', err?.message || err);
      return null;
    });
  }
  return pending;
}

export class PlayerAvatar {
  constructor(gltf) {
    this.root = cloneSkinned(gltf.scene);
    this.mixer = new THREE.AnimationMixer(this.root);
    const clip = (n) => gltf.animations.find((a) => a.name === n);
    this.idle = this.mixer.clipAction(clip('idle'));
    this.walk = this.mixer.clipAction(clip('walk'));
    this.run = this.mixer.clipAction(clip('run'));
    for (const a of [this.idle, this.walk, this.run]) { a.play(); a.setEffectiveWeight(0); }
    this.idle.setEffectiveWeight(1);
    this.blend = 0;   // smoothed speed used for blending
  }

  animate(dt, speed, airborne) {
    this.blend += (speed - this.blend) * Math.min(1, dt * 8);
    const s = this.blend;
    const wMove = THREE.MathUtils.smoothstep(s, 0.15, 0.9);
    const wRun = THREE.MathUtils.smoothstep(s, 2.6, 5.0);
    this.idle.setEffectiveWeight(1 - wMove);
    this.walk.setEffectiveWeight(wMove * (1 - wRun));
    this.run.setEffectiveWeight(wMove * wRun);
    const walkTs = THREE.MathUtils.clamp(s / WALK_SPEED, 0.6, 1.8);
    const runTs = THREE.MathUtils.clamp(s / RUN_SPEED, 0.8, 1.45);
    this.walk.timeScale = airborne ? 0.2 : walkTs;
    this.run.timeScale = airborne ? 0.2 : runTs;
    this.mixer.update(dt);
    // keep the two gaits in step so blending them never crosses the legs
    const wd = this.walk.getClip().duration, rd = this.run.getClip().duration;
    if (wRun > 0.5) this.walk.time = (this.run.time / rd) * wd;
    else this.run.time = (this.walk.time / wd) * rd;
  }
}
