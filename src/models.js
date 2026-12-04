import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { registerRider } from './crowd.js';
import { loadGLB } from './worlds/glbAssets.js';

// Collapse a group's direct mesh children into one mesh per material (fewer draw calls).
function mergeByMaterial(group) {
  group.updateMatrix();
  const byMat = new Map();
  for (const c of [...group.children]) {
    if (!c.isMesh) continue;
    c.updateMatrix();
    let g = c.geometry.index ? c.geometry.toNonIndexed() : c.geometry.clone();
    g.applyMatrix4(c.matrix);
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    if (!byMat.has(c.material)) byMat.set(c.material, []);
    byMat.get(c.material).push(g);
    group.remove(c);
  }
  for (const [mat, geos] of byMat) group.add(new THREE.Mesh(mergeGeometries(geos), mat));
}

// ---------- shared materials ----------
const tireMat = new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.92 });
const rimMat = new THREE.MeshStandardMaterial({ color: 0xc8ccd2, metalness: 1, roughness: 0.22 });
const glassMat = new THREE.MeshPhysicalMaterial({ color: 0x0b0f14, metalness: 0.1, roughness: 0.04, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 1.6 });
const trimMat = new THREE.MeshStandardMaterial({ color: 0x0d0d0d, roughness: 0.6 });
const chromeMat = new THREE.MeshStandardMaterial({ color: 0xdddddd, metalness: 1, roughness: 0.15 });
const plateMat = new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.5 });

export const CAR_TYPES = {
  sedan: { length: 4.6, width: 1.84, scaleY: 1.0, maxSpeed: 58, accel: 6.2, grip: 11, name: 'Sedan' },
  suv: { length: 4.8, width: 1.95, scaleY: 1.2, maxSpeed: 50, accel: 5.6, grip: 10, name: 'SUV' },
  sport: { length: 4.5, width: 1.9, scaleY: 0.86, maxSpeed: 75, accel: 8.0, grip: 13, name: 'Coupe' },
  taxi: { length: 4.6, width: 1.84, scaleY: 1.0, maxSpeed: 55, accel: 6.0, grip: 11, name: 'Taxi' },
  scooter: { length: 1.85, width: 0.75, scaleY: 1, maxSpeed: 22, accel: 4.2, grip: 14, name: 'Xe máy', bike: true },
};

export const PAINTS = [0xb0151e, 0x1d3f8f, 0xe8e8e8, 0x1a1a1a, 0x8a8f96, 0x0f5c3a, 0xd9a400, 0x5b2c83, 0x2a6fb0, 0x6b4226];

function sidePanel(shapeFn, width, bevel) {
  const shape = new THREE.Shape();
  shapeFn(shape);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: width - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 4, curveSegments: 14,
  });
  geo.translate(0, 0, -(width - bevel * 2) / 2);
  geo.rotateY(-Math.PI / 2); // shape x (length) -> world +z (front)
  geo.computeVertexNormals();
  return geo;
}

