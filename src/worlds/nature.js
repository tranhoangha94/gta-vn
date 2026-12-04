import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Water } from 'three/addons/objects/Water.js';
import { loadGLB } from './glbAssets.js';

// Realistic vegetation and water for the hand-built Hồ Gươm scene, drawn from reference
// photos of the lake: jade-green opaque water that mirrors the shore, big old shade trees
// (sấu, lộc vừng, si) with dense leafy crowns, weeping willows trailing towards the water.

let s = 1;
const rnd = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
const gauss = () => (rnd() + rnd() + rnd() - 1.5) / 1.5;

// shared wind clock for the vertex sway
export const windUniform = { value: 0 };

// ---------- textures ----------
function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}
function tex(c, srgb = true) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// a clump of broad leaves with twigs, transparent background
function broadLeafTexture() {
  const [c, g] = canvas(512, 512);
  g.lineCap = 'round';
  // twigs
  for (let i = 0; i < 26; i++) {
    const a = rnd() * Math.PI * 2, r = 60 + rnd() * 170;
    g.strokeStyle = `rgba(${60 + rnd() * 20},${48 + rnd() * 15},${35},0.9)`;
    g.lineWidth = 2 + rnd() * 2;
    g.beginPath(); g.moveTo(256, 256); g.lineTo(256 + Math.cos(a) * r, 256 + Math.sin(a) * r); g.stroke();
  }
  const clumps = 34;
  for (let k = 0; k < clumps; k++) {
    const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * 200;
    const cx = 256 + Math.cos(a) * r, cy = 256 + Math.sin(a) * r;
    const n = 22 + Math.floor(rnd() * 16);
    for (let i = 0; i < n; i++) {
      const x = cx + gauss() * 26, y = cy + gauss() * 26;
      if (Math.hypot(x - 256, y - 256) > 248) continue;
      const rot = rnd() * Math.PI * 2, L = 9 + rnd() * 8, W = 4 + rnd() * 3;
      // darker towards the bottom of the clump: self-shadowing
      const shade = 0.6 + 0.4 * (1 - (y - cy + 30) / 60);
      const h = 78 + rnd() * 34, sat = 38 + rnd() * 22, li = (17 + rnd() * 20) * shade + 6;
      g.save(); g.translate(x, y); g.rotate(rot);
      g.fillStyle = `hsl(${h},${sat}%,${li}%)`;
      g.beginPath(); g.ellipse(0, 0, L, W, 0, 0, Math.PI * 2); g.fill();
      g.strokeStyle = `hsla(${h},${sat}%,${li + 14}%,0.55)`; g.lineWidth = 1;
      g.beginPath(); g.moveTo(-L * 0.8, 0); g.lineTo(L * 0.8, 0); g.stroke();
      g.restore();
    }
  }
  return tex(c);
}

// hanging willow strands: thin stems with narrow leaves, tapering at the bottom
function willowTexture() {
  const [c, g] = canvas(256, 512);
  for (let i = 0; i < 22; i++) {
    let x = 12 + rnd() * 232;
    const len = 300 + rnd() * 200;
    const sway = (rnd() - 0.5) * 30;
    for (let y = 0; y < len; y += 4) {
      const t = y / len;
      const px = x + Math.sin(t * 3 + i) * 4 + sway * t * t;
      g.strokeStyle = 'rgba(70,80,40,0.8)'; g.lineWidth = 1;
      g.beginPath(); g.moveTo(px, y); g.lineTo(px, y + 4); g.stroke();
      if (rnd() < 0.9 * (1 - t * 0.5)) {
        const side = rnd() < 0.5 ? -1 : 1, L = 7 + rnd() * 6;
        const h = 72 + rnd() * 18, li = 30 + rnd() * 18;
        g.strokeStyle = `hsl(${h},${45 + rnd() * 20}%,${li}%)`; g.lineWidth = 2.4;
        g.beginPath(); g.moveTo(px, y); g.lineTo(px + side * L * 0.45, y + L); g.stroke();
      }
    }
  }
  return tex(c);
}

