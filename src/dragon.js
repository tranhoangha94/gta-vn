import * as THREE from 'three';
import { loadGLB } from './worlds/glbAssets.js';

// Rồng thời Lý, built by hand, gold. Following the descriptions of Lý dragons: a long, round, slender
// snake-like body in continuous S-curves tapering to a pointed tail, small regular fins along the whole
// spine, no horns, a flame-shaped crest on the nose pointing forward, an open mouth holding a pearl,
// a long thin tongue, a mane and beard streaming back, and four small thin legs with three toes.
//
// The body is a rope of points that follows the head ("follow the leader"), so it coils behind the
// dragon as it turns; a travelling wave on top makes it undulate even when it hovers.

const N = 52;          // spine points
const SPACING = 0.55;  // metres between spine points (body ≈ 28 m)
const SEG = 14;        // vertices around the body
const UP = new THREE.Vector3(0, 1, 0);
const MODEL_HEAD = 5.4;   // dragon.glb: chest origin → head

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion();
const _s = new THREE.Vector3(), _e = new THREE.Euler();

function radiusAt(u) {
  // slim neck, full body, long taper to a point
  const neck = THREE.MathUtils.smoothstep(u, 0, 0.12);
  const tail = 1 - THREE.MathUtils.smoothstep(u, 0.35, 1);
  return 0.06 + 0.56 * (0.55 + 0.45 * neck) * Math.pow(tail, 0.9) * (u < 0.12 ? 0.75 + 0.25 * neck : 1);
}

function scaleTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  const x = c.getContext('2d');
  // around the body: u = 0 / 1 is the spine, u = 0.5 the belly
  const g = x.createLinearGradient(0, 0, 256, 0);
  g.addColorStop(0, '#9c6a12'); g.addColorStop(0.3, '#d9a030'); g.addColorStop(0.5, '#f3d27a'); g.addColorStop(0.7, '#d9a030'); g.addColorStop(1, '#9c6a12');
  x.fillStyle = g; x.fillRect(0, 0, 256, 256);
  // fish scales with dark gold rims on back and flanks
  const rows = 8, cols = 9;
  for (let r = 0; r < rows + 1; r++) {
    for (let k = 0; k < cols + 1; k++) {
      const cx = (k + (r % 2) * 0.5) * (256 / cols), cy = r * (256 / rows);
      const u = cx / 256;
      if (u > 0.36 && u < 0.64) continue;
      x.beginPath();
      x.arc(cx, cy, 256 / cols * 0.62, 0, Math.PI);
      x.fillStyle = 'rgba(255,222,120,0.35)'; x.fill();
      x.lineWidth = 3; x.strokeStyle = 'rgba(92,52,6,0.85)'; x.stroke();
    }
  }
  // belly plates
  for (let r = 0; r < 8; r++) {
    x.fillStyle = r % 2 ? '#f6dc8c' : '#ecc767';
    x.fillRect(256 * 0.37, r * 32, 256 * 0.26, 30);
    x.fillStyle = 'rgba(120,70,10,0.6)';
    x.fillRect(256 * 0.37, r * 32 + 29, 256 * 0.26, 3);
  }
  // gold rims along the belly and the spine line
  x.fillStyle = '#7a4a08';
  x.fillRect(256 * 0.355, 0, 4, 256); x.fillRect(256 * 0.63, 0, 4, 256);
  x.fillRect(0, 0, 5, 256); x.fillRect(251, 0, 5, 256);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// a tube that thins from r0 to r1 along its curve
function taperTube(points, r0, r1, segs = 24, radial = 6) {
  const curve = new THREE.CatmullRomCurve3(points);
  const geo = new THREE.TubeGeometry(curve, segs, 1, radial, false);
  const pos = geo.attributes.position;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs, c = curve.getPointAt(t), r = r0 + (r1 - r0) * t;
    for (let j = 0; j <= radial; j++) {
      const k = i * (radial + 1) + j;
      _a.fromBufferAttribute(pos, k).sub(c).multiplyScalar(r).add(c);
      pos.setXYZ(k, _a.x, _a.y, _a.z);
    }
  }
  geo.computeVertexNormals();
  return geo;
}

