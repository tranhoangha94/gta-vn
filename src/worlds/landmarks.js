import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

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

// Box with an arched opening painted as a dark inset on each face (cheap and readable).
function archedStorey(w, d, h, mat, darkMat, arches) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  body.position.y = h / 2;
  g.add(body);
  const archShape = (aw, ah) => {
    const s = new THREE.Shape();
    s.moveTo(-aw / 2, 0); s.lineTo(-aw / 2, ah - aw / 2);
    s.absarc(0, ah - aw / 2, aw / 2, Math.PI, 0, true);
    s.lineTo(aw / 2, 0); s.lineTo(-aw / 2, 0);
    return new THREE.ShapeGeometry(s, 12);
  };
  const faces = [[0, d / 2 + 0.01, 0, w], [Math.PI, -d / 2 - 0.01, 0, w], [Math.PI / 2, 0, w / 2 + 0.01, d], [-Math.PI / 2, 0, -w / 2 - 0.01, d]];
  for (const [ry, z, x, span] of faces) {
    const n = Math.max(1, Math.round(arches * span / w));
    const aw = Math.min(0.9, span / n * 0.5), ah = h * 0.62;
    for (let i = 0; i < n; i++) {
      const a = new THREE.Mesh(archShape(aw, ah), darkMat);
      const off = (i - (n - 1) / 2) * (span / n);
      a.rotation.y = ry;
      if (ry === 0 || ry === Math.PI) a.position.set(off * (ry === 0 ? 1 : -1), h * 0.12, z);
      else a.position.set(x, h * 0.12, off * (ry > 0 ? -1 : 1));
      g.add(a);
    }
  }
  // cornice
  const cor = new THREE.Mesh(new THREE.BoxGeometry(w + 0.3, 0.22, d + 0.3), mat);
  cor.position.y = h + 0.11;
  g.add(cor);
  return g;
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

  for (const sp of city.special) {
    const o = obb(sp.pts);
    if (sp.kind === 'turtleTower') {
      // Tháp Rùa: three tapering storeys with arched openings, small crown on top
      const t = new THREE.Group();
      const L = Math.max(5.2, o.L), W = Math.max(3.8, o.W);
      const s1 = archedStorey(L, W, 3.4, oldPlaster, dark, 3);
      const s2 = archedStorey(L * 0.74, W * 0.78, 2.6, oldPlaster, dark, 2);
      s2.position.y = 3.62;
      const s3 = archedStorey(L * 0.5, W * 0.58, 2.0, oldPlaster, dark, 1);
      s3.position.y = 3.62 + 2.82;
      const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.9, 1.4, 8), oldPlaster);
      crown.position.y = 3.62 + 2.82 + 2.2 + 0.7;
      const orb = new THREE.Mesh(new THREE.SphereGeometry(0.28, 12, 8), oldPlaster);
      orb.position.y = crown.position.y + 0.85;
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(L + 0.6, 3.4, W + 0.6), oldPlaster);
      plinth.position.y = -1.7;
      t.add(s1, s2, s3, crown, orb, plinth);
      t.position.set(o.x, 0.18, o.z);
      t.rotation.y = o.rot;
      t.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
      colliders.add(t);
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
    const rise = Math.min(2.2, total * 0.06 + 0.6);
    const yAt = (s) => 0.12 + Math.sin(Math.PI * s / total) * rise;
    const deckGeos = [], railGeos = [];
    const w = b.width + 0.4;
    const step = 0.8;
    for (let s = 0; s < total; s += step) {
      const s2 = Math.min(total, s + step);
      const a = at(s), c = at(s2);
      const ya = yAt(s), yc = yAt(s2);
      const len = Math.hypot(c.x - a.x, c.z - a.z) + 0.05;
      const box = new THREE.BoxGeometry(w, 0.25, Math.hypot(len, yc - ya));
      const m = new THREE.Matrix4();
      const yaw = Math.atan2(c.x - a.x, c.z - a.z);
      const pitch = -Math.atan2(yc - ya, len);
      m.compose(new THREE.Vector3((a.x + c.x) / 2, (ya + yc) / 2 - 0.12, (a.z + c.z) / 2), new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ')), new THREE.Vector3(1, 1, 1));
      box.applyMatrix4(m);
      deckGeos.push(box);
      // posts + rails both sides
      const nx = Math.cos(yaw), nz = -Math.sin(yaw);
      for (const side of [1, -1]) {
        const post = new THREE.BoxGeometry(0.12, 1.0, 0.12);
        post.translate(a.x + nx * side * (w / 2 - 0.06), ya + 0.5, a.z + nz * side * (w / 2 - 0.06));
        railGeos.push(post);
        const rail = new THREE.BoxGeometry(0.1, 0.1, Math.hypot(len, yc - ya));
        rail.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3((a.x + c.x) / 2 + nx * side * (w / 2 - 0.06), (ya + yc) / 2 + 0.95, (a.z + c.z) / 2 + nz * side * (w / 2 - 0.06)), new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ')), new THREE.Vector3(1, 1, 1)));
        railGeos.push(rail);
      }
    }
    // supporting piers in the water
    for (let s = total * 0.15; s < total * 0.9; s += 5) {
      const a = at(s);
      const pier = new THREE.CylinderGeometry(0.18, 0.18, yAt(s) + 2.6, 8);
      pier.translate(a.x, (yAt(s) - 2.6) / 2, a.z);
      railGeos.push(pier);
    }
    const deck = new THREE.Mesh(mergeGeometries(deckGeos), redWood);
    const rails = new THREE.Mesh(mergeGeometries(railGeos.map((g) => (g.index ? g.toNonIndexed() : g))), redWood);
    deck.castShadow = rails.castShadow = true;
    deck.receiveShadow = true;
    colliders.add(deck);
    group.add(rails);

    // Tháp Bút (Pen Tower) on a rock mound at the landward end of the main bridge
    if (/Thê Húc/i.test(b.tags.name || '')) {
      const ends = [pts[0], pts[pts.length - 1]];
      const land = ends.find((p) => !city.isWater(p.x + 0.5, p.z + 0.5) && !islandAt(city, p)) || ends[0];
      const other = land === ends[0] ? pts[1] : pts[pts.length - 2];
      const dx = land.x - other.x, dz = land.z - other.z, dl = Math.hypot(dx, dz) || 1;
      const bx = land.x + dx / dl * 14, bz = land.z + dz / dl * 14;
      const stone = new THREE.MeshStandardMaterial({ map: plasterTex('#9d978a', true), roughness: 1 });
      const pen = new THREE.Group();
      const mound = new THREE.Mesh(new THREE.DodecahedronGeometry(2.6, 1), stone);
      mound.scale.set(1.3, 0.6, 1.3);
      mound.position.y = 0.6;
      pen.add(mound);
      let y = 1.8;
      for (let i = 0; i < 5; i++) {
        const r = 0.95 - i * 0.13, h = 1.6 - i * 0.12;
        const tier = new THREE.Mesh(new THREE.BoxGeometry(r * 2, h, r * 2), stone);
        tier.position.y = y + h / 2;
        const cap = new THREE.Mesh(new THREE.BoxGeometry(r * 2 + 0.35, 0.16, r * 2 + 0.35), stone);
        cap.position.y = y + h + 0.08;
        pen.add(tier, cap);
        y += h + 0.16;
      }
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.28, 1.2, 8), stone);
      tip.position.y = y + 0.6;
      pen.add(tip);
      pen.position.set(bx, 0, bz);
      pen.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
      colliders.add(pen);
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
