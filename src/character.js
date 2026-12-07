import * as THREE from 'three';
import { createHuman, createBlobShadow } from './models.js';
import { loadPlayerModel, PlayerAvatar } from './playerModel.js';

const _o = new THREE.Vector3();
const _d = new THREE.Vector3();

// On-foot player: walk/run/jump with ground following and wall sliding.
export class Character {
  constructor(scene, world, position, opts = {}) {
    this.world = world;
    this.root = new THREE.Group();
    this.human = createHuman(opts);
    this.root.add(this.human.root);
    scene.add(this.root);
    // swap in the Blender-made rigged model once it has loaded (the procedural figure stays if it can't)
    if (opts.realistic !== false) {
      loadPlayerModel().then((gltf) => {
        if (!gltf || this.disposed) return;
        this.root.remove(this.human.root);
        this.human = new PlayerAvatar(gltf);
        this.root.add(this.human.root);
      });
    }
    this.shadow = createBlobShadow(0.9, 0.9, 0.6);
    scene.add(this.shadow);
    this.pos = position.clone();
    this.vel = new THREE.Vector3();
    this.vy = 0;
    this.yaw = 0;
    this.onGround = true;
    this.radius = 0.35;
    this.speed = 0;
    this.lastSafe = this.pos.clone();
  }

  setVisible(v) {
    this.root.visible = v;
    this.shadow.visible = v;
  }

  // moveDir: world-space horizontal desired direction (length 0..1)
  update(dt, moveDir, run, jump) {
    const target = run ? 9.0 : 3.4;
    const desired = _d.copy(moveDir).multiplyScalar(target);
    const accel = this.onGround ? 14 : 3;
    this.vel.x += (desired.x - this.vel.x) * Math.min(1, dt * accel);
    this.vel.z += (desired.z - this.vel.z) * Math.min(1, dt * accel);
    if (moveDir.lengthSq() > 0.01) {
      const ty = Math.atan2(moveDir.x, moveDir.z);
      let dy = ty - this.yaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      this.yaw += dy * Math.min(1, dt * 12);
    }
    if (jump && this.onGround) {
      this.vy = 5.2;
      this.onGround = false;
    }

    // walls
    const sp = Math.hypot(this.vel.x, this.vel.z);
    if (sp > 0.01) {
      _d.set(this.vel.x / sp, 0, this.vel.z / sp);
      for (const hy of [0.4, 1.3]) {
        _o.set(this.pos.x, this.pos.y + hy, this.pos.z);
        const hit = this.world.cast(_o, _d, this.radius + sp * dt);
        if (hit && Math.abs(hit.worldNormal.y) < 0.75) {
          const n = hit.worldNormal.clone().setY(0).normalize();
          const into = this.vel.x * n.x + this.vel.z * n.z;
          if (into < 0) { this.vel.x -= n.x * into; this.vel.z -= n.z * into; }
        }
      }
    }

    const nx = this.pos.x + this.vel.x * dt;
    const nz = this.pos.z + this.vel.z * dt;
    const g = this.world.groundAt(nx, this.pos.y + 0.9, nz, 80);
    if (g && (!this.onGround || g.y - this.pos.y < 0.55)) {
      this.pos.x = nx;
      this.pos.z = nz;
    } else if (!g && !this.onGround) {
      this.pos.x = nx;
      this.pos.z = nz;
    } else {
      this.vel.x *= 0.2;
      this.vel.z *= 0.2;
    }
    const g2 = this.world.groundAt(this.pos.x, this.pos.y + 0.9, this.pos.z, 80);
    if (this.onGround && g2 && g2.y > this.pos.y - 0.45) {
      this.pos.y += (g2.y - this.pos.y) * 0.6;
      this.vy = 0;
    } else {
      this.onGround = false;
      this.vy -= 9.81 * 1.6 * dt;
      this.pos.y += this.vy * dt;
      if (g2 && this.pos.y <= g2.y) {
        this.pos.y = g2.y;
        this.vy = 0;
        this.onGround = true;
      }
    }
    if (this.onGround) this.lastSafe.copy(this.pos);
    if (this.pos.y < this.lastSafe.y - 60) { this.pos.copy(this.lastSafe); this.pos.y += 1; this.vy = 0; }

    this.speed = Math.hypot(this.vel.x, this.vel.z);
    this.root.position.copy(this.pos);
    this.root.rotation.y = this.yaw;
    this.human.animate(dt, this.speed, !this.onGround);
    const gy = g2 ? g2.y : this.pos.y;
    this.shadow.position.set(this.pos.x, gy + 0.03, this.pos.z);
    this.shadow.material.opacity = 0.6 * Math.max(0, 1 - (this.pos.y - gy) / 4);
  }
}