// Car is modelled facing +Z, origin on the ground at its centre.
export function createCarModel(type = 'sedan', color = 0xb0151e) {
  if (type === 'scooter') return createScooterModel(color);
  const spec = CAR_TYPES[type];
  const root = new THREE.Group();
  const body = new THREE.Group(); // leans with suspension
  root.add(body);
  const shell = new THREE.Group(); // scaled per type
  body.add(shell);

  const paint = new THREE.MeshPhysicalMaterial({
    color: type === 'taxi' ? 0xf5c400 : color, metalness: 0.55, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.06,
  });

  const W = 1.8;
  const lower = sidePanel((s) => {
    s.moveTo(-2.22, 0.3);
    s.lineTo(-1.86, 0.3);
    s.absarc(-1.42, 0.34, 0.44, Math.PI, 0, true);
    s.lineTo(0.98, 0.3);
    s.absarc(1.42, 0.34, 0.44, Math.PI, 0, true);
    s.lineTo(2.2, 0.3);
    s.quadraticCurveTo(2.36, 0.34, 2.34, 0.6);
    s.quadraticCurveTo(2.3, 0.8, 1.9, 0.86);
    s.lineTo(0.9, 0.97);
    s.lineTo(-1.4, 1.0);
    s.lineTo(-2.12, 0.95);
    s.quadraticCurveTo(-2.3, 0.9, -2.28, 0.6);
    s.lineTo(-2.22, 0.3);
  }, W, 0.06);
  const lowerMesh = new THREE.Mesh(lower, paint);
  shell.add(lowerMesh);

  const cabin = sidePanel((s) => {
    s.moveTo(0.98, 0.95);
    s.quadraticCurveTo(0.45, 1.25, 0.1, 1.4);
    s.lineTo(-0.95, 1.42);
    s.quadraticCurveTo(-1.35, 1.3, -1.6, 0.98);
    s.lineTo(0.98, 0.95);
  }, 1.56, 0.05);
  shell.add(new THREE.Mesh(cabin, glassMat));

  // roof panel + pillars
  const roof = sidePanel((s) => {
    s.moveTo(0.12, 1.395);
    s.lineTo(-0.95, 1.415);
    s.lineTo(-0.96, 1.46);
    s.lineTo(0.1, 1.445);
    s.lineTo(0.12, 1.395);
  }, 1.54, 0.03);
  shell.add(new THREE.Mesh(roof, paint));
  for (const sx of [-1, 1]) {
    const bpillar = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.42, 0.12), paint);
    bpillar.position.set(sx * 0.78, 1.2, -0.38);
    shell.add(bpillar);
    const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.11, 0.1), paint);
    mirror.position.set(sx * 1.0, 1.0, 0.72);
    shell.add(mirror);
  }

  // trim: bumpers, side skirts, grille, plates
  const grille = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.18, 0.05), trimMat);
  grille.position.set(0, 0.55, 2.33);
  shell.add(grille);
  const bumperF = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.1, 0.12), trimMat);
  bumperF.position.set(0, 0.36, 2.28);
  shell.add(bumperF);
  const bumperR = bumperF.clone();
  bumperR.position.z = -2.24;
  shell.add(bumperR);
  for (const z of [2.36, -2.3]) {
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.12, 0.02), plateMat);
    plate.position.set(0, z > 0 ? 0.42 : 0.5, z);
    shell.add(plate);
  }
  const handleGeo = new THREE.BoxGeometry(0.02, 0.03, 0.16);
  for (const sx of [-1, 1]) for (const z of [0.3, -0.75]) {
    const h = new THREE.Mesh(handleGeo, chromeMat);
    h.position.set(sx * 0.915, 0.88, z);
    shell.add(h);
  }

  // lights
  const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff3d6, emissiveIntensity: 0.6 });
  const tailMat = new THREE.MeshStandardMaterial({ color: 0x550000, emissive: 0xff1010, emissiveIntensity: 0.5 });
  const headGeo = new THREE.BoxGeometry(0.42, 0.1, 0.06);
  const tailGeo = new THREE.BoxGeometry(0.44, 0.1, 0.06);
  for (const sx of [-1, 1]) {
    const hl = new THREE.Mesh(headGeo, headMat);
    hl.position.set(sx * 0.62, 0.74, 2.27);
    hl.rotation.y = sx * -0.25;
    shell.add(hl);
    const tl = new THREE.Mesh(tailGeo, tailMat);
    tl.position.set(sx * 0.64, 0.82, -2.27);
    shell.add(tl);
  }

  if (type === 'taxi') {
    const sign = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.16, 0.22), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffe9a8, emissiveIntensity: 0.4 }));
    sign.position.set(0, 1.53, -0.42);
    shell.add(sign);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(1.83, 0.06, 2.6), new THREE.MeshStandardMaterial({ color: 0x111111 }));
    stripe.position.set(0, 0.7, 0);
    shell.add(stripe);
  }
  if (type === 'sport') {
    const spoiler = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.04, 0.3), trimMat);
    spoiler.position.set(0, 1.12, -2.05);
    shell.add(spoiler);
  }
  if (type === 'suv') {
    const rack = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.04, 1.1), trimMat);
    rack.position.set(0, 1.5, -0.45);
    shell.add(rack);
  }

  shell.scale.set(spec.width / 1.84, spec.scaleY, spec.length / 4.6);
  mergeByMaterial(shell);
  shell.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });

  // wheels (not scaled vertically, so they stay round)
  const wheels = [];
  const tireGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 28);
  tireGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.25, 10);
  rimGeo.rotateZ(Math.PI / 2);
  const spokeGeo = new THREE.BoxGeometry(0.26, 0.04, 0.4);
  const zs = spec.length / 4.6 * 1.42;
  const xs = spec.width / 1.84 * 0.8;
  for (const [x, z, front] of [[xs, zs, true], [-xs, zs, true], [xs, -zs, false], [-xs, -zs, false]]) {
    const pivot = new THREE.Group();
    pivot.position.set(x, 0.34, z);
    const spin = new THREE.Group();
    const tire = new THREE.Mesh(tireGeo, tireMat);
    const rim = new THREE.Mesh(rimGeo, rimMat);
    spin.add(tire, rim);
    for (let i = 0; i < 3; i++) {
      const sp = new THREE.Mesh(spokeGeo, rimMat);
      sp.rotation.x = (i / 3) * Math.PI;
      spin.add(sp);
    }
    mergeByMaterial(spin);
    spin.traverse((m) => { if (m.isMesh) m.castShadow = true; });
    pivot.add(spin);
    root.add(pivot);
    wheels.push({ pivot, spin, front });
  }

  // headlight beams are created on demand (see Vehicle.setLights): every light in the scene
  // costs every lit pixel, so parked/AI cars never carry them.
  const beams = [];

  // swap in the low-poly car models (fictional makes by Daniel Zhabotinsky, CC BY 4.0: Kiri '86, Shvan '92,
  // Hazer Turbo '81; trim baked to one texture in Blender). The body panels keep this car's own paint.
  loadGLB(`car-${CAR_FILES[type] || 'sedan'}.glb`).then((gltf) => {
    if (!gltf) return;
    const find = (test) => { let f = null; gltf.scene.traverse((o) => { if (!f && o.isMesh && test(o.name)) f = o; }); return f; };
    const trim = find((n) => n.endsWith('_trim')), panels = find((n) => n.endsWith('_paint')), glass = find((n) => n.endsWith('_glass'));
    if (!trim || !panels) return;
    shell.visible = false;
    const t = trim.clone(); t.castShadow = true; t.receiveShadow = true;
    const pn = panels.clone(); pn.material = paint; pn.castShadow = true; pn.receiveShadow = true;
    body.add(t, pn);
    if (glass) { const gl = glass.clone(); gl.material = carGlassMat; body.add(gl); }
    if (type === 'taxi') {
      const sign = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.16, 0.22), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffe9a8, emissiveIntensity: 0.4 }));
      sign.position.set(0, 1.47, -0.25);
      body.add(sign);
    }
    for (const wl of wheels) {
      const key = `wheel${wl.front ? 'F' : 'R'}${wl.pivot.position.x > 0 ? 'L' : 'R'}`;
      const src = find((n) => n.startsWith(key));
      if (!src) continue;
      const w = src.clone();
      w.position.set(0, 0, 0);
      w.castShadow = true;
      wl.spin.clear();
      wl.spin.add(w);
      wl.pivot.position.copy(src.position);
    }
  });

  return { root, body, wheels, headMat, tailMat, beams, paint, spec };
}
const CAR_FILES = { sedan: 'sedan', taxi: 'sedan', suv: 'suv', sport: 'sport' };
const carGlassMat = new THREE.MeshPhysicalMaterial({ color: 0x1c2530, metalness: 0.1, roughness: 0.05, transparent: true, opacity: 0.6, clearcoat: 1 });

