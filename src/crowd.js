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

// ---------- motorbike riders ----------
// Every motorbike registers its blocky rider here; once the scanned people have loaded each one is
// replaced by one of them, posed sitting on the seat with hands on the grips and feet on the floorboard.
const riders = [];
let crowdModels = null;

export function registerRider(body, rider, helmet) {
  const entry = { body, rider, helmet };
  if (crowdModels) seat(entry);
  else {
    riders.push(entry);
    loadCrowd().then((models) => {
      crowdModels = models;
      if (!models.length) return;
      while (riders.length) seat(riders.pop());
    });
  }
}

// Motorbike body space (from createMotorbike): seat top ≈ y 0.89 at z -0.38, grips at y 1.08 z 0.5 (±0.3),
// floorboard ≈ y 0.36 between z -0.05 and 0.3.
// (matched to the Spacy model in public/models/scooter.glb: seat top 0.84, grips at ±0.25, 0.98 high, 0.28 ahead)
const SEAT_HIP = new THREE.Vector3(0, 0.94, -0.3);
const GRIP = 0.25, GRIP_Y = 0.98, GRIP_Z = 0.27;
const FOOT_Y = 0.31, FOOT_Z = 0.08, FOOT_X = 0.16;

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _t = new THREE.Vector3();
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();

// rotate `bone` (in world space) so the direction from it to `child` points along `dir` (world)
function aim(bone, child, dir) {
  bone.updateWorldMatrix(true, true);
  bone.getWorldPosition(_a);
  child.getWorldPosition(_b);
  const cur = _b.sub(_a).normalize();
  _q.setFromUnitVectors(cur, _t.copy(dir).normalize());
  // world-space delta -> bone local: q_local' = parentWorld^-1 * delta * boneWorld
  bone.parent.getWorldQuaternion(_q2);
  const boneWorld = bone.getWorldQuaternion(new THREE.Quaternion());
  bone.quaternion.copy(_q2.invert().multiply(_q).multiply(boneWorld));
  bone.updateWorldMatrix(false, true);
}

// two-bone IK: put `end` at `target` (world) with the middle joint bending towards `pole` (world direction)
function reach(upper, lower, end, target, pole) {
  upper.updateWorldMatrix(true, true);
  const s = upper.getWorldPosition(new THREE.Vector3());
  const m = lower.getWorldPosition(new THREE.Vector3());
  const e = end.getWorldPosition(new THREE.Vector3());
  const la = s.distanceTo(m), lb = m.distanceTo(e);
  const toT = target.clone().sub(s);
  const d = THREE.MathUtils.clamp(toT.length(), Math.abs(la - lb) + 1e-3, la + lb - 1e-3);
  toT.normalize();
  const cosA = (la * la + d * d - lb * lb) / (2 * la * d);
  const side = pole.clone().sub(toT.clone().multiplyScalar(pole.dot(toT))).normalize();
  const mid = s.clone().add(toT.clone().multiplyScalar(la * cosA)).add(side.multiplyScalar(la * Math.sqrt(Math.max(0, 1 - cosA * cosA))));
  aim(upper, lower, mid.clone().sub(s));
  aim(lower, end, s.clone().add(toT.multiplyScalar(d)).sub(lower.getWorldPosition(new THREE.Vector3())));
}

function seat({ body, rider, helmet }) {
  const gltf = crowdModels[Math.floor(Math.random() * crowdModels.length)];
  const person = cloneSkinned(gltf.scene);
  person.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
  // pose in a temporary root standing at the origin, then move it onto the seat
  const holder = new THREE.Group();
  holder.add(person);
  holder.updateMatrixWorld(true);
  const bone = {};
  person.traverse((o) => {
    if (!o.isBone) return;
    const k = o.name.replace(/^rp_[a-z]+_(animated|rigged)_\d+(_[a-z]+)?_/, '').replace(/_\d+$/, '');
    bone[k] = o;
  });
  const need = ['hip', 'spine_01', 'spine_03', 'neck', 'head', 'upperleg_l', 'lowerleg_l', 'foot_l', 'ball_l', 'upperleg_r', 'lowerleg_r', 'foot_r', 'ball_r', 'upperarm_l', 'lowerarm_l', 'hand_l', 'upperarm_r', 'lowerarm_r', 'hand_r'];
  if (need.some((k) => !bone[k])) return;

  // where the hips sit decides everything else: shift the holder so the hip lands on the seat
  const hip0 = bone.hip.getWorldPosition(new THREE.Vector3());
  holder.position.set(SEAT_HIP.x - hip0.x, SEAT_HIP.y - hip0.y, SEAT_HIP.z - hip0.z);
  holder.updateMatrixWorld(true);
  // lean the upper body forward a little towards the bars
  aim(bone.spine_01, bone.spine_03, new THREE.Vector3(0, 1, 0.22));
  aim(bone.neck, bone.head, new THREE.Vector3(0, 1, 0.05));
  const fwd = new THREE.Vector3(0, 0, 1), out = new THREE.Vector3();
  for (const [sd, sx] of [['l', 1], ['r', -1]]) {
    // the model's left is +X when it faces +Z
    reach(bone['upperleg_' + sd], bone['lowerleg_' + sd], bone['foot_' + sd],
      new THREE.Vector3(FOOT_X * sx, FOOT_Y, FOOT_Z), fwd.clone().add(out.set(sx * 0.3, 0, 0)));
    aim(bone['foot_' + sd], bone['ball_' + sd], new THREE.Vector3(sx * 0.1, -0.35, 1));
    reach(bone['upperarm_' + sd], bone['lowerarm_' + sd], bone['hand_' + sd],
      new THREE.Vector3(GRIP * sx, GRIP_Y, GRIP_Z), new THREE.Vector3(sx * 0.6, -0.8, -0.2));
  }
  // helmet over the head
  const head = bone.head.getWorldPosition(new THREE.Vector3());
  body.remove(rider.root);
  body.add(holder);
  if (helmet) { helmet.position.set(head.x, head.y + 0.05, head.z + 0.02); helmet.scale.setScalar(1.2); }
  rider.root = holder;
}
