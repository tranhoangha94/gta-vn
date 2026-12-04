import * as THREE from 'three';

const _t = new THREE.Vector3();
const _d = new THREE.Vector3();
const _p = new THREE.Vector3();

// Third-person chase/orbit camera with occlusion pull-in, speed FOV and impact shake.
export class ChaseCamera {
  constructor(camera, world) {
    this.camera = camera;
    this.world = world;
    this.yaw = 0; // orbit yaw (world), camera sits behind this direction
    this.pitch = 0.18;
    this.dist = 7;
    this.zoom = 1;
    this.idle = 10;
    this.shake = 0;
    this.mode = 0; // 0 chase, 1 far, 2 hood
    this.target = new THREE.Vector3();
    this.curDist = 7;
    this.baseFov = 62;
  }

  addShake(s) { this.shake = Math.min(1.2, this.shake + s); }

  update(dt, input, focus) {
    // focus: { pos, yaw, speed, inCar, height }
    if (input.mouseDX || input.mouseDY) this.idle = 0; else this.idle += dt;
    const sens = this.sensitivity ?? 1;
    this.yaw -= input.mouseDX * 0.0025 * sens;
    this.pitch = THREE.MathUtils.clamp(this.pitch + input.mouseDY * 0.0022 * sens * (this.invertY ? -1 : 1), -0.5, 1.25);
    if (input.wheel) this.zoom = THREE.MathUtils.clamp(this.zoom + input.wheel * 0.12, 0.5, 2.2);

    // auto-recentre behind a moving car when the mouse is idle
    if (focus.inCar && this.idle > 1.2 && Math.abs(focus.speed) > 2) {
      const behind = focus.speed >= 0 ? focus.yaw : focus.yaw + Math.PI;
      let dy = behind - this.yaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      this.yaw += dy * Math.min(1, dt * 2.2);
      this.pitch += (0.16 - this.pitch) * Math.min(1, dt * 1.5);
    }

    const hood = focus.inCar && this.mode === 2;
    // flying: the 28 m dragon trails behind its head, so sit well back past the tail
    const baseDist = focus.fly ? (this.mode === 1 ? 54 : 40) : focus.inCar ? (this.mode === 1 ? 11 : 6.8) : 3.6;
    const height = focus.fly ? 7 : focus.inCar ? (this.mode === 1 ? 2.4 : 1.7) : 1.55;
    const wantDist = baseDist * this.zoom + (focus.inCar || focus.fly ? Math.min(focus.fly ? 8 : 2.5, Math.abs(focus.speed) * (focus.fly ? 0.12 : 0.04)) : 0);

    _t.set(focus.pos.x, focus.pos.y + height, focus.pos.z);
    this.target.lerp(_t, Math.min(1, dt * (focus.inCar || focus.fly ? 14 : 18)));
    if (this.target.distanceToSquared(_t) > (focus.fly ? 3600 : 400)) this.target.copy(_t);

    if (hood) {
      const f = new THREE.Vector3(Math.sin(focus.yaw), 0, Math.cos(focus.yaw));
      this.camera.position.set(focus.pos.x, focus.pos.y + 1.25, focus.pos.z).addScaledVector(f, -0.1);
      _p.copy(this.camera.position).addScaledVector(f, 10).add(new THREE.Vector3(0, -0.3, 0));
      this.yaw = focus.yaw;
      this.camera.lookAt(_p);
    } else {
      _d.set(-Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch));
      // occlusion: pull the camera in front of walls
      const hit = this.world.cast(this.target, _d, wantDist + 0.3);
      const allowed = hit ? Math.max(0.8, hit.distance - 0.35) : wantDist;
      this.curDist = allowed < this.curDist ? allowed : this.curDist + (allowed - this.curDist) * Math.min(1, dt * 3);
      this.camera.position.copy(this.target).addScaledVector(_d, this.curDist);
      // keep above ground
      const g = this.world.groundAt(this.camera.position.x, this.camera.position.y + 2, this.camera.position.z, 6);
      if (g && this.camera.position.y < g.y + 0.4) this.camera.position.y = g.y + 0.4;
      this.camera.lookAt(this.target.x, this.target.y + 0.3, this.target.z);
    }

    if (this.shake > 0.001) {
      const s = this.shake * 0.12;
      this.camera.position.x += (Math.random() - 0.5) * s;
      this.camera.position.y += (Math.random() - 0.5) * s;
      this.camera.rotation.z += (Math.random() - 0.5) * s * 0.3;
      this.shake *= Math.exp(-dt * 6);
    }

    const fovTarget = this.baseFov + (focus.inCar || focus.fly ? Math.min(18, Math.abs(focus.speed) * 0.28) + (focus.boost ? 8 : 0) : 0);
    this.camera.fov += (fovTarget - this.camera.fov) * Math.min(1, dt * 3);
    this.camera.updateProjectionMatrix();
  }
}
