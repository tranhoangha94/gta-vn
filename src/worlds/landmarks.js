import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { weathered } from './weathering.js';
import { loadGLB } from './glbAssets.js';

// Hand-built Hoan Kiem landmarks, placed and oriented from their real OSM footprints.

// Minimum-area oriented rectangle of a footprint.
function obb(pts) {
  let best = null;
  for (let a = 0; a < 90; a += 2) {
    const r = a * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of pts) {
      const u = p.x * c + p.z * s, v = -p.x * s + p.z * c;
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    const area = (u1 - u0) * (v1 - v0);
    if (!best || area < best.area) {
      const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
      best = { area, x: cu * c - cv * s, z: cu * s + cv * c, L: u1 - u0, W: v1 - v0, rot: -r };
    }
  }
  // L along local X; make L the long side
  if (best.W > best.L) { [best.L, best.W] = [best.W, best.L]; best.rot += Math.PI / 2; }
  return best;
}

function plasterTex(base, moss) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = base; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 9000; i++) { const v = Math.random() * 255; g.fillStyle = `rgba(${v},${v},${v},0.07)`; g.fillRect(Math.random() * 256, Math.random() * 256, 2, 2); }
  for (let i = 0; i < 26; i++) {
    g.fillStyle = moss ? `rgba(70,85,50,${0.06 + Math.random() * 0.12})` : `rgba(60,50,40,${0.05 + Math.random() * 0.08})`;
    const x = Math.random() * 256;
    g.fillRect(x, 120 + Math.random() * 136, 6 + Math.random() * 20, 256);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function tileTex() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#4a3a33'; g.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 8) {
    g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(0, y, 128, 2);
    for (let x = (y / 8) % 2 ? 4 : 0; x < 128; x += 8) { g.fillStyle = 'rgba(255,255,255,0.06)'; g.fillRect(x, y + 2, 3, 6); }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(4, 4);
  return t;
}

// Vietnamese hip roof with upturned corners.
function hipRoof(L, W, H, overhang, mat) {
  const l = L / 2 + overhang, w = W / 2 + overhang, ridge = Math.max(0.2, l - w * 0.9);
  const up = 0.45; // corner flick
  const v = [
    [-l, up, -w], [l, up, -w], [l, up, w], [-l, up, w], // eave corners (raised)
    [-ridge, H, 0], [ridge, H, 0], // ridge
    [0, 0, -w], [0, 0, w], [-l, 0, 0], [l, 0, 0], // eave midpoints (lower → curve)
  ];
  const tri = [
    // long sides (two quads each split at midpoint)
    [0, 6, 4], [6, 5, 4], [6, 1, 5],
    [3, 4, 7], [7, 4, 5], [7, 5, 2],
    // hips
    [0, 4, 8], [8, 4, 3],
    [1, 9, 5], [9, 2, 5],
  ];
  const pos = [], uv = [];
  for (const t of tri) for (const k of t) { pos.push(...v[k]); uv.push((v[k][0] + l) / (2 * l), (v[k][2] + w) / (2 * w)); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, mat);
  m.material.side = THREE.DoubleSide;
  // ridge decoration
  const r = new THREE.Mesh(new THREE.BoxGeometry(ridge * 2 + 0.4, 0.25, 0.25), mat);
  r.position.y = H + 0.1;
  const grp = new THREE.Group();
  grp.add(m, r);
  return grp;
}

export function buildLandmarks(city) {
  const group = new THREE.Group();
  const colliders = new THREE.Group();
  group.add(colliders);
  const oldPlaster = new THREE.MeshStandardMaterial({ map: plasterTex('#cbbd9c', true), roughness: 0.95 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1d1a17, roughness: 1 });
  const roofMat = new THREE.MeshStandardMaterial({ map: tileTex(), roughness: 0.85 });
  const redWood = new THREE.MeshStandardMaterial({ color: 0xb3241c, roughness: 0.55 });
  const ochre = new THREE.MeshStandardMaterial({ map: plasterTex('#d9a441', false), roughness: 0.9 });
  const vermilion = new THREE.MeshStandardMaterial({ color: 0xd8281c, roughness: 0.42, metalness: 0.0 });

  for (const sp of city.special) {
    const o = obb(sp.pts);
    if (sp.kind === 'turtleTower') {
      // Tháp Rùa, built to its surveyed size; long faces (3 Gothic arches) face east and west
      const isl = (city.islets || []).find((i) => pointIn(o.x, o.z, i.ring));
      const y0 = isl ? isl.height(o.x, o.z) : 0.2;
      const t = buildTurtleTower(Math.sin(o.rot) < 0 ? 1 : -1, y0);
      t.position.set(o.x, y0, o.z);
      t.rotation.y = o.rot;
      colliders.add(t);
      // swap in the detailed model ("Tháp Rùa" by minhduc26119931, CC BY 4.0) once it has loaded;
      // collisions keep using the hull built from the procedural tower below
      const eastSign = Math.sin(o.rot) < 0 ? 1 : -1;
      loadGLB('thap-rua.glb').then((gltf) => {
        if (!gltf) return;
        const m = gltf.scene.clone();
        // the model's round top window is on its local -Z long face
        m.rotation.y = eastSign === 1 ? Math.PI : 0;
        m.position.y = -0.15;   // sink the plinth a little into the mound
        m.traverse((c) => {
          if (!c.isMesh) return;
          c.castShadow = true; c.receiveShadow = true; c.userData.noCollide = true;
          // texture brightened and warmed in Blender to match the photos; no metal so the plaster stays matte
          const mt = c.material;
          mt.metalness = 0; mt.metalnessMap = null;
          mt.roughness = 0.9;
          mt.color.setScalar(1.1);
          mt.needsUpdate = true;
        });
        for (const c of t.children) c.visible = false;
        t.add(m);
      });
      if (isl) group.add(grassLawn(isl, o));
    } else if (sp.kind === 'lyThaiTo') {
      const st = buildLyThaiTo();
      st.position.set(sp.center.x, 0.12, sp.center.z);
      st.rotation.y = Math.PI / 2;   // faces west, across Đinh Tiên Hoàng to the lake (world +X is west)
      colliders.add(st);
    } else if (sp.kind === 'thuyTa') {
      colliders.add(buildThuyTa(city, sp.pts));
    } else if (sp.kind === 'hoaPhong') {
      colliders.add(buildHoaPhong(sp));
    } else if (sp.kind === 'postOffice') {
      colliders.add(buildPostOffice(sp));
    } else if (sp.kind === 'trangTien') {
      colliders.add(buildTrangTien(sp));
    } else if (sp.kind === 'hangGaiCorner') {
      colliders.add(buildHangGaiCorner(city, sp));
    } else if (sp.kind === 'ledBlock') {
      colliders.add(buildLedBlock(city, sp));
    } else if (sp.kind === 'camTu') {
      colliders.add(buildCamTu(city, sp));
    } else if (sp.kind === 'temple' && /Bà Kiệu/i.test(sp.name || '')) {
      // two outlines: the gate on the lake shore and the hall across the street; the gate is the
      // one with more water round it
      const wet = (q) => { let n = 0; for (let a = 0; a < 16; a++) for (const d of [12, 24]) if (city.isWater(q.x + Math.sin(a * 0.3927) * d, q.z + Math.cos(a * 0.3927) * d)) n++; return n; };
      const both = city.special.filter((s) => s.kind === 'temple' && /Bà Kiệu/i.test(s.name || ''));
      const isGate = both.length > 1 && wet(centroidOf(sp.pts)) >= Math.max(...both.map((s) => wet(centroidOf(s.pts))));
      colliders.add(isGate ? buildBaKieuGate(city, sp.pts) : buildBaKieuHall(city, sp.pts));
    } else if (sp.kind === 'temple' && /Ngọc Sơn/i.test(sp.name || '')) {
      const ns = buildNgocSon(city, o);
      colliders.add(ns.solid);
      group.add(ns.decor);
    } else if (sp.kind === 'temple') {
      const t = new THREE.Group();
      const wallH = 3.6;
      const body = new THREE.Mesh(new THREE.BoxGeometry(o.L, wallH, o.W), ochre);
      body.position.y = wallH / 2;
      // red lacquered door panels on both long sides
      for (const sz of [1, -1]) {
        const doors = new THREE.Mesh(new THREE.BoxGeometry(o.L * 0.7, wallH * 0.7, 0.08), redWood);
        doors.position.set(0, wallH * 0.38, sz * (o.W / 2 + 0.03));
        t.add(doors);
      }
      // columns
      for (let i = 0; i <= 4; i++) for (const sz of [1, -1]) {
        const col = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.2, wallH, 10), redWood);
        col.position.set(-o.L / 2 + (o.L / 4) * i, wallH / 2, sz * (o.W / 2 + 0.6));
        t.add(col);
      }
      const roof = hipRoof(o.L, o.W + 1.2, 2.6, 0.9, roofMat);
      roof.position.y = wallH;
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(o.L + 1.6, 3, o.W + 2.4), new THREE.MeshStandardMaterial({ color: 0x8e8a80, roughness: 0.95 }));
      plinth.position.y = -1.45;
      t.add(body, roof, plinth);
      if (o.L > 9) {
        const roof2 = hipRoof(o.L * 0.55, o.W * 0.55, 1.6, 0.5, roofMat);
        roof2.position.y = wallH + 2.0;
        t.add(roof2);
      }
      t.position.set(o.x, 0.18, o.z);
      t.rotation.y = o.rot;
      t.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
      colliders.add(t);
    }
  }

  // Quảng trường Đông Kinh Nghĩa Thục round its OSM fountain (relation 21400745)
  for (const f of city.fountains || []) if (f.id === 21400745) colliders.add(buildDongKinhSquare(city, f));

  // Bridges over water (Cầu Thê Húc): red arched wooden deck with railings
  for (const b of city.bridges) {
    const pts = b.pts;
    let total = 0;
    const cum = [0];
    for (let i = 1; i < pts.length; i++) { total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z); cum.push(total); }
    if (total < 4) continue;
    const at = (s) => {
      let i = 1;
      while (i < pts.length - 1 && cum[i] < s) i++;
      const t = (s - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1);
      return { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, z: pts[i - 1].z + (pts[i].z - pts[i - 1].z) * t, dx: (pts[i].x - pts[i - 1].x), dz: (pts[i].z - pts[i - 1].z) };
    };
    const rise = Math.min(2.8, total * 0.06 + 0.5);
    const yAt = (s) => 0.2 + Math.sin(Math.PI * s / total) * rise;
    const deckGeos = [], redGeos = [];
    const w = b.width + 0.4;
    const step = 0.8;
    const P3 = (s, side, dy) => {
      const a = at(s), L = Math.hypot(a.dx, a.dz) || 1;
      const nx = a.dz / L, nz = -a.dx / L;
      return new THREE.Vector3(a.x + nx * side, yAt(s) + dy, a.z + nz * side);
    };
    for (let s = 0; s < total; s += step) {
      const s2 = Math.min(total, s + step);
      deckGeos.push(beam(P3(s, 0, -0.12), P3(s2, 0, -0.12), w, 0.24));
      // red fascia boards along both deck edges
      for (const side of [1, -1]) redGeos.push(beam(P3(s, side * (w / 2 + 0.03), -0.2), P3(s2, side * (w / 2 + 0.03), -0.2), 0.06, 0.3));
    }
    // bents: pairs of slender square posts standing in the lake, with a cap beam
    for (let s = 1.6; s < total - 1; s += 3.2) {
      const land = !city.isWater(at(s).x, at(s).z);
      if (land) continue;
      for (const side of [1, -1]) redGeos.push(beam(P3(s, side * (w / 2 - 0.15), -0.24), P3(s, side * (w / 2 - 0.05), -yAt(s) - 2.8), 0.2, 0.2));
      redGeos.push(beam(P3(s, w / 2, -0.34), P3(s, -w / 2, -0.34), 0.24, 0.2));
    }
    // railings: posts, top and bottom rails, X lattice in every panel (as in photos)
    const panel = 1.6;
    for (const side of [1, -1]) {
      const off = side * (w / 2 - 0.06);
      for (let s = 0; s < total - 0.01; s += panel) {
        const s2 = Math.min(total, s + panel);
        redGeos.push(beam(P3(s, off, 0), P3(s, off, 1.0), 0.13, 0.13));
        redGeos.push(beam(P3(s, off, 0.98), P3(s2, off, 0.98), 0.12, 0.1));
        redGeos.push(beam(P3(s, off, 0.16), P3(s2, off, 0.16), 0.08, 0.08));
        redGeos.push(beam(P3(s, off, 0.2), P3(s2, off, 0.92), 0.05, 0.06));
        redGeos.push(beam(P3(s, off, 0.92), P3(s2, off, 0.2), 0.05, 0.06));
        // close-set balusters between the posts
        for (let k = 1; k < 5; k++) {
          const sb = s + (s2 - s) * k / 5;
          redGeos.push(beam(P3(sb, off + side * 0.02, 0.16), P3(sb, off + side * 0.02, 0.98), 0.045, 0.045));
        }
      }
      redGeos.push(beam(P3(total, off, 0), P3(total, off, 1.0), 0.13, 0.13));
    }
    const deckMat = new THREE.MeshStandardMaterial({ map: plankTex(), color: 0xb8402c, roughness: 0.7 });
    const deck = new THREE.Mesh(mergeGeometries(deckGeos), deckMat);
    const red = new THREE.Mesh(mergeGeometries(redGeos), vermilion);
    deck.castShadow = red.castShadow = true;
    deck.receiveShadow = red.receiveShadow = true;
    colliders.add(deck, red);

    // Tháp Bút (Pen Tower) on a rock mound at the landward end of the main bridge
    if (/Thê Húc/i.test(b.tags.name || '')) {
      const ends = [pts[0], pts[pts.length - 1]];
      const land = ends.find((p) => !city.isWater(p.x + 0.5, p.z + 0.5) && !islandAt(city, p)) || ends[0];
      const other = land === ends[0] ? pts[1] : pts[pts.length - 2];
      const dx = land.x - other.x, dz = land.z - other.z, dl = Math.hypot(dx, dz) || 1;
      // Tháp Bút stands where OSM maps it (else 14 m inland of the bridge)
      const penSp = city.special.find((sp) => sp.kind === 'penTower');
      const penC = penSp && penSp.pts.reduce((a, p) => ({ x: a.x + p.x / penSp.pts.length, z: a.z + p.z / penSp.pts.length }), { x: 0, z: 0 });
      const usePen = penC && Math.hypot(penC.x - land.x, penC.z - land.z) < 45;
      const bx = usePen ? penC.x : land.x + dx / dl * 14, bz = usePen ? penC.z : land.z + dz / dl * 14;
      const ox = dx / dl, oz = dz / dl;
      // the walled forecourt from the street to the bridge: outer (ticket) gate, Tháp Bút on its
      // rock hill beside the path, Đài Nghiên gate at the bridge head
      colliders.add(buildShoreEntrance(city, land, ox, oz, { x: bx, z: bz }));
      city.penTower = { x: bx, z: bz };
    }
  }
  // Collision uses one merged, invisible mesh (hundreds of small meshes make every ray slow);
  // the detailed meshes stay purely visual.
  group.updateMatrixWorld(true);
  const geos = [];
  colliders.traverse((m) => {
    if (!m.isMesh) return;
    let g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
    for (const k of Object.keys(g.attributes)) if (k !== 'position') g.deleteAttribute(k);
    g.applyMatrix4(m.matrixWorld);
    geos.push(g);
  });
  const hull = new THREE.Mesh(geos.length ? mergeGeometries(geos) : new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  hull.visible = false;
  colliders.traverse((m) => { m.userData.noCollide = true; });
  return { group, colliders: hull };
}

// Tall grass on the tower's islet (Gò Rùa): three clump models ("Realtime Grass" by mfhscoobydoo,
// CC BY 4.0), each about 2 x 1.5 m and 0.47 m tall, instanced over the mound and kept off the tower plinth.
function grassLawn(isl, tower) {
  const lawn = new THREE.Group();
  loadGLB('grass.glb').then((gltf) => {
    if (!gltf) return;
    const kinds = [];
    gltf.scene.traverse((c) => { if (c.isMesh) kinds.push(c); });
    if (!kinds.length) return;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const p of isl.ring) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }
    const c = Math.cos(tower.rot), s = Math.sin(tower.rot);
    let seed = 7;
    const r = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
    const spots = kinds.map(() => []);
    const want = Math.min(2400, Math.floor((x1 - x0) * (z1 - z0) / 1.1));
    for (let i = 0, tries = 0; i < want && tries < want * 4; tries++) {
      const x = x0 + r() * (x1 - x0), z = z0 + r() * (z1 - z0);
      if (!pointIn(x, z, isl.ring)) continue;
      // tower-local coordinates: skip the 8.5 x 6.7 m plinth
      const dx = x - tower.x, dz = z - tower.z;
      const u = dx * c - dz * s, v = dx * s + dz * c;
      if (Math.abs(u) < 4.6 && Math.abs(v) < 3.7) continue;
      spots[Math.floor(r() * kinds.length)].push([x, isl.height(x, z), z, r() * Math.PI * 2, 0.7 + r() * 0.6]);
      i++;
    }
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), pos = new THREE.Vector3(), sc = new THREE.Vector3();
    kinds.forEach((k, i) => {
      if (!spots[i].length) return;
      // blade cards lit like the ground they grow from (their own normals turn half of them black)
      const geo = k.geometry.clone();
      const n = geo.attributes.normal;
      for (let j = 0; j < n.count; j++) n.setXYZ(j, 0, 1, 0);
      const mat = k.material.clone();
      mat.side = THREE.DoubleSide;
      mat.alphaTest = 0.5;
      mat.transparent = false;
      mat.color.setRGB(1.5, 1.7, 1.2);   // the blade texture is very dark next to the lawn
      mat.roughness = 1; mat.metalness = 0;
      const mesh = new THREE.InstancedMesh(geo, mat, spots[i].length);
      spots[i].forEach(([x, y, z, yaw, size], j) => mesh.setMatrixAt(j, m4.compose(pos.set(x, y - 0.03, z), q.setFromAxisAngle(up, yaw), sc.set(size, 0.8 + size * 0.4, size))));
      mesh.receiveShadow = true;
      mesh.userData.noCollide = true;
      mesh.computeBoundingSphere();
      lawn.add(mesh);
    });
  });
  return lawn;
}