// ---------- humans ----------
const SKINS = [0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0xffdbac];
const SHIRTS = [0x2b5fab, 0xd9d9d9, 0x222222, 0xa12b2b, 0x3c7d3a, 0xe0a100, 0x6a3d9a, 0xf07ca0];
const PANTS = [0x1f2a44, 0x333333, 0x6b5a45, 0x111111, 0x4b5f7a];
const pick = (a) => a[Math.floor(Math.random() * a.length)];

export function createHuman(opts = {}) {
  const skin = new THREE.MeshStandardMaterial({ color: opts.skin ?? pick(SKINS), roughness: 0.75 });
  const shirt = new THREE.MeshStandardMaterial({ color: opts.shirt ?? pick(SHIRTS), roughness: 0.85 });
  const pants = new THREE.MeshStandardMaterial({ color: opts.pants ?? pick(PANTS), roughness: 0.9 });
  const shoe = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.6 });
  const hair = new THREE.MeshStandardMaterial({ color: opts.hair ?? pick([0x1a1006, 0x3b2412, 0x0a0a0a, 0x6b4a2b]), roughness: 0.9 });

  const root = new THREE.Group();
  const hips = new THREE.Group();
  hips.position.y = 0.95;
  root.add(hips);

  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.19, 0.42, 6, 14), shirt);
  torso.position.y = 0.33;
  torso.scale.set(1.1, 1, 0.72);
  hips.add(torso);
  const pelvis = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.08, 4, 12), pants);
  pelvis.scale.set(1.1, 1, 0.75);
  hips.add(pelvis);
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.1, 8), skin);
  neck.position.y = 0.66;
  hips.add(neck);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.115, 20, 16), skin);
  head.position.y = 0.8;
  head.scale.set(0.92, 1.08, 1);
  hips.add(head);
  const hairM = new THREE.Mesh(new THREE.SphereGeometry(0.12, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), hair);
  hairM.position.y = 0.815;
  hairM.position.z = -0.01;
  hips.add(hairM);

  function limb(upperMat, lowerMat, len, rad, endMat) {
    const top = new THREE.Group();
    const upper = new THREE.Mesh(new THREE.CapsuleGeometry(rad, len, 4, 10), upperMat);
    upper.position.y = -len / 2 - rad * 0.5;
    top.add(upper);
    const knee = new THREE.Group();
    knee.position.y = -len - rad;
    top.add(knee);
    const lower = new THREE.Mesh(new THREE.CapsuleGeometry(rad * 0.85, len, 4, 10), lowerMat);
    lower.position.y = -len / 2 - rad * 0.4;
    knee.add(lower);
    const end = new THREE.Mesh(new THREE.BoxGeometry(rad * 2.1, rad * 1.4, rad * 3.6), endMat);
    end.position.set(0, -len - rad * 0.9, endMat === shoe ? rad * 0.9 : 0);
    if (endMat !== shoe) end.scale.set(0.8, 1.2, 0.6);
    knee.add(end);
    return { top, knee };
  }
  const legL = limb(pants, pants, 0.36, 0.075, shoe);
  const legR = limb(pants, pants, 0.36, 0.075, shoe);
  legL.top.position.set(0.1, -0.05, 0);
  legR.top.position.set(-0.1, -0.05, 0);
  hips.add(legL.top, legR.top);
  const armL = limb(shirt, skin, 0.25, 0.055, skin);
  const armR = limb(shirt, skin, 0.25, 0.055, skin);
  armL.top.position.set(0.27, 0.55, 0);
  armR.top.position.set(-0.27, 0.55, 0);
  hips.add(armL.top, armR.top);

  root.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });

  let phase = 0;
  function animate(dt, speed, airborne = false) {
    const moving = speed > 0.2;
    const runAmt = THREE.MathUtils.clamp((speed - 2) / 4, 0, 1);
    phase += dt * (moving ? 2.2 + speed * 1.25 : 0);
    const amp = moving ? 0.45 + runAmt * 0.45 : 0;
    const s = Math.sin(phase);
    const target = (o, v, k = 12) => o + (v - o) * Math.min(1, dt * k);
    if (airborne) {
      legL.top.rotation.x = target(legL.top.rotation.x, -0.6);
      legR.top.rotation.x = target(legR.top.rotation.x, 0.3);
      legL.knee.rotation.x = target(legL.knee.rotation.x, 0.9);
      legR.knee.rotation.x = target(legR.knee.rotation.x, 0.4);
      armL.top.rotation.z = target(armL.top.rotation.z, 0.9);
      armR.top.rotation.z = target(armR.top.rotation.z, -0.9);
      return;
    }
    legL.top.rotation.x = target(legL.top.rotation.x, s * amp);
    legR.top.rotation.x = target(legR.top.rotation.x, -s * amp);
    legL.knee.rotation.x = target(legL.knee.rotation.x, Math.max(0, -Math.cos(phase)) * amp * 1.4);
    legR.knee.rotation.x = target(legR.knee.rotation.x, Math.max(0, Math.cos(phase)) * amp * 1.4);
    armL.top.rotation.x = target(armL.top.rotation.x, -s * amp * 0.9);
    armR.top.rotation.x = target(armR.top.rotation.x, s * amp * 0.9);
    armL.knee.rotation.x = target(armL.knee.rotation.x, -0.2 - runAmt * 1.1);
    armR.knee.rotation.x = target(armR.knee.rotation.x, -0.2 - runAmt * 1.1);
    armL.top.rotation.z = target(armL.top.rotation.z, 0.08);
    armR.top.rotation.z = target(armR.top.rotation.z, -0.08);
    hips.position.y = 0.95 + (moving ? Math.abs(Math.cos(phase)) * 0.04 * (1 + runAmt) : Math.sin(performance.now() / 900) * 0.005);
    hips.rotation.x = target(hips.rotation.x, runAmt * 0.18);
  }

  // riding pose: thighs forward, knees bent, hands on the handlebar
  function setSeated() {
    legL.top.rotation.x = legR.top.rotation.x = -1.35;
    legL.knee.rotation.x = legR.knee.rotation.x = 1.45;
    legL.top.rotation.z = 0.12; legR.top.rotation.z = -0.12;
    armL.top.rotation.x = armR.top.rotation.x = -1.0;
    armL.knee.rotation.x = armR.knee.rotation.x = -0.5;
    hips.rotation.x = 0.08;
    hips.position.y = 0.88;
  }

  return { root, animate, setSeated };
}

