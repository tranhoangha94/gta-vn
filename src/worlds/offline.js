import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildBVH } from '../physics.js';
import { createHuman } from '../models.js';

export const BLOCK = 76; // metres between road centrelines
export const ROAD = 18; // road width (kerb to kerb)
export const HALF_N = 5; // grid is (2*HALF_N) x (2*HALF_N) blocks
export const LANE = 3.4; // lane centre offset from road centreline
const SIDEWALK_H = 0.18;
const SIDEWALK_W = 5;

let seed = 1337;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const rr = (a, b) => a + rnd() * (b - a);

function canvasTex(w, h, draw, repeat = true) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

function noise(g, w, h, amount, alpha = 0.06) {
  for (let i = 0; i < amount; i++) {
    const v = Math.floor(rnd() * 255);
    g.fillStyle = `rgba(${v},${v},${v},${alpha})`;
    g.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 2, 1 + rnd() * 2);
  }
}

// One road cell: asphalt with markings along both edges (cell edges are road centrelines).
function roadTexture() {
  const px = 1024;
  const m = px / BLOCK;
  return canvasTex(px, px, (g) => {
    g.fillStyle = '#3a3b3d';
    g.fillRect(0, 0, px, px);
    noise(g, px, px, 60000, 0.08);
    // tyre wear in lanes
    g.fillStyle = 'rgba(20,20,22,0.18)';
    for (const off of [LANE, -LANE]) {
      for (const e of [0, px]) {
        g.fillRect(e + off * m - 0.9 * m, 0, 1.8 * m, px);
        g.fillRect(0, e + off * m - 0.9 * m, px, 1.8 * m);
      }
    }
    const inter = (ROAD / 2 + 3) * m;
    // double yellow centre lines (split across edges so tiling joins them)
    g.fillStyle = '#d8b02a';
    for (const e of [0, px]) {
      for (const o of [-0.18, 0.18]) {
        g.fillRect(e + o * m - 0.06 * m, inter, 0.12 * m, px - inter * 2);
        g.fillRect(inter, e + o * m - 0.06 * m, px - inter * 2, 0.12 * m);
      }
    }
    // white edge lines
    g.fillStyle = '#e6e6e6';
    for (const e of [0, px]) for (const s of [-1, 1]) {
      const o = (ROAD / 2 - 0.5) * s * m;
      g.fillRect(e + o - 0.07 * m, inter, 0.14 * m, px - inter * 2);
      g.fillRect(inter, e + o - 0.07 * m, px - inter * 2, 0.14 * m);
    }
    // crosswalks + stop lines
    g.fillStyle = '#ececec';
    const zebra = (x, y, horiz) => {
      for (let k = -ROAD / 2 + 0.6; k < ROAD / 2 - 0.6; k += 1.2) {
        if (horiz) g.fillRect(x + k * m, y, 0.6 * m, 3 * m);
        else g.fillRect(x, y + k * m, 3 * m, 0.6 * m);
      }
    };
    for (const e of [0, px]) {
      zebra(e, inter - 3.5 * m, true);
      zebra(e, px - inter + 0.5 * m, true);
      zebra(inter - 3.5 * m, e, false);
      zebra(px - inter + 0.5 * m, e, false);
    }
    noise(g, px, px, 20000, 0.05);
  });
}

function concreteTexture() {
  return canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#a9a69f';
    g.fillRect(0, 0, w, h);
    noise(g, w, h, 30000, 0.1);
    g.strokeStyle = 'rgba(60,60,60,0.35)';
    g.lineWidth = 2;
    for (let i = 0; i <= 4; i++) {
      g.beginPath(); g.moveTo(i * w / 4, 0); g.lineTo(i * w / 4, h); g.stroke();
      g.beginPath(); g.moveTo(0, i * h / 4); g.lineTo(w, i * h / 4); g.stroke();
    }
  });
}

function grassTexture() {
  return canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#4c6b2f';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 40000; i++) {
      const v = rnd();
      g.fillStyle = `rgba(${40 + v * 60},${80 + v * 70},${20 + v * 30},0.5)`;
      g.fillRect(rnd() * w, rnd() * h, 1, 2 + rnd() * 3);
    }
  });
}