function barkTexture() {
  const [c, g] = canvas(128, 256);
  g.fillStyle = '#5e4c3c'; g.fillRect(0, 0, 128, 256);
  for (let i = 0; i < 160; i++) {
    const x = rnd() * 128, w = 1 + rnd() * 3, v = rnd();
    g.fillStyle = v < 0.5 ? `rgba(30,25,20,${0.25 + rnd() * 0.3})` : `rgba(150,140,125,${0.12 + rnd() * 0.2})`;
    g.fillRect(x, 0, w, 256);
  }
  for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(80,95,50,${0.1 + rnd() * 0.15})`; g.fillRect(rnd() * 128, 150 + rnd() * 106, 6 + rnd() * 14, 10 + rnd() * 40); }
  const t = tex(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// tileable ripple normal map (integer wave numbers => seamless). The waves run mostly across one
// axis, like wind ripples on a sheltered lake, so at a distance they read as fine regular bands.
export function rippleNormalTexture() {
  const N = 256;
  const waves = [];
  for (let i = 0; i < 34; i++) {
    const f = 4 + Math.floor(rnd() * 30);
    const a = (rnd() < 0.7 ? (rnd() - 0.5) * 0.9 : rnd() * Math.PI * 2);
    waves.push({ kx: Math.round(Math.cos(a) * f), ky: Math.round(Math.sin(a) * f), amp: 1 / (1 + f * 0.45), ph: rnd() * 6.28 });
  }
  const data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let dx = 0, dy = 0;
    for (const w of waves) {
      const ph = 2 * Math.PI * (w.kx * x + w.ky * y) / N + w.ph;
      const d = Math.cos(ph) * w.amp * 2 * Math.PI / N;
      dx += d * w.kx; dy += d * w.ky;
    }
    const n = new THREE.Vector3(-dx * 2.2, -dy * 2.2, 1).normalize();
    const i = (y * N + x) * 4;
    data[i] = (n.x * 0.5 + 0.5) * 255; data[i + 1] = (n.y * 0.5 + 0.5) * 255; data[i + 2] = (n.z * 0.5 + 0.5) * 255; data[i + 3] = 255;
  }
  const t = new THREE.DataTexture(data, N, N);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

// ---------- foliage material: soft "volume" lighting on leaf cards + wind ----------
function foliageMaterial(map, sway, tint) {
  const m = new THREE.MeshStandardMaterial({
    map, alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.78, metalness: 0,
    color: tint, emissive: new THREE.Color(0x0e1608), emissiveIntensity: 1,
  });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uWind = windUniform;
    sh.vertexShader = 'uniform float uWind;\n' + sh.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      {
        vec3 ip = vec3(0.0);
        #ifdef USE_INSTANCING
          ip = instanceMatrix[3].xyz;
        #endif
        float h = max(position.y - 3.0, 0.0);
        float ph = uWind * 1.3 + ip.x * 0.11 + ip.z * 0.07;
        transformed.x += sin(ph + position.z * 0.4) * ${sway.toFixed(3)} * h;
        transformed.z += cos(ph * 0.8 + position.x * 0.4) * ${sway.toFixed(3)} * h * 0.7;
      }`);
    // leaf cards keep their outward "crown" normal on both faces
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>',
      THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', ''));
  };
  return m;
}

// ---------- tree templates ----------
function quad(w, h, center, normalFrom, rot, uvRect = [0, 0, 1, 1], hangTop = false) {
  const g = new THREE.PlaneGeometry(w, h);
  if (hangTop) g.translate(0, -h / 2, 0);
  g.applyQuaternion(rot);
  g.translate(center.x, center.y, center.z);
  const p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.set(p.getX(i), p.getY(i), p.getZ(i)).sub(normalFrom).normalize();
    v.y = v.y * 0.7 + 0.35;
    v.normalize();
    n.setXYZ(i, v.x, v.y, v.z);
    uv.setXY(i, uvRect[0] + uv.getX(i) * (uvRect[2] - uvRect[0]), uvRect[1] + uv.getY(i) * (uvRect[3] - uvRect[1]));
  }
  return g.index ? g.toNonIndexed() : g;
}

function limb(a, b, r0, r1) {
  const d = new THREE.Vector3().subVectors(b, a);
  const L = d.length();
  const g = new THREE.CylinderGeometry(r1, r0, L, 6, 2, true);
  // gnarl the bark a little
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const k = 1 + (rnd() - 0.5) * 0.18;
    p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k);
  }
  g.translate(0, L / 2, 0);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
  g.translate(a.x, a.y, a.z);
  g.computeVertexNormals();
  return g.toNonIndexed();
}

function clusterQuads(out, center, radius, count, size, crownCenter) {
  const q = new THREE.Quaternion(), e = new THREE.Euler();
  for (let i = 0; i < count; i++) {
    const u = Math.pow(rnd(), 0.4);
    const th = rnd() * Math.PI * 2, ph = Math.acos(2 * rnd() - 1);
    const p = new THREE.Vector3(Math.sin(ph) * Math.cos(th), Math.cos(ph) * 0.72, Math.sin(ph) * Math.sin(th)).multiplyScalar(radius * u).add(center);
    q.setFromEuler(e.set(rnd() * Math.PI, rnd() * Math.PI, rnd() * Math.PI));
    const sz = size * (0.75 + rnd() * 0.5);
    out.push(quad(sz, sz, p, crownCenter, q));
  }
}