const V = (x, y, z) => new THREE.Vector3(x, y, z);

// flame outline: tongues curling forward (x = forward, y = up)
function flameShape(w, h, tongues = 3) {
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  for (let i = 0; i < tongues; i++) {
    const x0 = (i / tongues) * w, x1 = ((i + 1) / tongues) * w;
    const tall = h * (1 - i * 0.18);
    s.quadraticCurveTo(x0 - w * 0.05, tall * 0.6, x0 + (x1 - x0) * 0.9 + w * 0.12, tall);   // tip leans forward
    s.quadraticCurveTo(x0 + (x1 - x0) * 0.6, tall * 0.45, x1, tall * 0.25 * (i < tongues - 1 ? 1 : 0));
  }
  s.lineTo(w, 0);
  s.lineTo(0, 0);
  return s;
}

export class Dragon {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.visible = false;
    scene.add(this.group);
    this.pos = new THREE.Vector3();
    this.dir = new THREE.Vector3(0, 0, 1);
    this.speed = 0;
    this.vy = 0;
    this.yaw = 0;
    this.phase = 0;
    this.time = 0;
    this.flying = false;
    this.spine = Array.from({ length: N }, () => new THREE.Vector3());
    this.q = Array.from({ length: N }, () => new THREE.Vector3());   // spine + wave
    this.frames = Array.from({ length: N }, () => ({ x: new THREE.Vector3(), y: new THREE.Vector3(), z: new THREE.Vector3() }));

    this.gold = new THREE.MeshStandardMaterial({ color: 0xe0a83a, metalness: 0.85, roughness: 0.32 });
    this.darkGold = new THREE.MeshStandardMaterial({ color: 0xb07a1c, metalness: 0.8, roughness: 0.4 });
    this.red = new THREE.MeshStandardMaterial({ color: 0xc0261a, roughness: 0.5, emissive: 0x400000 });
    const goldDS = new THREE.MeshStandardMaterial({ color: 0xe8b445, metalness: 0.8, roughness: 0.35, side: THREE.DoubleSide });
    const ivory = new THREE.MeshStandardMaterial({ color: 0xfff4dc, roughness: 0.4 });