function islandAt(city, p) {
  for (const w of city.waterPolys) for (const r of w.inners) {
    let inside = false;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      if ((r[i].z > p.z) !== (r[j].z > p.z) && p.x < ((r[j].x - r[i].x) * (p.z - r[i].z)) / (r[j].z - r[i].z) + r[i].x) inside = !inside;
    }
    if (inside) return true;
  }
  return false;
}

function pointIn(x, z, r) {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    if ((r[i].z > z) !== (r[j].z > z) && x < ((r[j].x - r[i].x) * (z - r[i].z)) / (r[j].z - r[i].z) + r[i].x) inside = !inside;
  }
  return inside;
}

// box of cross-section w x h running from a to b
function beam(a, b, w, h) {
  const d = new THREE.Vector3().subVectors(b, a);
  const L = d.length() || 0.001;
  const g = new THREE.BoxGeometry(w, h, L);
  // Matrix4.lookAt(eye, target) aims local +Z from target to eye: (b, a) runs the box from a to b
  const m = new THREE.Matrix4().lookAt(b, a, Math.abs(d.y) > L * 0.99 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0));
  g.applyMatrix4(m);
  g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return g.index ? g.toNonIndexed() : g;
}

function plankTex() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#b88a6a'; g.fillRect(0, 0, 128, 128);
  for (let x = 0; x < 128; x += 16) {
    g.fillStyle = `rgba(${90 + Math.random() * 40},${50 + Math.random() * 20},${35},0.35)`; g.fillRect(x, 0, 16, 128);
    g.fillStyle = 'rgba(30,15,10,0.6)'; g.fillRect(x, 0, 1.5, 128);
  }
  for (let i = 0; i < 300; i++) { g.fillStyle = 'rgba(40,25,15,0.15)'; g.fillRect(Math.random() * 128, Math.random() * 128, 1, 6 + Math.random() * 14); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// ---------- Ngọc Sơn islet: Đắc Nguyệt lâu gate pavilion, the temple halls, stone kerb, flag ----------
// Orange-red glazed tiles of the restored temple roofs.
function orangeTileTex() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#cf5f2c'; g.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 8) {
    g.fillStyle = 'rgba(90,25,8,0.45)'; g.fillRect(0, y, 128, 2);
    for (let x = (y / 8) % 2 ? 4 : 0; x < 128; x += 8) {
      g.fillStyle = `rgba(255,${170 + Math.random() * 40},120,${0.08 + Math.random() * 0.1})`; g.fillRect(x, y + 2, 4, 6);
      g.fillStyle = 'rgba(70,20,5,0.25)'; g.fillRect(x + 6, y + 2, 1, 6);
    }
  }
  for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(60,45,30,${0.04 + Math.random() * 0.08})`; g.fillRect(Math.random() * 128, Math.random() * 128, 8 + Math.random() * 20, 3 + Math.random() * 6); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

// rectangular hip roof with concave slopes and upturned corners; ridge along local X
function curvedHipRoof(hl, hw, H, flick) {
  const rings = 7, M = 10;
  const verts = [];
  for (let k = 0; k <= rings; k++) {
    const f = k / rings;
    const ex = (hl - hw) + hw * (1 - f) + 0.05, ez = hw * (1 - f) + 0.05;
    const y = H * Math.pow(f, 1.7);
    const ring = [];
    for (let side = 0; side < 4; side++) for (let i = 0; i < M; i++) {
      const t = -1 + (2 * i) / M;
      const cw = Math.pow(Math.abs(t), 4);
      const lift = flick * cw * Math.pow(1 - f, 2), ext = 1 + 0.1 * cw * (1 - f);
      let x, z;
      if (side === 0) { x = t * ex; z = ez; } else if (side === 1) { x = ex; z = -t * ez; } else if (side === 2) { x = -t * ex; z = -ez; } else { x = -ex; z = t * ez; }
      const v = new THREE.Vector3(x * ext, y + lift, z * ext);
      // tile rows follow the eaves: u along the edge, v up the slope
      v.u = (side % 2 ? z : x) * 0.45;
      v.v = (1 - f) * (hw + H) * 0.6;
      ring.push(v);
    }
    verts.push(ring);
  }
  const pos = [], uv = [], n = 4 * M;
  for (let k = 0; k < rings; k++) for (let i = 0; i < n; i++) {
    const a = verts[k][i], b = verts[k][(i + 1) % n], c = verts[k + 1][(i + 1) % n], d = verts[k + 1][i];
    // the corner quad reaches into the next side: carry its own side's u on to the corner
    const wrap = (i + 1) % M === 0;
    const ub = wrap ? 2 * a.u - verts[k][i - 1].u : b.u, uc = wrap ? 2 * d.u - verts[k + 1][i - 1].u : c.u;
    for (const [v, u] of [[a, a.u], [c, uc], [b, ub], [a, a.u], [d, d.u], [c, uc]]) {
      pos.push(v.x, v.y, v.z);
      uv.push(u, v.v);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

// one roof tier: tiles, a ridge with curled ends
function roofTier(hl, hw, H, flick, mats) {
  const grp = new THREE.Group();
  grp.add(new THREE.Mesh(curvedHipRoof(hl, hw, H, flick), mats.roof));
  const rl = 2 * (hl - hw) + 0.5;
  const ridge = new THREE.Mesh(new THREE.BoxGeometry(rl, 0.32, 0.3), mats.ridge);
  ridge.position.y = H + 0.1;
  grp.add(ridge);
  for (const sx of [1, -1]) {
    const curl = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.22, 0.24), mats.ridge);
    curl.position.set(sx * (rl / 2 + 0.2), H + 0.32, 0);
    curl.rotation.z = sx * 0.7;
    grp.add(curl);
  }
  return grp;
}

// a temple hall: stone plinth, ochre walls with red doors, red veranda columns, one or two roof tiers
function templeHall(w, d, wallH, tiers, mats) {
  const h = new THREE.Group();
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(w + 1.6, 3, d + 1.6), mats.stone);
  plinth.position.y = 0.6 - 1.5;
  const body = new THREE.Mesh(new THREE.BoxGeometry(w, wallH, d), mats.wall);
  body.position.y = 0.6 + wallH / 2;
  h.add(plinth, body);
  for (const sz of [1, -1]) {
    const doors = new THREE.Mesh(new THREE.BoxGeometry(w * 0.72, wallH * 0.72, 0.08), mats.red);
    doors.position.set(0, 0.6 + wallH * 0.36, sz * (d / 2 + 0.04));
    h.add(doors);
  }
  const nc = Math.max(3, Math.round(w / 2.6));
  for (let i = 0; i <= nc; i++) for (const sz of [1, -1]) {
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.19, wallH, 10), mats.red);
    col.position.set(-w / 2 + (w / nc) * i, 0.6 + wallH / 2, sz * (d / 2 + 0.55));
    h.add(col);
  }
  const r1 = roofTier(w / 2 + 1.1, d / 2 + 1.1, 2.1, 0.75, mats);
  r1.position.y = 0.6 + wallH;
  h.add(r1);
  if (tiers > 1) {
    const up = new THREE.Mesh(new THREE.BoxGeometry(w * 0.55, 1.4, d * 0.45), mats.wall);
    up.position.y = 0.6 + wallH + 1.9;
    const r2 = roofTier(w * 0.3 + 0.8, d * 0.24 + 0.8, 1.5, 0.6, mats);
    r2.position.y = 0.6 + wallH + 2.6;
    h.add(up, r2);
  }
  return h;
}

function flagTexture() {
  const c = document.createElement('canvas');
  c.width = 192; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#da251d'; g.fillRect(0, 0, 192, 128);
  g.fillStyle = '#ffde00';
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? 15 : 38, a = -Math.PI / 2 + i * Math.PI / 5;
    g.lineTo(96 + Math.cos(a) * r, 66 + Math.sin(a) * r);
  }
  g.closePath(); g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function segDist(x, z, a, b) {
  const vx = b.x - a.x, vz = b.z - a.z, L = vx * vx + vz * vz || 1;
  const t = Math.max(0, Math.min(1, ((x - a.x) * vx + (z - a.z) * vz) / L));
  return Math.hypot(x - a.x - vx * t, z - a.z - vz * t);
}

function gateMats() {
  return {
    roof: new THREE.MeshStandardMaterial({ map: orangeTileTex(), roughness: 0.62, side: THREE.DoubleSide }),
    ridge: new THREE.MeshStandardMaterial({ color: 0xb4482a, roughness: 0.7 }),
    wall: new THREE.MeshStandardMaterial({ map: plasterTex('#eadcb8', true), roughness: 0.92 }),
    stone: new THREE.MeshStandardMaterial({ map: plasterTex('#9d978a', true), roughness: 1 }),
    red: new THREE.MeshStandardMaterial({ color: 0xb8261c, roughness: 0.5 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x2a1c16, roughness: 1 }),
    roofFlat: new THREE.MeshStandardMaterial({ map: orangeTileTex(), roughness: 0.7 }),
    ink: new THREE.MeshStandardMaterial({ color: 0x4d5552, roughness: 0.55, side: THREE.DoubleSide }),
    tower: new THREE.MeshStandardMaterial({ map: plasterTex('#a29e92', true), roughness: 0.95 }),
    rock: new THREE.MeshStandardMaterial({ color: 0x7d7a70, roughness: 1, flatShading: true }),
    shrub: new THREE.MeshStandardMaterial({ color: 0x3f6b2a, roughness: 0.9, flatShading: true }),
    paving: new THREE.MeshStandardMaterial({ map: plasterTex('#b9b2a4', false), roughness: 0.95 }),
  };
}

function charTex(ch, bg, fg, w = 128, h = 128, font = 92) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = c.getContext('2d');
  x.fillStyle = bg; x.fillRect(0, 0, w, h);
  x.strokeStyle = fg; x.lineWidth = 6; x.strokeRect(5, 5, w - 10, h - 10);
  x.fillStyle = fg; x.font = `bold ${font}px serif`; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(ch, w / 2, h / 2 + 4);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Đài Nghiên: a plastered gate with a round-arched passage (cửa cuốn) at the bridge head; on its top a
// box-shaped stone plinth, three toads and the stone inkstone, a peach split lengthwise (0.97 x 0.8 x 0.3 m)
function buildDaiNghien(m) {
  const g = new THREE.Group();
  const W = 2.6, open = 1.3, spring = 2.2, H = 4.4, D = 1.8;
  const sh = new THREE.Shape();
  sh.moveTo(-W, 0); sh.lineTo(-open, 0); sh.lineTo(-open, spring);
  sh.absarc(0, spring, open, Math.PI, 0, true);
  sh.lineTo(open, 0); sh.lineTo(W, 0); sh.lineTo(W, H); sh.lineTo(-W, H); sh.lineTo(-W, 0);
  const body = new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: D, bevelEnabled: false, curveSegments: 16 }).translate(0, 0, -D / 2), m.wall);
  g.add(body);
  const cornice = new THREE.Mesh(new THREE.BoxGeometry(2 * W + 0.4, 0.28, D + 0.4), m.stone);
  cornice.position.y = H + 0.14;
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.85, 1.0), m.stone);
  plinth.position.y = H + 0.28 + 0.42;
  g.add(cornice, plinth);
  const top = H + 0.28 + 0.85;
  for (let i = 0; i < 3; i++) {
    const a = i * Math.PI * 2 / 3 + Math.PI / 2;
    const toad = new THREE.Mesh(new THREE.SphereGeometry(0.17, 8, 6), m.stone);
    toad.scale.set(1, 0.65, 1.25);
    toad.position.set(Math.cos(a) * 0.3, top + 0.1, Math.sin(a) * 0.3);
    g.add(toad);
  }
  const ink = new THREE.Mesh(new THREE.SphereGeometry(0.5, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), m.ink);
  ink.scale.set(0.8, 0.6, 0.97);
  ink.rotation.x = Math.PI;   // hollow side up, like a dish
  ink.position.y = top + 0.5;
  g.add(ink);
  // couplet strips beside the arch, a name board above it, on both faces
  for (const sz of [1, -1]) {
    for (const sx of [1, -1]) {
      const strip = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 2.4), m.red);
      strip.position.set(sx * 1.95, 1.9, sz * (D / 2 + 0.01));
      if (sz < 0) strip.rotation.y = Math.PI;
      g.add(strip);
    }
    const board = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.5), m.red);
    board.position.set(0, 3.85, sz * (D / 2 + 0.01));
    if (sz < 0) board.rotation.y = Math.PI;
    g.add(board);
  }
  return g;
}

// Cổng Ngọc Sơn: the outer gate on Đinh Tiên Hoàng, where tickets are sold: two tall trụ biểu pillars
// with lantern tops, a roofed central gateway and walls bearing the big characters Phúc and Lộc
function buildNgocSonGate(m) {
  const g = new THREE.Group();
  const open = 3.4, pw = 1.0, d = 1.8;
  for (const sx of [1, -1]) {
    const pier = new THREE.Mesh(new THREE.BoxGeometry(pw, 6.6, d), m.wall);
    pier.position.set(sx * (open / 2 + pw / 2), 0.3, 0);
    g.add(pier);
    const px = sx * (open / 2 + pw + 3.0);
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.8, 7.0, 0.8), m.wall);
    shaft.position.set(px, 3.0, 0);
    const lantern = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.9, 1.05), m.wall);
    lantern.position.set(px, 6.95, 0);
    const lcap = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.18, 1.25), m.stone);
    lcap.position.set(px, 7.5, 0);
    const fin = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.7, 8), m.stone);
    fin.position.set(px, 7.95, 0);
    for (const sz of [1, -1]) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.3, 4.4, 0.04), m.red);
      strip.position.set(px, 3.2, sz * 0.42);
      g.add(strip);
    }
    const wall = new THREE.Mesh(new THREE.BoxGeometry(3.0, 2.8, 0.55), m.wall);
    wall.position.set(sx * (open / 2 + pw + 1.5), 1.2, 0);
    const wcap = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.18, 0.8), m.roofFlat);
    wcap.position.set(sx * (open / 2 + pw + 1.5), 2.68, 0);
    g.add(shaft, lantern, lcap, fin, wall, wcap);
    // the big Phúc / Lộc characters on the street face, mirrored on the courtyard face
    for (const sz of [1, -1]) {
      const ch = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.5), new THREE.MeshStandardMaterial({ map: charTex(sx > 0 ? '福' : '祿', '#efe3c4', '#9a1c14'), roughness: 0.9 }));
      ch.position.set(sx * (open / 2 + pw + 1.5), 1.35, sz * 0.29);
      if (sz < 0) ch.rotation.y = Math.PI;
      g.add(ch);
    }
  }
  const lintel = new THREE.Mesh(new THREE.BoxGeometry(open + 2 * pw + 0.2, 1.0, d + 0.2), m.wall);
  lintel.position.y = 3.9;
  g.add(lintel);
  for (const sz of [1, -1]) {
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.6), new THREE.MeshStandardMaterial({ map: charTex('玉山祠', '#8f1a12', '#f2c24a', 256, 64, 46), roughness: 0.6 }));
    sign.position.set(0, 3.9, sz * (d / 2 + 0.11));
    if (sz < 0) sign.rotation.y = Math.PI;
    g.add(sign);
  }
  const r1 = roofTier(open / 2 + pw + 0.7, d / 2 + 0.8, 1.0, 0.55, m);
  r1.position.y = 4.4;
  const up = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.0, 1.2), m.wall);
  up.position.y = 5.6;
  const r2 = roofTier(1.8, 1.0, 0.9, 0.55, m);
  r2.position.y = 6.1;
  g.add(r1, up, r2);
  return g;
}

// Tháp Bút on Núi Độc Tôn: a hill of stacked rocks (about 12 m across, 4 m high) with shrubs between
// the stones, and on top the square five-storey stone tower ending in a brush tip pointing at the
// sky; the three middle storeys carry the characters Tả Thanh Thiên on the side facing the path
function buildPenTower(m, faceX) {
  const g = new THREE.Group();
  let seed = 11;
  const r = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const rocks = [];
  const core = new THREE.CylinderGeometry(1.6, 5.6, 4.0, 14);
  core.translate(0, 2.0, 0);
  rocks.push(core.toNonIndexed());
  for (let k = 0; k < 90; k++) {
    const rr = 6 * Math.sqrt(r()), a = r() * Math.PI * 2;
    const y = 4.0 * Math.pow(Math.max(0, 1 - rr / 6.2), 0.85);
    const s = 0.55 + r() * 0.75;
    const geo = new THREE.IcosahedronGeometry(s, 0);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) pos.setXYZ(i, pos.getX(i) * (0.8 + r() * 0.5), pos.getY(i) * (0.6 + r() * 0.4), pos.getZ(i) * (0.8 + r() * 0.5));
    geo.rotateY(r() * 6.28);
    geo.translate(Math.cos(a) * rr, Math.max(0.2, y - 0.2), Math.sin(a) * rr);
    rocks.push(geo.index ? geo.toNonIndexed() : geo);
  }
  for (const gg of rocks) gg.deleteAttribute('uv');
  const rockGeo = mergeGeometries(rocks);
  rockGeo.computeVertexNormals();
  g.add(new THREE.Mesh(rockGeo, m.rock));
  // shrubs and ferns tucked between the stones
  const shrubs = [];
  for (let k = 0; k < 26; k++) {
    const rr = 1.5 + 4.2 * r(), a = r() * Math.PI * 2;
    const y = 4.0 * Math.pow(Math.max(0, 1 - rr / 6.2), 0.85);
    const geo = new THREE.IcosahedronGeometry(0.4 + r() * 0.45, 1);
    geo.scale(1.2, 0.8, 1.2);
    geo.translate(Math.cos(a) * rr, y + 0.25, Math.sin(a) * rr);
    shrubs.push(geo);
  }
  for (const gg of shrubs) gg.deleteAttribute('uv');
  g.add(new THREE.Mesh(mergeGeometries(shrubs), m.shrub));
  // the tower
  const base = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.4, 2.8), m.stone);
  base.position.y = 4.1;
  g.add(base);
  let y = 4.3;
  const chars = [null, '寫', '青', '天', null];
  const tiers = [[2.1, 1.9], [1.85, 1.75], [1.62, 1.65], [1.42, 1.55], [1.24, 1.45]];
  tiers.forEach(([w, h], i) => {
    const tier = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), m.tower);
    tier.position.y = y + h / 2;
    const eave = new THREE.Mesh(new THREE.BoxGeometry(w + 0.55, 0.2, w + 0.55), m.stone);
    eave.position.y = y + h + 0.1;
    const eave2 = new THREE.Mesh(new THREE.BoxGeometry(w + 0.3, 0.12, w + 0.3), m.stone);
    eave2.position.y = y + h - 0.04;
    g.add(tier, eave, eave2);
    if (chars[i]) {
      const pl = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.6, w * 0.6), new THREE.MeshStandardMaterial({ map: charTex(chars[i], '#8a877c', '#2b2a26'), roughness: 0.95 }));
      pl.position.set(faceX * (w / 2 + 0.01), y + h / 2, 0);
      pl.rotation.y = faceX * Math.PI / 2;
      g.add(pl);
    }
    y += h + 0.2;
  });
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.2, 0.45, 10), m.stone);
  shaft.position.y = y + 0.22;
  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.7, 10), m.stone);
  tip.position.y = y + 0.45 + 0.35;
  g.add(shaft, tip);
  return g;
}

// a screen panel on the walls beside Đài Nghiên: the dragon board and the tiger board
function boardPanel(ch) {
  return new THREE.MeshStandardMaterial({ map: charTex(ch, '#7e1a12', '#e9b949', 128, 128, 84), roughness: 0.6 });
}

function ticketBooth(m) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.5, 2.0), m.wall);
  body.position.y = 1.25;
  const win = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 0.8), new THREE.MeshStandardMaterial({ color: 0x24302e, roughness: 0.2, metalness: 0.3 }));
  win.position.set(0, 1.45, 1.01);
  const sill = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.08, 0.35), m.red);
  sill.position.set(0, 1.03, 1.1);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.36), new THREE.MeshStandardMaterial({ map: charTex('BÁN VÉ', '#8f1a12', '#ffffff', 256, 72, 40), roughness: 0.6 }));
  sign.position.set(0, 2.15, 1.01);
  const roof = roofTier(1.7, 1.4, 0.8, 0.4, m);
  roof.position.y = 2.5;
  g.add(body, win, sill, sign, roof);
  return g;
}

// The walled forecourt between Đinh Tiên Hoàng and the bridge, built in a frame whose +Z runs from the
// bridge head (z = 0) out to the street along the bridge's axis
function buildShoreEntrance(city, land, ox, oz, pen) {
  const m = gateMats();
  const g = new THREE.Group();
  g.position.set(land.x, 0, land.z);
  g.rotation.y = Math.atan2(ox, oz);
  const toWorld = (x, z) => ({ x: land.x + x * oz + z * ox, z: land.z - x * ox + z * oz });
  const px = (pen.x - land.x) * oz - (pen.z - land.z) * ox;
  const pz = (pen.x - land.x) * ox + (pen.z - land.z) * oz;
  const side = px >= 0 ? 1 : -1;
  const nearRoad = (x, z) => { const w = toWorld(x, z); return city.driveWays.some((wy) => wy.pts.some((p, i) => i > 0 && segDist(w.x, w.z, wy.pts[i - 1], p) < wy.width / 2 + 2.4)); };
  // the outer gate stands where the path meets the pavement
  let sg = pz + 10;
  for (let z = Math.max(8, pz - 4); z < pz + 40; z += 0.5) { if (nearRoad(0, z)) { sg = z - 1.2; break; } sg = z; }

  // a narrow walled walk from the outer (ticket) gate to the inner gate at the bridge head, both in
  // temple style; Tháp Bút on its rock hill and the Đài Nghiên arch stand outside the walls beside it
  const zi = 2.4;
  const hw = Math.max(2.6, Math.min(3.4, Math.abs(px) - 6.4));
  const gate = buildNgocSonGate(m);
  gate.position.z = sg;
  const inner = buildNgocSonGate(m);
  inner.position.z = zi;
  inner.scale.setScalar(0.85);
  g.add(gate, inner);
  const booth = ticketBooth(m);
  booth.position.set(-side * (hw + 2.2), 0, sg - 3.0);
  booth.rotation.y = -side * Math.PI / 2;
  g.add(booth);

  const tower = buildPenTower(m, -side);
  tower.position.set(px, 0, pz);
  g.add(tower);

  // Đài Nghiên outside the wall on the tower side, near the bridge head, on dry land
  const dx0 = side * (hw + 4.2);
  let dz = 9;
  for (let z = 7; z < pz - 9; z += 0.5) {
    if (![[-1.6, -1.2], [1.6, -1.2], [-1.6, 1.2], [1.6, 1.2]].some(([ex, ez]) => { const w = toWorld(dx0 + ex, z + ez); return city.isWater(w.x, w.z); })) { dz = z; break; }
  }
  const dn = buildDaiNghien(m);
  dn.position.set(dx0, 0, dz);
  g.add(dn);

  // stone-paved path from the outer gate to the bridge
  const path = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.06, Math.max(1, sg - zi)), m.paving);
  path.position.set(0, 0.03, (sg + zi) / 2);
  g.add(path);

  // the walls along both sides of the walk, between the two gates
  const wallGeos = [], capGeos = [];
  for (const sx of [1, -1]) {
    const ax = sx * hw, az = zi + 0.8, bz = sg - 0.8;
    const n = Math.max(1, Math.round((bz - az) / 1.5));
    for (let i = 0; i < n; i++) {
      const z0 = az + (bz - az) * i / n, z1 = az + (bz - az) * (i + 1) / n;
      const mid = toWorld(ax, (z0 + z1) / 2);
      if (city.isWater(mid.x, mid.z) || nearRoad(ax, (z0 + z1) / 2)) continue;
      wallGeos.push(beam(new THREE.Vector3(ax, 0.85, z0), new THREE.Vector3(ax, 0.85, z1), 0.45, 1.7));
      capGeos.push(beam(new THREE.Vector3(ax, 1.76, z0), new THREE.Vector3(ax, 1.76, z1), 0.72, 0.14));
    }
  }
  if (wallGeos.length) g.add(new THREE.Mesh(mergeGeometries(wallGeos), m.wall), new THREE.Mesh(mergeGeometries(capGeos), m.roofFlat));
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });

  // keep the park's trees off the path, the hill and the gates
  city.treeClear = city.treeClear || [];
  const clr = (x, z, r) => { const w = toWorld(x, z); city.treeClear.push({ x: w.x, z: w.z, r }); };
  for (let z = 0; z <= sg; z += 2.5) clr(0, z, 3.2);
  clr(px, pz, 7.5);
  clr(0, sg, 7);
  clr(0, zi, 6);
  clr(dx0, dz, 4);
  clr(-side * (hw + 2.2), sg - 3.0, 2.5);
  clr(0, 0, 11);   // nothing grows at the bridge foot: the bridge is seen clear from the shore
  return g;
}

// Nhà hàng Thủy Tạ: two-storey yellow lakeside pavilion on its OSM footprint, a tiled roof, and a
// terrace on posts out over the water with a white balustrade and café parasols
function buildThuyTa(city, pts) {
  const g = new THREE.Group();
  const wallTex = (() => {
    const c = document.createElement('canvas');
    c.width = 256; c.height = 256;
    const x = c.getContext('2d');
    x.fillStyle = '#efcf7a'; x.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 4000; i++) { const v = Math.random() * 255; x.fillStyle = `rgba(${v},${v},${v},0.05)`; x.fillRect(Math.random() * 256, Math.random() * 256, 2, 2); }
    // one floor per half texture: arched French windows with white frames and green shutters
    for (const y0 of [0, 128]) {
      x.fillStyle = '#f6f0e2'; x.fillRect(0, y0 + 118, 256, 10);
      for (let i = 0; i < 4; i++) {
        const cx = 32 + i * 64;
        x.fillStyle = '#f8f4ea';
        x.beginPath(); x.moveTo(cx - 20, y0 + 110); x.lineTo(cx - 20, y0 + 44); x.arc(cx, y0 + 44, 20, Math.PI, 0); x.lineTo(cx + 20, y0 + 110); x.fill();
        x.fillStyle = '#2d3b3a';
        x.beginPath(); x.moveTo(cx - 15, y0 + 108); x.lineTo(cx - 15, y0 + 46); x.arc(cx, y0 + 46, 15, Math.PI, 0); x.lineTo(cx + 15, y0 + 108); x.fill();
        x.fillStyle = '#5f8a6a'; x.fillRect(cx - 30, y0 + 50, 8, 58); x.fillRect(cx + 22, y0 + 50, 8, 58);
      }
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 4;
    return t;
  })();
  const H = 7.4;
  // walls: one quad per footprint edge, u in metres so the windows keep their size
  const pos = [], uv = [];
  let run = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1], L = Math.hypot(b.x - a.x, b.z - a.z);
    if (L < 0.05) continue;
    const u0 = run / 5, u1 = (run + L) / 5;
    run += L;
    pos.push(a.x, 0, a.z, b.x, 0, b.z, b.x, H, b.z, a.x, 0, a.z, b.x, H, b.z, a.x, H, a.z);
    uv.push(u0, 0, u1, 0, u1, 1, u0, 0, u1, 1, u0, 1);
  }
  const wg = new THREE.BufferGeometry();
  wg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  wg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  wg.computeVertexNormals();
  g.add(new THREE.Mesh(wg, new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.9, side: THREE.DoubleSide })));
  // roof: flat slab with a cornice, then a low tiled hip roof over the main body
  const shape = new THREE.Shape(pts.map((p) => new THREE.Vector2(p.x, -p.z)));
  const slab = new THREE.ExtrudeGeometry(shape, { depth: 0.45, bevelEnabled: true, bevelSize: 0.5, bevelThickness: 0.05, bevelSegments: 1 });
  slab.rotateX(-Math.PI / 2);
  slab.translate(0, H, 0);
  g.add(new THREE.Mesh(slab, new THREE.MeshStandardMaterial({ color: 0xf4ecda, roughness: 0.9 })));
  const o = obb(pts);
  const roofMat = new THREE.MeshStandardMaterial({ map: orangeTileTex(), color: 0xc98a6a, roughness: 0.7, side: THREE.DoubleSide });
  const hr = new THREE.Mesh(curvedHipRoof(Math.max(o.L, o.W) / 2 - 1.5, Math.min(o.L, o.W) / 2 - 1.2, 2.2, 0.35), roofMat);
  hr.position.set(o.x, H + 0.45, o.z);
  hr.rotation.y = o.rot + (o.W > o.L ? Math.PI / 2 : 0);
  g.add(hr);

  // terrace on the lake side of the long axis
  const ax = Math.cos(o.rot), az = -Math.sin(o.rot);     // long axis (local X of the obb)
  let nx = -az, nz = ax;
  if (!city.isWater(o.x + nx * (o.W / 2 + 4), o.z + nz * (o.W / 2 + 4))) { nx = -nx; nz = -nz; }
  const tw = 6.5, tl = o.L * 0.85;
  const tc = { x: o.x + nx * (o.W / 2 + tw / 2 - 0.5), z: o.z + nz * (o.W / 2 + tw / 2 - 0.5) };
  const terrace = new THREE.Group();
  const white = new THREE.MeshStandardMaterial({ color: 0xf2efe6, roughness: 0.8 });
  const deck = new THREE.Mesh(new THREE.BoxGeometry(tl, 0.3, tw), new THREE.MeshStandardMaterial({ map: plasterTex('#c9b8a0', false), roughness: 0.9 }));
  deck.position.y = 0.05;
  terrace.add(deck);
  const posts = [], rail = [];
  for (let x = -tl / 2 + 0.4; x <= tl / 2 - 0.3; x += 3) for (const z of [-tw / 2 + 0.6, tw / 2 - 0.3]) {
    posts.push(beam(new THREE.Vector3(x, 0, z), new THREE.Vector3(x, -2.6, z), 0.4, 0.4));
  }
  const balus = (a, b) => {
    const L = a.distanceTo(b), n = Math.max(2, Math.round(L / 0.35));
    for (let i = 0; i <= n; i++) {
      const p = a.clone().lerp(b, i / n);
      rail.push(beam(p.clone().setY(0.2), p.clone().setY(1.0), 0.09, 0.09));
    }
    rail.push(beam(a.clone().setY(1.05), b.clone().setY(1.05), 0.18, 0.1));
  };
  const c0 = new THREE.Vector3(-tl / 2, 0, -tw / 2 + 0.2), c1 = new THREE.Vector3(-tl / 2, 0, tw / 2), c2 = new THREE.Vector3(tl / 2, 0, tw / 2), c3 = new THREE.Vector3(tl / 2, 0, -tw / 2 + 0.2);
  balus(c0, c1); balus(c1, c2); balus(c2, c3);
  terrace.add(new THREE.Mesh(mergeGeometries(posts), white), new THREE.Mesh(mergeGeometries(rail), white));
  // parasols and tables
  const canvasMat = new THREE.MeshStandardMaterial({ color: 0xf5f1e4, roughness: 0.85, side: THREE.DoubleSide });
  const tableMat = new THREE.MeshStandardMaterial({ color: 0x6b4a32, roughness: 0.7 });
  for (let x = -tl / 2 + 2.5; x < tl / 2 - 1.5; x += 4.2) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.5, 6), tableMat);
    pole.position.set(x, 1.35, 0.6);
    const shade = new THREE.Mesh(new THREE.ConeGeometry(1.5, 0.55, 8, 1, true), canvasMat);
    shade.position.set(x, 2.55, 0.6);
    const table = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.06, 12), tableMat);
    table.position.set(x, 0.95, 0.6);
    terrace.add(pole, shade, table);
  }
  terrace.position.set(tc.x, 0, tc.z);
  terrace.rotation.y = Math.atan2(nx, nz);    // local +Z points out over the water
  g.add(terrace);
  g.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
  return g;
}

function buildNgocSon(city, o) {
  const solid = new THREE.Group(), decor = new THREE.Group();
  const mats = {
    roof: new THREE.MeshStandardMaterial({ map: orangeTileTex(), roughness: 0.62, side: THREE.DoubleSide }),
    ridge: new THREE.MeshStandardMaterial({ color: 0xb4482a, roughness: 0.7 }),
    wall: new THREE.MeshStandardMaterial({ map: plasterTex('#e2b45c', true), roughness: 0.9 }),
    red: new THREE.MeshStandardMaterial({ color: 0xb8261c, roughness: 0.5 }),
    stone: new THREE.MeshStandardMaterial({ map: plasterTex('#a29d92', true), roughness: 0.95 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x2a1c16, roughness: 1 }),
  };
  const isl = (city.islets || []).find((i) => pointIn(o.x, o.z, i.ring));
  const gy = isl ? isl.height(o.x, o.z) : 0.2;

  // axis of the complex: from the bridge's landing on the islet towards the temple
  const bridge = city.bridges.find((b) => /Thê Húc/i.test(b.tags.name || ''));
  let end = { x: o.x - 14, z: o.z }, dir = new THREE.Vector2(1, 0);
  if (bridge) {
    const p = bridge.pts, a = p[0], b = p[p.length - 1];
    const toA = Math.hypot(a.x - o.x, a.z - o.z), toB = Math.hypot(b.x - o.x, b.z - o.z);
    end = toA < toB ? a : b;
    const prev = toA < toB ? p[1] : p[p.length - 2];
    dir.set(end.x - prev.x, end.z - prev.z).normalize();
  }
  const yaw = Math.atan2(dir.x, dir.y);   // local +Z points away from the bridge

  // three halls one behind the other (front hall, the small middle hall, the rear sanctuary)
  const halls = new THREE.Group();
  for (const [w, d, wallH, tiers, z] of [[15, 6, 3.4, 2, -7], [8, 4, 3.0, 1, -1.2], [13, 6, 3.6, 2, 5.2]]) {
    const h = templeHall(w, d, wallH, tiers, mats);
    h.position.z = z;
    halls.add(h);
  }
  halls.position.set(o.x, gy, o.z);
  halls.rotation.y = yaw;
  solid.add(halls);

  // Đắc Nguyệt lâu: two-storey gate where the bridge lands; the path runs through its arch
  const gate = new THREE.Group();
  const open = 3.3, pierW = 1.5, depth = 3.6;
  for (const sx of [1, -1]) {
    const pier = new THREE.Mesh(new THREE.BoxGeometry(pierW, 6, depth), mats.wall);
    pier.position.set(sx * (open / 2 + pierW / 2), 0, 0);
    gate.add(pier);
  }
  const lintel = new THREE.Mesh(new THREE.BoxGeometry(open + 2 * pierW, 0.9, depth), mats.wall);
  lintel.position.y = 3.45;
  const r1 = roofTier(open / 2 + pierW + 1.0, depth / 2 + 1.0, 1.4, 0.7, mats);
  r1.position.y = 3.9;
  const upper = new THREE.Mesh(new THREE.BoxGeometry(3.6, 2.3, 2.6), mats.wall);
  upper.position.y = 5.3;
  for (const sz of [1, -1]) {
    const win = new THREE.Mesh(new THREE.CircleGeometry(0.55, 20), mats.dark);
    win.position.set(0, 5.3, sz * 1.31);
    win.rotation.y = sz > 0 ? 0 : Math.PI;
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.6, 0.09, 6, 20), mats.red);
    rim.position.copy(win.position);
    gate.add(win, rim);
  }
  for (const sx of [1, -1]) for (const sz of [1, -1]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 2.3, 8), mats.red);
    post.position.set(sx * 1.85, 5.3, sz * 1.35);
    gate.add(post);
  }
  const r2 = roofTier(2.7, 2.0, 1.6, 0.8, mats);
  r2.position.y = 6.4;
  gate.add(lintel, r1, upper, r2);
  gate.position.set(end.x + dir.x * 2.4, 0.2, end.z + dir.y * 2.4);
  gate.rotation.y = yaw;
  solid.add(gate);

  // low granite embankment all round the islet
  if (isl) {
    const kerb = [];
    const r = isl.ring;
    for (let i = 0; i < r.length; i++) {
      const a = r[i], b = r[(i + 1) % r.length];
      if (Math.hypot(b.x - a.x, b.z - a.z) < 0.05) continue;
      kerb.push(beam(new THREE.Vector3(a.x, -0.6, a.z), new THREE.Vector3(b.x, -0.6, b.z), 0.6, 0.8));
    }
    if (kerb.length) solid.add(new THREE.Mesh(mergeGeometries(kerb), mats.stone));
  }

  // the national flag on a tall pole beside the gate
  const px = end.x + dir.x * 4.5 - dir.y * 5.5, pz = end.z + dir.y * 4.5 + dir.x * 5.5;
  const py = isl ? isl.height(px, pz) : 0.2;
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 11, 8), new THREE.MeshStandardMaterial({ color: 0xd8d8d0, metalness: 0.5, roughness: 0.4 }));
  pole.position.set(px, py + 5.5, pz);
  const fg = new THREE.PlaneGeometry(2.4, 1.6, 12, 1);
  const fp = fg.attributes.position;
  for (let i = 0; i < fp.count; i++) { const x = fp.getX(i) + 1.2; fp.setZ(i, Math.sin(x * 2.2) * 0.12 * x); }
  fg.translate(1.2, 0, 0);
  fg.computeVertexNormals();
  const flag = new THREE.Mesh(fg, new THREE.MeshStandardMaterial({ map: flagTexture(), side: THREE.DoubleSide, roughness: 0.8 }));
  flag.position.set(px, py + 10.1, pz);
  flag.rotation.y = Math.atan2(dir.x, dir.y) + Math.PI / 2;
  decor.add(pole, flag);

  for (const g of [solid, decor]) g.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
  return { solid, decor };
}

// ---------- Tháp Rùa ----------
// Weathered grey-white stucco with black rain streaks and moss, from reference photos.
function towerTex() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#cfcbc0'; g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 30000; i++) { const v = 120 + Math.random() * 120; g.fillStyle = `rgba(${v},${v},${v - 6},0.08)`; g.fillRect(Math.random() * 512, Math.random() * 512, 2, 2); }
  for (let i = 0; i < 60; i++) {
    const x = Math.random() * 512, w = 2 + Math.random() * 14, y = Math.random() * 300, len = 80 + Math.random() * 400;
    const gr = g.createLinearGradient(0, y, 0, y + len);
    gr.addColorStop(0, `rgba(45,45,40,${0.15 + Math.random() * 0.3})`); gr.addColorStop(1, 'rgba(45,45,40,0)');
    g.fillStyle = gr; g.fillRect(x, y, w, len);
  }
  for (let i = 0; i < 40; i++) {
    g.fillStyle = `rgba(${70 + Math.random() * 20},${85 + Math.random() * 20},55,${0.08 + Math.random() * 0.15})`;
    g.beginPath(); g.ellipse(Math.random() * 512, 380 + Math.random() * 132, 10 + Math.random() * 40, 6 + Math.random() * 20, 0, 0, Math.PI * 2); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

// pointed (lancet) arch outline, bottom centre (cx, y0), width w, total height h
function lancet(cx, y0, w, h) {
  const a = w / 2, R = w * 1.25;
  const rise = Math.sqrt(R * R - (R - a) * (R - a));
  const spring = y0 + Math.max(0.05, h - rise);
  const pts = [new THREE.Vector2(cx - a, y0), new THREE.Vector2(cx + a, y0), new THREE.Vector2(cx + a, spring)];
  const phiApex = Math.acos((a - R) / R);
  const N = 10;
  // right arc: centre at (cx + a - R, spring), from angle 0 up to the apex
  for (let i = 1; i <= N; i++) {
    const phi = (Math.PI - phiApex) * (i / N);
    pts.push(new THREE.Vector2(cx + a - R + Math.cos(phi) * R, spring + Math.sin(phi) * R));
  }
  // left arc: centre at (cx - a + R, spring), from the apex down to angle PI
  for (let i = 1; i <= N; i++) {
    const phi = phiApex + (Math.PI - phiApex) * (i / N);
    pts.push(new THREE.Vector2(cx - a + R + Math.cos(phi) * R, spring + Math.sin(phi) * R));
  }
  return new THREE.Path(pts.reverse());
}

// a wall panel (in its local XY, thickness along Z, centred) pierced by openings
function piercedWall(width, height, thick, holes) {
  const s = new THREE.Shape([new THREE.Vector2(-width / 2, 0), new THREE.Vector2(width / 2, 0), new THREE.Vector2(width / 2, height), new THREE.Vector2(-width / 2, height)]);
  for (const h of holes) s.holes.push(h);
  const g = new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: false, curveSegments: 16 });
  g.translate(0, 0, -thick / 2);
  return g;
}

// one storey: four pierced walls, pilasters, cornice; long faces along local X at z = +-d/2
function storey(L, D, H, t, longHoles, shortHoles, pilastersLong, pilastersShort) {
  const geos = [];
  const front = piercedWall(L, H, t, longHoles(1)); front.translate(0, 0, D / 2 - t / 2); geos.push(front);
  const back = piercedWall(L, H, t, longHoles(-1)); back.rotateY(Math.PI); back.translate(0, 0, -D / 2 + t / 2); geos.push(back);
  for (const sd of [1, -1]) {
    const side = piercedWall(D - 2 * t, H, t, shortHoles());
    side.rotateY(sd * Math.PI / 2);
    side.translate(sd * (L / 2 - t / 2), 0, 0);
    geos.push(side);
  }
  for (const x of pilastersLong) for (const sd of [1, -1]) geos.push(new THREE.BoxGeometry(0.26, H, 0.1).translate(x, H / 2, sd * (D / 2 + 0.05)));
  for (const z of pilastersShort) for (const sd of [1, -1]) geos.push(new THREE.BoxGeometry(0.1, H, 0.26).translate(sd * (L / 2 + 0.05), H / 2, z));
  // string course at the arch springing + cornice at the top
  geos.push(new THREE.BoxGeometry(L + 0.12, 0.1, D + 0.12).translate(0, H * 0.18, 0));
  geos.push(new THREE.BoxGeometry(L + 0.34, 0.14, D + 0.34).translate(0, H + 0.07, 0));
  geos.push(new THREE.BoxGeometry(L + 0.22, 0.1, D + 0.22).translate(0, H - 0.05, 0));
  return geos.map((g) => (g.index ? g.toNonIndexed() : g));
}

function balustrade(L, D, y, h, spacing) {
  const geos = [];
  const post = (x, z) => geos.push(new THREE.CylinderGeometry(0.035, 0.05, h - 0.12, 6).translate(x, y + (h - 0.12) / 2 + 0.04, z));
  for (let x = -L / 2 + 0.15; x <= L / 2 - 0.15; x += spacing) { post(x, D / 2 - 0.08); post(x, -D / 2 + 0.08); }
  for (let z = -D / 2 + 0.15 + spacing; z <= D / 2 - 0.15 - spacing / 2; z += spacing) { post(L / 2 - 0.08, z); post(-L / 2 + 0.08, z); }
  for (const sd of [1, -1]) {
    geos.push(new THREE.BoxGeometry(L, 0.08, 0.16).translate(0, y + h - 0.04, sd * (D / 2 - 0.08)));
    geos.push(new THREE.BoxGeometry(0.16, 0.08, D).translate(sd * (L / 2 - 0.08), y + h - 0.04, 0));
    geos.push(new THREE.BoxGeometry(L, 0.06, 0.18).translate(0, y + 0.03, sd * (D / 2 - 0.08)));
    geos.push(new THREE.BoxGeometry(0.18, 0.06, D).translate(sd * (L / 2 - 0.08), y + 0.03, 0));
  }
  // corner piers with finials
  for (const sx of [1, -1]) for (const sz of [1, -1]) {
    geos.push(new THREE.BoxGeometry(0.28, h + 0.2, 0.28).translate(sx * (L / 2 - 0.1), y + (h + 0.2) / 2, sz * (D / 2 - 0.1)));
    geos.push(new THREE.ConeGeometry(0.13, 0.42, 4).rotateY(Math.PI / 4).translate(sx * (L / 2 - 0.1), y + h + 0.41, sz * (D / 2 - 0.1)));
  }
  return geos.map((g) => (g.index ? g.toNonIndexed() : g));
}

// small Vietnamese roof: concave slopes and upturned corners (đầu đao)
function curvedRoof(half, H, flick) {
  const rings = 7, M = 8;
  const verts = [];
  for (let k = 0; k <= rings; k++) {
    const f = k / rings;
    const hs = half * (1 - f) + 0.05;
    const y = H * Math.pow(f, 1.7);
    const ring = [];
    for (let side = 0; side < 4; side++) for (let i = 0; i < M; i++) {
      const t = -1 + (2 * i) / M;
      let x = t * hs, z = hs;
      const lift = flick * Math.pow(Math.abs(t), 4) * Math.pow(1 - f, 2);
      const ext = 1 + 0.12 * Math.pow(Math.abs(t), 4) * (1 - f);
      const ang = side * Math.PI / 2, c = Math.cos(ang), s = Math.sin(ang);
      ring.push(new THREE.Vector3((x * c + z * s) * ext, y + lift, (-x * s + z * c) * ext));
    }
    verts.push(ring);
  }
  const pos = [];
  const n = 4 * M;
  for (let k = 0; k < rings; k++) for (let i = 0; i < n; i++) {
    const a = verts[k][i], b = verts[k][(i + 1) % n], c = verts[k + 1][(i + 1) % n], d = verts[k + 1][i];
    for (const v of [a, c, b, a, d, c]) pos.push(v.x, v.y, v.z);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  const uv = [];
  for (let i = 0; i < pos.length; i += 3) uv.push(pos[i] * 0.8, pos[i + 2] * 0.8 + pos[i + 1]);
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

function buildTurtleTower(eastSign, groundY) {
  const plaster = weathered(new THREE.MeshStandardMaterial({ map: towerTex(), roughness: 0.95 }), { ground: groundY, floor: 2.6, strength: 0.9 });
  plaster.map.repeat.set(0.33, 0.33);
  const dark = new THREE.MeshStandardMaterial({ color: 0x15140f, roughness: 1 });
  const roofTiles = new THREE.MeshStandardMaterial({ map: oldTileTex(), roughness: 0.9, side: THREE.DoubleSide });
  const geos = [];
  const add = (list, y) => { for (const g of list) { g.translate(0, y, 0); geos.push(g); } };
  // plinth 0.8 m (part of it hidden in the mound) with steps down to the water on both long sides
  add([new THREE.BoxGeometry(6.9, 1.4, 5.2).translate(0, -0.1, 0).toNonIndexed()], 0);
  for (const sd of [1, -1]) for (let i = 0; i < 3; i++) add([new THREE.BoxGeometry(1.6, 0.2, 0.35).translate(0, 0.5 - i * 0.2, sd * (2.6 + 0.17 + i * 0.35)).toNonIndexed()], 0);
  // storey 1: 6.28 x 4.54, three arches E/W (centre one larger), two N/S
  const L1 = 6.28, D1 = 4.54, H1 = 2.75, t = 0.42;
  add(storey(L1, D1, H1, t,
    () => [lancet(0, 0.1, 1.15, 2.25), lancet(-1.95, 0.25, 0.78, 1.85), lancet(1.95, 0.25, 0.78, 1.85)],
    () => [lancet(-0.9, 0.25, 0.7, 1.8), lancet(0.9, 0.25, 0.7, 1.8)],
    [-3.0, -1.05, 1.05, 3.0], [-2.1, 0, 2.1]), 0.6);
  add(balustrade(L1 + 0.1, D1 + 0.1, 0.6 + H1 + 0.14, 0.55, 0.2), 0);
  // storey 2: 4.8 x 3.64
  const y2 = 0.6 + H1 + 0.14, L2 = 4.8, D2 = 3.64, H2 = 2.2;
  add(storey(L2, D2, H2, 0.36,
    () => [lancet(0, 0.1, 0.9, 1.75), lancet(-1.5, 0.2, 0.6, 1.45), lancet(1.5, 0.2, 0.6, 1.45)],
    () => [lancet(-0.7, 0.2, 0.55, 1.4), lancet(0.7, 0.2, 0.55, 1.4)],
    [-2.3, -0.8, 0.8, 2.3], [-1.65, 0, 1.65]), y2);
  add(balustrade(L2 + 0.1, D2 + 0.1, y2 + H2 + 0.14, 0.5, 0.2), 0);
  // storey 3: 2.97 x 1.9, round window (0.68 m) on the east face only
  const y3 = y2 + H2 + 0.14, L3 = 2.97, D3 = 1.9, H3 = 1.25;
  add(storey(L3, D3, H3, 0.3,
    (face) => (face === eastSign ? [new THREE.Path().absarc(0, 0.68, 0.34, 0, Math.PI * 2, true)] : []),
    () => [lancet(0, 0.25, 0.4, 0.8)],
    [-1.4, 1.4], []), y3);
  // top pavilion 2 m square with a curved roof
  const y4 = y3 + H3 + 0.14;
  for (const sx of [1, -1]) for (const sz of [1, -1]) add([new THREE.BoxGeometry(0.2, 0.55, 0.2).translate(sx * 0.85, 0.27, sz * 0.85).toNonIndexed()], y4);
  add([new THREE.BoxGeometry(1.5, 0.5, 1.5).translate(0, 0.25, 0).toNonIndexed()], y4);
  const body = new THREE.Mesh(mergeGeometries(geos), plaster);
  // dark interior behind the arches
  const inner = new THREE.Mesh(mergeGeometries([
    new THREE.BoxGeometry(L1 - 1.0, H1 - 0.1, D1 - 1.0).translate(0, 0.6 + H1 / 2, 0),
    new THREE.BoxGeometry(L2 - 0.85, H2 - 0.1, D2 - 0.85).translate(0, y2 + H2 / 2, 0),
    new THREE.BoxGeometry(L3 - 0.7, H3 - 0.1, D3 - 0.7).translate(0, y3 + H3 / 2, 0),
  ]), dark);
  const roof1 = new THREE.Mesh(curvedRoof(1.35, 0.55, 0.32), roofTiles);
  roof1.position.y = y4 + 0.5;
  const roof2 = new THREE.Mesh(curvedRoof(0.85, 0.5, 0.25), roofTiles);
  roof2.position.y = y4 + 0.85;
  const knob = new THREE.Mesh(mergeGeometries([
    new THREE.CylinderGeometry(0.06, 0.12, 0.3, 8).translate(0, 0.15, 0),
    new THREE.SphereGeometry(0.11, 10, 8).translate(0, 0.36, 0),
  ]), plaster);
  knob.position.y = y4 + 1.33;
  const t3 = new THREE.Group();
  t3.add(body, inner, roof1, roof2, knob);
  t3.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
  return t3;
}

function oldTileTex() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#5b4a40'; g.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 8) {
    for (let x = (y / 8) % 2 ? 4 : 0; x < 128; x += 8) {
      const v = Math.random();
      g.fillStyle = `rgba(${90 + v * 40},${70 + v * 30},${55 + v * 20},0.7)`; g.fillRect(x, y, 7, 7);
    }
    g.fillStyle = 'rgba(0,0,0,0.4)'; g.fillRect(0, y + 7, 128, 1);
  }
  for (let i = 0; i < 30; i++) { g.fillStyle = `rgba(70,90,50,${0.15 + Math.random() * 0.25})`; g.fillRect(Math.random() * 128, Math.random() * 128, 6 + Math.random() * 20, 4 + Math.random() * 10); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// Tượng đài Lý Thái Tổ: a bronze emperor in court robes and the flat-topped crown, the scroll of the
// Chiếu dời đô in his right hand and his left hand held out open, on a granite pedestal above a stepped
// plaza. Built by hand (no free model of it can be downloaded). Faces local +Z.
function buildLyThaiTo() {
  const g = new THREE.Group();
  const granite = new THREE.MeshStandardMaterial({ map: plasterTex('#8d8a84', false), roughness: 0.8 });
  const paving = new THREE.MeshStandardMaterial({ color: 0x9b968c, roughness: 0.9 });
  const bronze = new THREE.MeshStandardMaterial({ color: 0x7a5530, metalness: 0.75, roughness: 0.38 });
  const box = (w, h, d, m, x, y, z) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); g.add(b); return b; };
  // stepped plaza
  [[13, 0.3], [10.6, 0.3], [8.4, 0.3]].forEach(([w, h], i) => box(w, h, w, paving, 0, 0.15 + i * 0.3, 0));
  // pedestal: plinth, die, cornice
  box(4.2, 0.6, 4.2, granite, 0, 1.2, 0);
  box(3.4, 2.6, 3.4, granite, 0, 2.8, 0);
  box(3.9, 0.35, 3.9, granite, 0, 4.25, 0);
  const base = 4.42;   // top of the pedestal

  const fig = new THREE.Group();
  fig.position.y = base;
  g.add(fig);
  const put = (geo, x, y, z) => { const m = new THREE.Mesh(geo, bronze); m.position.set(x, y, z); fig.add(m); return m; };
  const limb = (a, b, r0, r1) => {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), L = A.distanceTo(B);
    const m = put(new THREE.CylinderGeometry(r1, r0, L, 12), 0, 0, 0);
    m.position.copy(A).add(B).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.sub(A).normalize());
    return m;
  };
  // bronze plinth slab under the feet
  put(new THREE.BoxGeometry(2.3, 0.25, 1.9), 0, 0.12, 0);
  // long robe, flaring to the hem, a little deeper in front than behind
  const robe = put(new THREE.LatheGeometry([
    [0, 0.25], [1.0, 0.25], [1.02, 0.45], [0.92, 1.2], [0.78, 2.0], [0.62, 2.7], [0.58, 3.05], [0.66, 3.6], [0.78, 4.15], [0.6, 4.4], [0.25, 4.55], [0, 4.56],
  ].map(([r, y]) => new THREE.Vector2(r, y)), 36), 0, 0, 0);
  robe.scale.set(1.08, 1, 0.82);
  // front apron panel and the belt
  const apron = put(new THREE.BoxGeometry(0.75, 2.5, 0.12), 0, 1.65, 0.72);
  apron.rotation.x = -0.12;
  const belt = put(new THREE.TorusGeometry(0.6, 0.07, 8, 32), 0, 3.05, 0);
  belt.rotation.x = Math.PI / 2; belt.scale.set(1.08, 0.82, 1);
  put(new THREE.BoxGeometry(0.5, 0.42, 0.1), 0, 3.0, 0.53);   // belt plaque
  // shoes peeping out under the hem
  for (const sx of [-1, 1]) put(new THREE.BoxGeometry(0.32, 0.22, 0.55), sx * 0.3, 0.36, 0.78);
  // collar, neck, head, beard
  put(new THREE.TorusGeometry(0.3, 0.08, 8, 24), 0, 4.45, 0.04).rotation.x = Math.PI / 2;
  put(new THREE.CylinderGeometry(0.18, 0.2, 0.3, 12), 0, 4.62, 0);
  const head = put(new THREE.SphereGeometry(0.34, 20, 16), 0, 4.98, 0.02);
  head.scale.set(0.92, 1.12, 1);
  put(new THREE.ConeGeometry(0.16, 0.42, 10), 0, 4.66, 0.24).rotation.x = Math.PI;   // beard
  put(new THREE.BoxGeometry(0.36, 0.05, 0.06), 0, 4.9, 0.33);   // moustache
  put(new THREE.BoxGeometry(0.08, 0.12, 0.1), 0, 4.98, 0.35);   // nose
  for (const sx of [-1, 1]) put(new THREE.SphereGeometry(0.07, 8, 6), sx * 0.32, 4.98, 0);   // ears
  // crown: a cap with the flat board (mũ bình thiên) on top
  put(new THREE.CylinderGeometry(0.33, 0.35, 0.38, 20), 0, 5.32, 0);
  put(new THREE.BoxGeometry(0.62, 0.06, 0.8), 0, 5.54, 0.02);
  put(new THREE.BoxGeometry(0.06, 0.1, 0.06), 0, 5.6, 0.02);
  // right arm (−X): elbow at the side, hand at the chest holding the rolled edict upright
  limb([-0.72, 4.2, 0], [-0.86, 3.4, 0.12], 0.2, 0.18);
  limb([-0.86, 3.4, 0.12], [-0.42, 3.72, 0.62], 0.17, 0.12);
  put(new THREE.SphereGeometry(0.12, 10, 8), -0.4, 3.74, 0.66);
  const scroll = put(new THREE.CylinderGeometry(0.09, 0.09, 1.0, 12), -0.38, 4.05, 0.7);
  scroll.rotation.z = 0.25;
  // wide sleeve hanging from the right forearm
  const sl = put(new THREE.ConeGeometry(0.42, 1.6, 16, 1, true), -0.82, 2.95, 0.28);
  sl.material = bronze; sl.rotation.z = -0.15; sl.scale.z = 0.6;
  // left arm (+X): reaching forward and out, palm open and up
  limb([0.72, 4.2, 0], [0.92, 3.45, 0.1], 0.2, 0.18);
  limb([0.92, 3.45, 0.1], [1.25, 3.55, 0.78], 0.17, 0.12);
  const palm = put(new THREE.BoxGeometry(0.22, 0.07, 0.3), 1.3, 3.56, 0.92);
  palm.rotation.set(0.1, -0.4, -0.25);
  for (let i = 0; i < 4; i++) put(new THREE.BoxGeometry(0.045, 0.045, 0.2), 1.22 + i * 0.05, 3.57, 1.12 - i * 0.02).rotation.y = -0.4;
  const sl2 = put(new THREE.ConeGeometry(0.4, 1.4, 16, 1, true), 1.02, 3.0, 0.38);
  sl2.rotation.z = 0.2; sl2.scale.z = 0.6;
  for (const m of [sl, sl2]) m.material = new THREE.MeshStandardMaterial({ color: 0x7a5530, metalness: 0.75, roughness: 0.38, side: THREE.DoubleSide });

  // The sculpted bronze made in Blender (art/lythaito): long robe with folds, drooping
  // sleeves, crossed collar, jade belt, crown with the flat board and bead strings, beard, the rolled
  // edict in the right hand and the left palm held out; dark patina baked into vertex colours.
  // 5.6 m tall, base at y = 0, facing +Z like the figure above, which stays until it loads.
  loadGLB('lythaito.glb').then((gltf) => {
    if (!gltf) return;
    const s = gltf.scene;
    s.traverse((m) => {
      if (!m.isMesh) return;
      m.castShadow = true; m.receiveShadow = true;
      m.material.vertexColors = true;
      m.material.envMapIntensity = 1.3;
    });
    s.position.y = base;
    for (const c of [...fig.children]) fig.remove(c);
    fig.position.y = 0;
    fig.add(s);
  });

  g.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
  return g;
}

// ---------------------------------------------------------------------------------------------
// Lakeside landmarks of the east and south shores and the north square

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}
function grain(g, w, h, n, a) {
  for (let i = 0; i < n; i++) { const v = Math.random() * 255; g.fillStyle = `rgba(${v},${v},${v},${a})`; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
}
function linesTex(lines, bg, fg, w, h, font) {
  return canvasTex(w, h, (g) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.fillStyle = fg; g.font = `bold ${font}px serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    lines.forEach((l, i) => g.fillText(l, w / 2, (h * (i + 0.5)) / lines.length));
  });
}
// one quad per footprint edge; u counts bays of bayW metres, v runs 0..vRep from y0 to y1
function ringWalls(pts, y0, y1, bayW, vRep, mat) {
  // wind the ring so u runs left to right seen from outside (lettering reads the right way round)
  let area = 0;
  for (let i = 0; i < pts.length - 1; i++) area += pts[i].x * pts[i + 1].z - pts[i + 1].x * pts[i].z;
  if (area > 0) pts = pts.slice().reverse();
  const pos = [], uv = [];
  let u = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1], L = Math.hypot(b.x - a.x, b.z - a.z);
    if (L < 0.05) continue;
    const u0 = u, u1 = u + Math.max(L < 2 ? 0.25 : 1, Math.round(L / bayW));
    u = u1;
    pos.push(a.x, y0, a.z, b.x, y0, b.z, b.x, y1, b.z, a.x, y0, a.z, b.x, y1, b.z, a.x, y1, a.z);
    uv.push(u0, 0, u1, 0, u1, vRep, u0, 0, u1, vRep, u0, vRep);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  mat.side = THREE.DoubleSide;
  return new THREE.Mesh(g, mat);
}
function roofSlab(pts, y, thick, mat, bevel = 0) {
  const shape = new THREE.Shape(pts.map((p) => new THREE.Vector2(p.x, -p.z)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: 0.05, bevelSegments: 1 });
  g.rotateX(-Math.PI / 2);
  g.translate(0, y, 0);
  return new THREE.Mesh(g, mat);
}
function centroidOf(pts) {
  const n = pts.length;
  const q = n > 1 && pts[0].x === pts[n - 1].x && pts[0].z === pts[n - 1].z ? pts.slice(0, -1) : pts;
  return { x: q.reduce((a, p) => a + p.x, 0) / q.length, z: q.reduce((a, p) => a + p.z, 0) / q.length };
}
// the edge whose outward side best faces dir (unit {x,z}), favouring long edges
function faceEdge(pts, dir, minLen = 8) {
  const c = centroidOf(pts);
  let best = null;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1], L = Math.hypot(b.x - a.x, b.z - a.z);
    if (L < minLen) continue;
    const tx = (b.x - a.x) / L, tz = (b.z - a.z) / L;
    let nx = tz, nz = -tx;
    const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
    if ((mx - c.x) * nx + (mz - c.z) * nz < 0) { nx = -nx; nz = -nz; }
    const score = (nx * dir.x + nz * dir.z) * Math.sqrt(L);
    if (!best || score > best.score) best = { score, x: mx, z: mz, tx, tz, nx, nz, L };
  }
  return best;
}
const yawOf = (nx, nz) => Math.atan2(nx, nz);   // rotation.y that turns local +Z to (nx, nz)