// big broadleaf shade tree; lean > 0 tilts the trunk towards +Z (over the water)
function broadleafTemplate(seed, { height, spread, lean = 0, limbs = 4, trunkR = 0.5, roots = 0 }) {
  s = seed;
  const bark = [], leaves = [];
  const lean3 = new THREE.Vector3(0, 1, 0).applyAxisAngle(new THREE.Vector3(1, 0, 0), lean);
  const trunkTop = lean3.clone().multiplyScalar(height * 0.42);
  bark.push(limb(new THREE.Vector3(0, -2, 0), new THREE.Vector3(0, 0.3, 0), trunkR * 1.25, trunkR));
  bark.push(limb(new THREE.Vector3(0, 0.3, 0), trunkTop, trunkR, trunkR * 0.7));
  // flared buttress roots of an old tree
  if (trunkR > 0.8) for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + rnd() * 0.5;
    bark.push(limb(new THREE.Vector3(Math.cos(a) * trunkR * 2.4, -0.3, Math.sin(a) * trunkR * 2.4), new THREE.Vector3(Math.cos(a) * trunkR * 0.3, 2.2 + rnd(), Math.sin(a) * trunkR * 0.3), 0.35 * trunkR, 0.25 * trunkR));
  }
  const crownCenter = new THREE.Vector3(trunkTop.x, height * 0.7, trunkTop.z + Math.sin(lean) * height * 0.25);
  for (let i = 0; i < limbs; i++) {
    const a = (i / limbs) * Math.PI * 2 + rnd() * 0.8;
    const out = spread * (0.45 + rnd() * 0.25);
    const end = new THREE.Vector3(crownCenter.x + Math.cos(a) * out, height * (0.62 + rnd() * 0.2), crownCenter.z + Math.sin(a) * out);
    const mid = trunkTop.clone().lerp(end, 0.5); mid.y += 0.6;
    bark.push(limb(trunkTop, mid, trunkR * 0.6, trunkR * 0.4), limb(mid, end, trunkR * 0.4, 0.09));
    // banyan aerial roots hanging from the big limbs down to the ground
    for (let k = 0; k < roots; k++) {
      const t = 0.3 + rnd() * 0.5;
      const top = trunkTop.clone().lerp(mid, t * 2 > 1 ? 1 : t * 2);
      const x = top.x + (rnd() - 0.5) * 0.6, z = top.z + (rnd() - 0.5) * 0.6;
      bark.push(limb(new THREE.Vector3(x, -0.5, z), new THREE.Vector3(x, top.y, z), 0.06 + rnd() * 0.12, 0.04));
    }
    clusterQuads(leaves, end, spread * 0.38, Math.round(26 * Math.max(1, spread / 9)), 2.6 * Math.max(1, spread / 11), crownCenter);
  }
  clusterQuads(leaves, crownCenter.clone().setY(height * 0.82), spread * 0.42, Math.round(30 * Math.max(1, spread / 9)), 2.8 * Math.max(1, spread / 11), crownCenter);
  clusterQuads(leaves, crownCenter.clone().setY(height * 0.6), spread * 0.5, 18, 2.4, crownCenter);
  return { bark: mergeGeometries(bark), leaves: mergeGeometries(leaves) };
}

function willowTemplate(seed) {
  s = seed;
  const bark = [], leaves = [], strands = [];
  const lean = 0.32;
  const top = new THREE.Vector3(0, 4.2, 4.2 * Math.tan(lean));
  bark.push(limb(new THREE.Vector3(0, -2, 0), new THREE.Vector3(0, 0.2, 0.05), 0.42, 0.38));
  bark.push(limb(new THREE.Vector3(0, 0.2, 0.05), top, 0.38, 0.24));
  const cc = new THREE.Vector3(top.x, 6.2, top.z + 0.8);
  for (let i = 0; i < 4; i++) {
    const a = rnd() * Math.PI * 2;
    const end = new THREE.Vector3(cc.x + Math.cos(a) * 2.2, 6.6 + rnd(), cc.z + Math.sin(a) * 2.2);
    bark.push(limb(top, end, 0.2, 0.07));
  }
  clusterQuads(leaves, cc.clone().setY(6.8), 2.4, 22, 2.2, cc);
  // curtain of hanging strands around the crown, longest on the water side (+Z)
  const q = new THREE.Quaternion();
  for (let i = 0; i < 46; i++) {
    const a = rnd() * Math.PI * 2, r = 1.2 + rnd() * 2.6;
    const p = new THREE.Vector3(cc.x + Math.cos(a) * r, 6.4 + rnd() * 1.4, cc.z + Math.sin(a) * r);
    const len = 3.6 + rnd() * 2.4 + Math.max(0, Math.sin(a)) * 1.2;
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * Math.PI);
    strands.push(quad(1.1 + rnd() * 0.6, len, p, cc, q, [0, 0, 1, 1], true));
  }
  return { bark: mergeGeometries(bark), leaves: mergeGeometries(leaves), strands: mergeGeometries(strands) };
}

