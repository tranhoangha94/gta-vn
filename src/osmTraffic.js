import * as THREE from 'three';
import { Vehicle } from './vehicle.js';
import { PAINTS } from './models.js';

const CAR_TYPES = ['sedan', 'sedan', 'suv', 'taxi', 'sedan', 'sport'];
const BIKE_PAINTS = [0xd32f2f, 0x1e3a8a, 0x111111, 0xf5f5f5, 0x9e9e9e, 0xc2185b, 0x2e7d32, 0xbdbdbd];
const SPEED = { primary: 11, secondary: 10, tertiary: 9, primary_link: 8, secondary_link: 8, tertiary_link: 7, residential: 7, unclassified: 7, living_street: 4.5, trunk: 13, motorway: 16 };

// AI driver following real OSM road polylines; at the end of a way it continues on
// any connected way (respecting one-way streets), like real traffic through the grid.
export class OSMDriver {
  constructor(vehicle, city) {
    this.v = vehicle;
    this.city = city;
    this.bike = !!vehicle.spec.bike;
    this.jitter = Math.random();
    this.bumped = 0;
  }

  place(w, i, dir) {
    this.w = w; this.i = i; this.dir = dir;
    this.cruise = (SPEED[w.hw] || 7) * (this.bike ? 0.85 + this.jitter * 0.3 : 0.85 + this.jitter * 0.25);
  }

  laneOffset() {
    const w = this.w;
    if (this.bike) return Math.max(0.6, (w.oneway ? w.width / 2 : w.width / 2) - 0.9 - this.jitter * Math.min(2.2, w.width / 4));
    return w.oneway ? Math.min(1.7, w.width / 4) : Math.min(3.2, w.width / 4);
  }

  advance() {
    const w = this.w;
    this.i += this.dir;
    if (this.i >= 0 && this.i < w.pts.length) {
      // passing an interior junction: sometimes turn off
      const node = w.nodes[this.i - this.dir];
      if (node && Math.random() < 0.3) this.turnAt(node, this.i - this.dir);
      return;
    }
    const endIdx = this.i - this.dir;
    this.turnAt(w.nodes[endIdx], endIdx, true);
  }

  turnAt(node, idx, mustMove = false) {
    const opts = [];
    for (const o of this.city.nodeIndex.get(node) || []) {
      if (o.w === this.w && o.i === idx) continue;
      const n = o.w.pts.length;
      if (o.i < n - 1 && o.w.oneway !== -1) opts.push([o.w, o.i + 1, 1]);
      if (o.i > 0 && o.w.oneway !== 1) opts.push([o.w, o.i - 1, -1]);
    }
    // never take the way we just came along backwards
    const fwd = opts.filter(([w, i, d]) => !(w === this.w && d === -this.dir));
    const pick = fwd.length ? fwd[Math.floor(Math.random() * fwd.length)] : null;
    if (pick) { this.place(pick[0], pick[1], pick[2]); return; }
    if (mustMove) {
      if (!this.w.oneway) { this.dir = -this.dir; this.i = Math.max(0, Math.min(this.w.pts.length - 1, idx + this.dir)); } else this.respawnNeeded = true;
    }
  }

  update(dt, obstacles) {
    const v = this.v;
    const w = this.w;
    let tgt = w.pts[this.i];
    const prev = w.pts[Math.max(0, Math.min(w.pts.length - 1, this.i - this.dir))];
    let sx = tgt.x - prev.x, sz = tgt.z - prev.z;
    const sl = Math.hypot(sx, sz) || 1;
    sx /= sl; sz /= sl;
    // right of travel direction (physical right in this right-handed frame)
    const rx = -sz, rz = sx;
    const side = this.city.location.driveLeft ? -1 : 1;
    const off = this.laneOffset() * side;
    // reached this polyline point?
    const along = (tgt.x - v.pos.x) * sx + (tgt.z - v.pos.z) * sz;
    if (along < 2.5) { this.advance(); return this.update0(dt, obstacles); }
    // pure pursuit on the offset lane, a few metres ahead
    const look = Math.min(along, 6 + Math.abs(v.forwardSpeed) * 0.5);
    const tx = tgt.x - sx * (along - look) + rx * off;
    const tz = tgt.z - sz * (along - look) + rz * off;
    this.steerTo(tx, tz, dt, obstacles, along);
  }

  update0(dt, obstacles) {
    // after switching segment: steer toward the new target directly this frame
    const t = this.w.pts[Math.max(0, Math.min(this.w.pts.length - 1, this.i))];
    this.steerTo(t.x, t.z, dt, obstacles, 20);
  }

