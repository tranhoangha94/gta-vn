import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildBVH } from '../physics.js';
import { createHuman } from '../models.js';
import { buildLandmarks } from './landmarks.js';

const DEG = Math.PI / 180;
export const OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

// ---------- data ----------
export async function loadOSM(location, radius, onStatus) {
  if (location.dataFile) {
    onStatus?.('Đang mở dữ liệu bản đồ đã lưu sẵn…');
    const r = await fetch(`${import.meta.env.BASE_URL}${location.dataFile}`);
    if (r.ok) return r.json();
  }
  const { lat, lon } = location;
  const dLat = radius / 111320, dLon = radius / (111320 * Math.cos(lat * DEG));
  const bb = `${(lat - dLat).toFixed(5)},${(lon - dLon).toFixed(5)},${(lat + dLat).toFixed(5)},${(lon + dLon).toFixed(5)}`;
  const q = `[out:json][timeout:120];(way["building"](${bb});relation["building"](${bb});way["highway"](${bb});`
    + `way["natural"~"water|wood|tree_row"](${bb});relation["natural"="water"](${bb});way["leisure"~"park|garden|pitch|playground"](${bb});`
    + `way["landuse"~"grass|forest|park|recreation_ground|religious"](${bb});way["man_made"="bridge"](${bb});node["natural"="tree"](${bb}););out geom;`;
  let lastErr = null;
  for (const url of OVERPASS) {
    try {
      onStatus?.(`Đang tải bản đồ OpenStreetMap (${new URL(url).host})…`);
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 100000);
      const r = await fetch(url, { method: 'POST', body: `data=${encodeURIComponent(q)}`, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: ctl.signal });
      clearTimeout(timer);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('overpass');
}

// ---------- helpers ----------
function hash(n) {
  let x = (n * 2654435761) % 4294967296;
  x ^= x >>> 13; x = (x * 1274126177) % 4294967296; x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}
function parseLen(v) {
  if (!v) return null;
  const m = String(v).match(/-?\d+(\.\d+)?/);
  return m ? parseFloat(m[0]) : null;
}
function canvasTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
function speckle(g, w, h, n, a) {
  for (let i = 0; i < n; i++) {
    const v = Math.floor(rnd() * 255);
    g.fillStyle = `rgba(${v},${v},${v},${a})`;
    g.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 2, 1 + rnd() * 2);
  }
}

// ---------- Hanoi textures (one tile = one 4 m bay x one 3.4 m floor) ----------
function upperFacade(kind) {
  return canvasTex(256, 218, (g, w, h) => {
    g.fillStyle = '#f3f0ea';
    g.fillRect(0, 0, w, h);
    speckle(g, w, h, 5000, 0.06);
    // weathering streaks
    for (let i = 0; i < 8; i++) {
      g.fillStyle = `rgba(90,80,60,${0.03 + rnd() * 0.05})`;
      g.fillRect(rnd() * w, rnd() * h * 0.5, 3 + rnd() * 8, h * (0.3 + rnd() * 0.7));
    }
    g.fillStyle = 'rgba(0,0,0,0.08)';
    g.fillRect(0, 0, w, 10); // cornice line
    if (kind === 0) {
      // French-style tall window with green louvred shutters
      const x0 = 78, x1 = 178, y0 = 34, y1 = 190;
      g.fillStyle = '#ffffff'; g.fillRect(x0 - 8, y0 - 10, x1 - x0 + 16, y1 - y0 + 14);
      g.fillStyle = '#2c3331'; g.fillRect(x0, y0, x1 - x0, y1 - y0);
      for (const sx of [x0 - 44, x1]) {
        g.fillStyle = '#3f7355'; g.fillRect(sx, y0, 44, y1 - y0);
        g.fillStyle = 'rgba(0,0,0,0.25)';
        for (let y = y0 + 6; y < y1; y += 7) g.fillRect(sx + 4, y, 36, 2);
      }
      g.fillStyle = '#d9d4c8'; g.fillRect(x0 - 14, y1 + 2, x1 - x0 + 28, 8);
    } else if (kind === 1) {
      // tube house: balcony with railing, glass door, plants, AC unit
      g.fillStyle = '#4a4f55'; g.fillRect(40, 30, 176, 150);
      g.fillStyle = '#8fb0c4'; g.fillRect(48, 38, 76, 136); g.fillRect(132, 38, 76, 136);
      g.fillStyle = 'rgba(255,255,255,0.25)'; g.fillRect(52, 40, 20, 130);
      g.fillStyle = '#d8d2c6'; g.fillRect(20, 176, 216, 10);
      g.strokeStyle = '#2b2b2b'; g.lineWidth = 3;
      g.beginPath(); g.moveTo(22, 150); g.lineTo(234, 150); g.stroke();
      for (let x = 26; x < 234; x += 12) { g.beginPath(); g.moveTo(x, 150); g.lineTo(x, 176); g.stroke(); }
      g.fillStyle = '#e8e8e8'; g.fillRect(196, 60, 34, 26);
      g.fillStyle = '#9a9a9a'; for (let y = 64; y < 84; y += 4) g.fillRect(198, y, 30, 1);
      g.fillStyle = '#3d7a3a'; g.beginPath(); g.arc(46, 150, 14, Math.PI, 0); g.fill();
    } else {
      // newer building: wide window band
      g.fillStyle = '#5d6b78'; g.fillRect(16, 44, 224, 120);
      const gr = g.createLinearGradient(0, 44, 0, 164);
      gr.addColorStop(0, '#a9c3d6'); gr.addColorStop(1, '#46627a');
      g.fillStyle = gr; g.fillRect(22, 50, 212, 108);
      g.fillStyle = '#5d6b78'; g.fillRect(126, 50, 4, 108); g.fillRect(74, 50, 3, 108); g.fillRect(178, 50, 3, 108);
    }
  });
}