// trees: [{x, z, kind: 'shade'|'shore'}]; willows: [{x, z, lean}]
export function buildRealTrees(trees, willows, seed = 11) {
  s = seed;
  const group = new THREE.Group();
  const barkMat = new THREE.MeshStandardMaterial({ map: barkTexture(), roughness: 0.95 });
  const leafTex = broadLeafTexture();
  const leafMat = foliageMaterial(leafTex, 0.012, new THREE.Color(0xffffff));
  const willowMat = foliageMaterial(willowTexture(), 0.03, new THREE.Color(0xe8f0c8));
  const willowCrownMat = foliageMaterial(leafTex, 0.02, new THREE.Color(0xd8f0a0));

  const templates = [
    broadleafTemplate(101, { height: 14, spread: 9 }),
    broadleafTemplate(202, { height: 17, spread: 10.5, limbs: 5 }),
    broadleafTemplate(303, { height: 11, spread: 7.5, limbs: 3 }),
    broadleafTemplate(404, { height: 12, spread: 8.5, lean: 0.45 }), // lộc vừng leaning over the water
    broadleafTemplate(505, { height: 28, spread: 17, limbs: 6, trunkR: 1.15, roots: 1 }), // century-old si / đa
    broadleafTemplate(606, { height: 24, spread: 14, limbs: 5, trunkR: 0.95 }), // tall old sấu / xà cừ
  ];
  const buckets = templates.map(() => []);
  for (const t of trees) {
    s = (Math.floor(Math.abs(t.x * 73.1 + t.z * 19.7)) % 100000) + 1;
    const k = t.old ? 4 + Math.floor(rnd() * 2) : t.lean !== undefined && rnd() < 0.55 ? 3 : Math.floor(rnd() * 3);
    buckets[k].push(t);
  }
  const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3(), col = new THREE.Color(), up = new THREE.Vector3(0, 1, 0);
  const place = (list, geoms, mats) => {
    if (!list.length) return;
    const meshes = geoms.map((g, i) => new THREE.InstancedMesh(g, mats[i], list.length));
    list.forEach((t, k) => {
      s = (Math.floor(Math.abs(t.x * 31.7 + t.z * 57.3)) % 100000) + 7;
      const scale = t.old ? 0.9 + rnd() * 0.3 : 0.8 + rnd() * 0.45;
      const yaw = t.lean !== undefined ? t.lean + (rnd() - 0.5) * 0.5 : rnd() * Math.PI * 2;
      mtx.compose(p.set(t.x, t.y || 0, t.z), q.setFromAxisAngle(up, yaw), sc.set(scale, scale * (0.9 + rnd() * 0.2), scale));
      const hue = 0.2 + (rnd() - 0.5) * 0.05, light = 0.42 + rnd() * 0.2;
      for (let i = 0; i < meshes.length; i++) {
        meshes[i].setMatrixAt(k, mtx);
        if (i > 0) meshes[i].setColorAt(k, col.setHSL(hue, 0.35, light).multiplyScalar(1.6));
      }
    });
    for (const m of meshes) {
      m.castShadow = true; m.receiveShadow = true; m.userData.noCollide = true;
      m.computeBoundingSphere();
      group.add(m);
    }
    return meshes;
  };
  const procTrees = [];
  templates.forEach((tpl, i) => {
    const ms = place(buckets[i], [tpl.bark, tpl.leaves], [barkMat, leafMat]);
    if (ms) procTrees.push(...ms);
  });
  // trunks people and cars bump into (the canopies are left passable)
  const trunks = [];
  buckets.forEach((list, k) => { for (const t of list) trunks.push({ x: t.x, z: t.z, r: k >= 4 ? 1.1 : k === 3 ? 0.5 : 0.4 }); });
  for (const w of willows) trunks.push({ x: w.x, z: w.z, r: 0.35 });
  group.userData.trunks = trunks;

  // every broadleaf tree becomes a modelled one once both files have loaded; the procedural ones stay if either fails:
  //  - ordinary shade trees: the two tropical trees ("Low-Poly And Realistic Trees For Tropical Areas"
  //    by Chenuka Wijesundara, CC BY 4.0), 10-16 m
  //  - century-old giants: banyans ("Chinese Banyan (Ficus Microcarpa)" by Valery.Li, CC BY 4.0) grown to 23-29 m;
  //    44k triangles each, so the 30 nearest the lake's islets; the other giants are the big tropical tree at 17-21 m
  //  - leaning lộc vừng by the water: the big tropical tree at 12-14 m, turned to lean over the water
  Promise.all([loadGLB('trees.glb'), loadGLB('banyan.glb')]).then(([tg, bg]) => {
    if (!tg || !bg) return;
    const kinds = ['treeA', 'treeB'].map((n) => {
      const parts = [];
      tg.scene.getObjectByName(n)?.traverse((c) => { if (c.isMesh) parts.push(c); });
      return parts;
    });
    const banyan = [];
    bg.scene.traverse((c) => { if (c.isMesh) banyan.push(c); });
    if (kinds.some((k) => !k.length) || !banyan.length) return;

    const old = [...buckets[4], ...buckets[5]];
    const isl = trees.filter((t) => t.island);
    const cx = isl.length ? isl.reduce((a, t) => a + t.x, 0) / isl.length : 0;
    const cz = isl.length ? isl.reduce((a, t) => a + t.z, 0) / isl.length : 0;
    const order = old.slice().sort((a, b) => Math.hypot(a.x - cx, a.z - cz) - Math.hypot(b.x - cx, b.z - cz));
    const banyanList = [], bigList = [];
    for (const t of order) {
      if (banyanList.length < 30 && banyanList.every((u) => Math.hypot(u.x - t.x, u.z - t.z) > (t.island && u.island ? 7 : 20))) banyanList.push(t);
      else bigList.push(t);
    }
    const lists = { treeA: [], treeB: [] };
    for (let i = 0; i < 3; i++) for (const t of buckets[i]) lists[(Math.floor(Math.abs(t.x * 13.3 + t.z * 7.1)) % 3) ? 'treeA' : 'treeB'].push([t, 'street']);
    for (const t of bigList) lists.treeA.push([t, 'big']);
    for (const t of buckets[3]) lists.treeA.push([t, 'lean']);

    // spread: crowns wider and lower than the model (banyans grow flat, spreading canopies)
    const instance = (parts, list, scaleOf, spread = 1) => {
      if (!list.length) return;
      const meshes = parts.map((c) => new THREE.InstancedMesh(c.geometry, c.material, list.length));
      list.forEach((item, j) => {
        const t = item[0] || item;
        s = (Math.floor(Math.abs(t.x * 31.7 + t.z * 57.3)) % 100000) + 7;
        const scale = scaleOf(item);
        const yaw = t.lean !== undefined ? t.lean + (rnd() - 0.5) * 0.5 : rnd() * Math.PI * 2;
        mtx.compose(p.set(t.x, t.y || 0, t.z), q.setFromAxisAngle(up, yaw), sc.set(scale * spread, scale * (0.9 + rnd() * 0.2) / spread, scale * spread));
        for (const m of meshes) m.setMatrixAt(j, mtx);
      });
      for (const m of meshes) {
        m.castShadow = true; m.receiveShadow = true; m.userData.noCollide = true;
        m.computeBoundingSphere();
        group.add(m);
      }
    };
    // treeA is 8.5 m tall in the file, treeB 5.5 m, the banyan 20 m
    // the leaf cards of both tropical trees are olive in the file: make them the fresh, bright
    // green of Hanoi's shore trees in the dry-season sun
    const greener = (parts, k) => { for (const c of parts) if (c.material.alphaTest > 0) c.material.color.multiply(k); };
    greener(kinds[0], new THREE.Color(0.8, 1.16, 0.68));
    greener(kinds[1], new THREE.Color(0.92, 1.38, 0.78));
    // a little wider than tall, for round, full crowns
    instance(kinds[0], lists.treeA, ([, kind]) => (kind === 'big' ? 2.0 : kind === 'lean' ? 1.5 : 1.35) * (0.88 + rnd() * 0.3), 1.14);
    instance(kinds[1], lists.treeB, () => 1.9 * (0.85 + rnd() * 0.4), 1.14);
    // islet banyans stay below the treetops of the shore, so the temple roofs show between them
    instance(banyan, banyanList, (t) => (t.island ? 0.72 + rnd() * 0.16 : 1.1 + rnd() * 0.25), 1.25);
    for (const m of procTrees) m.visible = false;
  });
  const wt = [willowTemplate(505), willowTemplate(606)];
  const wb = [[], []];
  willows.forEach((w, i) => wb[i % 2].push(w));
  const procWillows = [];
  wt.forEach((tpl, i) => {
    const ms = place(wb[i], [tpl.bark, tpl.leaves, tpl.strands], [barkMat, willowCrownMat, willowMat]);
    if (ms) procWillows.push(...ms);
  });
  // the shore willows become the two modelled weeping willows once loaded
  // ("Willow" by evolveduk and "Willow Tree" by vervoortward, both CC BY 4.0, modified)
  loadGLB('willows.glb').then((gltf) => {
    if (!gltf) return;
    gltf.scene.updateMatrixWorld(true);
    const kinds = ['willowA', 'willowB'].map((n) => {
      const parts = [];
      gltf.scene.getObjectByName(n)?.traverse((c) => { if (c.isMesh) parts.push(c); });
      return parts;
    });
    if (kinds.some((k) => !k.length)) return;
    const wm = new THREE.Matrix4();
    wb.forEach((list, k) => {
      if (!list.length) return;
      const meshes = kinds[k].map((c) => new THREE.InstancedMesh(c.geometry, c.material, list.length));
      list.forEach((t, j) => {
        s = (Math.floor(Math.abs(t.x * 31.7 + t.z * 57.3)) % 100000) + 7;
        // willowA is 7.5 m tall and upright, willowB 4.2 m with its crown hanging out towards +Z (the water)
        const scale = (k === 0 ? 1.25 : 2.3) * (0.85 + rnd() * 0.3);
        const yaw = t.lean !== undefined ? t.lean + (rnd() - 0.5) * 0.5 : rnd() * Math.PI * 2;
        mtx.compose(p.set(t.x, t.y || 0, t.z), q.setFromAxisAngle(up, yaw), sc.set(scale, scale * (0.9 + rnd() * 0.2), scale));
        meshes.forEach((m, i) => m.setMatrixAt(j, wm.multiplyMatrices(mtx, kinds[k][i].matrixWorld)));
      });
      for (const m of meshes) {
        m.castShadow = true; m.receiveShadow = true; m.userData.noCollide = true;
        m.computeBoundingSphere();
        group.add(m);
      }
    });
    for (const m of procWillows) m.visible = false;
  });
  return group;
}