// ---------- soft contact shadow ----------
let shadowTex = null;
function getShadowTex() {
  if (shadowTex) return shadowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 8, 64, 64, 64);
  grd.addColorStop(0, 'rgba(0,0,0,0.85)');
  grd.addColorStop(0.55, 'rgba(0,0,0,0.45)');
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  shadowTex = new THREE.CanvasTexture(c);
  return shadowTex;
}

export function createBlobShadow(w, l, opacity = 0.75) {
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(w, l),
    new THREE.MeshBasicMaterial({ map: getShadowTex(), transparent: true, depthWrite: false, opacity, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, toneMapped: false }),
  );
  m.geometry.rotateX(-Math.PI / 2);
  m.renderOrder = 2;
  m.userData.noCollide = true;
  return m;
}

// ---------- scooter (xe tay ga) with rider ----------
export function createScooterModel(color = 0xb0151e) {
  const spec = CAR_TYPES.scooter;
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const paint = new THREE.MeshPhysicalMaterial({ color, metalness: 0.4, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.1 });
  const shell = new THREE.Group();
  body.add(shell);
  // floorboard + rear body
  const floor = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.12, 0.7), trimMat);
  floor.position.set(0, 0.36, 0.05);
  const rear = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.55, 4, 10).rotateX(Math.PI / 2), paint);
  rear.scale.set(1.05, 1.1, 1);
  rear.position.set(0, 0.62, -0.42);
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.08, 0.62), new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.7 }));
  seat.position.set(0, 0.85, -0.38);
  const front = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.75, 0.16), paint);
  front.position.set(0, 0.68, 0.46);
  front.rotation.x = -0.25;
  const fender = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 0.42), paint);
  fender.position.set(0, 0.47, 0.72);
  const bar = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.05, 0.05), chromeMat);
  bar.position.set(0, 1.08, 0.5);
  const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff3d6, emissiveIntensity: 0.6 });
  const tailMat = new THREE.MeshStandardMaterial({ color: 0x550000, emissive: 0xff1010, emissiveIntensity: 0.5 });
  const hl = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.08, 0.04), headMat);
  hl.position.set(0, 1.0, 0.58);
  const tl = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.05, 0.04), tailMat);
  tl.position.set(0, 0.72, -0.92);
  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.12, 0.02), plateMat);
  plate.position.set(0, 0.55, -0.88);
  shell.add(floor, rear, seat, front, fender, bar, hl, tl, plate);
  mergeByMaterial(shell);
  shell.traverse((m) => { if (m.isMesh) m.castShadow = true; });

  // rider, seated (helmet on)
  const rider = createHuman();
  rider.root.position.set(0, -0.05, -0.32);
  rider.setSeated?.();
  body.add(rider.root);
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.14, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.6), new THREE.MeshStandardMaterial({ color: [0xf5f5f5, 0x1e5aa8, 0xd32f2f, 0x222222, 0xf2c200][Math.floor(Math.random() * 5)], roughness: 0.4 }));
  helmet.position.set(0, 1.67, -0.3);
  body.add(helmet);
  registerRider(body, rider, helmet);   // swapped for a scanned person once they load

  const wheels = [];
  const tireGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.1, 20).rotateZ(Math.PI / 2);
  for (const [z, front] of [[0.68, true], [-0.62, false]]) {
    const pivot = new THREE.Group();
    pivot.position.set(0, 0.24, z);
    const spin = new THREE.Group();
    spin.add(new THREE.Mesh(tireGeo, tireMat));
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.11, 10).rotateZ(Math.PI / 2), rimMat);
    spin.add(rim);
    mergeByMaterial(spin);
    pivot.add(spin);
    root.add(pivot);
    wheels.push({ pivot, spin, front });
  }
  // swap in the scanned-looking scooter ("Honda Spacy" by RusikBBK, CC BY 4.0; decimated and baked to one
  // texture in Blender) once it has loaded; wheels go onto the same pivots so they still spin and steer
  loadGLB('scooter.glb').then((gltf) => {
    if (!gltf) return;
    const bodyMesh = gltf.scene.getObjectByName('spacy');
    if (!bodyMesh) return;
    const m = bodyMesh.clone();
    m.material = paintedScooterMaterial(bodyMesh.material, color);
    m.castShadow = true;
    shell.visible = false;
    body.add(m);
    for (const wl of wheels) {
      const src = gltf.scene.getObjectByName(wl.front ? 'wheelF' : 'wheelR');
      if (!src) continue;
      const w = src.clone();
      w.position.set(0, 0, 0);
      w.castShadow = true;
      wl.spin.clear();
      wl.spin.add(w);
      wl.pivot.position.set(src.position.x, src.position.y, src.position.z);
    }
  });
  return { root, body, wheels, headMat, tailMat, beams: [], paint, spec, rider };
}

