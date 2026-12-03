import * as THREE from 'three';
import { createCarModel, createBlobShadow } from './models.js';

const UP = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _o = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');

// Arcade vehicle: bicycle-model steering, lateral grip/drift, ground-following via raycasts
// against the loaded world, wall hits via forward raycasts.
export class Vehicle {
  constructor(scene, world, { type = 'sedan', color, position, yaw = 0 } = {}) {
    this.world = world;
    this.model = createCarModel(type, color);
    this.spec = this.model.spec;
    this.type = type;
    this.root = this.model.root;
    scene.add(this.root);
    this.shadow = createBlobShadow(this.spec.width + 0.9, this.spec.length + 1.0, 0.8);
    scene.add(this.shadow);

    this.pos = position.clone();
    this.yaw = yaw;
    this.vel = new THREE.Vector3();
    this.vy = 0;
    this.yawRate = 0;
    this.steer = 0;
    this.onGround = true;
    this.groundNormal = new THREE.Vector3(0, 1, 0);
    this.pitch = 0;
    this.roll = 0;
    this.leanX = 0;
    this.leanZ = 0;
    this.wheelSpin = 0;
    this.lastSafe = this.pos.clone();
    this.lastSafeYaw = yaw;
    this.nitro = 1;
    this.lightsOn = false;
    this.braking = false;
    this.driftAmount = 0;
    this.impact = 0; // last impact strength, read by camera/audio
    this.radius = Math.max(this.spec.width, this.spec.length) * 0.5;
    this.driven = false;
    this.ai = null;
    this.input = { throttle: 0, brake: 0, steer: 0, handbrake: false, nitro: false };
    this.speedKmh = 0;
    this.forwardSpeed = 0;
    this.syncVisual(1);
  }

  get forward() { return _dir.set(Math.sin(this.yaw), 0, Math.cos(this.yaw)); }

  setLights(on) {
    this.lightsOn = on;
    this.model.headMat.emissiveIntensity = on ? 4 : 0.6;
    const beams = this.model.beams;
    if (on && !beams.length) {
      for (const sx of [-1, 1]) {
        const spot = new THREE.SpotLight(0xfff1d0, 60, 45, 0.5, 0.5, 1.2);
        spot.position.set(sx * 0.62, 0.75, 2.3);
        spot.target.position.set(sx * 0.62, 0.0, 14);
        this.model.body.add(spot, spot.target);
        beams.push(spot);
      }
    }
    for (const b of beams) b.visible = on;
  }

  resetUpright(lift = 2.5) {
    this.pos.y += lift;
    this.vel.set(0, 0, 0);
    this.vy = 0;
    this.yawRate = 0;
    this.onGround = false;
    this.pitch = this.roll = 0;
  }

  respawnSafe() {
    this.pos.copy(this.lastSafe);
    this.pos.y += 1.5;
    this.yaw = this.lastSafeYaw;
    this.vel.set(0, 0, 0);
    this.vy = 0;
    this.onGround = false;
  }

  update(dt) {
    const steps = dt > 1 / 50 ? 3 : 2;
    const h = dt / steps;
    this.impact = 0;
    for (let i = 0; i < steps; i++) this.step(h);
    this.syncVisual(dt);
  }