// ---------- lake water: opaque milky jade, soft reflections of the shore ----------
export function buildLakeWater(shapes, level, sunDir) {
  const geo = mergeGeometries(shapes.map((sh) => new THREE.ShapeGeometry(sh, 8)));
  const water = new Water(geo, {
    textureWidth: 1024,
    textureHeight: 1024,
    waterNormals: rippleNormalTexture(),
    sunDirection: sunDir.clone().normalize(),
    sunColor: 0xfff4e0,
    waterColor: new THREE.Color(0x2e8f86),
    distortionScale: 0.6,
    size: 44,
    fog: true,
    alpha: 1,
  });
  // Hồ Gươm is opaque jade, never a dark-blue mirror: the body colour carries most of the look,
  // the shore and sky are mirrored softly on top of it (fresnel, capped), the ripples break the
  // reflection into fine bands and the far water fades into a light jade-blue haze.
  const m = water.material;
  m.uniforms.jadeDeep = { value: new THREE.Color(0x2b8378) };
  m.uniforms.jadeLight = { value: new THREE.Color(0x479d8c) };
  m.uniforms.hazeColor = { value: new THREE.Color(0x9cc8c4) };
  const fs = m.fragmentShader;
  const i0 = fs.indexOf('vec4 noise = getNoise');
  const i1 = fs.indexOf('gl_FragColor = vec4( outgoingLight, alpha );') + 'gl_FragColor = vec4( outgoingLight, alpha );'.length;
  m.fragmentShader = 'uniform vec3 jadeDeep;\nuniform vec3 jadeLight;\nuniform vec3 hazeColor;\n' + fs.slice(0, i0) + /* glsl */`
    vec3 worldToEye = eye - worldPosition.xyz;
    float dist = length(worldToEye);
    vec3 eyeDirection = worldToEye / dist;
    // ripples flatten out with distance (mip-level of the eye), keeping far water calm and banded
    vec4 noise = getNoise(worldPosition.xz * size);
    float calm = mix(1.6, 4.0, smoothstep(30.0, 400.0, dist));
    vec3 n = normalize(noise.xzy * vec3(1.0, calm, 1.0));
    float theta = clamp(dot(eyeDirection, n), 0.0, 1.0);
    float fres = 0.06 + 0.94 * pow(1.0 - theta, 5.0);
    float reflectance = clamp(fres * 1.1, 0.14, 0.55);
    // soft, ripple-broken mirror image of the shore and sky
    vec2 distortion = n.xz * (0.002 + 1.4 / dist) * distortionScale;
    vec3 refl = texture2D(mirrorSampler, mirrorCoord.xy / mirrorCoord.w + distortion).rgb;
    refl = mix(refl, refl * vec3(0.7, 0.96, 0.88), 0.5);
    refl = min(refl, vec3(0.85));   // no white glare sheets from bright clouds   // seen through green water
    // milky jade body: lighter where the surface faces the sky, a little sun-lit scatter
    float up = clamp(n.y, 0.0, 1.0);
    vec3 body = mix(jadeDeep, jadeLight, 0.35 + 0.65 * (1.0 - theta) * up);
    body *= 0.75 + 0.35 * max(dot(sunDirection, n), 0.0);
    body *= mix(0.78, 1.0, getShadowMask());
    vec3 col = mix(body, refl, reflectance);
    // shimmer: sharp sun glints plus soft sky sheen on ripple crests
    vec3 h = normalize(sunDirection + eyeDirection);
    float spec = pow(max(dot(n, h), 0.0), 220.0) * 2.5 + pow(max(dot(n, h), 0.0), 30.0) * 0.08;
    col += sunColor * spec * getShadowMask();
    col += vec3(0.05, 0.08, 0.08) * smoothstep(0.55, 1.0, noise.x * 0.5 + 0.5) * (1.0 - theta);
    // light haze towards the far shore
    col = mix(col, hazeColor, smoothstep(90.0, 650.0, dist) * 0.45);
    gl_FragColor = vec4(col, alpha);`
    + fs.slice(i1);
  m.needsUpdate = true;
  water.rotation.x = -Math.PI / 2;
  water.position.y = level;
  water.userData.noCollide = true;
  water.hideInReflection = [];
  const before = water.onBeforeRender;
  water.onBeforeRender = (renderer, scene, camera) => {
    // the log depth buffer ignores the mirror's oblique clip plane: hide what lies under the
    // surface so it can't block the reflection
    for (const m of water.hideInReflection) m.visible = false;
    before(renderer, scene, camera);
    for (const m of water.hideInReflection) m.visible = true;
  };
  return water;
}