  steerTo(tx, tz, dt, obstacles, along) {
    const v = this.v;
    const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
    const lx = Math.cos(v.yaw), lz = -Math.sin(v.yaw);
    const relX = tx - v.pos.x, relZ = tz - v.pos.z;
    const ang = Math.atan2(relX * lx + relZ * lz, relX * fx + relZ * fz);
    v.input.steer = THREE.MathUtils.clamp(ang * 2.2, -1, 1);
    let target = this.cruise * (Math.abs(ang) > 0.35 ? 0.5 : 1);
    if (along < 10) target = Math.min(target, 6);
    let blocked = false;
    const latLimit = this.bike ? 1.1 : 2.2;
    for (const o of obstacles) {
      if (o === v) continue;
      const ox = o.pos.x - v.pos.x, oz = o.pos.z - v.pos.z;
      const ahead = ox * fx + oz * fz;
      if (ahead < 0 || ahead > 14) continue;
      const lat = Math.abs(ox * lx + oz * lz);
      if (lat < latLimit && Math.abs(o.pos.y - v.pos.y) < 3) {
        blocked = true;
        target = Math.min(target, Math.max(0, (ahead - (this.bike ? 3 : 6)) * 0.8));
      }
    }
    if (this.bumped > 0) { this.bumped -= dt; target = 0; }
    const sp = v.forwardSpeed;
    v.input.throttle = sp < target - 0.4 ? 0.75 : 0;
    v.input.brake = sp > target + 1 || (blocked && target < 1 && sp > 0.3) ? 1 : 0;
    v.input.handbrake = false;
    v.input.nitro = false;
  }
}

function randomRoadPoint(city, near, rMin, rMax) {
  const ways = city.driveWays;
  for (let t = 0; t < 60; t++) {
    const w = ways[Math.floor(Math.random() * ways.length)];
    if (w.pts.length < 2) continue;
    const i = 1 + Math.floor(Math.random() * (w.pts.length - 1));
    const a = w.pts[i - 1], b = w.pts[i];
    const m = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
    const d = Math.hypot(m.x - near.x, m.z - near.z);
    if (d < rMin || d > rMax) continue;
    let dir = Math.random() < 0.5 ? 1 : -1;
    if (w.oneway) dir = w.oneway;
    return { w, i: dir === 1 ? i : i - 1, dir, m, a, b };
  }
  return null;
}

function placeVehicle(drv, spot) {
  const v = drv.v;
  drv.place(spot.w, spot.i, spot.dir);
  const from = spot.dir === 1 ? spot.a : spot.b, to = spot.dir === 1 ? spot.b : spot.a;
  const yaw = Math.atan2(to.x - from.x, to.z - from.z);
  const off = drv.laneOffset() * (drv.city.location.driveLeft ? -1 : 1);
  v.pos.set(spot.m.x - Math.cos(yaw) * off, drv.city.baseY + (drv.city.hybrid ? 3 : 0.05), spot.m.z + Math.sin(yaw) * off);
  v.yaw = yaw;
  v.vel.set(Math.sin(yaw), 0, Math.cos(yaw)).multiplyScalar(drv.cruise * 0.6);
  v.vy = 0;
  v.onGround = !drv.city.hybrid;
  v.lastSafe.copy(v.pos);
  drv.respawnNeeded = false;
}

export function spawnOSMTraffic(scene, collision, city, near, nCars, nBikes) {
  const list = [];
  if (!city.driveWays.length) return list;
  for (let k = 0; k < nCars + nBikes; k++) {
    const bike = k >= nCars;
    const spot = randomRoadPoint(city, near, 25, 260);
    if (!spot) continue;
    const type = bike ? 'scooter' : CAR_TYPES[Math.floor(Math.random() * CAR_TYPES.length)];
    const color = bike ? BIKE_PAINTS[Math.floor(Math.random() * BIKE_PAINTS.length)] : PAINTS[Math.floor(Math.random() * PAINTS.length)];
    const v = new Vehicle(scene, collision, { type, color, position: new THREE.Vector3(), yaw: 0 });
    const drv = new OSMDriver(v, city);
    v.ai = drv;
    placeVehicle(drv, spot);
    list.push(v);
  }
  return list;
}

// Keep traffic density around the player: recycle cars that fall far behind.
export function recycleOSMTraffic(city, vehicles, focus, camera) {
  for (const v of vehicles) {
    if (!v.ai || !(v.ai instanceof OSMDriver)) continue;
    const d = Math.hypot(v.pos.x - focus.x, v.pos.z - focus.z);
    const lost = v.pos.y < city.baseY - 3 || v.ai.respawnNeeded;
    if (d > 300 || lost) {
      const spot = randomRoadPoint(city, focus, 90, 250);
      if (!spot) continue;
      // avoid popping in right in front of the camera
      const cx = spot.m.x - camera.position.x, cz = spot.m.z - camera.position.z;
      const fwd = new THREE.Vector3();
      camera.getWorldDirection(fwd);
      if ((cx * fwd.x + cz * fwd.z) / (Math.hypot(cx, cz) || 1) > 0.6 && Math.hypot(cx, cz) < 160) continue;
      placeVehicle(v.ai, spot);
    }
  }
}