function brickTex() {
  return canvasTex(256, 256, (g) => {
    g.fillStyle = '#6f5f52'; g.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 16) {
      for (let x = (y / 16) % 2 ? -16 : 0; x < 256; x += 32) {
        const v = 95 + Math.random() * 40;
        g.fillStyle = `rgb(${v + 18},${v + 2},${v - 12})`;
        g.fillRect(x + 1, y + 1, 30, 14);
      }
    }
    grain(g, 256, 256, 6000, 0.08);
    for (let i = 0; i < 30; i++) { g.fillStyle = `rgba(40,45,35,${0.08 + Math.random() * 0.14})`; g.fillRect(Math.random() * 256, 100 + Math.random() * 156, 8 + Math.random() * 24, 256); }
  });
}

// Tháp Hòa Phong: the three-storey brick gate tower left of Báo Ân pagoda. Square plan, a round-arched
// passage through each face of the ground storey, stone nghê on the corners of the second, the name
// plaque on the third and a stone gourd on top.
function buildHoaPhong(sp) {
  const o = obb(sp.pts);
  const g = new THREE.Group();
  const tex = brickTex();
  const brickBox = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95 });
  const extTex = tex.clone();
  extTex.repeat.set(0.8, 0.8);
  const brickExt = new THREE.MeshStandardMaterial({ map: extTex, roughness: 0.95 });
  const ledge = new THREE.MeshStandardMaterial({ color: 0x5f554b, roughness: 1 });
  const stone = new THREE.MeshStandardMaterial({ color: 0x6d6a62, roughness: 1, flatShading: true });
  const B = 4.4, T = 0.55, H1 = 4.2, aw = 0.85, spring = 2.3;
  const face = (w) => {
    const s = new THREE.Shape();
    s.moveTo(-w / 2, 0); s.lineTo(-aw, 0); s.lineTo(-aw, spring);
    s.absarc(0, spring, aw, Math.PI, 0, true);
    s.lineTo(aw, 0); s.lineTo(w / 2, 0); s.lineTo(w / 2, H1); s.lineTo(-w / 2, H1); s.closePath();
    return new THREE.ExtrudeGeometry(s, { depth: T, bevelEnabled: false, curveSegments: 12 });
  };
  for (let k = 0; k < 4; k++) {
    const w = k % 2 ? B - 2 * T : B;
    const m = new THREE.Mesh(face(w), brickExt);
    const a = (k * Math.PI) / 2;
    m.position.set(Math.sin(a) * (B / 2 - T), 0, Math.cos(a) * (B / 2 - T));
    m.rotation.y = a;
    g.add(m);
  }
  const box = (w, h, d, y, mat = brickBox) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.y = y + h / 2; g.add(m); return m; };
  box(B, 0.3, B, H1 - 0.3);
  box(B + 0.5, 0.32, B + 0.5, H1, ledge);
  const H2 = 2.3, y2 = H1 + 0.32;
  box(3.0, H2, 3.0, y2);
  box(3.5, 0.28, 3.5, y2 + H2, ledge);
  const H3 = 1.8, y3 = y2 + H2 + 0.28;
  box(2.2, H3, 2.2, y3);
  box(2.7, 0.28, 2.7, y3 + H3, ledge);
  const y4 = y3 + H3 + 0.28;
  box(0.9, 0.4, 0.9, y4, ledge);
  const gourd = new THREE.Mesh(new THREE.SphereGeometry(0.36, 14, 10), stone);
  gourd.position.y = y4 + 0.4 + 0.33;
  const gourd2 = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 8), stone);
  gourd2.position.y = gourd.position.y + 0.48;
  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.35, 8), stone);
  tip.position.y = gourd2.position.y + 0.3;
  g.add(gourd, gourd2, tip);
  // recessed panels, the name plaque, the gate plaques and the corner nghê
  const panelMat = new THREE.MeshStandardMaterial({ color: 0x4a4038, roughness: 1 });
  const plaque = new THREE.MeshStandardMaterial({ map: linesTex(['和風塔'], '#5b5047', '#d9cfb8', 256, 96, 70), roughness: 0.9 });
  const gatePl = new THREE.MeshStandardMaterial({ map: linesTex(['報恩門'], '#6a5e52', '#e2d8c2', 256, 96, 70), roughness: 0.9 });
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2, s = Math.sin(a), c = Math.cos(a);
    const p2 = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 1.5), panelMat);
    p2.position.set(s * 1.51, y2 + H2 / 2, c * 1.51); p2.rotation.y = a;
    const p3 = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.55), plaque);
    p3.position.set(s * 1.11, y3 + H3 / 2, c * 1.11); p3.rotation.y = a;
    const p1 = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 0.5), gatePl);
    p1.position.set(s * (B / 2 + 0.01), spring + aw + 0.55, c * (B / 2 + 0.01)); p1.rotation.y = a;
    g.add(p2, p3, p1);
    const ca = a + Math.PI / 4, cr = Math.SQRT2 * (B / 2 - 0.05);
    const ng = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.4, 0.7), stone); body.position.y = 0.2;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6), stone); head.position.set(0, 0.55, 0.28);
    const mane = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.3, 6), stone); mane.position.set(0, 0.42, -0.3); mane.rotation.x = -1.1;
    ng.add(body, head, mane);
    ng.position.set(Math.sin(ca) * cr, H1 + 0.32, Math.cos(ca) * cr);
    ng.rotation.y = ca;
    g.add(ng);
  }
  g.position.set(o.x, 0, o.z);
  g.rotation.y = o.rot;
  g.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
  return g;
}