    // ---- body tube (rewritten every frame) ----
    const verts = N * (SEG + 1);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(verts * 3), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(verts * 3), 3));
    const uv = new Float32Array(verts * 2);
    for (let i = 0; i < N; i++) for (let j = 0; j <= SEG; j++) {
      const k = i * (SEG + 1) + j;
      uv[k * 2] = j / SEG; uv[k * 2 + 1] = i * SPACING / 1.1;
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    const idx = [];
    for (let i = 0; i < N - 1; i++) for (let j = 0; j < SEG; j++) {
      const a = i * (SEG + 1) + j, b = a + SEG + 1;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
    geo.setIndex(idx);
    this.radii = Array.from({ length: N }, (_, i) => radiusAt(i / (N - 1)));
    this.body = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: scaleTexture(), metalness: 0.75, roughness: 0.38 }));
    this.body.frustumCulled = false;
    this.body.castShadow = true;
    this.group.add(this.body);

    // ---- small regular fins along the spine ----
    const fin = new THREE.Shape();
    fin.moveTo(0.25, 0); fin.quadraticCurveTo(0.05, 0.18, -0.12, 0.42); fin.quadraticCurveTo(-0.05, 0.2, -0.28, 0); fin.lineTo(0.25, 0);
    const finGeo = new THREE.ShapeGeometry(fin).rotateY(Math.PI / 2);   // shape +x → body backwards
    this.fins = new THREE.InstancedMesh(finGeo, goldDS, N - 4);
    this.fins.frustumCulled = false;
    this.fins.castShadow = true;
    this.group.add(this.fins);

    // ---- legs: small, thin, three toes, tucked back in flight ----
    this.legs = [];
    for (const [at, sx] of [[9, 1], [9, -1], [27, 1], [27, -1]]) {
      const outer = new THREE.Group(), pivot = new THREE.Group();
      outer.add(pivot);
      const limb = (a, b, r) => {
        const L = a.distanceTo(b);
        const m = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.8, r, L, 8), this.gold);
        m.position.copy(a).add(b).multiplyScalar(0.5);
        m.quaternion.setFromUnitVectors(UP, _b.copy(b).sub(a).normalize());
        pivot.add(m);
      };
      const hip = V(0, 0, 0), knee = V(sx * 0.18, -0.38, -0.12), ankle = V(sx * 0.24, -0.62, -0.52);
      limb(hip, knee, 0.11); limb(knee, ankle, 0.08);
      const j = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), this.darkGold); j.position.copy(knee); pivot.add(j);
      for (const spread of [-0.35, 0, 0.35]) {
        const toe = V(sx * 0.24 + Math.sin(spread) * 0.22, -0.7, -0.52 - Math.cos(spread) * 0.22);
        limb(ankle, toe, 0.04);
        const claw = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.14, 6), ivory);
        claw.position.copy(toe);
        claw.quaternion.setFromUnitVectors(UP, _b.set(Math.sin(spread) * 0.3, -0.6, -1).normalize());
        pivot.add(claw);
      }
      outer.traverse((m) => { if (m.isMesh) m.castShadow = true; });
      this.group.add(outer);
      this.legs.push({ at, sx, outer, pivot });
    }

    this.head = this.buildHead(goldDS, ivory);
    this.group.add(this.head);

    // The Blender model (art/dragon, made from "Chinese Red Dragon" by Brian Trepanier, CC BY 4.0):
    // gold, hornless, patterned flame crest on the nose, 20-bone spine with a looping "fly" undulation.
    // Until it loads (or if it is missing) the procedural dragon above is shown.
    this.procedural = [...this.group.children];
    this.model = null;
    this.mixer = null;
    this.modelQuat = new THREE.Quaternion();
    this.bank = 0;
    this.curl = 0;
    this.lift = 0;
    this.bones = null;
    loadGLB('dragon.glb').then((gltf) => {
      if (!gltf) return;
      const root = gltf.scene;
      root.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = true;
        o.frustumCulled = false;   // skinned: the bind-pose bounds don't follow the wave
        const m = o.material;
        if (m.name === 'crestGold') { m.metalness = 0.9; m.roughness = 0.25; m.color.set(0xffb83a); }
        else { m.metalness = 0.55; m.roughness = 0.34; m.envMapIntensity = 1.4; }
      });
      // The file's baked "fly" clip bends the spine side to side, like a fish. An Asian dragon swims
      // through the air in vertical S-curves, so the 20 spine bones (sp00 at the chest, sp19 at the
      // tail tip) are driven in undulate(); each bone's local X is the dragon's left-right axis.
      this.bones = [];
      for (let i = 0; i < 20; i++) {
        const b = root.getObjectByName(`sp${String(i).padStart(2, '0')}`);
        if (!b) { this.bones = []; break; }
        this.bones.push({ bone: b, rest: b.quaternion.clone() });
      }
      if (this.bones.length) {
        // mean height of the spine joints in the rest pose (the root is still at the origin here)
        root.updateMatrixWorld(true);
        this.restMeanY = this.bones.reduce((acc, b) => acc + b.bone.getWorldPosition(_a).y, 0) / this.bones.length;
      }
      if (!this.bones.length) {
        this.mixer = new THREE.AnimationMixer(root);
        const clip = gltf.animations.find((a) => a.name === 'fly') || gltf.animations[0];
        if (clip) this.mixer.clipAction(clip).play();
      }
      this.model = root;
      this.group.add(root);
      for (const c of this.procedural) c.visible = false;
      if (this.flying) this.placeModel(0);
    });
  }

  // the model's origin is at the chest, its nose ~MODEL_HEAD m ahead along +Z
  placeModel(dt, turn = 0) {
    const m = this.model;
    _a.crossVectors(UP, this.dir);
    if (_a.lengthSq() < 1e-6) _a.set(1, 0, 0); else _a.normalize();
    _b.crossVectors(this.dir, _a).normalize();
    _m.makeBasis(_a, _b, this.dir);
    _q.setFromRotationMatrix(_m);
    // lean gently into turns and swing the whole body round slowly: a big dragon glides, it doesn't snap
    this.bank += (turn * 0.32 - this.bank) * Math.min(1, dt * 1.8);
    _q.multiply(new THREE.Quaternion().setFromAxisAngle(_s.set(0, 0, 1), -this.bank));
    if (dt === 0) this.modelQuat.copy(_q); else this.modelQuat.slerp(_q, Math.min(1, dt * 3.2));
    m.quaternion.copy(this.modelQuat);
    m.position.copy(this.pos).addScaledVector(_s.set(0, 0, 1).applyQuaternion(this.modelQuat), -MODEL_HEAD);
    if (this.bones && this.bones.length) this.undulate(dt);
    else if (this.mixer) this.mixer.update(dt * (0.8 + this.speed / 45));
  }

  // One sine wave travelling from the nose to the tail tip, so head, neck and body all ride it:
  // bone i is pitched by a * sin(phase - k * i) relative to its parent, and the root (sp00, which
  // carries the head) by the matching start angle, which makes the absolute pitch along the body
  // a pure travelling wave a / (2 sin(k/2)) * cos(phase - k * (i + 1/2)). The model is then shifted
  // along its own up axis so the body's average height stays on the flight path.
  undulate(dt) {
    this.phase += dt * (1.6 + this.speed * 0.055);
    this.curl += (this.bank - this.curl) * Math.min(1, dt * 1.5);
    const n = this.bones.length, ss = THREE.MathUtils.smoothstep, k = 0.48;
    const a = 0.16 + Math.min(this.speed, 60) * 0.0008;
    const head = (a * Math.cos(this.phase - k / 2)) / (2 * Math.sin(k / 2));
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1);
      const pitch = i === 0 ? head : Math.sin(this.phase - i * k) * a;
      const side = i === 0 ? 0 : -this.curl * 0.09 * ss(u, 0.05, 0.5);
      _e.set(pitch, 0, side);
      const b = this.bones[i];
      b.bone.quaternion.copy(b.rest).multiply(_q.setFromEuler(_e));
    }
    // keep the body's mean height on the path: average the joints in the model's own frame
    const m = this.model;
    m.updateMatrixWorld(true);
    _m.copy(m.matrixWorld).invert();
    let y = 0;
    for (const b of this.bones) y += b.bone.getWorldPosition(_a).applyMatrix4(_m).y;
    y /= n;
    this.lift += ((this.restMeanY - y) - this.lift) * Math.min(1, dt * 8 || 1);
    m.position.addScaledVector(_s.set(0, 1, 0).applyQuaternion(m.quaternion), this.lift);
  }

  buildHead(goldDS, ivory) {
    const h = new THREE.Group();
    const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; h.add(m); return m; };
    // skull
    add(new THREE.SphereGeometry(0.42, 20, 14), this.gold, 0, 0.1, 0.12).scale.set(0.95, 0.82, 1.12);
    // upper jaw / snout, narrowing forward, nose bump at the tip
    add(new THREE.CylinderGeometry(0.17, 0.3, 0.95, 14).rotateX(Math.PI / 2), this.gold, 0, 0.12, 0.74).scale.set(1.1, 0.72, 1);
    add(new THREE.SphereGeometry(0.17, 12, 10), this.gold, 0, 0.2, 1.2);
    for (const sx of [-1, 1]) add(new THREE.SphereGeometry(0.06, 8, 6), this.darkGold, sx * 0.09, 0.28, 1.3);
    // flame crest on the nose, leaning forward (the Lý mark)
    const crest = new THREE.ExtrudeGeometry(flameShape(0.62, 0.78, 3), { depth: 0.05, bevelEnabled: false }).translate(0, 0, -0.025).rotateY(-Math.PI / 2);
    add(crest, goldDS, 0, 0.3, 0.95);
    const crestIn = new THREE.ExtrudeGeometry(flameShape(0.42, 0.5, 2), { depth: 0.07, bevelEnabled: false }).translate(0, 0, -0.035).rotateY(-Math.PI / 2);
    add(crestIn, this.red, 0, 0.32, 1.02);
    // eyes under gold brows
    for (const sx of [-1, 1]) {
      add(new THREE.SphereGeometry(0.12, 12, 10), ivory, sx * 0.27, 0.3, 0.5);
      add(new THREE.SphereGeometry(0.065, 10, 8), new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.2 }), sx * 0.33, 0.31, 0.57);
      const brow = add(new THREE.TorusGeometry(0.15, 0.04, 6, 12, Math.PI), this.darkGold, sx * 0.27, 0.36, 0.48);
      brow.rotation.y = sx * 0.5;
    }
    // lower jaw, open
    const jaw = new THREE.Group();
    jaw.position.set(0, -0.06, 0.3);
    jaw.rotation.x = 0.5;
    const lj = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.2, 0.85, 12).rotateX(Math.PI / 2), this.gold);
    lj.position.set(0, -0.04, 0.42); lj.scale.y = 0.6; lj.castShadow = true;
    jaw.add(lj);
    const mouth = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.05, 0.7), this.red);
    mouth.position.set(0, 0.04, 0.42);
    jaw.add(mouth);
    for (let i = 0; i < 4; i++) for (const sx of [-1, 1]) {
      const t = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.12, 6), ivory);
      t.position.set(sx * 0.12, 0.08, 0.2 + i * 0.2);
      jaw.add(t);
    }
    h.add(jaw);
    for (let i = 0; i < 4; i++) for (const sx of [-1, 1]) {
      const t = add(new THREE.ConeGeometry(0.03, 0.13, 6), ivory, sx * 0.15, -0.06, 0.55 + i * 0.18);
      t.rotation.x = Math.PI;
    }
    // the pearl held in the jaws
    this.pearl = add(new THREE.SphereGeometry(0.2, 18, 14), new THREE.MeshStandardMaterial({ color: 0xfff6e0, emissive: 0xffe8b0, emissiveIntensity: 0.9, roughness: 0.15 }), 0, -0.2, 1.08);
    // long thin tongue curling up past the pearl
    add(taperTube([V(0, -0.12, 0.45), V(0, -0.3, 0.9), V(0, -0.42, 1.35), V(0, -0.22, 1.75), V(0, 0.05, 1.7)], 0.05, 0.015, 30, 6), this.red, 0, 0, 0);
    // whiskers
    for (const sx of [-1, 1]) {
      add(taperTube([V(sx * 0.2, 0.08, 1.12), V(sx * 0.55, 0.0, 1.05), V(sx * 0.95, -0.12, 0.7), V(sx * 1.15, 0.1, 0.2), V(sx * 1.0, 0.35, -0.05)], 0.03, 0.008, 30, 5), this.darkGold, 0, 0, 0);
    }
    // ears
    for (const sx of [-1, 1]) {
      const e = add(new THREE.ConeGeometry(0.08, 0.3, 8), this.gold, sx * 0.3, 0.38, -0.08);
      e.rotation.set(-1.0, 0, -sx * 0.4);
    }
    // mane streaming back, and the beard
    this.mane = [];
    for (let i = 0; i < 9; i++) {
      const x0 = (i - 4) * 0.08, y0 = 0.15 + Math.abs(i - 4) * -0.03 + (i % 2) * 0.12;
      const sx = Math.sign(x0) || (i % 2 ? 1 : -1);
      const pts = [V(x0, y0, -0.05), V(x0 + sx * 0.25, y0 + 0.35, -0.6), V(x0 + sx * 0.45, y0 + 0.05, -1.2), V(x0 + sx * 0.55, y0 + 0.4, -1.8), V(x0 + sx * 0.5, y0 + 0.2, -2.3)];
      const m = add(taperTube(pts, 0.08, 0.01, 30, 6), i % 3 === 1 ? this.darkGold : this.gold, 0, 0, 0);
      this.mane.push(m);
    }
    for (let i = 0; i < 4; i++) {
      const x0 = (i - 1.5) * 0.08;
      add(taperTube([V(x0, -0.28, 0.75), V(x0 * 1.5, -0.6, 0.55), V(x0 * 2, -0.75, 0.1), V(x0 * 2.2, -0.65, -0.3)], 0.05, 0.01, 20, 5), this.darkGold, 0, 0, 0);
    }
    return h;
  }

  // appear at `pos`, facing `yaw`, body laid out straight behind
  spawn(pos, yaw) {
    this.yaw = yaw;
    this.dir.set(Math.sin(yaw), 0, Math.cos(yaw));
    this.pos.copy(pos);
    for (let i = 0; i < N; i++) this.spine[i].copy(pos).addScaledVector(this.dir, -i * SPACING);
    this.speed = 0; this.vy = 6;
    this.flying = true;
    this.group.visible = true;
    if (this.model) this.placeModel(0); else this.pose(0);
  }

  hide() { this.flying = false; this.group.visible = false; }

  // controls: forward flies where the camera looks (mouse aims up/down), left/right turn,
  // jump climbs, descend sinks, back slows to a hover, sprint is the boost
  update(dt, input, chase, collision) {
    this.time += dt;
    const turn = (input.act('left') ? 1 : 0) - (input.act('right') ? 1 : 0);
    chase.yaw += turn * 1.4 * dt;
    const elev = THREE.MathUtils.clamp(-(chase.pitch - 0.22) * 1.3, -1.1, 1.1);
    const want = _a.set(Math.sin(chase.yaw) * Math.cos(elev), Math.sin(elev), Math.cos(chase.yaw) * Math.cos(elev));
    const fwd = input.act('forward'), boost = input.act('sprint');
    this.boosting = fwd && boost;
    const target = fwd ? (boost ? 60 : 26) : input.act('back') ? 0 : this.speed * 0.98;
    this.speed += (target - this.speed) * Math.min(1, dt * (fwd ? 1.1 : 1.6));
    if (fwd || this.speed > 1) this.dir.lerp(want, Math.min(1, dt * 2.4)).normalize();
    const climb = (input.act('jump') ? 1 : 0) - (input.act('descend') ? 1 : 0);
    this.vy += (climb * 14 - this.vy) * Math.min(1, dt * 2.5);

    const step = _b.copy(this.dir).multiplyScalar(this.speed * dt);
    step.y += this.vy * dt;
    const len = step.length();
    if (len > 1e-4) {
      // don't fly through buildings: stop at the wall and slide up it
      const hit = collision.cast(this.pos, _s.copy(step).divideScalar(len), len + 1.6);
      if (hit) {
        this.pos.copy(hit.point).addScaledVector(_s, -1.6);
        this.pos.y += 4 * dt + 0.05;
        this.speed *= 0.6;
      } else this.pos.add(step);
    }
    const g = collision.groundAt(this.pos.x, this.pos.y + 40, this.pos.z, 600);
    const floor = (g ? g.y : 0) + (this.model ? 4.5 : 2.2);   // the model's legs hang ~3.4 m below its spine
    if (this.pos.y < floor) { this.pos.y = floor; if (this.vy < 0) this.vy = 0; }
    if (this.pos.y > 450) this.pos.y = 450;
    this.yaw = Math.atan2(this.dir.x, this.dir.z);
    if (this.model) this.placeModel(dt, turn); else this.pose(dt);
  }

  pose(dt) {
    // rope: each point follows the one ahead at a fixed spacing
    this.spine[0].copy(this.pos);
    for (let i = 1; i < N; i++) {
      const d = _a.copy(this.spine[i]).sub(this.spine[i - 1]);
      const l = d.length();
      if (l < 1e-5) d.copy(this.dir).multiplyScalar(-1); else d.divideScalar(l);
      this.spine[i].copy(this.spine[i - 1]).addScaledVector(d, SPACING);
    }
    // travelling wave, mostly up and down like the S-curves of the reliefs
    this.phase += dt * (2.0 + this.speed * 0.09);
    for (let i = 0; i < N; i++) this.q[i].copy(this.spine[i]);
    this.frame();
    for (let i = 0; i < N; i++) {
      const u = i / (N - 1), env = THREE.MathUtils.smoothstep(u, 0.02, 0.2) * (1 - 0.4 * u);
      const w = this.phase - i * 0.42;
      this.q[i].addScaledVector(this.frames[i].y, Math.sin(w) * 0.75 * env).addScaledVector(this.frames[i].x, Math.sin(w * 0.6 + 1) * 0.35 * env);
    }
    this.frame();

    // body rings
    const pos = this.body.geometry.attributes.position;
    for (let i = 0; i < N; i++) {
      const f = this.frames[i], r = this.radii[i], c = this.q[i];
      for (let j = 0; j <= SEG; j++) {
        const th = (j / SEG) * Math.PI * 2;
        const cy = Math.cos(th), sx = Math.sin(th);
        const k = i * (SEG + 1) + j;
        pos.setXYZ(k,
          c.x + (f.y.x * cy + f.x.x * sx) * r,
          c.y + (f.y.y * cy + f.x.y * sx) * r,
          c.z + (f.y.z * cy + f.x.z * sx) * r);
      }
    }
    pos.needsUpdate = true;
    this.body.geometry.computeVertexNormals();

    // fins
    for (let i = 2; i < N - 2; i++) {
      const f = this.frames[i], r = this.radii[i];
      _m.makeBasis(f.x, f.y, f.z);
      _q.setFromRotationMatrix(_m);
      const sc = 0.45 + r * 1.2;
      _m.compose(_s.copy(this.q[i]).addScaledVector(f.y, r * 0.85), _q, _a.set(sc, sc, sc));
      this.fins.setMatrixAt(i - 2, _m);
    }
    this.fins.instanceMatrix.needsUpdate = true;

    // legs paddle a little
    for (const l of this.legs) {
      const f = this.frames[l.at], r = this.radii[l.at];
      _m.makeBasis(f.x, f.y, f.z);
      l.outer.quaternion.setFromRotationMatrix(_m);
      l.outer.position.copy(this.q[l.at]).addScaledVector(f.x, l.sx * r * 0.75).addScaledVector(f.y, -r * 0.45);
      l.pivot.rotation.x = Math.sin(this.time * 2.4 + l.at * 0.3 + (l.sx > 0 ? 0 : Math.PI)) * 0.35 - 0.2;
    }

    // head sits on the front of the neck, mane sways
    const f0 = this.frames[0];
    _m.makeBasis(f0.x, f0.y, f0.z);
    this.head.quaternion.setFromRotationMatrix(_m);
    this.head.position.copy(this.q[0]).addScaledVector(f0.z, 0.15);
    for (let i = 0; i < this.mane.length; i++) this.mane[i].rotation.x = Math.sin(this.time * 3 + i) * 0.06;
  }

  // orthonormal frame per spine point: z = towards the head, y = up-ish, x = the dragon's left
  frame() {
    for (let i = 0; i < N; i++) {
      const f = this.frames[i];
      const a = this.q[Math.max(0, i - 1)], b = this.q[Math.min(N - 1, i + 1)];
      f.z.copy(a).sub(b);
      if (f.z.lengthSq() < 1e-8) f.z.copy(this.dir); else f.z.normalize();
      f.x.crossVectors(UP, f.z);
      if (f.x.lengthSq() < 1e-6) f.x.copy(i ? this.frames[i - 1].x : _a.set(1, 0, 0)); else f.x.normalize();
      f.y.crossVectors(f.z, f.x).normalize();
    }
  }

  get focus() { return this.pos; }
}