function shopFacade(kind) {
  const signs = [['#c62828', '#ffd54f'], ['#1565c0', '#ffffff'], ['#2e7d32', '#fff59d'], ['#ef6c00', '#ffffff'], ['#6a1b9a', '#ffe082']];
  return canvasTex(256, 218, (g, w, h) => {
    g.fillStyle = '#e9e4da';
    g.fillRect(0, 0, w, h);
    speckle(g, w, h, 3000, 0.07);
    const [bg, fg] = signs[(kind * 2) % signs.length];
    g.fillStyle = bg; g.fillRect(8, 10, 240, 44);
    g.fillStyle = fg;
    for (let i = 0; i < 6; i++) g.fillRect(24 + i * 36, 24, 20 + (i % 2) * 6, 14);
    if (kind === 0) {
      // open shop with goods
      g.fillStyle = '#2a211b'; g.fillRect(14, 62, 228, 156);
      for (let i = 0; i < 40; i++) { g.fillStyle = `hsl(${rnd() * 360},55%,${35 + rnd() * 30}%)`; g.fillRect(20 + rnd() * 210, 80 + rnd() * 120, 8 + rnd() * 16, 8 + rnd() * 14); }
      g.fillStyle = 'rgba(255,230,180,0.25)'; g.fillRect(14, 62, 228, 20);
    } else if (kind === 1) {
      // rolling shutter half up
      g.fillStyle = '#20252b'; g.fillRect(14, 62, 228, 156);
      g.fillStyle = '#9ea4a9'; g.fillRect(14, 62, 228, 70);
      g.fillStyle = 'rgba(0,0,0,0.25)'; for (let y = 64; y < 132; y += 5) g.fillRect(14, y, 228, 1);
    } else {
      // cafe glass front
      g.fillStyle = '#3b2f25'; g.fillRect(14, 62, 228, 156);
      g.fillStyle = 'rgba(255,214,150,0.55)'; g.fillRect(22, 70, 100, 140); g.fillRect(134, 70, 100, 140);
      g.fillStyle = '#3b2f25'; g.fillRect(70, 70, 4, 140); g.fillRect(182, 70, 4, 140);
    }
  });
}

function pavingTexture() {
  // Hanoi sidewalk: small red/grey interlocking bricks
  return canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#8b7d72'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 16) for (let x = (y / 16) % 2 ? 16 : 0; x < w; x += 32) {
      const v = 120 + rnd() * 40;
      g.fillStyle = rnd() < 0.5 ? `rgb(${v + 30},${v - 15},${v - 25})` : `rgb(${v},${v - 4},${v - 8})`;
      g.fillRect(x + 1, y + 1, 30, 14);
    }
    speckle(g, w, h, 20000, 0.08);
  });
}

function asphaltTexture(lines) {
  // tile = road width (u: 0..1 across) x road width (v along)
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#4a4b4e'; g.fillRect(0, 0, w, h);
    speckle(g, w, h, 14000, 0.1);
    g.fillStyle = 'rgba(25,25,28,0.18)';
    g.fillRect(w * 0.18, 0, w * 0.12, h); g.fillRect(w * 0.7, 0, w * 0.12, h);
    if (lines) {
      g.fillStyle = '#e8e8e0';
      g.fillRect(w * 0.5 - 2, 0, 4, h * 0.5); // dashed centre line
      g.fillRect(w * 0.035, 0, 3, h); g.fillRect(w * 0.965 - 3, 0, 3, h);
    }
    // kerb shadow
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, 0, 4, h); g.fillRect(w - 4, 0, 4, h);
  });
}

function waterNormalTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  const img = g.createImageData(256, 256);
  const hgt = (x, y) => Math.sin(x * 0.15 + Math.sin(y * 0.07) * 2) * 0.5 + Math.sin(y * 0.21 + x * 0.05) * 0.35 + Math.sin((x + y) * 0.31) * 0.15;
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
    const dx = hgt(x + 1, y) - hgt(x - 1, y), dy = hgt(x, y + 1) - hgt(x, y - 1);
    const n = new THREE.Vector3(-dx, -dy, 1.6).normalize();
    const i = (y * 256 + x) * 4;
    img.data[i] = (n.x * 0.5 + 0.5) * 255; img.data[i + 1] = (n.y * 0.5 + 0.5) * 255; img.data[i + 2] = (n.z * 0.5 + 0.5) * 255; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// Hanoi wall colours (ochre "vàng Hà Nội" dominates)
const WALL_COLORS = ['#e8c15a', '#e8c15a', '#efd48a', '#f2e6c9', '#f1ddb5', '#e6a96b', '#d9dfe3', '#b9d3c7', '#efc4bb', '#cdb894', '#a9bfd1', '#f6f1e6'];
const _c = new THREE.Color();

// slice a non-indexed geometry's vertex range into a new geometry
function sliceGeo(geo, start, count) {
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) {
    const a = geo.attributes[name];
    out.setAttribute(name, new THREE.BufferAttribute(a.array.slice(start * a.itemSize, (start + count) * a.itemSize), a.itemSize));
  }
  return out;
}
function paint(geo, color) {
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = color.r; arr[i * 3 + 1] = color.g; arr[i * 3 + 2] = color.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

// Assemble closed rings from multipolygon member ways
function joinRings(segs) {
  const rings = [];
  const pool = segs.map((s) => s.slice());
  const same = (a, b) => Math.abs(a.lat - b.lat) < 1e-9 && Math.abs(a.lon - b.lon) < 1e-9;
  while (pool.length) {
    let ring = pool.shift();
    let guard = 0;
    while (!same(ring[0], ring[ring.length - 1]) && guard++ < 1000) {
      const end = ring[ring.length - 1];
      const k = pool.findIndex((s) => same(s[0], end) || same(s[s.length - 1], end));
      if (k < 0) break;
      let s = pool.splice(k, 1)[0];
      if (!same(s[0], end)) s = s.slice().reverse();
      ring = ring.concat(s.slice(1));
    }
    if (ring.length >= 4) rings.push(ring);
  }
  return rings;
}

const ROAD_W = {
  motorway: 14, trunk: 13, primary: 12, secondary: 10, tertiary: 8.5, primary_link: 7, secondary_link: 6.5, tertiary_link: 6,
  residential: 6.5, unclassified: 6, living_street: 5, service: 4, pedestrian: 5, footway: 2.6, path: 2, cycleway: 2.2, steps: 2.4, track: 3,
};
const DRIVE = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'primary_link', 'secondary_link', 'tertiary_link', 'residential', 'unclassified', 'living_street', 'service']);
const WALK = new Set(['footway', 'pedestrian', 'path', 'living_street']);