// Bưu điện Hà Nội: a long five-storey white block facing the lake, a glazed lattice in the middle of the
// front, a sign and a four-faced clock tower on the roof, and tall columns round the Đinh Lễ corner.
function postFacadeTex() {
  return canvasTex(128, 128, (g) => {
    g.fillStyle = '#e9e7e0'; g.fillRect(0, 0, 128, 128);
    grain(g, 128, 128, 1500, 0.05);
    g.fillStyle = '#d2cfc6'; g.fillRect(0, 0, 10, 128); g.fillRect(118, 0, 10, 128);
    g.fillStyle = '#2b3338'; g.fillRect(24, 26, 80, 66);
    g.fillStyle = '#e9e7e0'; g.fillRect(62, 26, 4, 66); g.fillRect(24, 56, 80, 3);
    g.fillStyle = 'rgba(160,190,205,0.25)'; g.fillRect(26, 28, 34, 26);
    g.fillStyle = '#cfccc3'; g.fillRect(16, 96, 96, 8);
    g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(16, 104, 96, 4);
  });
}
function postGroundTex() {
  return canvasTex(128, 128, (g) => {
    g.fillStyle = '#d8c79f'; g.fillRect(0, 0, 128, 128);
    grain(g, 128, 128, 1500, 0.06);
    g.fillStyle = '#20262a'; g.fillRect(16, 22, 96, 96);
    g.fillStyle = '#d8c79f'; g.fillRect(62, 22, 4, 96);
    g.fillStyle = 'rgba(255,220,150,0.35)'; g.fillRect(18, 70, 42, 46); g.fillRect(68, 70, 42, 46);
    g.fillStyle = '#bfae86'; g.fillRect(0, 0, 128, 10);
  });
}
function latticeTex() {
  return canvasTex(256, 256, (g) => {
    g.fillStyle = '#f1efe9'; g.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 16) for (let x = 0; x < 256; x += 16) { g.fillStyle = (x + y) % 32 ? '#3a454b' : '#46535a'; g.fillRect(x + 3, y + 3, 10, 10); }
  });
}
function clockTex() {
  return canvasTex(128, 128, (g) => {
    g.fillStyle = '#20262c'; g.fillRect(0, 0, 128, 128);
    g.fillStyle = '#f4f2ea'; g.beginPath(); g.arc(64, 64, 52, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#1a1a1a'; g.lineWidth = 5;
    for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; g.beginPath(); g.moveTo(64 + Math.sin(a) * 40, 64 - Math.cos(a) * 40); g.lineTo(64 + Math.sin(a) * 48, 64 - Math.cos(a) * 48); g.stroke(); }
    g.lineWidth = 6; g.beginPath(); g.moveTo(64, 64); g.lineTo(64 - 22, 64 - 14); g.stroke();
    g.lineWidth = 4; g.beginPath(); g.moveTo(64, 64); g.lineTo(64 + 26, 64 - 30); g.stroke();
  });
}
function buildPostOffice(sp) {
  const pts = sp.pts, H = 19, G = 4.2;
  const g = new THREE.Group();
  const upper = new THREE.MeshStandardMaterial({ map: postFacadeTex(), roughness: 0.85 });
  const ground = new THREE.MeshStandardMaterial({ map: postGroundTex(), roughness: 0.85 });
  const white = new THREE.MeshStandardMaterial({ color: 0xeeece6, roughness: 0.8 });
  g.add(ringWalls(pts, 0, G, 4, 1, ground), ringWalls(pts, G, H, 4, 4, upper));
  g.add(roofSlab(pts, H, 0.5, new THREE.MeshStandardMaterial({ color: 0xcfcdc6, roughness: 0.95 }), 0.35));
  g.add(roofSlab(pts, G - 0.15, 0.3, white, 0.3));
  // the front faces the lake (world +X is west)
  const f = faceEdge(pts, { x: 1, z: 0 }, 20);
  if (f) {
    const fr = new THREE.Group();
    fr.position.set(f.x, 0, f.z);
    fr.rotation.y = yawOf(f.nx, f.nz);
    const latTex = latticeTex();
    latTex.repeat.set(3, 3);
    const lat = new THREE.Mesh(new THREE.PlaneGeometry(13, H - G - 2.2), new THREE.MeshStandardMaterial({ map: latTex, roughness: 0.6 }));
    lat.position.set(0, G + (H - G - 2.2) / 2 + 0.4, 0.2);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(13.8, H - G - 1.6, 0.35), white);
    frame.position.set(0, G + (H - G - 1.6) / 2 + 0.1, 0.0);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(17, 2.6), new THREE.MeshStandardMaterial({ map: linesTex(['BƯU ĐIỆN HÀ NỘI'], '#f7f7f4', '#1c3f9e', 1024, 160, 110), roughness: 0.5, side: THREE.DoubleSide }));
    sign.position.set(0, H + 2.3, -2.0);
    const signFrame = new THREE.Mesh(new THREE.BoxGeometry(17.4, 3.0, 0.3), new THREE.MeshStandardMaterial({ color: 0x8c9096, roughness: 0.5, metalness: 0.4 }));
    signFrame.position.set(0, H + 2.3, -2.2);
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(1.8, 7.5, 1.8), white);
    shaft.position.set(0, H + 3.75, -7);
    const ck = new THREE.Group();
    ck.position.set(0, H + 8.6, -7);
    ck.add(new THREE.Mesh(new THREE.BoxGeometry(2.8, 2.8, 2.8), new THREE.MeshStandardMaterial({ color: 0x3b4248, roughness: 0.6 })));
    const face = new THREE.MeshStandardMaterial({ map: clockTex(), roughness: 0.5 });
    for (let k = 0; k < 4; k++) { const a = (k * Math.PI) / 2; const p = new THREE.Mesh(new THREE.PlaneGeometry(2.5, 2.5), face); p.position.set(Math.sin(a) * 1.42, 0, Math.cos(a) * 1.42); p.rotation.y = a; ck.add(p); }
    const cap = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.35, 3.2), white); cap.position.y = 1.6;
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 3, 6), new THREE.MeshStandardMaterial({ color: 0x888888, metalness: 0.6 })); mast.position.y = 3.2;
    ck.add(cap, mast);
    fr.add(lat, frame, sign, signFrame, shaft, ck);
    g.add(fr);
  }
  // colonnade round the rounded corner on Đinh Lễ: footprint vertices on the curve (short edges)
  const corner = [];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1], b = pts[i], c = pts[i + 1];
    if (Math.hypot(b.x - a.x, b.z - a.z) < 4 && Math.hypot(c.x - b.x, c.z - b.z) < 4) corner.push(b);
  }
  if (corner.length >= 3) {
    const cc = centroidOf(pts);
    const col = new THREE.CylinderGeometry(0.42, 0.48, 12.5, 16);
    for (const p of corner) {
      const dx = p.x - cc.x, dz = p.z - cc.z, d = Math.hypot(dx, dz);
      const m = new THREE.Mesh(col, white);
      m.position.set(p.x + (dx / d) * 1.6, 6.25, p.z + (dz / d) * 1.6);
      g.add(m);
    }
    const c0 = corner[0], c1 = corner[corner.length - 1];
    const mid = { x: (c0.x + c1.x) / 2, z: (c0.z + c1.z) / 2 };
    const steps = new THREE.Mesh(new THREE.BoxGeometry(9, 0.5, 3), new THREE.MeshStandardMaterial({ color: 0x9a3b2c, roughness: 0.9 }));
    const dx = mid.x - cc.x, dz = mid.z - cc.z, d = Math.hypot(dx, dz);
    steps.position.set(mid.x + (dx / d) * 1.2, 0.25, mid.z + (dz / d) * 1.2);
    steps.rotation.y = yawOf(dx / d, dz / d);
    g.add(steps);
  }
  g.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
  return g;
}