  step(dt) {
    const inp = this.input;
    const spec = this.spec;
    const fwd = new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    const right = new THREE.Vector3(-Math.cos(this.yaw), 0, Math.sin(this.yaw));
    let vF = this.vel.dot(fwd);
    let vS = this.vel.dot(right);

    // ---- longitudinal ----
    const boosting = inp.nitro && this.nitro > 0 && inp.throttle > 0;
    const maxSpeed = spec.maxSpeed * (boosting ? 1.35 : 1);
    this.braking = false;
    if (this.onGround) {
      if (inp.throttle > 0) {
        if (vF < -0.5) { vF += 11 * dt; this.braking = true; } else {
          const a = spec.accel * (boosting ? 1.9 : 1) * Math.max(0, 1 - Math.pow(Math.max(0, vF) / maxSpeed, 1.6));
          vF += a * inp.throttle * dt;
        }
      }
      if (inp.brake > 0) {
        if (vF > 0.5) { vF -= 11 * dt; this.braking = true; } else vF = Math.max(vF - 6 * dt, -14);
      }
      if (inp.handbrake) vF -= Math.sign(vF) * Math.min(Math.abs(vF), 7 * dt);
      // rolling + aero drag
      const drag = 0.35 + (inp.throttle || inp.brake ? 0 : 1.1);
      vF -= Math.sign(vF) * Math.min(Math.abs(vF), drag * dt) + 0.0009 * vF * Math.abs(vF) * dt * 2;
      // slope: gravity along the ground
      const gn = this.groundNormal;
      vF += 9.81 * gn.y * (gn.x * fwd.x + gn.z * fwd.z) * 0.6 * dt;
    }
    if (boosting) this.nitro = Math.max(0, this.nitro - dt * 0.25);
    else this.nitro = Math.min(1, this.nitro + dt * 0.06);
    this.boosting = boosting;

    // ---- steering ----
    const steerTarget = inp.steer;
    this.steer += (steerTarget - this.steer) * Math.min(1, dt * (steerTarget === 0 ? 9 : 5));
    const speedFactor = 1 / (1 + Math.abs(vF) / 9);
    const steerAngle = this.steer * 0.6 * speedFactor;
    const wheelBase = spec.length * 0.62;
    let targetYawRate = (vF / wheelBase) * Math.tan(steerAngle);
    // tyres can only supply so much lateral acceleration (arcade-generous)
    const maxYaw = (spec.grip * 1.25) / Math.max(4, Math.abs(vF));
    targetYawRate = THREE.MathUtils.clamp(targetYawRate, -maxYaw, maxYaw);
    if (inp.handbrake && Math.abs(vF) > 5) targetYawRate *= 1.8;
    if (this.onGround) this.yawRate += (targetYawRate - this.yawRate) * Math.min(1, dt * (inp.handbrake ? 5 : 9));
    else this.yawRate *= 1 - Math.min(1, dt * 0.5);

    // ---- lateral grip ----
    if (this.onGround) {
      const grip = inp.handbrake ? 1.2 : spec.grip * (Math.abs(vS) > 6 ? 0.55 : 1);
      const total = Math.hypot(vF, vS);
      vS *= Math.exp(-grip * dt);
      // tyres redirect sideways momentum along the heading (speed is kept, not created)
      if (!inp.handbrake && Math.abs(vF) > 0.5) {
        const keep = Math.sign(vF) * Math.sqrt(Math.max(0, total * total - vS * vS));
        vF += (keep - vF) * 0.85;
      }
    }
    this.driftAmount = this.onGround ? Math.min(1, Math.max(0, (Math.abs(vS) - 2.5) / 6)) * (Math.abs(vF) > 7 ? 1 : 0) : 0;

    // velocity stays in world space; the body rotates under it, and tyre grip (above, next
    // step) pulls it back in line. Low grip (handbrake) = the car slides = drift.
    this.vel.copy(fwd).multiplyScalar(vF).addScaledVector(right, vS);
    this.yaw += this.yawRate * dt;
    this.forwardSpeed = vF;

    // ---- move + collide ----
    this.moveAndCollide(dt);
  }