// ---------- islet mound (Gò Rùa, Ngọc Sơn): grassy dome with a muddy, reedy edge ----------
export function buildIslet(ring, waterLevel) {
  let cx = 0, cz = 0;
  for (const p of ring) { cx += p.x; cz += p.z; }
  cx /= ring.length; cz /= ring.length;
  const steps = [
    [1.0, waterLevel - 2.0], [1.0, waterLevel + 0.12], [0.93, waterLevel + 0.45], [0.8, waterLevel + 0.8],
    [0.6, waterLevel + 0.95], [0.3, waterLevel + 1.0],
  ];
  const n = ring.length;
  const pos = [], col = [], uv = [];
  const cMud = new THREE.Color(0x4d4a3a), cGrass = new THREE.Color(0x5d7a34), cGrass2 = new THREE.Color(0x6b8a3c);
  const vtx = (k, i) => {
    const [f, y] = steps[k];
    const p = ring[i % n];
    return [cx + (p.x - cx) * f, y, cz + (p.z - cz) * f];
  };
  const colAt = (k) => (k <= 1 ? cMud : k === 2 ? cMud.clone().lerp(cGrass, 0.6) : (k % 2 ? cGrass : cGrass2));
  for (let k = 0; k < steps.length - 1; k++) {
    for (let i = 0; i < n; i++) {
      const a = vtx(k, i), b = vtx(k, i + 1), c = vtx(k + 1, i + 1), d = vtx(k + 1, i);
      const ca = colAt(k), cb = colAt(k + 1);
      for (const [v, cc] of [[a, ca], [c, cb], [b, ca], [a, ca], [d, cb], [c, cb]]) { pos.push(...v); col.push(cc.r, cc.g, cc.b); uv.push(v[0] / 3, v[2] / 3); }
    }
  }
  const top = vtx(steps.length - 1, 0)[1];
  for (let i = 0; i < n; i++) {
    const a = vtx(steps.length - 1, i), b = vtx(steps.length - 1, i + 1);
    for (const v of [a, [cx, top + 0.05, cz], b]) { pos.push(...v); col.push(cGrass.r, cGrass.g, cGrass.b); uv.push(v[0] / 3, v[2] / 3); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  // ring winding may be either way: make every face point up
  const nr = g.attributes.normal;
  let flip = 0;
  for (let i = 0; i < nr.count; i++) flip += nr.getY(i);
  if (flip < 0) {
    for (let i = 0; i < pos.length; i += 9) for (let j = 0; j < 3; j++) { const t = pos[i + 3 + j]; pos[i + 3 + j] = pos[i + 6 + j]; pos[i + 6 + j] = t; }
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
  }
  return { geometry: g, height: (x, z) => {
    // approximate top surface height at a point (for placing things on the mound)
    let best = steps[0][1];
    const dx = x - cx, dz = z - cz;
    let maxR = 0;
    for (const p of ring) maxR = Math.max(maxR, Math.hypot(p.x - cx, p.z - cz));
    const f = Math.hypot(dx, dz) / (maxR || 1);
    for (const [ff, y] of steps) if (f <= ff) best = y;
    return best;
  } };
}

export function grassTexture() {
  const [c, g] = canvas(256, 256);
  g.fillStyle = '#7f8f5a'; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 14000; i++) {
    const v = rnd();
    g.fillStyle = `rgba(${70 + v * 70},${90 + v * 60},${40 + v * 30},0.5)`;
    g.fillRect(rnd() * 256, rnd() * 256, 1, 2 + rnd() * 4);
  }
  const t = tex(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// reeds / tall grass tufts along an islet's waterline
export function buildReeds(ring, level, count) {
  const [c, g] = canvas(128, 256);
  for (let i = 0; i < 40; i++) {
    const x = 10 + rnd() * 108, h = 120 + rnd() * 130, bend = (rnd() - 0.5) * 30;
    g.strokeStyle = `hsl(${60 + rnd() * 30},${35 + rnd() * 20}%,${30 + rnd() * 25}%)`;
    g.lineWidth = 2 + rnd() * 2;
    g.beginPath(); g.moveTo(x, 256); g.quadraticCurveTo(x, 256 - h * 0.6, x + bend, 256 - h); g.stroke();
  }
  const map = tex(c);
  const mat = new THREE.MeshStandardMaterial({ map, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.9, color: 0x9aa070 });
  const base = mergeGeometries([new THREE.PlaneGeometry(1.4, 1.3).translate(0, 0.65, 0), new THREE.PlaneGeometry(1.4, 1.3).translate(0, 0.65, 0).rotateY(Math.PI / 2)]);
  const m = new THREE.InstancedMesh(base, mat, count);
  let per = 0;
  for (let i = 1; i < ring.length; i++) per += Math.hypot(ring[i].x - ring[i - 1].x, ring[i].z - ring[i - 1].z);
  const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3();
  for (let k = 0; k < count; k++) {
    let d = rnd() * per, i = 1;
    for (; i < ring.length; i++) { const L = Math.hypot(ring[i].x - ring[i - 1].x, ring[i].z - ring[i - 1].z); if (d < L) break; d -= L; }
    const a = ring[i - 1], b = ring[Math.min(i, ring.length - 1)];
    const L = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const sz = 0.35 + rnd() * 0.35;
    mtx.compose(p.set(a.x + (b.x - a.x) * d / L + (rnd() - 0.5) * 0.8, level - 0.1, a.z + (b.z - a.z) * d / L + (rnd() - 0.5) * 0.8), q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * 3), sc.set(sz, sz, sz));
    m.setMatrixAt(k, mtx);
  }
  m.userData.noCollide = true;
  m.receiveShadow = true;
  return m;
}

// granite kerb along the lake edge + a darker stone embankment face down to the water
export function buildShoreEdge(ring, level) {
  const pos = [], nor = [], uv = [];
  let along = 0;
  const push = (v, n, u) => { pos.push(...v); nor.push(...n); uv.push(...u); };
  for (let i = 1; i < ring.length; i++) {
    const a = ring[i - 1], b = ring[i];
    const L = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const nx = -(b.z - a.z) / L, nz = (b.x - a.x) / L;
    // kerb top (0.55 m wide, both windings so it shows from either side of the ring)
    const w = 0.55;
    for (const sd of [1, -1]) {
      const ax = a.x + nx * w * sd, az = a.z + nz * w * sd, bx = b.x + nx * w * sd, bz = b.z + nz * w * sd;
      const q = [[a.x, 0.12, a.z], [b.x, 0.12, b.z], [bx, 0.12, bz], [ax, 0.12, az]];
      const tri = sd === 1 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
      for (const k of tri) push(q[k], [0, 1, 0], [(along + (k === 1 || k === 2 ? L : 0)) / 1.2, k >= 2 ? 1 : 0]);
    }
    along += L;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  const [c, cg] = canvas(256, 64);
  cg.fillStyle = '#a7a69e'; cg.fillRect(0, 0, 256, 64);
  for (let i = 0; i < 2500; i++) { const v = rnd() * 255; cg.fillStyle = `rgba(${v},${v},${v * 0.95},0.12)`; cg.fillRect(rnd() * 256, rnd() * 64, 2, 2); }
  cg.fillStyle = 'rgba(40,40,40,0.5)';
  for (let x = 0; x < 256; x += 64) cg.fillRect(x, 0, 2, 64);
  const t = tex(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: t, roughness: 0.85 }));
  m.receiveShadow = true;
  m.userData.noCollide = true;
  return m;
}

export function stoneWallTexture() {
  const [c, g] = canvas(256, 128);
  g.fillStyle = '#5f5d55'; g.fillRect(0, 0, 256, 128);
  for (let y = 0; y < 128; y += 32) for (let x = (y / 32) % 2 ? -32 : 0; x < 256; x += 64) {
    const v = 80 + rnd() * 40;
    g.fillStyle = `rgb(${v},${v - 2},${v - 8})`; g.fillRect(x + 2, y + 2, 60, 28);
  }
  // water stain + algae band at the bottom
  const gr = g.createLinearGradient(0, 70, 0, 128);
  gr.addColorStop(0, 'rgba(50,70,30,0)'); gr.addColorStop(1, 'rgba(45,65,30,0.85)');
  g.fillStyle = gr; g.fillRect(0, 0, 256, 128);
  const t = tex(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