// Tràng Tiền Plaza: cream neoclassical department store. Tall arched shop windows glowing on the
// ground floor, white pilasters and balconied windows above, a heavy cornice and a slate mansard.
function plazaFacadeTex() {
  const W = 128, Hp = 540, mpx = Hp / 19;   // the texture spans the whole 19 m height
  return canvasTex(W, Hp, (g) => {
    const Y = (h) => Hp - h * mpx;
    g.fillStyle = '#efe3c8'; g.fillRect(0, 0, W, Hp);
    grain(g, W, Hp, 4000, 0.035);
    g.fillStyle = '#d9c9a6'; g.fillRect(0, Y(5.4), W, 5.4 * mpx);
    const gw = g.createLinearGradient(0, Y(4.6), 0, Y(0.4));
    gw.addColorStop(0, '#f6dfae'); gw.addColorStop(1, '#b98a4e');
    g.fillStyle = '#b08d4c';
    g.beginPath(); g.moveTo(14, Y(0.3)); g.lineTo(14, Y(3.3)); g.arc(W / 2, Y(3.3), W / 2 - 14, Math.PI, 0); g.lineTo(W - 14, Y(0.3)); g.fill();
    g.fillStyle = gw;
    g.beginPath(); g.moveTo(19, Y(0.4)); g.lineTo(19, Y(3.3)); g.arc(W / 2, Y(3.3), W / 2 - 19, Math.PI, 0); g.lineTo(W - 19, Y(0.4)); g.fill();
    g.fillStyle = 'rgba(40,30,20,0.5)'; g.fillRect(40, Y(1.9), 14, 1.5 * mpx); g.fillRect(74, Y(1.6), 18, 1.2 * mpx);
    g.fillStyle = '#b08d4c'; g.fillRect(19, Y(3.3), W - 38, 3);
    g.fillStyle = '#fbf6ea'; g.fillRect(0, Y(5.9), W, 0.5 * mpx);
    g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(0, Y(5.4), W, 4);
    g.fillStyle = '#f8f1e2'; g.fillRect(0, Y(16.4), 12, (16.4 - 5.9) * mpx); g.fillRect(W - 12, Y(16.4), 12, (16.4 - 5.9) * mpx);
    g.fillStyle = 'rgba(0,0,0,0.08)'; g.fillRect(12, Y(16.4), 3, (16.4 - 5.9) * mpx);
    for (let f = 0; f < 4; f++) {
      const y0 = 6.3 + f * 2.6;
      g.fillStyle = '#fbf8f0'; g.fillRect(36, Y(y0 + 2.1), 56, 2.0 * mpx);
      g.fillStyle = '#2f3a40'; g.fillRect(41, Y(y0 + 1.95), 46, 1.8 * mpx);
      g.fillStyle = 'rgba(170,200,215,0.3)'; g.fillRect(43, Y(y0 + 1.9), 20, 0.8 * mpx);
      g.fillStyle = '#fbf8f0'; g.fillRect(62, Y(y0 + 1.95), 4, 1.8 * mpx);
      if (f < 3) { g.fillStyle = '#fbf8f0'; g.fillRect(32, Y(y0 + 2.35), 64, 6); }
      g.fillStyle = '#e5dcc8'; for (let x = 34; x < 94; x += 6) g.fillRect(x, Y(y0 + 0.15), 3, 0.35 * mpx);
      g.fillStyle = '#fbf8f0'; g.fillRect(30, Y(y0 + 0.2), 68, 4);
    }
    g.fillStyle = '#fffaf0'; g.fillRect(0, Y(17.0), W, 0.6 * mpx);
    g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(0, Y(16.4), W, 5);
    g.fillStyle = '#4c535b'; g.fillRect(0, 0, W, Y(17.0));
    g.fillStyle = 'rgba(255,255,255,0.05)'; for (let y = 2; y < Y(17.0); y += 6) g.fillRect(0, y, W, 1);
    g.fillStyle = '#efe3c8'; g.fillRect(48, Y(18.6), 32, 1.4 * mpx);
    g.fillStyle = '#2f3a40'; g.fillRect(53, Y(18.4), 22, 1.1 * mpx);
  });
}
function buildTrangTien(sp) {
  const pts = sp.pts, H = 19;
  const g = new THREE.Group();
  const facade = new THREE.MeshStandardMaterial({ map: plazaFacadeTex(), roughness: 0.75 });
  g.add(ringWalls(pts, 0, H, 4.5, 1, facade));
  g.add(roofSlab(pts, H, 0.4, new THREE.MeshStandardMaterial({ color: 0x5a6068, roughness: 0.9 })));
  const cream = new THREE.MeshStandardMaterial({ color: 0xf6eedc, roughness: 0.7 });
  g.add(roofSlab(pts, 16.4, 0.55, cream, 0.45));
  g.add(roofSlab(pts, 5.4, 0.3, cream, 0.3));
  // grand entrances: the main one on the lake side (north, +Z) under the gilt name, another on Hàng Bài (east)
  const fN = faceEdge(pts, { x: 0, z: 1 }, 12);
  if (fN) g.add(plazaEntrance(fN, true));
  const fE = faceEdge(pts, { x: -1, z: 0 }, 20);
  if (fE && (!fN || Math.hypot(fE.x - fN.x, fE.z - fN.z) > 5)) g.add(plazaEntrance(fE, true));
  g.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
  return g;
}