  moveAndCollide(dt) {
    const w = this.world;
    const speed = this.vel.length();
    const halfL = this.spec.length * 0.5;
    if (speed > 0.01) {
      _dir.copy(this.vel).divideScalar(speed);
      const along = Math.abs(_dir.dot(this.forward));
      const reach = speed * dt + halfL * along + this.spec.width * 0.5 * (1 - along) + 0.05;
      let hit = null;
      for (const hy of [0.55, 1.1]) {
        _o.set(this.pos.x, this.pos.y + hy, this.pos.z);
        const r = w.cast(_o, _dir, reach);
        if (r && Math.abs(r.worldNormal.y) < 0.7 && (!hit || r.distance < hit.distance)) hit = r;
      }
      if (hit) {
        const n = hit.worldNormal.clone();
        n.y = 0;
        if (n.lengthSq() < 1e-4) n.copy(_dir).negate();
        n.normalize();
        const into = this.vel.dot(n);
        if (into < 0) {
          this.vel.addScaledVector(n, -into * 1.25);
          this.impact = Math.max(this.impact, -into);
          this.yawRate *= 0.5;
        }
        // push out of the wall a bit
        const pen = reach - hit.distance;
        if (pen > 0) this.pos.addScaledVector(n, Math.min(pen, 0.3));
      }
    }

    const nx = this.pos.x + this.vel.x * dt;
    const nz = this.pos.z + this.vel.z * dt;
    const g = w.groundAt(nx, this.pos.y + 1.6, nz, 80);
    const stepUp = g ? g.y - this.pos.y : 0;
    if (!g || (this.onGround && stepUp > 0.75)) {
      // nothing under us (inside a building shell) or a wall-like step: block and bounce
      if (g || this.onGround) {
        const into = this.vel.length();
        this.impact = Math.max(this.impact, into * 0.8);
        this.vel.multiplyScalar(-0.25);
        this.yawRate *= 0.3;
        return;
      }
    }
    this.pos.x = nx;
    this.pos.z = nz;

    if (g) {
      if (this.onGround) {
        if (g.y >= this.pos.y - 0.55) {
          // follow ground (smoothed so LOD swaps don't jitter)
          const d = g.y - this.pos.y;
          this.pos.y += d * (Math.abs(d) > 0.25 ? 0.5 : 1);
          this.vy = 0;
          this.groundNormal.lerp(g.normal.y > 0.5 ? g.normal : UP, 0.2).normalize();
        } else {
          this.onGround = false; // driving off an edge
          this.vy = Math.min(0, this.vy);
        }
      } else {
        this.vy -= 9.81 * dt * 1.4;
        this.pos.y += this.vy * dt;
        if (this.pos.y <= g.y) {
          this.impact = Math.max(this.impact, Math.max(0, -this.vy - 4) * 0.6);
          this.pos.y = g.y;
          this.vy = 0;
          this.onGround = true;
        }
      }
      if (this.onGround && Math.abs(this.yawRate) < 2) {
        if (!this._safeT || performance.now() - this._safeT > 1500) {
          this.lastSafe.copy(this.pos);
          this.lastSafeYaw = this.yaw;
          this._safeT = performance.now();
        }
      }
    } else {
      this.onGround = false;
      this.vy -= 9.81 * dt * 1.4;
      this.pos.y += this.vy * dt;
      if (this.pos.y < this.lastSafe.y - 60) this.respawnSafe();
    }
  }

  // Pitch/roll from 4 ground samples, suspension lean, wheels, lights, shadow.
  syncVisual(dt) {
    const fwd = this.forward.clone();
    const right = new THREE.Vector3(-Math.cos(this.yaw), 0, Math.sin(this.yaw));
    let targetPitch = 0, targetRoll = 0;
    if (this.onGround && this.cheap) {
      // far-away traffic: skip the 4 ground probes
      this.visualY = this.pos.y;
    } else if (this.onGround) {
      const hl = this.spec.length * 0.36, hw = this.spec.width * 0.42;
      const s = (f, r) => {
        const x = this.pos.x + fwd.x * f + right.x * r;
        const z = this.pos.z + fwd.z * f + right.z * r;
        const g = this.world.groundAt(x, this.pos.y + 1.2, z, 3);
        return g ? Math.min(g.y, this.pos.y + 0.6) : this.pos.y;
      };
      const fl = s(hl, -hw), fr = s(hl, hw), bl = s(-hl, -hw), br = s(-hl, hw);
      targetPitch = Math.atan2(((fl + fr) - (bl + br)) / 2, hl * 2);
      targetRoll = Math.atan2(((fr + br) - (fl + bl)) / 2, hw * 2);
      const avg = (fl + fr + bl + br) / 4;
      this.visualY = avg > this.pos.y - 0.4 ? Math.max(this.pos.y, avg - 0.05) : this.pos.y;
    } else {
      this.visualY = this.pos.y;
      targetPitch = THREE.MathUtils.clamp(this.vy * 0.02, -0.35, 0.25);
    }
    if (this.spec.bike) {
      // two-wheeler leans into the turn instead of rolling outward
      targetRoll += THREE.MathUtils.clamp(-this.yawRate * this.forwardSpeed * 0.07, -0.55, 0.55);
    }
    const k = Math.min(1, dt * 10);
    this.pitch += (THREE.MathUtils.clamp(targetPitch, -0.6, 0.6) - this.pitch) * k;
    this.roll += (THREE.MathUtils.clamp(targetRoll, -0.6, 0.6) - this.roll) * k;

    // suspension lean from accelerations
    const prevF = this._prevF ?? 0;
    const accF = (this.forwardSpeed - prevF) / Math.max(dt, 1e-3);
    this._prevF = this.forwardSpeed;
    const latAcc = this.forwardSpeed * this.yawRate;
    this.leanX += (THREE.MathUtils.clamp(-accF * 0.006, -0.05, 0.05) - this.leanX) * Math.min(1, dt * 6);
    this.leanZ += ((this.spec.bike ? 0 : THREE.MathUtils.clamp(latAcc * 0.004, -0.07, 0.07)) - this.leanZ) * Math.min(1, dt * 6);

    this.root.position.set(this.pos.x, this.visualY ?? this.pos.y, this.pos.z);
    _e.set(-this.pitch, this.yaw, this.roll, 'YXZ');
    this.root.quaternion.setFromEuler(_e);
    this.model.body.rotation.set(this.leanX, 0, this.leanZ);

    this.wheelSpin += (this.forwardSpeed / 0.34) * dt;
    for (const wl of this.model.wheels) {
      wl.spin.rotation.x = this.wheelSpin;
      if (wl.front) wl.pivot.rotation.y = this.steer * 0.5;
    }
    this.model.tailMat.emissiveIntensity = this.braking ? 5 : (this.lightsOn ? 1.6 : 0.5);

    // contact shadow follows the ground under the car
    const gy = this.onGround || this.cheap ? this.visualY : (this.world.groundAt(this.pos.x, this.pos.y + 0.5, this.pos.z, 30)?.y ?? this.pos.y);
    this.shadow.position.set(this.pos.x, gy + 0.04, this.pos.z);
    _q.setFromEuler(_e.set(-this.pitch, this.yaw, this.roll, 'YXZ'));
    this.shadow.quaternion.copy(_q);
    const air = Math.max(0, this.pos.y - gy);
    this.shadow.material.opacity = 0.8 * Math.max(0, 1 - air / 8);
    this.speedKmh = Math.abs(this.forwardSpeed) * 3.6;
  }