// The scooter's baked texture is red; repaint its red panels in the bike's colour (one texture per colour).
const scooterMats = new Map();
function paintedScooterMaterial(base, color) {
  if (scooterMats.has(color)) return scooterMats.get(color);
  const mat = base.clone();
  const img = base.map?.image;
  if (img && img.width) {
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const x = c.getContext('2d');
    x.drawImage(img, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height), px = d.data;
    const tint = new THREE.Color(color);
    const tl = Math.max(0.05, (tint.r + tint.g + tint.b) / 3);
    for (let i = 0; i < px.length; i += 4) {
      const r = px[i], g = px[i + 1], b = px[i + 2];
      if (r < 40 || r < g * 1.7 || r < b * 1.7) continue;   // not the red paint
      const l = r / 255 / 0.55;   // brightness relative to the paint's own mid red
      px[i] = Math.min(255, tint.r / tl * l * 0.45 * 255);
      px[i + 1] = Math.min(255, tint.g / tl * l * 0.45 * 255);
      px[i + 2] = Math.min(255, tint.b / tl * l * 0.45 * 255);
    }
    x.putImageData(d, 0, 0);
    const tex = new THREE.CanvasTexture(c);
    tex.flipY = base.map.flipY; tex.colorSpace = base.map.colorSpace; tex.anisotropy = 4;
    mat.map = tex;
  }
  mat.metalness = 0.2; mat.roughness = 0.45;
  scooterMats.set(color, mat);
  return mat;
}