// a gable roof along local X with brick "bít đốc" gable walls standing proud of the tiles at both ends
function gableRoof(L, W, H, m) {
  const grp = new THREE.Group();
  const ov = 0.6;
  const tri = new THREE.Shape();
  tri.moveTo(-W / 2 - ov, -0.25); tri.lineTo(W / 2 + ov, -0.25); tri.lineTo(0, H); tri.closePath();
  const rg = new THREE.ExtrudeGeometry(tri, { depth: L, bevelEnabled: false });
  rg.rotateY(Math.PI / 2);
  rg.translate(-L / 2, 0, 0);
  grp.add(new THREE.Mesh(rg, m.roof));
  const ridge = new THREE.Mesh(new THREE.BoxGeometry(L + 0.3, 0.3, 0.35), m.ridge);
  ridge.position.y = H + 0.05;
  grp.add(ridge);
  const gab = new THREE.Shape();
  gab.moveTo(-W / 2 - 0.25, -0.3); gab.lineTo(W / 2 + 0.25, -0.3); gab.lineTo(W / 2 + 0.25, 0.25);
  gab.lineTo(0.35, H + 0.4); gab.lineTo(-0.35, H + 0.4); gab.lineTo(-W / 2 - 0.25, 0.25); gab.closePath();
  const gg = new THREE.ExtrudeGeometry(gab, { depth: 0.45, bevelEnabled: false });
  gg.rotateY(Math.PI / 2);
  for (const sx of [1, -1]) {
    const w = new THREE.Mesh(gg, m.wall);
    w.position.x = sx > 0 ? L / 2 - 0.05 : -L / 2 - 0.4;
    grp.add(w);
  }
  return grp;
}

// Đền Bà Kiệu: the three-door gate (tam quan) on the lake shore and, across Đinh Tiên Hoàng, the
// temple hall with a pillared veranda, tiled gable roof and stepped brick gable ends
function buildBaKieuGate(city, pts) {
  const m = gateMats();
  m.roof.map.repeat.set(0.5, 0.5);
  const g = new THREE.Group();
  const f = faceEdge(pts, { x: -1, z: 0 }, 6);   // the gate faces the street, east of it
  if (!f) return g;
  g.position.set(f.x - f.nx * 1.8, 0, f.z - f.nz * 1.8);
  g.rotation.y = yawOf(f.nx, f.nz);
  const D = 2.6;
  const bay = (w, h, rh, x) => {
    const b = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, D), m.wall);
    body.position.y = h / 2;
    b.add(body);
    for (const sz of [1, -1]) {
      const door = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.55, h * 0.72), m.red);
      door.position.set(0, h * 0.36, sz * (D / 2 + 0.01));
      if (sz < 0) door.rotation.y = Math.PI;
      b.add(door);
    }
    const r = gableRoof(w, D, rh, m);
    r.position.y = h;
    b.add(r);
    b.position.x = x;
    g.add(b);
  };
  bay(3.4, 4.3, 1.5, 0);
  bay(2.6, 3.4, 1.2, 3.1);
  bay(2.6, 3.4, 1.2, -3.1);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.6), new THREE.MeshStandardMaterial({ map: charTex('天仙殿', '#8f1a12', '#f2c24a', 256, 64, 46), roughness: 0.6 }));
  sign.position.set(0, 3.75, D / 2 + 0.02);
  g.add(sign);
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return g;
}
function buildBaKieuHall(city, pts) {
  const m = gateMats();
  m.roof.map.repeat.set(0.5, 0.5);
  const o = obb(pts);
  const g = new THREE.Group();
  g.position.set(o.x, 0, o.z);
  // the front (local +Z) is whichever side faces the street and the lake (+X); the ridge runs along it
  let yaw = o.rot, L = o.L, W = o.W;
  if (Math.abs(Math.cos(o.rot)) > Math.abs(Math.sin(o.rot))) { yaw = o.rot + Math.PI / 2; L = o.W; W = o.L; }
  if (Math.sin(yaw) < 0) yaw += Math.PI;
  g.rotation.y = yaw;
  const depth = W;
  W = Math.min(W, 11);
  g.position.x += Math.sin(yaw) * (depth - W) / 2;
  g.position.z += Math.cos(yaw) * (depth - W) / 2;
  const wallH = 3.4, porch = 2.0;
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(L + 0.6, 0.45, W + 0.6), m.stone);
  plinth.position.y = 0.22;
  const body = new THREE.Mesh(new THREE.BoxGeometry(L - 0.4, wallH, W - porch), m.wall);
  body.position.set(0, 0.45 + wallH / 2, -porch / 2);
  g.add(plinth, body);
  const wood = new THREE.MeshStandardMaterial({ color: 0x5b2e1c, roughness: 0.7 });
  const n = Math.max(3, Math.round(L / 3.4));
  const dx = (L - 1.6) / (n - 1);
  for (let i = 0; i < n; i++) {
    const x = -L / 2 + 0.8 + dx * i;
    const pil = new THREE.Mesh(new THREE.BoxGeometry(0.45, wallH, 0.45), m.wall);
    pil.position.set(x, 0.45 + wallH / 2, W / 2 - 0.4);
    g.add(pil);
    if (i < n - 1) {
      const door = new THREE.Mesh(new THREE.PlaneGeometry(dx * 0.62, wallH * 0.78), wood);
      door.position.set(x + dx / 2, 0.45 + wallH * 0.39, W / 2 - porch + 0.01);
      g.add(door);
    }
  }
  const roof = gableRoof(L - 0.2, W, 2.9, m);
  roof.position.y = 0.45 + wallH;
  g.add(roof);
  g.traverse((q) => { if (q.isMesh) { q.castShadow = true; q.receiveShadow = true; } });
  return g;
}