  dispose(scene) {
    scene.remove(this.root);
    scene.remove(this.shadow);
  }
}

// Simple circle-vs-circle push apart between cars (and car vs pedestrian handled elsewhere).
export function resolveCarCollisions(cars) {
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      const a = cars[i], b = cars[j];
      if (Math.abs(a.pos.y - b.pos.y) > 2.5) continue;
      const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z;
      const d = Math.hypot(dx, dz);
      // treat cars as two circles along their length for a better fit
      const minD = (a.spec.width + b.spec.width) * 0.5 + 0.2;
      const longD = (a.spec.length + b.spec.length) * 0.5;
      if (d > longD) continue;
      // effective radius depends on how aligned the line between cars is with their axes
      const nx = dx / (d || 1), nz = dz / (d || 1);
      const ea = Math.abs(nx * Math.sin(a.yaw) + nz * Math.cos(a.yaw));
      const eb = Math.abs(nx * Math.sin(b.yaw) + nz * Math.cos(b.yaw));
      const reach = (a.spec.width * 0.5 + (a.spec.length - a.spec.width) * 0.5 * ea) + (b.spec.width * 0.5 + (b.spec.length - b.spec.width) * 0.5 * eb);
      const need = Math.max(minD, reach);
      if (d >= need) continue;
      const pen = need - d;
      const am = a.ai ? 3 : 1, bm = b.ai ? 3 : 1; // AI traffic is "heavier"
      const ta = bm / (am + bm), tb = am / (am + bm);
      a.pos.x -= nx * pen * ta; a.pos.z -= nz * pen * ta;
      b.pos.x += nx * pen * tb; b.pos.z += nz * pen * tb;
      const rv = (b.vel.x - a.vel.x) * nx + (b.vel.z - a.vel.z) * nz;
      if (rv < 0) {
        const j2 = -rv * 1.3;
        a.vel.x -= nx * j2 * ta; a.vel.z -= nz * j2 * ta;
        b.vel.x += nx * j2 * tb; b.vel.z += nz * j2 * tb;
        a.impact = Math.max(a.impact, -rv);
        b.impact = Math.max(b.impact, -rv);
        if (b.ai) b.ai.bumped = 2;
        if (a.ai) a.ai.bumped = 2;
      }
    }
  }
}