// One facade tile = one window bay (4 m) x one floor (3.5 m).
function facadeTexture(style) {
  const palettes = [
    { wall: '#c9c1b2', glass: ['#2c3e50', '#34495e', '#1f2d3a'], frame: '#8b8478' },
    { wall: '#8c4a3a', glass: ['#1d2833', '#2b3a48', '#3d4f5f'], frame: '#e8e1d5' },
    { wall: '#5f6a73', glass: ['#7fa6c4', '#6b93b3', '#9cc0dc'], frame: '#2d3338' },
    { wall: '#e3e0d8', glass: ['#203040', '#28394a', '#162330'], frame: '#bdb7ab' },
    { wall: '#2e3a46', glass: ['#86b3d1', '#a7cbe3', '#6e9bbb'], frame: '#1b232b' },
  ];
  const p = palettes[style % palettes.length];
  const map = canvasTex(256, 224, (g, w, h) => {
    g.fillStyle = p.wall;
    g.fillRect(0, 0, w, h);
    noise(g, w, h, 4000, 0.07);
    const glassy = style === 2 || style === 4;
    const wx = glassy ? 10 : 46, wy = glassy ? 14 : 42;
    g.fillStyle = p.frame;
    g.fillRect(wx - 4, wy - 4, w - wx * 2 + 8, h - wy * 2 + 8);
    const grd = g.createLinearGradient(0, wy, 0, h - wy);
    grd.addColorStop(0, p.glass[2]);
    grd.addColorStop(0.5, p.glass[0]);
    grd.addColorStop(1, p.glass[1]);
    g.fillStyle = grd;
    g.fillRect(wx, wy, w - wx * 2, h - wy * 2);
    g.fillStyle = p.frame;
    g.fillRect(w / 2 - 2, wy, 4, h - wy * 2);
    g.fillStyle = 'rgba(255,255,255,0.12)';
    g.beginPath();
    g.moveTo(wx, wy); g.lineTo(wx + 40, wy); g.lineTo(wx, wy + 60); g.fill();
    if (!glassy) { g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(wx - 6, h - wy + 4, w - wx * 2 + 12, 6); }
  });
  const rough = canvasTex(64, 56, (g, w, h) => {
    g.fillStyle = '#e0e0e0';
    g.fillRect(0, 0, w, h);
    const glassy = style === 2 || style === 4;
    const wx = (glassy ? 10 : 46) / 4, wy = (glassy ? 14 : 42) / 4;
    g.fillStyle = '#181818';
    g.fillRect(wx, wy, w - wx * 2, h - wy * 2);
  });
  return new THREE.MeshStandardMaterial({ map, roughnessMap: rough, roughness: 1, metalness: 0.15 });
}

// Box with UVs in metres / tile size so facades tile per floor/bay.
function buildingGeometry(w, h, d, x, z, y0 = SIDEWALK_H) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const uv = geo.attributes.uv;
  const nrm = geo.attributes.normal;
  for (let i = 0; i < uv.count; i++) {
    const nx = nrm.getX(i), ny = nrm.getY(i);
    let u = uv.getX(i), v = uv.getY(i);
    if (Math.abs(ny) > 0.5) { u *= 0.01; v *= 0.01; } else {
      const span = Math.abs(nx) > 0.5 ? d : w;
      u *= Math.max(1, Math.round(span / 4));
      v *= Math.max(1, Math.round(h / 3.5));
    }
    uv.setXY(i, u, v);
  }
  geo.translate(x, y0 + h / 2, z);
  return geo;
}