// Tượng đài "Quyết tử để Tổ quốc quyết sinh" (1984): three figures carved in pale stone on a rough
// trapezoid plinth with the gilt inscription. Left, a young woman in a flowing áo dài, scarf streaming,
// a sword held down at her side; centre, the tallest, a soldier of the 1946 suicide squads standing
// with a lunge mine (bom ba càng) upright beside him; right, a soldier down on one knee with a rifle.
// It faces away from the temple hall behind it, across the paved courtyard; a shrub bed rings it.
function buildCamTu(city, sp) {
  const o = obb(sp.pts);
  const g = new THREE.Group();
  const stone = new THREE.MeshStandardMaterial({ map: plasterTex('#cbc6bb', false), roughness: 0.92 });
  const plinthMat = new THREE.MeshStandardMaterial({ map: plasterTex('#a9a397', true), roughness: 1, flatShading: true });
  // plinth: trapezoid seen from the front, rough-cut
  const tz = new THREE.Shape();
  tz.moveTo(-2.6, 0); tz.lineTo(2.6, 0); tz.lineTo(2.0, 1.9); tz.lineTo(-2.0, 1.9); tz.closePath();
  const pg = new THREE.ExtrudeGeometry(tz, { depth: 2.4, bevelEnabled: true, bevelSize: 0.12, bevelThickness: 0.12, bevelSegments: 1 });
  pg.translate(0, 0, -1.2);
  g.add(new THREE.Mesh(pg, plinthMat));
  const cap = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.25, 2.3), plinthMat);
  cap.position.y = 2.0;
  g.add(cap);
  const ins = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.3), new THREE.MeshStandardMaterial({
    map: canvasTex(320, 160, (c) => {
      c.fillStyle = '#a9a397'; c.fillRect(0, 0, 320, 160);
      grain(c, 320, 160, 1500, 0.06);
      c.fillStyle = '#d8a62a'; c.font = 'bold 40px serif'; c.textBaseline = 'middle';
      ['QUYẾT TỬ', 'ĐỂ TỔ QUỐC', 'QUYẾT SINH'].forEach((l, i) => c.fillText(l, 22, 28 + i * 52));
    }),
    roughness: 0.8,
  }));
  ins.position.set(0, 1.0, 1.33);
  g.add(ins);

  const F = new THREE.Group();
  F.position.y = 2.12;
  g.add(F);
  const add = (geo, x, y, z, rx = 0, ry = 0, rz = 0, parent = F) => {
    const m = new THREE.Mesh(geo, stone);
    m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
    parent.add(m);
    return m;
  };
  const cap4 = (r, l) => new THREE.CapsuleGeometry(r, l, 4, 10);

  // centre: the standing soldier, about 3.7 m, the mine's shaft upright at his right hand
  const C = new THREE.Group(); C.position.set(0.15, 0, -0.1); F.add(C);
  add(cap4(0.2, 1.25), -0.2, 0.82, 0, 0, 0, 0.04, C);
  add(cap4(0.2, 1.25), 0.2, 0.82, 0, 0, 0, -0.04, C);
  add(cap4(0.4, 0.95), 0, 2.05, 0, 0, 0, 0, C);
  add(new THREE.BoxGeometry(0.95, 0.35, 0.55), 0, 2.55, 0, 0, 0, 0, C);       // shoulders
  add(new THREE.CylinderGeometry(0.13, 0.16, 0.2, 10), 0, 2.82, 0, 0, 0, 0, C);
  add(new THREE.SphereGeometry(0.27, 14, 12), 0, 3.08, 0.02, 0, 0, 0, C);
  add(cap4(0.12, 0.8), -0.55, 2.05, 0.05, 0, 0, 0.12, C);                       // left arm down
  add(cap4(0.12, 0.55), 0.55, 2.3, 0.12, -0.5, 0, -0.25, C);                    // right upper arm
  add(cap4(0.11, 0.5), 0.72, 2.2, 0.38, -1.4, 0, 0, C);                         // forearm to the shaft
  add(new THREE.CylinderGeometry(0.055, 0.055, 3.4, 8), 0.78, 2.0, 0.5, 0, 0, 0, C);
  add(new THREE.ConeGeometry(0.22, 0.75, 14), 0.78, 4.05, 0.5, 0, 0, 0, C);
  for (let k = 0; k < 3; k++) { const a = (k / 3) * Math.PI * 2; add(new THREE.CylinderGeometry(0.025, 0.025, 0.4, 5), 0.78 + Math.sin(a) * 0.13, 4.6, 0.5 + Math.cos(a) * 0.13, 0, 0, 0, C); }

  // left: the young woman, a flared áo dài, scarf streaming back, sword held down and out
  const Wm = new THREE.Group(); Wm.position.set(-1.25, 0, 0.1); Wm.rotation.y = 0.25; F.add(Wm);
  add(new THREE.CylinderGeometry(0.28, 0.62, 1.7, 16), 0, 0.85, 0, 0, 0, 0, Wm);           // trousers and flap
  add(new THREE.BoxGeometry(0.55, 1.4, 0.05), -0.05, 1.0, -0.38, -0.25, 0, 0.12, Wm);       // back panel blowing
  add(cap4(0.3, 0.7), 0, 2.05, 0, 0, 0, 0, Wm);
  add(new THREE.CylinderGeometry(0.1, 0.12, 0.18, 10), 0, 2.62, 0, 0, 0, 0, Wm);
  add(new THREE.SphereGeometry(0.23, 14, 12), 0, 2.86, 0.02, 0, 0, 0, Wm);
  add(new THREE.SphereGeometry(0.14, 10, 8), 0, 2.98, -0.2, 0, 0, 0, Wm);                  // hair bun
  add(new THREE.BoxGeometry(1.3, 0.12, 0.05), -0.75, 2.45, -0.15, 0, 0.35, 0.28, Wm);       // scarf streaming
  add(cap4(0.1, 0.6), 0.33, 2.15, 0.12, 0.2, 0, -0.35, Wm);                                  // arm across
  add(cap4(0.1, 0.65), -0.38, 1.95, 0.05, 0, 0, 0.55, Wm);                                   // sword arm
  add(new THREE.BoxGeometry(1.6, 0.07, 0.03), -1.15, 1.4, 0.05, 0, 0, 0.62, Wm);            // the sword

  // right: the kneeling soldier, rifle held upright at his side
  const K = new THREE.Group(); K.position.set(1.3, 0, 0.35); K.rotation.y = -0.3; F.add(K);
  add(cap4(0.19, 0.6), -0.2, 0.3, 0.25, Math.PI / 2, 0, 0, K);        // left shin flat (knee down)
  add(cap4(0.19, 0.55), -0.2, 0.55, -0.05, 0.6, 0, 0, K);              // left thigh
  add(cap4(0.19, 0.6), 0.22, 0.75, 0.15, 1.5, 0, 0, K);                // right thigh forward
  add(cap4(0.18, 0.6), 0.22, 0.42, 0.52, 0, 0, 0, K);                  // right shin down
  add(cap4(0.36, 0.7), 0, 1.45, -0.05, -0.15, 0, 0, K);
  add(new THREE.CylinderGeometry(0.12, 0.15, 0.18, 10), 0, 2.02, -0.02, 0, 0, 0, K);
  add(new THREE.SphereGeometry(0.25, 14, 12), 0, 2.25, 0.0, 0, 0, 0, K);
  add(cap4(0.11, 0.6), 0.42, 1.45, 0.15, -0.6, 0, -0.2, K);
  add(cap4(0.11, 0.6), -0.4, 1.4, 0.2, -0.9, 0, 0.3, K);
  add(new THREE.BoxGeometry(0.08, 1.8, 0.1), 0.62, 1.35, 0.35, 0.1, 0, -0.18, K);       // rifle

  // the whole group faces away from the temple hall it stands before
  const halls = city.special.filter((s) => s.kind === 'temple' && /Bà Kiệu/i.test(s.name || '')).map((s) => centroidOf(s.pts));
  let yaw = Math.PI / 2;
  if (halls.length) {
    const h = halls.reduce((a, b) => (Math.hypot(a.x - o.x, a.z - o.z) < Math.hypot(b.x - o.x, b.z - o.z) ? a : b));
    yaw = Math.atan2(o.x - h.x, o.z - h.z);
  }
  // a bed of clipped shrubs in front and round the sides
  const shrub = new THREE.MeshStandardMaterial({ color: 0x46772f, roughness: 0.9, flatShading: true });
  for (let k = 0; k < 14; k++) {
    const a = -1.9 + (k / 13) * 3.8;
    const s = new THREE.Mesh(new THREE.IcosahedronGeometry(0.42 + Math.random() * 0.15, 1), shrub);
    s.position.set(Math.sin(a) * 3.6, 0.32, Math.cos(a) * 2.6);
    s.scale.y = 0.75;
    s.userData.noCollide = true;
    g.add(s);
  }
  g.position.set(o.x, 0, o.z);
  g.rotation.y = yaw;
  g.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
  city.treeClear = (city.treeClear || []).concat([{ x: o.x, z: o.z, r: 5 }]);
  return g;
}

// Quảng trường Đông Kinh Nghĩa Thục as it is after the 2025 clearance: open paving, and in the middle a
// round island with a low curb, a ring of flowers and a basin with a two-tier fountain. No trees or
// monuments stand in the square itself.
function flowerTex() {
  return canvasTex(256, 64, (g) => {
    g.fillStyle = '#3f6e2a'; g.fillRect(0, 0, 256, 64);
    for (let i = 0; i < 700; i++) {
      g.fillStyle = ['#d8322a', '#f2c230', '#e8692a', '#f4f0e8', '#c4245a'][i % 5];
      g.beginPath(); g.arc(Math.random() * 256, Math.random() * 64, 1.5 + Math.random() * 1.5, 0, Math.PI * 2); g.fill();
    }
  });
}
function buildDongKinhSquare(city, f) {
  const g = new THREE.Group();
  const granite = new THREE.MeshStandardMaterial({ color: 0xb9b4aa, roughness: 0.85 });
  const darkStone = new THREE.MeshStandardMaterial({ color: 0x7a746a, roughness: 0.8 });
  const r = Math.max(3, f.r);            // basin radius
  const R = r + 4.2;                      // the paved island
  const at = (m, y) => { m.position.set(f.x, y, f.z); g.add(m); return m; };
  const island = at(new THREE.Mesh(new THREE.CylinderGeometry(R, R + 0.1, 0.18, 64), new THREE.MeshStandardMaterial({ map: plasterTex('#cfc8ba', false), roughness: 0.95 })), 0.09);
  island.userData.noCollide = true;
  const curb = at(new THREE.Mesh(new THREE.TorusGeometry(R, 0.16, 6, 64), granite), 0.18);
  curb.rotation.x = Math.PI / 2;
  // flower ring on a low planter wall round the basin
  const ringIn = r + 0.6, ringOut = r + 1.9;
  const wallO = at(new THREE.Mesh(new THREE.CylinderGeometry(ringOut, ringOut, 0.55, 64, 1, true), granite), 0.45);
  wallO.material.side = THREE.DoubleSide;
  const fl = new THREE.RingGeometry(ringIn, ringOut, 64, 1);
  const ft = flowerTex(); ft.repeat.set(8, 1);
  const flowers = at(new THREE.Mesh(fl, new THREE.MeshStandardMaterial({ map: ft, roughness: 0.95 })), 0.62);
  flowers.rotation.x = -Math.PI / 2;
  // basin: granite lip and water
  const lipW = at(new THREE.Mesh(new THREE.CylinderGeometry(ringIn, ringIn, 0.7, 64, 1, true), darkStone), 0.5);
  lipW.material.side = THREE.DoubleSide;
  const lip = at(new THREE.Mesh(new THREE.TorusGeometry(ringIn, 0.2, 8, 64), granite), 0.86);
  lip.rotation.x = Math.PI / 2;
  const water = at(new THREE.Mesh(new THREE.CircleGeometry(ringIn, 64), new THREE.MeshStandardMaterial({ color: 0x6f9aa3, roughness: 0.1, metalness: 0.25 })), 0.55);
  water.rotation.x = -Math.PI / 2;
  // two-tier fountain: pedestal, wide lower bowl, slim stem, small upper bowl, finial
  const lathe = (pts) => new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), 32);
  at(new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.75, 1.1, 24), granite), 0.55 + 0.55);
  at(new THREE.Mesh(lathe([[0, 0], [0.5, 0], [1.4, 0.35], [1.75, 0.6], [1.7, 0.72], [0, 0.6]]), granite), 1.55);
  at(new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, 1.1, 16), granite), 2.25 + 0.55);
  at(new THREE.Mesh(lathe([[0, 0], [0.25, 0], [0.75, 0.25], [0.9, 0.42], [0.85, 0.5], [0, 0.42]]), granite), 3.3);
  at(new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 10), granite), 4.0);
  // water: a plume on top, sheets falling off both bowls, a ring of jets towards the centre
  const jetMat = new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, roughness: 0.2, depthWrite: false });
  const plume = at(new THREE.Mesh(new THREE.ConeGeometry(0.18, 1.6, 10, 1, true), jetMat), 4.9);
  plume.userData.noCollide = true;
  for (const [rr, y0, h] of [[1.72, 0.6, 1.6], [0.88, 2.4, 1.3]]) {
    const sheet = at(new THREE.Mesh(new THREE.CylinderGeometry(rr, rr + 0.35, h, 32, 1, true), jetMat), y0 + h / 2);
    sheet.position.y = y0 + 1.0 + (rr > 1 ? 0 : 1.2) - h / 2;
    sheet.userData.noCollide = true;
  }
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2;
    const j = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.07, 2.2, 6, 1, true), jetMat);
    j.position.set(f.x + Math.sin(a) * (ringIn - 0.6), 1.4, f.z + Math.cos(a) * (ringIn - 0.6));
    j.rotation.set(Math.cos(a) * 0.55, 0, -Math.sin(a) * 0.55);
    j.userData.noCollide = true;
    g.add(j);
  }
  // keep the generated trees off the whole square
  city.treeClear = (city.treeClear || []).concat([{ x: f.x, z: f.z, r: 22 }]);
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return g;
}

