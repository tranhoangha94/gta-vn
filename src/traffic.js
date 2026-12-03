import * as THREE from 'three';
import { Vehicle } from './vehicle.js';
import { PAINTS } from './models.js';
import { BLOCK, ROAD, LANE } from './worlds/offline.js';

const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
const TYPES = ['sedan', 'sedan', 'suv', 'taxi', 'sport', 'sedan', 'suv'];

// AI driver: follows the right-hand lane of the offline city's road grid using pure-pursuit
// steering on the same physics as the player's car; brakes for anything in front.
export class TrafficAI {
  constructor(vehicle, city, i, j, d) {
    this.v = vehicle;
    this.city = city;
    this.i = i; this.j = j; this.d = d;
    this.ti = i + DIRS[d][0]; this.tj = j + DIRS[d][1];
    this.cruise = 9 + Math.random() * 4;
    this.bumped = 0;
    this.honk = 0;
  }

  pickNext() {
    const opts = [];
    for (let k = 0; k < 4; k++) {
      if (k === (this.d + 2) % 4) continue; // no U-turns
      const ni = this.ti + DIRS[k][0], nj = this.tj + DIRS[k][1];
      if (ni < this.city.minNode || ni > this.city.maxNode || nj < this.city.minNode || nj > this.city.maxNode) continue;
      opts.push(k, k === this.d ? k : null); // bias towards going straight
    }
    const valid = opts.filter((k) => k !== null);
    const nd = valid.length ? valid[Math.floor(Math.random() * valid.length)] : (this.d + 2) % 4;
    this.i = this.ti; this.j = this.tj; this.d = nd;
    this.ti = this.i + DIRS[nd][0]; this.tj = this.j + DIRS[nd][1];
  }

  update(dt, obstacles) {
    const v = this.v;
    const [dx, dz] = DIRS[this.d];
    const B = this.city.nodePos(this.ti, this.tj);
    const s = (B.x - v.pos.x) * dx + (B.z - v.pos.z) * dz;
    if (s < ROAD / 2 + 5) this.pickNext();

    const [ex, ez] = DIRS[this.d];
    const A = this.city.nodePos(this.i, this.j);
    const yawL = Math.atan2(ex, ez);
    const rx = -Math.cos(yawL), rz = Math.sin(yawL); // lane is on the right
    const proj = (v.pos.x - A.x) * ex + (v.pos.z - A.z) * ez;
    const look = 8 + Math.abs(v.forwardSpeed) * 0.4;
    const tx = A.x + rx * LANE + ex * (proj + look);
    const tz = A.z + rz * LANE + ez * (proj + look);

    const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
    const lx = Math.cos(v.yaw), lz = -Math.sin(v.yaw); // car's left
    const relX = tx - v.pos.x, relZ = tz - v.pos.z;
    const ang = Math.atan2(relX * lx + relZ * lz, relX * fx + relZ * fz);
    v.input.steer = THREE.MathUtils.clamp(ang * 2.4, -1, 1);

    // slow for corners, stop for obstacles in front
    let target = this.cruise * (Math.abs(ang) > 0.25 ? 0.55 : 1);
    let blocked = false;
    for (const o of obstacles) {
      if (o === v) continue;
      const ox = o.pos.x - v.pos.x, oz = o.pos.z - v.pos.z;
      const ahead = ox * fx + oz * fz;
      if (ahead < 0 || ahead > 16) continue;
      const lat = Math.abs(ox * lx + oz * lz);
      if (lat < 2.4 && Math.abs(o.pos.y - v.pos.y) < 3) {
        blocked = true;
        target = Math.min(target, Math.max(0, (ahead - 6) * 0.8));
      }
    }
    if (this.bumped > 0) { this.bumped -= dt; target = 0; }
    const sp = v.forwardSpeed;
    v.input.throttle = sp < target - 0.5 ? 0.7 : 0;
    v.input.brake = sp > target + 1 || (blocked && target < 1 && sp > 0.3) ? 1 : 0;
    v.input.handbrake = false;
    v.input.nitro = false;
    if (blocked && sp < 0.5) this.honk += dt; else this.honk = 0;
  }
}

export function spawnTraffic(scene, collision, city, count) {
  const cars = [];
  const used = new Set();
  let tries = 0;
  while (cars.length < count && tries++ < count * 10) {
    const i = Math.floor(Math.random() * (city.maxNode - city.minNode)) + city.minNode;
    const j = Math.floor(Math.random() * (city.maxNode - city.minNode)) + city.minNode;
    const d = Math.floor(Math.random() * 4);
    const ti = i + DIRS[d][0], tj = j + DIRS[d][1];
    if (ti < city.minNode || ti > city.maxNode || tj < city.minNode || tj > city.maxNode) continue;
    if (i === 0 && j === 0) continue; // keep the player's spawn clear
    const key = `${i},${j},${d}`;
    if (used.has(key)) continue;
    used.add(key);
    const [dx, dz] = DIRS[d];
    const yaw = Math.atan2(dx, dz);
    const A = city.nodePos(i, j);
    const pos = new THREE.Vector3(A.x + dx * (BLOCK * 0.45) - Math.cos(yaw) * LANE, 0, A.z + dz * (BLOCK * 0.45) + Math.sin(yaw) * LANE);
    const type = TYPES[Math.floor(Math.random() * TYPES.length)];
    const v = new Vehicle(scene, collision, { type, color: PAINTS[Math.floor(Math.random() * PAINTS.length)], position: pos, yaw });
    v.ai = new TrafficAI(v, city, i, j, d);
    cars.push(v);
  }
  return cars;
}