export class OfflineCity {
  constructor({ scene, collision }) {
    this.scene = scene;
    this.collision = collision;
    seed = 1337;
    const group = new THREE.Group();
    scene.add(group);
    this.group = group;
    const size = BLOCK * HALF_N * 2;
    this.size = size;

    // ground (roads)
    const roadTex = roadTexture();
    roadTex.repeat.set(HALF_N * 2, HALF_N * 2);
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(size + BLOCK * 6, size + BLOCK * 6).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ map: roadTex, roughness: 0.92 }),
    );
    // plane spans an even number of blocks centred on 0, so texture cell edges land on
    // road centrelines at x,z = k*BLOCK
    roadTex.repeat.set((size + BLOCK * 6) / BLOCK, (size + BLOCK * 6) / BLOCK);
    ground.receiveShadow = true;
    group.add(ground);

    const sidewalkGeos = [], grassGeos = [];
    const facadeMats = [0, 1, 2, 3, 4].map(facadeTexture);
    const facadeGeos = facadeMats.map(() => []);
    const roofGeos = [];
    const treePos = [], lampPos = [];
    this.parks = [];

    const inner = BLOCK - ROAD; // sidewalk block size
    for (let i = -HALF_N; i < HALF_N; i++) {
      for (let j = -HALF_N; j < HALF_N; j++) {
        // block centres at (i+0.5)*BLOCK; roads run along multiples of BLOCK
        const bx = i * BLOCK + BLOCK, bz = j * BLOCK + BLOCK;
        const sw = new THREE.BoxGeometry(inner, SIDEWALK_H, inner);
        sw.translate(bx - BLOCK / 2, SIDEWALK_H / 2, bz - BLOCK / 2);
        // uv scale to metres/4
        const uv = sw.attributes.uv;
        for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * inner / 4, uv.getY(k) * inner / 4);
        sidewalkGeos.push(sw);
        const centerX = bx - BLOCK / 2, centerZ = bz - BLOCK / 2;
        // lamps + trees along the kerb
        for (let s = -1; s <= 1; s += 2) {
          for (let t = -inner / 2 + 6; t <= inner / 2 - 6; t += 18) {
            lampPos.push([centerX + t, centerZ + s * (inner / 2 - 0.6), s > 0 ? 0 : Math.PI]);
            lampPos.push([centerX + s * (inner / 2 - 0.6), centerZ + t, s > 0 ? -Math.PI / 2 : Math.PI / 2]);
          }
          for (let t = -inner / 2 + 15; t <= inner / 2 - 15; t += 18) {
            if (rnd() < 0.7) treePos.push([centerX + t, centerZ + s * (inner / 2 - 1.8)]);
            if (rnd() < 0.7) treePos.push([centerX + s * (inner / 2 - 1.8), centerZ + t]);
          }
        }

        const dist = Math.hypot(centerX, centerZ);
        if (rnd() < 0.09 && dist > BLOCK) {
          // park
          const gr = new THREE.BoxGeometry(inner - SIDEWALK_W * 2, 0.05, inner - SIDEWALK_W * 2);
          gr.translate(centerX, SIDEWALK_H + 0.025, centerZ);
          const guv = gr.attributes.uv;
          for (let k = 0; k < guv.count; k++) guv.setXY(k, guv.getX(k) * 6, guv.getY(k) * 6);
          grassGeos.push(gr);
          for (let k = 0; k < 14; k++) treePos.push([centerX + rr(-20, 20), centerZ + rr(-20, 20)]);
          this.parks.push([centerX, centerZ]);
          continue;
        }
        // lots: split into 2x2 or 1x2 etc.
        const lotArea = inner - SIDEWALK_W * 2;
        const splitsX = rnd() < 0.5 ? 2 : 1, splitsZ = rnd() < 0.6 ? 2 : 1;
        const downtown = Math.max(0, 1 - dist / (BLOCK * HALF_N * 0.9));
        for (let a = 0; a < splitsX; a++) {
          for (let b = 0; b < splitsZ; b++) {
            const lw = lotArea / splitsX, ld = lotArea / splitsZ;
            const w = lw - rr(1, 4), d = ld - rr(1, 4);
            const x = centerX - lotArea / 2 + lw * (a + 0.5);
            const z = centerZ - lotArea / 2 + ld * (b + 0.5);
            const floors = Math.round(rr(3, 6) + Math.pow(rnd(), 2) * 22 * (0.3 + downtown * 1.4));
            const h = floors * 3.5;
            const style = Math.floor(rnd() * 5);
            facadeGeos[style].push(buildingGeometry(w, h, d, x, z));
            // roof cap + setback tower sometimes
            const cap = new THREE.BoxGeometry(w + 0.4, 0.5, d + 0.4);
            cap.translate(x, SIDEWALK_H + h + 0.25, z);
            roofGeos.push(cap);
            if (h > 40 && rnd() < 0.6) {
              const th = rr(10, 30);
              facadeGeos[(style + 2) % 5].push(buildingGeometry(w * 0.6, th, d * 0.6, x, z, SIDEWALK_H + h + 0.5));
              const cap2 = new THREE.BoxGeometry(w * 0.6 + 0.3, 0.4, d * 0.6 + 0.3);
              cap2.translate(x, SIDEWALK_H + h + 0.5 + th + 0.2, z);
              roofGeos.push(cap2);
            } else if (rnd() < 0.5) {
              const unit = new THREE.BoxGeometry(rr(2, 4), rr(1.5, 3), rr(2, 4));
              unit.translate(x + rr(-w / 4, w / 4), SIDEWALK_H + h + 1.2, z + rr(-d / 4, d / 4));
              roofGeos.push(unit);
            }
          }
        }
      }
    }

    const concrete = concreteTexture();
    const sidewalks = new THREE.Mesh(mergeGeometries(sidewalkGeos), new THREE.MeshStandardMaterial({ map: concrete, roughness: 0.95 }));
    sidewalks.receiveShadow = true;
    group.add(sidewalks);
    if (grassGeos.length) {
      const grass = new THREE.Mesh(mergeGeometries(grassGeos), new THREE.MeshStandardMaterial({ map: grassTexture(), roughness: 1 }));
      grass.receiveShadow = true;
      group.add(grass);
    }
    const buildings = new THREE.Group();
    facadeGeos.forEach((geos, k) => {
      if (!geos.length) return;
      const m = new THREE.Mesh(mergeGeometries(geos), facadeMats[k]);
      m.castShadow = true;
      m.receiveShadow = true;
      buildings.add(m);
    });
    const roofs = new THREE.Mesh(mergeGeometries(roofGeos), new THREE.MeshStandardMaterial({ color: 0x55575a, roughness: 0.9 }));
    roofs.castShadow = roofs.receiveShadow = true;
    buildings.add(roofs);
    group.add(buildings);

    // trees (instanced, decorative only)
    const trunkGeo = new THREE.CylinderGeometry(0.12, 0.18, 2.6, 6).translate(0, 1.3 + SIDEWALK_H, 0);
    const leafGeo = new THREE.IcosahedronGeometry(1.6, 1);
    const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshStandardMaterial({ color: 0x4a3524, roughness: 1 }), treePos.length);
    const leaves = new THREE.InstancedMesh(leafGeo, new THREE.MeshStandardMaterial({ color: 0x3f6b2a, roughness: 0.9, flatShading: true }), treePos.length * 3);
    const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3();
    const leafColor = new THREE.Color();
    treePos.forEach(([x, z], k) => {
      const s = rr(0.8, 1.3);
      mtx.compose(p.set(x, 0, z), q.identity(), sc.set(s, s, s));
      trunks.setMatrixAt(k, mtx);
      for (let l = 0; l < 3; l++) {
        const ls = s * rr(0.7, 1.05);
        q.setFromEuler(new THREE.Euler(rnd() * 3, rnd() * 3, 0));
        mtx.compose(p.set(x + rr(-0.8, 0.8), (3.4 + rr(0, 1.4)) * s, z + rr(-0.8, 0.8)), q, sc.set(ls, ls * 0.85, ls));
        leaves.setMatrixAt(k * 3 + l, mtx);
        leaves.setColorAt(k * 3 + l, leafColor.setHSL(0.25 + rr(-0.03, 0.04), 0.45, 0.22 + rr(0, 0.1)));
      }
    });
    trunks.castShadow = leaves.castShadow = true;
    trunks.userData.noCollide = leaves.userData.noCollide = true;
    group.add(trunks, leaves);

    // street lamps (instanced)
    const poleGeo = new THREE.CylinderGeometry(0.07, 0.1, 7, 6).translate(0, 3.5 + SIDEWALK_H, 0);
    const armGeo = new THREE.BoxGeometry(0.08, 0.08, 1.6).translate(0, 7 + SIDEWALK_H, -0.8);
    const headGeo = new THREE.BoxGeometry(0.35, 0.12, 0.6).translate(0, 6.95 + SIDEWALK_H, -1.5);
    const lampGeo = mergeGeometries([poleGeo, armGeo, headGeo]);
    const lamps = new THREE.InstancedMesh(lampGeo, new THREE.MeshStandardMaterial({ color: 0x3b3f44, metalness: 0.7, roughness: 0.45 }), lampPos.length);
    lampPos.forEach(([x, z, r], k) => {
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), r);
      mtx.compose(p.set(x, 0, z), q, sc.set(1, 1, 1));
      lamps.setMatrixAt(k, mtx);
    });
    lamps.castShadow = true;
    lamps.userData.noCollide = true;
    group.add(lamps);

    // city edge: distant hills so the horizon isn't empty
    const hills = new THREE.Mesh(
      new THREE.CylinderGeometry(size * 2.2, size * 2.4, 120, 48, 1, true).translate(0, 30, 0),
      new THREE.MeshStandardMaterial({ color: 0x6d7f6a, roughness: 1, side: THREE.BackSide }),
    );
    hills.userData.noCollide = true;
    group.add(hills);

    buildBVH(group);
    collision.add(ground);
    collision.add(sidewalks);
    collision.add(buildings);

    this.pedestrians = [];
    this.spawnPedestrians(32);
  }

  // Road graph: intersections at (i*BLOCK, j*BLOCK), i,j in [-HALF_N, HALF_N].
  nodePos(i, j) { return new THREE.Vector3(i * BLOCK, 0, j * BLOCK); }
  get minNode() { return -HALF_N; }
  get maxNode() { return HALF_N; }

  spawnPedestrians(n) {
    const inner = BLOCK - ROAD;
    for (let k = 0; k < n; k++) {
      const i = Math.floor(rr(-HALF_N, HALF_N)), j = Math.floor(rr(-HALF_N, HALF_N));
      const human = createHuman();
      this.scene.add(human.root);
      const ped = {
        human, cx: i * BLOCK + BLOCK / 2, cz: j * BLOCK + BLOCK / 2, half: inner / 2 - 2.6,
        s: rnd() * 4, dir: rnd() < 0.5 ? 1 : -1, speed: rr(1.1, 1.6), dodge: 0, down: 0,
        pos: new THREE.Vector3(), yaw: 0, side: 0,
      };
      this.pedestrians.push(ped);
    }
  }

  // perimeter param s in [0,4): walks around the block
  pedPoint(ped, s, out) {
    const h = ped.half;
    s = ((s % 4) + 4) % 4;
    const seg = Math.floor(s), t = s - seg;
    const L = -h + 2 * h * t;
    if (seg === 0) out.set(ped.cx + L, 0, ped.cz - h);
    else if (seg === 1) out.set(ped.cx + h, 0, ped.cz + L);
    else if (seg === 2) out.set(ped.cx - L, 0, ped.cz + h);
    else out.set(ped.cx - h, 0, ped.cz - L);
    return out;
  }

  updatePedestrians(dt, cars, player) {
    const tmp = new THREE.Vector3(), nxt = new THREE.Vector3();
    for (const ped of this.pedestrians) {
      const root = ped.human.root;
      if (ped.down > 0) {
        ped.down -= dt;
        root.rotation.x += (-Math.PI / 2 - root.rotation.x) * Math.min(1, dt * 8);
        root.position.y += (SIDEWALK_H + 0.15 - root.position.y) * Math.min(1, dt * 8);
        if (ped.down <= 0) root.rotation.x = 0;
        continue;
      }
      // threats: fast cars approaching
      let flee = 0;
      for (const c of cars) {
        const dx = ped.pos.x - c.pos.x, dz = ped.pos.z - c.pos.z;
        const d = Math.hypot(dx, dz);
        const sp = c.vel.length();
        if (d < 1.6 + c.spec.length * 0.4 && sp > 4 && Math.abs(c.pos.y - ped.pos.y) < 2) {
          ped.down = 4; // knocked over, gets back up
          c.vel.multiplyScalar(0.85);
          break;
        }
        if (d < 14 && sp > 6 && (c.vel.x * dx + c.vel.z * dz) > 0) flee = Math.max(flee, 1 - d / 14);
      }
      if (ped.down > 0) continue;
      if (player && player.root.visible) {
        const d = Math.hypot(ped.pos.x - player.pos.x, ped.pos.z - player.pos.z);
        if (d < 0.7) {
          const k = (0.7 - d) / (d || 1);
          ped.pos.x += (ped.pos.x - player.pos.x) * k;
          ped.pos.z += (ped.pos.z - player.pos.z) * k;
        }
      }
      ped.side += ((flee > 0 ? -2.2 : 0) - ped.side) * Math.min(1, dt * 4); // step away from the kerb
      const sp = ped.speed * (flee > 0 ? 3.2 : 1);
      ped.s += (ped.dir * sp * dt) / (ped.half * 2);
      this.pedPoint(ped, ped.s, tmp);
      this.pedPoint(ped, ped.s + ped.dir * 0.05, nxt);
      const fx = nxt.x - tmp.x, fz = nxt.z - tmp.z;
      const fl = Math.hypot(fx, fz) || 1;
      // inward normal toward block centre (kerb is outward)
      const inX = -fz / fl * ped.dir, inZ = fx / fl * ped.dir;
      const toC = (ped.cx - tmp.x) * inX + (ped.cz - tmp.z) * inZ;
      const sgn = toC > 0 ? 1 : -1;
      ped.pos.set(tmp.x - inX * ped.side * sgn, SIDEWALK_H, tmp.z - inZ * ped.side * sgn);
      const ty = Math.atan2(fx, fz);
      let dy = ty - ped.yaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      ped.yaw += dy * Math.min(1, dt * 8);
      root.position.copy(ped.pos);
      root.rotation.y = ped.yaw;
      ped.human.animate(dt, sp);
    }
  }

  dispose() {
    this.scene.remove(this.group);
    for (const p of this.pedestrians) this.scene.remove(p.human.root);
  }
}