// The white corner blocks on Lê Thái Tổ at Hàng Gai, facing Quảng trường Đông Kinh Nghĩa Thục (as in
// photos of the square): in front a low three-storey range — colourful shop fronts, arched windows with
// striped awnings, a set-back glazed café with green frames — and standing on its roof the big red
// letters "ĐẢNG CỘNG SẢN VIỆT NAM QUANG VINH MUÔN NĂM"; behind it a taller white block with a slate
// mansard and a rooftop café.
const SLOGAN = 'ĐẢNG CỘNG SẢN VIỆT NAM QUANG VINH MUÔN NĂM';
function fitText(c, text, w, maxPx, weight = 'bold', family = 'sans-serif') {
  let px = maxPx;
  c.font = `${weight} ${px}px ${family}`;
  const tw = c.measureText(text).width;
  if (tw > w) { px = Math.floor(px * w / tw); c.font = `${weight} ${px}px ${family}`; }
  return px;
}
function sloganLettersTex() {
  const t = canvasTex(2048, 160, (c) => {
    c.clearRect(0, 0, 2048, 160);
    fitText(c, SLOGAN, 2000, 140);
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.lineWidth = 6; c.strokeStyle = '#8e0f12'; c.strokeText(SLOGAN, 1024, 84);
    c.fillStyle = '#d4171c'; c.fillText(SLOGAN, 1024, 84);
  });
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}
function shopFrontsTex() {
  // four shop bays, each with its own sign colour, glazed fronts lit warm
  const cols = ['#f2c21b', '#c8191b', '#f08a24', '#2e7d4f'];
  return canvasTex(512, 128, (c) => {
    c.fillStyle = '#f4f2ee'; c.fillRect(0, 0, 512, 128);
    cols.forEach((col, i) => {
      const x = i * 128;
      c.fillStyle = col; c.fillRect(x + 4, 10, 120, 26);
      c.fillStyle = 'rgba(255,255,255,0.85)'; c.fillRect(x + 22, 20, 84, 6);
      c.fillStyle = '#20272b'; c.fillRect(x + 10, 42, 108, 86);
      c.fillStyle = 'rgba(255,210,140,0.45)'; c.fillRect(x + 14, 70, 48, 58); c.fillRect(x + 66, 70, 48, 58);
      c.fillStyle = '#f4f2ee'; c.fillRect(x + 62, 42, 4, 86);
    });
  });
}
function archFloorTex() {
  // one storey of arched windows with a little iron balcony and a red-and-white striped awning
  return canvasTex(128, 128, (c) => {
    c.fillStyle = '#f6f4ef'; c.fillRect(0, 0, 128, 128);
    grain(c, 128, 128, 900, 0.035);
    for (let i = 0; i < 8; i++) { c.fillStyle = i % 2 ? '#ffffff' : '#c8191b'; c.fillRect(28 + i * 9, 14, 9, 14); }
    c.fillStyle = '#2b3439';
    c.beginPath(); c.moveTo(34, 112); c.lineTo(34, 56); c.arc(64, 56, 30, Math.PI, 0); c.lineTo(94, 112); c.fill();
    c.fillStyle = '#f6f4ef'; c.fillRect(62, 26, 4, 86);
    c.fillStyle = 'rgba(170,200,215,0.3)'; c.fillRect(37, 58, 23, 26);
    c.fillStyle = '#2a2a2a'; c.fillRect(26, 98, 76, 3); for (let x = 28; x < 102; x += 5) c.fillRect(x, 98, 2, 16); c.fillRect(26, 112, 76, 3);
  });
}
function glassCafeTex() {
  return canvasTex(128, 128, (c) => {
    c.fillStyle = '#2f6a46'; c.fillRect(0, 0, 128, 128);
    for (let x = 0; x < 128; x += 32) for (let y = 0; y < 128; y += 64) {
      c.fillStyle = '#9cc4bf'; c.fillRect(x + 4, y + 4, 24, 56);
      c.fillStyle = 'rgba(255,230,180,0.35)'; c.fillRect(x + 4, y + 34, 24, 26);
    }
  });
}
function mansardTex() {
  return canvasTex(128, 128, (c) => {
    c.fillStyle = '#55595e'; c.fillRect(0, 0, 128, 128);
    c.fillStyle = 'rgba(255,255,255,0.06)'; for (let y = 3; y < 128; y += 7) c.fillRect(0, y, 128, 1);
    c.fillStyle = '#f2efe8'; c.beginPath(); c.moveTo(40, 120); c.lineTo(40, 56); c.arc(64, 56, 24, Math.PI, 0); c.lineTo(88, 120); c.fill();
    c.fillStyle = '#2b3439'; c.beginPath(); c.moveTo(46, 116); c.lineTo(46, 58); c.arc(64, 58, 18, Math.PI, 0); c.lineTo(82, 116); c.fill();
  });
}
function buildHangGaiCorner(city, sp) {
  const pts = sp.pts;
  const g = new THREE.Group();
  const white = new THREE.MeshStandardMaterial({ color: 0xf8f6f1, roughness: 0.8 });
  const f = faceEdge(pts, { x: -1, z: 0 }, 15);   // the square lies east (−X)
  const fr = new THREE.Group();
  if (f) { fr.position.set(f.x, 0, f.z); fr.rotation.y = yawOf(f.nx, f.nz); g.add(fr); }
  const parasols = (y, z, w, step) => {
    const cloth = [new THREE.MeshStandardMaterial({ color: 0xf0e4c8, roughness: 0.8 }), new THREE.MeshStandardMaterial({ color: 0xc8191b, roughness: 0.8 })];
    const pot = new THREE.MeshStandardMaterial({ color: 0x8a5a3a, roughness: 0.9 });
    const leaf = new THREE.MeshStandardMaterial({ color: 0x3f7a2e, roughness: 0.9, flatShading: true });
    let k = 0;
    for (let x = -w / 2 + 2.5; x < w / 2 - 2; x += step, k++) {
      const p = new THREE.Mesh(new THREE.ConeGeometry(1.4, 0.55, 10), cloth[k % 2]); p.position.set(x, y + 2.3, z);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.2, 6), cloth[0]); pole.position.set(x, y + 1.1, z);
      const pl = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.22, 0.5, 8), pot); pl.position.set(x + step / 2, y + 0.25, z + 0.6);
      const bush = new THREE.Mesh(new THREE.IcosahedronGeometry(0.55, 1), leaf); bush.position.set(x + step / 2, y + 0.9, z + 0.6); bush.scale.y = 1.3;
      fr.add(p, pole, pl, bush);
    }
  };
  if (sp.front) {
    // three-storey range: shops, arched floor, set-back glass café; letters on the roof
    const G = 4.4, F2 = 8.4;
    g.add(ringWalls(pts, 0, G, 16, 1, new THREE.MeshStandardMaterial({ map: shopFrontsTex(), roughness: 0.75 })));
    g.add(ringWalls(pts, G, F2, 4, 1, new THREE.MeshStandardMaterial({ map: archFloorTex(), roughness: 0.8 })));
    g.add(roofSlab(pts, G - 0.1, 0.25, white, 0.35));
    g.add(roofSlab(pts, F2, 0.35, white, 0.3));
    if (f) {
      const w = f.L - 1.5;
      const rail = new THREE.Mesh(new THREE.BoxGeometry(w, 0.9, 0.2), white); rail.position.set(0, F2 + 0.8, -0.1);
      const cafe = new THREE.Mesh(new THREE.BoxGeometry(w - 1, 3.0, 4.2), new THREE.MeshStandardMaterial({ map: glassCafeTex(), roughness: 0.4 }));
      cafe.material.map.repeat.set(Math.round(w / 4), 1);
      cafe.position.set(0, F2 + 0.35 + 1.5, -1.4 - 2.1);
      const croof = new THREE.Mesh(new THREE.BoxGeometry(w - 0.6, 0.25, 4.6), white); croof.position.set(0, F2 + 0.35 + 3.12, -3.5);
      const letters = new THREE.Mesh(new THREE.PlaneGeometry(w - 2, (w - 2) * 160 / 2048 * 1.0), new THREE.MeshStandardMaterial({ map: sloganLettersTex(), transparent: true, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.5 }));
      letters.position.set(0, F2 + 0.35 + 3.25 + (w - 2) * 160 / 2048 / 2, -1.5);
      letters.castShadow = true;
      const posts = [];
      for (let x = -w / 2 + 2; x < w / 2 - 1.5; x += 3) posts.push(beam(new THREE.Vector3(x, F2 + 3.6, -1.6), new THREE.Vector3(x, F2 + 3.6 + 1.2, -1.6), 0.06, 0.06));
      if (posts.length) fr.add(new THREE.Mesh(mergeGeometries(posts), new THREE.MeshStandardMaterial({ color: 0x555555, metalness: 0.6, roughness: 0.4 })));
      fr.add(rail, cafe, croof, letters);
      // striped awnings over the shop windows
      const awn = new THREE.MeshStandardMaterial({ color: 0xc8191b, roughness: 0.7 });
      for (let x = -w / 2 + 2; x < w / 2 - 1.5; x += 4) { const a = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.12, 1.3), awn); a.position.set(x, 3.6, 0.7); a.rotation.x = 0.3; fr.add(a); }
    }
  } else {
    // the taller block behind: arched storeys and a slate mansard with dormers, café on the roof
    const G = 4.4, top = 17.2, H = 20.6;
    g.add(ringWalls(pts, 0, G, 16, 1, new THREE.MeshStandardMaterial({ map: shopFrontsTex(), roughness: 0.75 })));
    g.add(ringWalls(pts, G, top, 4, Math.round((top - G) / 3.4), new THREE.MeshStandardMaterial({ map: archFloorTex(), roughness: 0.8 })));
    g.add(ringWalls(pts, top + 0.4, H, 4, 1, new THREE.MeshStandardMaterial({ map: mansardTex(), roughness: 0.8 })));
    g.add(roofSlab(pts, top, 0.4, white, 0.4));
    g.add(roofSlab(pts, H, 0.3, new THREE.MeshStandardMaterial({ color: 0x4a4e53, roughness: 0.9 })));
    if (f) parasols(H + 0.3, -2.2, f.L, 4.5);
  }
  g.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
  return g;
}

// a grand entrance on a façade edge: two columns, a pediment, gold-framed glass doors and steps
function plazaEntrance(f, sign) {
  const fr = new THREE.Group();
  fr.position.set(f.x, 0, f.z);
  fr.rotation.y = yawOf(f.nx, f.nz);
  const cream = new THREE.MeshStandardMaterial({ color: 0xf7f0e0, roughness: 0.6 });
  const gold = new THREE.MeshStandardMaterial({ color: 0xc9a04e, roughness: 0.35, metalness: 0.7 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x2a2620, roughness: 0.15, metalness: 0.4, emissive: 0x4a3418, emissiveIntensity: 0.5 });
  const doors = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 4.2), glass);
  doors.position.set(0, 2.1, 0.06);
  const frame = new THREE.Mesh(new THREE.BoxGeometry(5.0, 4.5, 0.12), gold);
  frame.position.set(0, 2.25, 0.0);
  for (const x of [-1.15, 0, 1.15]) { const m = new THREE.Mesh(new THREE.BoxGeometry(0.08, 4.2, 0.14), gold); m.position.set(x, 2.1, 0.1); fr.add(m); }
  for (const sx of [-1, 1]) {
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.42, 5.6, 16), cream);
    col.position.set(sx * 3.3, 2.8, 1.6);
    const base = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.4, 1.0), cream); base.position.set(sx * 3.3, 0.2, 1.6);
    fr.add(col, base);
  }
  const ent = new THREE.Mesh(new THREE.BoxGeometry(8, 0.7, 2.4), cream);
  ent.position.set(0, 5.95, 1.0);
  const ped = new THREE.Shape(); ped.moveTo(-4.3, 0); ped.lineTo(4.3, 0); ped.lineTo(0, 1.3); ped.closePath();
  const pg = new THREE.Mesh(new THREE.ExtrudeGeometry(ped, { depth: 2.2, bevelEnabled: false }), cream);
  pg.position.set(0, 6.3, -0.1);
  const steps = [];
  for (let i = 0; i < 3; i++) { const s = new THREE.Mesh(new THREE.BoxGeometry(8 - i * 0.6, 0.16, 3.4 - i * 0.6), new THREE.MeshStandardMaterial({ color: 0xd8d0c0, roughness: 0.8 })); s.position.set(0, 0.08 + i * 0.16, 1.7 - i * 0.3); steps.push(s); }
  fr.add(doors, frame, ent, pg, ...steps);
  if (sign) {
    const s = new THREE.Mesh(new THREE.PlaneGeometry(7.4, 0.9), new THREE.MeshStandardMaterial({ map: linesTex(['TRÀNG TIỀN PLAZA'], '#1d1b19', '#e3c27a', 1024, 120, 84), roughness: 0.35, metalness: 0.3 }));
    s.position.set(0, 5.95, 2.21);
    fr.add(s);
  }
  return fr;
}

// The new block on the north side of Quảng trường Đông Kinh Nghĩa Thục, rebuilt after the 2025
// clearance: sand-coloured walls with balconies, glazed shop fronts, and the whole face towards the
// square taken by a huge framed LED screen (here showing a red national-day panel), a strip of
// planting along its foot and a light glazed pavilion on the roof.
function ledScreenTex() {
  return canvasTex(512, 512, (c) => {
    const gr = c.createLinearGradient(0, 0, 512, 512);
    gr.addColorStop(0, '#e0261f'); gr.addColorStop(1, '#a8100f');
    c.fillStyle = gr; c.fillRect(0, 0, 512, 512);
    c.strokeStyle = 'rgba(255,220,120,0.35)'; c.lineWidth = 3;
    for (let i = 0; i < 4; i++) { c.beginPath(); c.moveTo(0, 400 + i * 14); c.bezierCurveTo(170, 330 + i * 10, 340, 470 - i * 6, 512, 380 + i * 12); c.stroke(); }
    // gold star
    c.fillStyle = '#f7d046';
    c.beginPath();
    for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + (k * Math.PI) / 5, r = k % 2 ? 16 : 40; c.lineTo(256 + Math.cos(a) * r, 120 + Math.sin(a) * r); }
    c.closePath(); c.fill();
    c.font = 'bold 170px serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('80', 230, 270);
    c.lineWidth = 10; c.strokeStyle = '#f7d046'; c.beginPath(); c.arc(330, 270, 58, 0, Math.PI * 2); c.stroke();
    c.font = 'bold 34px sans-serif'; c.fillText('VIỆT NAM', 256, 365);
    // faint LED pixel grid
    c.fillStyle = 'rgba(0,0,0,0.12)';
    for (let x = 0; x < 512; x += 4) c.fillRect(x, 0, 1, 512);
    for (let y = 0; y < 512; y += 4) c.fillRect(0, y, 512, 1);
  });
}
function sandBalconyTex() {
  return canvasTex(128, 128, (c) => {
    c.fillStyle = '#d9c4a0'; c.fillRect(0, 0, 128, 128);
    grain(c, 128, 128, 1200, 0.05);
    c.fillStyle = '#2c3337'; c.fillRect(28, 20, 72, 80);
    c.fillStyle = 'rgba(170,200,215,0.3)'; c.fillRect(30, 22, 32, 40);
    c.fillStyle = '#d9c4a0'; c.fillRect(62, 20, 4, 80);
    c.fillStyle = '#f2ece0'; c.fillRect(18, 98, 92, 8);
    c.fillStyle = '#3a3a3a'; c.fillRect(20, 84, 88, 2); for (let x = 22; x < 108; x += 5) c.fillRect(x, 84, 2, 14);
  });
}
function displayShopTex() {
  return canvasTex(256, 128, (c) => {
    c.fillStyle = '#e8dcc4'; c.fillRect(0, 0, 256, 128);
    ['#e05a3a', '#f2c230', '#3a9ad9', '#7ac142'].forEach((col, i) => {
      const x = i * 64;
      c.fillStyle = '#1f2629'; c.fillRect(x + 6, 24, 52, 104);
      c.fillStyle = col; c.globalAlpha = 0.55; c.fillRect(x + 10, 40, 44, 60); c.globalAlpha = 1;
      c.fillStyle = 'rgba(255,240,210,0.5)'; c.fillRect(x + 10, 104, 44, 24);
    });
  });
}
function buildLedBlock(city, sp) {
  const pts = sp.pts, H = 15.6, G = 4.6;
  const g = new THREE.Group();
  const sand = new THREE.MeshStandardMaterial({ color: 0xdcc8a4, roughness: 0.85 });
  g.add(ringWalls(pts, 0, G, 8, 1, new THREE.MeshStandardMaterial({ map: displayShopTex(), roughness: 0.6 })));
  g.add(ringWalls(pts, G, H, 4, 3, new THREE.MeshStandardMaterial({ map: sandBalconyTex(), roughness: 0.85 })));
  g.add(roofSlab(pts, H, 0.45, sand, 0.35));
  g.add(roofSlab(pts, G - 0.1, 0.3, new THREE.MeshStandardMaterial({ color: 0xf1ebde, roughness: 0.8 }), 0.4));
  // the screen on the face towards the square (south-west of the block: +X, −Z)
  // the west front is drawn as two nearly collinear pieces: merge them so it counts as one face
  const ring = pts[0].x === pts[pts.length - 1].x && pts[0].z === pts[pts.length - 1].z ? pts.slice(0, -1) : pts.slice();
  const flat = ring.filter((p, i) => {
    const a = ring[(i + ring.length - 1) % ring.length], b = ring[(i + 1) % ring.length];
    const ux = p.x - a.x, uz = p.z - a.z, vx = b.x - p.x, vz = b.z - p.z;
    return Math.abs(ux * vz - uz * vx) / (Math.hypot(ux, uz) * Math.hypot(vx, vz)) > 0.1;
  });
  flat.push(flat[0]);
  const f = faceEdge(flat, { x: 0.95, z: -0.3 }, 10);
  if (f) {
    const fr = new THREE.Group();
    fr.position.set(f.x, 0, f.z);
    fr.rotation.y = yawOf(f.nx, f.nz);
    const sw = f.L - 1.2, y0 = G + 0.5, y1 = H + 2.2;
    const frame = new THREE.Mesh(new THREE.BoxGeometry(sw + 1.2, y1 - y0 + 1.2, 0.9), sand);
    frame.position.set(0, (y0 + y1) / 2, 0.35);
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(sw, y1 - y0), new THREE.MeshStandardMaterial({ map: ledScreenTex(), emissive: 0xffffff, emissiveMap: ledScreenTex(), emissiveIntensity: 0.85, roughness: 0.4 }));
    screen.position.set(0, (y0 + y1) / 2, 0.81);
    // planting along the foot of the screen
    const box = new THREE.Mesh(new THREE.BoxGeometry(sw + 1.2, 0.5, 1.0), sand);
    box.position.set(0, y0 - 0.35, 1.2);
    const leaves = new THREE.MeshStandardMaterial({ color: 0x4a8a34, roughness: 0.9, flatShading: true });
    for (let x = -sw / 2; x <= sw / 2; x += 1.1) {
      const b = new THREE.Mesh(new THREE.IcosahedronGeometry(0.5, 1), leaves);
      b.position.set(x, y0 + 0.15, 1.2); b.scale.set(1, 0.6, 0.8);
      fr.add(b);
    }
    fr.add(frame, screen, box);
    // a light glazed pavilion on the roof behind the screen
    const glass = new THREE.Mesh(new THREE.BoxGeometry(Math.min(sw, 10), 3, 5), new THREE.MeshStandardMaterial({ color: 0x9fc2c9, roughness: 0.15, metalness: 0.3, transparent: true, opacity: 0.75 }));
    glass.position.set(0, H + 1.9, -6);
    const groof = new THREE.Mesh(new THREE.BoxGeometry(Math.min(sw, 10) + 0.6, 0.2, 5.6), new THREE.MeshStandardMaterial({ color: 0x6a6f74, roughness: 0.5, metalness: 0.4 }));
    groof.position.set(0, H + 3.5, -6);
    fr.add(glass, groof);
    g.add(fr);
  }
  g.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
  return g;
}