// Ribbon along a polyline (mitred joins). Returns non-indexed-friendly arrays.
function ribbon(pts, width, y) {
  const n = pts.length;
  if (n < 2) return null;
  const pos = [], uv = [], nor = [], idx = [];
  let along = 0;
  const hw = width / 2;
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    let tx = b.x - a.x, tz = b.z - a.z;
    const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
    let nx = -tz, nz = tx;
    let miter = 1;
    if (i > 0 && i < n - 1) {
      const sx = p.x - a.x, sz = p.z - a.z, sl = Math.hypot(sx, sz) || 1;
      const dot = (-sz / sl) * nx + (sx / sl) * nz;
      miter = 1 / Math.max(0.35, dot);
    }
    if (i > 0) along += Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z);
    pos.push(p.x + nx * hw * miter, y, p.z + nz * hw * miter, p.x - nx * hw * miter, y, p.z - nz * hw * miter);
    uv.push(0, along / width, 1, along / width);
    nor.push(0, 1, 0, 0, 1, 0);
    if (i > 0) { const k = (i - 1) * 2; idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

function pointInPoly(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, zi = poly[i].z, xj = poly[j].x, zj = poly[j].z;
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

// =====================================================================
export class OSMCity {
  // hybrid: the ground, roads and lake come from Google's photographed tiles (loaded elsewhere);
  // only buildings, landmarks, trees, lamps and life are added, standing on `baseY`.
  constructor({ scene, collision, data, location, hybrid = false, baseY = 0 }) {
    this.hybrid = hybrid;
    this.baseY = baseY;
    this.scene = scene;
    this.collision = collision;
    this.location = location;
    seed = 7;
    const lat0 = location.lat, lon0 = location.lon;
    this.mLat = 111132.92 - 559.82 * Math.cos(2 * lat0 * DEG) + 1.175 * Math.cos(4 * lat0 * DEG);
    this.mLon = 111412.84 * Math.cos(lat0 * DEG) - 93.5 * Math.cos(3 * lat0 * DEG);
    // same frame as the 3D-tiles mode: +Z north, +X west
    const P = (p) => ({ x: -(p.lon - lon0) * this.mLon, z: (p.lat - lat0) * this.mLat });
    this.P = P;

    const group = new THREE.Group();
    scene.add(group);
    this.group = group;
    const els = data.elements || [];

    // ---- bounds ----
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const e of els) {
      if (!e.geometry) continue;
      for (const g of e.geometry) {
        const p = P(g);
        if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x; if (p.z < minZ) minZ = p.z; if (p.z > maxZ) maxZ = p.z;
      }
    }
    if (!isFinite(minX)) { minX = minZ = -500; maxX = maxZ = 500; }
    this.bounds = { minX, maxX, minZ, maxZ };

    // ---- water (lake) ----
    this.waterPolys = [];
    const islands = [];
    const waterRings = [];
    for (const e of els) {
      const t = e.tags || {};
      if (t.natural !== 'water' || t.water === 'fountain' || /phun nước/i.test(t.name || '')) continue;
      if (e.type === 'way' && e.geometry && e.geometry.length > 3) waterRings.push({ outer: e.geometry.map(P), inners: [] });
      if (e.type === 'relation' && e.members) {
        const outer = joinRings(e.members.filter((m) => m.role === 'outer' && m.geometry).map((m) => m.geometry));
        const inner = joinRings(e.members.filter((m) => m.role === 'inner' && m.geometry).map((m) => m.geometry));
        for (const o of outer) waterRings.push({ outer: o.map(P), inners: inner.map((r) => r.map(P)), name: t.name });
      }
    }
    // drop way-rings duplicated by a relation (same area)
    const water = [];
    for (const w of waterRings) {
      if (w.outer.length < 4) continue;
      const area = Math.abs(polyArea(w.outer));
      if (area < 30) continue;
      water.push(w);
    }
    this.lakes = water;
    for (const w of water) {
      this.waterPolys.push(w);
      for (const inn of w.inners) islands.push(inn);
    }

    // ---- ground (with holes for water) ----
    const pad = 300;
    const gs = new THREE.Shape([
      new THREE.Vector2(minX - pad, -(minZ - pad)), new THREE.Vector2(maxX + pad, -(minZ - pad)),
      new THREE.Vector2(maxX + pad, -(maxZ + pad)), new THREE.Vector2(minX - pad, -(maxZ + pad)),
    ]);
    for (const w of water) gs.holes.push(new THREE.Path(w.outer.map((p) => new THREE.Vector2(p.x, -p.z))));
    const paving = pavingTexture();
    if (!hybrid) {
      const groundGeo = new THREE.ShapeGeometry(gs);
      groundGeo.rotateX(-Math.PI / 2);
      scaleUV(groundGeo, 1 / 8);
      const ground = new THREE.Mesh(groundGeo, new THREE.MeshStandardMaterial({ map: paving, roughness: 0.95, color: 0xd8d2ca }));
      ground.receiveShadow = true;
      group.add(ground);
      collision.add(ground);
    }

    // islands
    const islandGeos = [];
    for (const r of islands) {
      const s = new THREE.Shape(r.map((p) => new THREE.Vector2(p.x, -p.z)));
      const eg = new THREE.ExtrudeGeometry(s, { depth: 2.3, bevelEnabled: false });
      eg.rotateX(-Math.PI / 2);
      eg.translate(0, -2.1, 0);
      islandGeos.push(eg);
    }

    // lake: water surface, embankment walls, bottom
    const waterGeos = [], wallGeos = [], bottomGeos = [];
    for (const w of water) {
      const s = new THREE.Shape(w.outer.map((p) => new THREE.Vector2(p.x, -p.z)));
      for (const inn of w.inners) s.holes.push(new THREE.Path(inn.map((p) => new THREE.Vector2(p.x, -p.z))));
      const wg = new THREE.ShapeGeometry(s);
      wg.rotateX(-Math.PI / 2);
      wg.translate(0, -0.75, 0);
      scaleUV(wg, 1 / 18);
      waterGeos.push(wg);
      const bg = new THREE.ShapeGeometry(new THREE.Shape(w.outer.map((p) => new THREE.Vector2(p.x, -p.z))));
      bg.rotateX(-Math.PI / 2);
      bg.translate(0, -2.6, 0);
      bottomGeos.push(bg);
      // stone embankment (kè hồ): vertical wall along the shore
      wallGeos.push(wallAlong(w.outer, -2.6, 0.02));
    }
    if (waterGeos.length && !hybrid) {
      this.waterNormal = waterNormalTexture();
      this.waterNormal.repeat.set(1, 1);
      const waterMat = new THREE.MeshPhysicalMaterial({
        color: 0x2f5233, roughness: 0.12, metalness: 0.0, normalMap: this.waterNormal, normalScale: new THREE.Vector2(0.3, 0.3),
        transparent: true, opacity: 0.96, envMapIntensity: 0.55, clearcoat: 0.25,
      });
      const waterMesh = new THREE.Mesh(mergeGeometries(waterGeos), waterMat);
      waterMesh.receiveShadow = true;
      waterMesh.userData.noCollide = true;
      group.add(waterMesh);
      this.waterMesh = waterMesh;
      const bottom = new THREE.Mesh(mergeGeometries(bottomGeos), new THREE.MeshStandardMaterial({ color: 0x2a3a26, roughness: 1 }));
      group.add(bottom);
      collision.add(bottom);
      const stone = new THREE.MeshStandardMaterial({ color: 0x8e8a80, roughness: 0.9 });
      const walls = new THREE.Mesh(mergeGeometries(wallGeos), stone);
      walls.receiveShadow = true;
      group.add(walls);
      collision.add(walls);
    }
    if (islandGeos.length && !hybrid) {
      const isl = new THREE.Mesh(mergeGeometries(islandGeos.map((g) => g.toNonIndexed ? (g.index ? g.toNonIndexed() : g) : g)), new THREE.MeshStandardMaterial({ color: 0x6f7a5a, roughness: 1 }));
      isl.receiveShadow = true;
      group.add(isl);
      collision.add(isl);
    }

    // ---- green areas ----
    const grassGeos = [];
    this.greenPolys = [];
    for (const e of els) {
      const t = e.tags || {};
      if (e.type !== 'way' || !e.geometry || e.geometry.length < 4) continue;
      const green = ['park', 'garden', 'pitch', 'playground'].includes(t.leisure) || ['grass', 'forest', 'park', 'recreation_ground'].includes(t.landuse) || t.natural === 'wood';
      if (!green) continue;
      const pts = e.geometry.map(P);
      const s = new THREE.Shape(pts.map((p) => new THREE.Vector2(p.x, -p.z)));
      const gg = new THREE.ShapeGeometry(s);
      gg.rotateX(-Math.PI / 2);
      gg.translate(0, 0.02, 0);
      scaleUV(gg, 1 / 6);
      grassGeos.push(gg);
      this.greenPolys.push(pts);
    }
    if (grassGeos.length && !hybrid) {
      const grassTex = canvasTex(256, 256, (g, w, h) => {
        g.fillStyle = '#4f6e33'; g.fillRect(0, 0, w, h);
        for (let i = 0; i < 9000; i++) { const v = rnd(); g.fillStyle = `rgba(${50 + v * 60},${90 + v * 60},${30 + v * 25},0.55)`; g.fillRect(rnd() * w, rnd() * h, 1, 2 + rnd() * 3); }
      });
      const grass = new THREE.Mesh(mergeGeometries(grassGeos.map(nonIdx)), new THREE.MeshStandardMaterial({ map: grassTex, roughness: 1 }));
      grass.receiveShadow = true;
      grass.userData.noCollide = true;
      group.add(grass);
    }

    // ---- roads ----
    this.driveWays = [];
    this.walkWays = [];
    const roadGeos = { major: [], minor: [], foot: [] };
    let layer = 0;
    this.bridges = [];
    for (const e of els) {
      const t = e.tags || {};
      if (e.type !== 'way' || !t.highway || !e.geometry || e.geometry.length < 2) continue;
      if (t.tunnel && t.tunnel !== 'no') continue;
      if (t.area === 'yes') continue;
      const hw = t.highway;
      let width = ROAD_W[hw];
      if (!width) continue;
      const lanes = parseLen(t.lanes);
      if (lanes && DRIVE.has(hw)) width = Math.max(width * 0.6, lanes * 3.4 + 1);
      const pts = e.geometry.map(P);
      // bridges over water get their own model (e.g. Cầu Thê Húc)
      if (t.bridge && t.bridge !== 'no' && !DRIVE.has(hw)) {
        this.bridges.push({ pts, tags: t, width: Math.max(2.6, width) });
        continue;
      }
      const isFoot = !DRIVE.has(hw);
      const kind = isFoot ? 'foot' : (['motorway', 'trunk', 'primary', 'secondary', 'tertiary'].includes(hw) ? 'major' : 'minor');
      const y = (isFoot ? 0.035 : kind === 'minor' ? 0.045 : 0.055) + (layer++ % 40) * 0.0007;
      const rg = ribbon(pts, width, y);
      if (rg) roadGeos[kind].push(rg);
      const ow = t.oneway === 'yes' || t.oneway === '1' || t.junction === 'roundabout' || hw === 'motorway' ? 1 : t.oneway === '-1' ? -1 : 0;
      const way = { id: e.id, pts, nodes: e.nodes || [], width, oneway: ow, hw, name: t.name || '' };
      if (DRIVE.has(hw) && hw !== 'service') this.driveWays.push(way);
      if (WALK.has(hw) || (DRIVE.has(hw) && hw !== 'service')) this.walkWays.push(way);
    }
    const roadMats = {
      major: new THREE.MeshStandardMaterial({ map: asphaltTexture(true), roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
      minor: new THREE.MeshStandardMaterial({ map: asphaltTexture(false), roughness: 0.92, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
      foot: new THREE.MeshStandardMaterial({ map: paving, roughness: 0.95, color: 0xe6ded5, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
    };
    for (const k of ['foot', 'minor', 'major']) {
      if (!roadGeos[k].length || hybrid) continue;
      const m = new THREE.Mesh(mergeGeometries(roadGeos[k]), roadMats[k]);
      m.receiveShadow = true;
      m.userData.noCollide = true;
      m.renderOrder = k === 'major' ? 2 : k === 'minor' ? 1 : 0;
      group.add(m);
    }

    // ---- buildings ----
    const upperMats = [0, 1, 2].map((k) => new THREE.MeshStandardMaterial({ map: upperFacade(k), vertexColors: true, roughness: 0.88 }));
    const shopMats = [0, 1, 2].map((k) => new THREE.MeshStandardMaterial({ map: shopFacade(k), vertexColors: true, roughness: 0.8 }));
    const roofMat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.95 });
    const upperGeos = [[], [], []], shopGeos = [[], [], []], roofGeos = [];
    this.special = [];
    const FLOOR = 3.4, BAY = 4;
    for (const e of els) {
      const t = e.tags || {};
      if (!t.building || t.building === 'roof' || t.building === 'bridge' || t.building === 'construction') continue;
      if (t.location === 'underground' || (parseLen(t.layer) ?? 0) < 0) continue;
      let rings = [];
      if (e.type === 'way' && e.geometry && e.geometry.length >= 4) rings = [e.geometry];
      else if (e.type === 'relation' && e.members) rings = joinRings(e.members.filter((m) => m.role === 'outer' && m.geometry).map((m) => m.geometry));
      for (const ring of rings) {
        const pts = ring.map(P);
        if (Math.abs(polyArea(pts)) < 6) continue;
        const name = t.name || '';
        if (t.building === 'monument' && /Rùa/i.test(name)) { this.special.push({ kind: 'turtleTower', pts }); continue; }
        if (t.building === 'temple' || t.building === 'shrine' || t.building === 'pagoda' || (t.amenity === 'place_of_worship' && t.religion !== 'christian')) {
          this.special.push({ kind: 'temple', pts, name }); continue;
        }
        const h0 = hash(e.id);
        let height = parseLen(t.height);
        const levels = parseLen(t['building:levels']);
        if (!height && levels) height = levels * FLOOR + 0.6;
        if (!height) {
          const area = Math.abs(polyArea(pts));
          const base = t.building === 'church' ? 18 : ['hotel', 'office', 'commercial', 'hospital', 'apartments', 'government', 'university'].includes(t.building) ? 5 * FLOOR : area > 400 ? 4 * FLOOR : 3 * FLOOR;
          height = base + Math.floor(h0 * 3) * FLOOR;
        }
        height = Math.max(3.2, Math.min(height, 160));
        const shape = new THREE.Shape(pts.map((p) => new THREE.Vector2(p.x, -p.z)));
        const wallColor = _c.set(t['building:colour'] && /^#|^[a-z]+$/i.test(t['building:colour']) ? t['building:colour'] : WALL_COLORS[Math.floor(h0 * WALL_COLORS.length)]).clone();
        if (t.building === 'church') wallColor.set('#8a8580');
        const style = t.building === 'church' ? 0 : ['hotel', 'office', 'commercial', 'apartments'].includes(t.building) && height > 18 ? 2 : (h0 * 7) % 1 < 0.5 ? 1 : 0;
        const groundH = Math.min(FLOOR + 0.4, height);
        // in hybrid mode walls reach below the (slightly uneven) photographed ground
        const parts = [[hybrid ? -4 : 0, groundH, true]];
        if (height > groundH + 0.5) parts.push([groundH, height, false]);
        for (const [y0, y1, isShop] of parts) {
          const eg = new THREE.ExtrudeGeometry(shape, { depth: y1 - y0, bevelEnabled: false });
          // groups: 0 = caps, 1 = sides
          const caps = eg.groups[0], sides = eg.groups[1];
          const sideG = sliceGeo(eg, sides.start, sides.count);
          sideG.rotateX(-Math.PI / 2);
          sideG.translate(0, y0, 0);
          // world-metre UVs: u from wall length, v from height
          const uv = sideG.attributes.uv, pos = sideG.attributes.position;
          for (let i = 0; i < uv.count; i++) {
            uv.setXY(i, uv.getX(i) / BAY, (pos.getY(i) - (isShop ? 0 : y0)) / FLOOR + (isShop ? 0 : 0.12));
          }
          paint(sideG, wallColor);
          if (isShop) shopGeos[Math.floor((h0 * 13) % 1 * 3)].push(sideG);
          else upperGeos[style].push(sideG);
          if (!isShop || parts.length === 1) {
            const capG = sliceGeo(eg, caps.start, caps.count);
            capG.rotateX(-Math.PI / 2);
            capG.translate(0, y0, 0);
            paint(capG, _c.setHSL(0.07, 0.1, 0.38 + h0 * 0.2).clone());
            roofGeos.push(capG);
          }
          eg.dispose();
        }
      }
    }
    const bgroup = new THREE.Group();
    const addMerged = (geos, mat) => {
      if (!geos.length) return;
      // merge in chunks to keep individual buffers reasonable
      for (let i = 0; i < geos.length; i += 2500) {
        const m = new THREE.Mesh(mergeGeometries(geos.slice(i, i + 2500)), mat);
        m.castShadow = true;
        m.receiveShadow = true;
        bgroup.add(m);
      }
    };
    upperGeos.forEach((g, k) => addMerged(g, upperMats[k]));
    shopGeos.forEach((g, k) => addMerged(g, shopMats[k]));
    addMerged(roofGeos, roofMat);
    group.add(bgroup);
    collision.add(bgroup);

    // ---- landmarks (Hoan Kiem: Turtle Tower, The Huc bridge, Ngoc Son temple…) ----
    const lm = buildLandmarks(this);
    group.add(lm.group, lm.colliders);
    collision.add(lm.colliders);

    // ---- trees ----
    const trees = [];
    for (const e of els) {
      const t = e.tags || {};
      if (e.type === 'node' && t.natural === 'tree') trees.push(P(e));
      if (e.type === 'way' && t.natural === 'tree_row' && e.geometry) {
        const pts = e.geometry.map(P);
        for (let i = 1; i < pts.length; i++) {
          const L = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
          for (let s = 0; s < L; s += 9) trees.push({ x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * s / L, z: pts[i - 1].z + (pts[i].z - pts[i - 1].z) * s / L });
        }
      }
    }
    // parks get filled with trees too
    for (const poly of this.greenPolys) {
      const area = Math.abs(polyArea(poly));
      const n = Math.min(60, Math.floor(area / 140));
      let bx0 = Infinity, bx1 = -Infinity, bz0 = Infinity, bz1 = -Infinity;
      for (const p of poly) { bx0 = Math.min(bx0, p.x); bx1 = Math.max(bx1, p.x); bz0 = Math.min(bz0, p.z); bz1 = Math.max(bz1, p.z); }
      for (let k = 0, tries = 0; k < n && tries < n * 6; tries++) {
        const x = bx0 + rnd() * (bx1 - bx0), z = bz0 + rnd() * (bz1 - bz0);
        if (pointInPoly(x, z, poly)) { trees.push({ x, z }); k++; }
      }
    }
    // the lake shore: weeping willows + big shade trees all the way round
    this.willows = [];
    for (const w of water) {
      const ring = w.outer;
      let acc = 0;
      for (let i = 1; i < ring.length; i++) {
        const a = ring[i - 1], b = ring[i];
        const L = Math.hypot(b.x - a.x, b.z - a.z);
        // outward normal (away from water): test a point
        let nx = -(b.z - a.z) / L, nz = (b.x - a.x) / L;
        const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
        if (pointInPoly(mx + nx * 2, mz + nz * 2, ring)) { nx = -nx; nz = -nz; }
        for (let s = acc; s < L; s += 11) {
          const px = a.x + (b.x - a.x) * s / L, pz = a.z + (b.z - a.z) * s / L;
          if (rnd() < 0.55) this.willows.push({ x: px + nx * 1.6, z: pz + nz * 1.6, lean: Math.atan2(-nx, -nz) });
          if (rnd() < 0.6) trees.push({ x: px + nx * (7 + rnd() * 6), z: pz + nz * (7 + rnd() * 6) });
        }
        acc = ((acc - L) % 11 + 11) % 11;
      }
    }
    // keep trees off roads
    const roadClear = (x, z) => {
      for (const wy of this.driveWays) {
        if (Math.abs(wy.pts[0].x - x) > 600) continue;
        for (let i = 1; i < wy.pts.length; i++) if (distSeg(x, z, wy.pts[i - 1], wy.pts[i]) < wy.width / 2 + 0.8) return false;
      }
      return true;
    };
    this.treePts = trees.filter((p) => roadClear(p.x, p.z) && !this.isWater(p.x, p.z));
    this.willows = this.willows.filter((p) => roadClear(p.x, p.z));
    group.add(buildTrees(this.treePts, this.willows));

    // ---- street lamps along major roads ----
    const lampPts = [];
    for (const wy of this.driveWays) {
      if (!['primary', 'secondary', 'tertiary'].includes(wy.hw)) continue;
      let acc = 0;
      for (let i = 1; i < wy.pts.length; i++) {
        const a = wy.pts[i - 1], b = wy.pts[i];
        const L = Math.hypot(b.x - a.x, b.z - a.z);
        const nx = -(b.z - a.z) / L, nz = (b.x - a.x) / L;
        for (let s = acc; s < L; s += 30) {
          const px = a.x + (b.x - a.x) * s / L, pz = a.z + (b.z - a.z) * s / L;
          const side = (Math.floor(s / 30) % 2) ? 1 : -1;
          const off = wy.width / 2 + 0.6;
          lampPts.push({ x: px + nx * off * side, z: pz + nz * off * side, rot: Math.atan2(-nx * side, -nz * side) });
        }
        acc = ((acc - L) % 30 + 30) % 30;
      }
    }
    group.add(buildLamps(lampPts.filter((p) => !this.isWater(p.x, p.z))));

    buildBVH(group);
    group.position.y = baseY;
    group.updateMatrixWorld(true);

    // drivable graph for traffic
    this.nodeIndex = new Map();
    this.driveWays.forEach((w) => w.nodes.forEach((id, i) => {
      if (!this.nodeIndex.has(id)) this.nodeIndex.set(id, []);
      this.nodeIndex.get(id).push({ w, i });
    }));

    this.buildMinimap();
    this.pedestrians = [];
  }

  isWater(x, z) {
    for (const w of this.waterPolys) {
      if (pointInPoly(x, z, w.outer) && !w.inners.some((r) => pointInPoly(x, z, r))) return true;
    }
    return false;
  }

  toLatLon(x, z) {
    return { lat: this.location.lat + z / this.mLat, lon: this.location.lon - x / this.mLon };
  }

  // Nearest drivable road point to (x,z); heading chosen closest to `prefYaw`.
  findSpawn(x, z, prefYaw) {
    let best = null;
    for (const w of this.driveWays) {
      if (w.width < 5.5) continue;
      for (let i = 1; i < w.pts.length; i++) {
        const a = w.pts[i - 1], b = w.pts[i];
        const L = Math.hypot(b.x - a.x, b.z - a.z);
        if (L < 6) continue;
        let t = ((x - a.x) * (b.x - a.x) + (z - a.z) * (b.z - a.z)) / (L * L);
        t = Math.min(0.85, Math.max(0.15, t));
        const px = a.x + (b.x - a.x) * t, pz = a.z + (b.z - a.z) * t;
        const d = Math.hypot(px - x, pz - z);
        if (!best || d < best.d) best = { d, px, pz, dx: (b.x - a.x) / L, dz: (b.z - a.z) / L, w };
      }
    }
    if (!best) return { x, z, yaw: prefYaw };
    let yaw = Math.atan2(best.dx, best.dz);
    if (best.w.oneway === -1 || (best.w.oneway === 0 && Math.cos(yaw - prefYaw) < 0)) yaw += Math.PI;
    if (best.w.oneway === 1) yaw = Math.atan2(best.dx, best.dz);
    const right = { x: -Math.cos(yaw), z: Math.sin(yaw) };
    const off = best.w.oneway ? 0 : best.w.width / 4;
    return { x: best.px + right.x * off, z: best.pz + right.z * off, yaw, way: best.w };
  }

  buildMinimap() {
    const { minX, maxX, minZ, maxZ } = this.bounds;
    const S = 0.5;
    const W = Math.ceil((maxX - minX) * S), H = Math.ceil((maxZ - minZ) * S);
    const c = document.createElement('canvas');
    c.width = Math.min(2048, W); c.height = Math.min(2048, H);
    const sx = c.width / (maxX - minX), sz = c.height / (maxZ - minZ);
    const g = c.getContext('2d');
    g.fillStyle = '#4b5563'; g.fillRect(0, 0, c.width, c.height);
    const tx = (p) => [(p.x - minX) * sx, (p.z - minZ) * sz];
    g.fillStyle = '#5f8a4a';
    for (const poly of this.greenPolys) { g.beginPath(); poly.forEach((p, i) => { const [x, y] = tx(p); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.fill(); }
    g.fillStyle = '#3f7fb5';
    for (const w of this.waterPolys) { g.beginPath(); w.outer.forEach((p, i) => { const [x, y] = tx(p); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.fill(); }
    g.strokeStyle = '#a7afb8'; g.lineCap = 'round'; g.lineJoin = 'round';
    for (const w of this.driveWays) {
      g.lineWidth = Math.max(2, w.width * sx);
      g.beginPath(); w.pts.forEach((p, i) => { const [x, y] = tx(p); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.stroke();
    }
    this.minimap = { canvas: c, minX, minZ, w: maxX - minX, h: maxZ - minZ };
  }

  // ---------------- pedestrians ----------------
  spawnPedestrians(n, near) {
    for (let k = 0; k < n; k++) {
      const human = createHuman();
      this.scene.add(human.root);
      const ped = { human, pos: new THREE.Vector3(), yaw: 0, down: 0, speed: 1 + rnd() * 0.6, side: 0 };
      this.placePed(ped, near, 10, 160);
      this.pedestrians.push(ped);
    }
  }

  placePed(ped, near, rMin, rMax) {
    const pool = this.walkWays;
    if (!pool.length) return;
    for (let tries = 0; tries < 40; tries++) {
      const w = pool[Math.floor(rnd() * pool.length)];
      const i = 1 + Math.floor(rnd() * (w.pts.length - 1));
      const p = w.pts[i];
      const d = Math.hypot(p.x - near.x, p.z - near.z);
      if (d < rMin || d > rMax) continue;
      ped.w = w; ped.i = i; ped.dir = rnd() < 0.5 ? 1 : -1;
      if (ped.dir === -1) ped.i = i - 1;
      const isRoad = DRIVE.has(w.hw);
      ped.side = isRoad ? (w.width / 2 + 1.3) * (rnd() < 0.5 ? 1 : -1) : (rnd() - 0.5) * Math.max(0, w.width - 1.2);
      const prev = w.pts[Math.min(w.pts.length - 1, Math.max(0, ped.i - ped.dir))];
      ped.pos.set(prev.x, this.baseY, prev.z);
      ped.offPos = ped.pos.clone();
      ped.down = 0;
      ped.human.root.rotation.x = 0;
      return;
    }
  }

  updatePedestrians(dt, cars, player) {
    const focus = player && player.root.visible ? player.pos : (cars.find((c) => c.driven)?.pos || player?.pos);
    for (const ped of this.pedestrians) {
      const root = ped.human.root;
      if (!ped.w) continue;
      if (focus && Math.hypot(ped.pos.x - focus.x, ped.pos.z - focus.z) > 220) { this.placePed(ped, focus, 60, 180); continue; }
      if (ped.down > 0) {
        ped.down -= dt;
        root.rotation.x += (-Math.PI / 2 - root.rotation.x) * Math.min(1, dt * 8);
        root.position.y += (0.15 - root.position.y) * Math.min(1, dt * 8);
        if (ped.down <= 0) root.rotation.x = 0;
        continue;
      }
      for (const c of cars) {
        const d = Math.hypot(ped.offPos.x - c.pos.x, ped.offPos.z - c.pos.z);
        if (d < 1.2 + c.spec.length * 0.35 && c.vel.length() > 4 && Math.abs(c.pos.y - ped.offPos.y) < 2) { ped.down = 4; c.vel.multiplyScalar(0.85); break; }
      }
      if (ped.down > 0) continue;
      const w = ped.w;
      const tgt = w.pts[ped.i];
      const dx = tgt.x - ped.pos.x, dz = tgt.z - ped.pos.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.6) {
        ped.i += ped.dir;
        if (ped.i < 0 || ped.i >= w.pts.length) { ped.dir = -ped.dir; ped.i += ped.dir * 2; ped.i = Math.max(0, Math.min(w.pts.length - 1, ped.i)); }
        continue;
      }
      const step = Math.min(d, ped.speed * dt);
      ped.pos.x += dx / d * step;
      ped.pos.z += dz / d * step;
      // offset sideways (sidewalk / spread across path)
      const nx = -dz / d, nz = dx / d;
      const ox = ped.pos.x + nx * ped.side * ped.dir, oz = ped.pos.z + nz * ped.side * ped.dir;
      const gy = this.collision.groundAt(ox, this.baseY + 6, oz, 14);
      const y = gy && gy.y > this.baseY - 4 && !(this.hybrid && gy.y > this.baseY + 3) ? gy.y : this.baseY;
      ped.offPos.set(ox, y, oz);
      const ty = Math.atan2(dx, dz);
      let dy = ty - ped.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      ped.yaw += dy * Math.min(1, dt * 6);
      root.position.copy(ped.offPos);
      root.rotation.y = ped.yaw;
      ped.human.animate(dt, ped.speed);
    }
  }

  update(dt) {
    if (this.waterNormal) {
      this.waterNormal.offset.x += dt * 0.004;
      this.waterNormal.offset.y += dt * 0.0025;
    }
  }

  dispose() {
    this.scene.remove(this.group);
    for (const p of this.pedestrians) this.scene.remove(p.human.root);
  }
}

// ---------- geometry helpers ----------
function polyArea(pts) {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j].x + pts[i].x) * (pts[j].z - pts[i].z);
  return a / 2;
}
function distSeg(x, z, a, b) {
  const vx = b.x - a.x, vz = b.z - a.z;
  const L2 = vx * vx + vz * vz || 1;
  let t = ((x - a.x) * vx + (z - a.z) * vz) / L2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(a.x + vx * t - x, a.z + vz * t - z);
}
function scaleUV(geo, s) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * s, uv.getY(i) * s);
}
function nonIdx(g) { return g.index ? g.toNonIndexed() : g; }

// vertical wall along a ring between y0 and y1 (double sided via both windings)
function wallAlong(ring, y0, y1) {
  const pos = [], nor = [], uv = [];
  let along = 0;
  for (let i = 1; i < ring.length; i++) {
    const a = ring[i - 1], b = ring[i];
    const L = Math.hypot(b.x - a.x, b.z - a.z);
    const nx = -(b.z - a.z) / (L || 1), nz = (b.x - a.x) / (L || 1);
    const quad = [[a.x, y0, a.z], [b.x, y0, b.z], [b.x, y1, b.z], [a.x, y0, a.z], [b.x, y1, b.z], [a.x, y1, a.z]];
    const uvq = [[along, 0], [along + L, 0], [along + L, 1], [along, 0], [along + L, 1], [along, 1]];
    for (const side of [1, -1]) {
      const order = side === 1 ? [0, 1, 2, 3, 4, 5] : [0, 2, 1, 3, 5, 4];
      for (const k of order) { pos.push(...quad[k]); nor.push(nx * side, 0, nz * side); uv.push(uvq[k][0] / 2, uvq[k][1]); }
    }
    along += L;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

function buildTrees(trees, willows) {
  const g = new THREE.Group();
  const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), col = new THREE.Color();
  // big tropical shade trees (xà cừ / lộc vừng look): tall trunk, wide layered crown
  const trunkGeo = new THREE.CylinderGeometry(0.22, 0.38, 8, 7).translate(0, 2, 0); // 2 m buried: no floating on uneven ground
  const crownGeo = new THREE.IcosahedronGeometry(2.4, 1);
  const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshStandardMaterial({ color: 0x5a4a3c, roughness: 1 }), trees.length);
  const crowns = new THREE.InstancedMesh(crownGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, flatShading: true }), trees.length * 4);
  trees.forEach((t, k) => {
    const sc = 0.8 + rnd() * 0.7;
    mtx.compose(p.set(t.x, 0, t.z), q.setFromEuler(new THREE.Euler((rnd() - 0.5) * 0.1, rnd() * 6, (rnd() - 0.5) * 0.1)), s.set(sc, sc * (0.9 + rnd() * 0.4), sc));
    trunks.setMatrixAt(k, mtx);
    for (let l = 0; l < 4; l++) {
      const cs = sc * (0.75 + rnd() * 0.6);
      mtx.compose(p.set(t.x + (rnd() - 0.5) * 3.2 * sc, (6.2 + rnd() * 2.6) * sc, t.z + (rnd() - 0.5) * 3.2 * sc), q.setFromEuler(new THREE.Euler(rnd() * 3, rnd() * 3, 0)), s.set(cs * 1.2, cs * 0.8, cs * 1.2));
      crowns.setMatrixAt(k * 4 + l, mtx);
      crowns.setColorAt(k * 4 + l, col.setHSL(0.24 + (rnd() - 0.5) * 0.06, 0.45, 0.2 + rnd() * 0.1));
    }
  });
  // weeping willows (liễu) leaning over the water
  const wTrunk = new THREE.CylinderGeometry(0.15, 0.3, 6, 6).translate(0, 1, 0).rotateX(0.25);
  const wCrown = new THREE.ConeGeometry(2.4, 5.5, 9, 1, true).translate(0, 2.2, 0.9);
  const wt = new THREE.InstancedMesh(wTrunk, trunks.material, willows.length);
  const wc = new THREE.InstancedMesh(wCrown, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, side: THREE.DoubleSide }), willows.length);
  willows.forEach((t, k) => {
    const sc = 0.85 + rnd() * 0.4;
    mtx.compose(p.set(t.x, 0, t.z), q.setFromEuler(new THREE.Euler(0, t.lean, 0)), s.set(sc, sc, sc));
    wt.setMatrixAt(k, mtx);
    mtx.compose(p.set(t.x, 0, t.z), q.setFromEuler(new THREE.Euler(0, t.lean, 0)), s.set(sc, sc * (0.9 + rnd() * 0.3), sc));
    wc.setMatrixAt(k, mtx);
    wc.setColorAt(k, col.setHSL(0.22 + rnd() * 0.04, 0.5, 0.3 + rnd() * 0.1));
  });
  for (const m of [trunks, crowns, wt, wc]) { m.castShadow = true; m.receiveShadow = true; m.userData.noCollide = true; g.add(m); }
  return g;
}

function buildLamps(pts) {
  const pole = new THREE.CylinderGeometry(0.06, 0.1, 8.5, 6).translate(0, 2.25, 0);
  const arm = new THREE.BoxGeometry(0.07, 0.07, 1.4).translate(0, 6.4, -0.7);
  const head = new THREE.BoxGeometry(0.3, 0.12, 0.55).translate(0, 6.35, -1.35);
  const geo = mergeGeometries([pole, arm, head]);
  const m = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: 0x2f3a36, metalness: 0.6, roughness: 0.5 }), Math.max(1, pts.length));
  const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3();
  pts.forEach((pt, k) => { mtx.compose(p.set(pt.x, 0, pt.z), q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), pt.rot), one); m.setMatrixAt(k, mtx); });
  m.count = pts.length;
  m.castShadow = true;
  m.userData.noCollide = true;
  return m;
}
