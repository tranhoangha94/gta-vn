import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildBVH } from '../physics.js';
import { createHuman } from '../models.js';
import { loadCrowd, createCrowdPerson } from '../crowd.js';
import { buildLandmarks } from './landmarks.js';
import { weathered } from './weathering.js';
import { buildRealTrees, buildLakeWater, buildIslet, buildReeds, buildShoreEdge, stoneWallTexture, grassTexture, windUniform } from './nature.js';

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
function canvasTex(w, h, draw, scale = 1) {
  const c = document.createElement('canvas');
  c.width = w * scale; c.height = h * scale;
  const g = c.getContext('2d');
  g.scale(scale, scale);
  draw(g, w, h);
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

// ageing marks painted into facade tiles
function peel(g, x, y, r) {
  // flaked-off plaster showing the old brick underneath
  g.save();
  g.beginPath();
  for (let a = 0; a <= Math.PI * 2 + 0.01; a += 0.4) {
    const rr = r * (0.6 + rnd() * 0.5);
    g.lineTo(x + Math.cos(a) * rr * 1.4, y + Math.sin(a) * rr);
  }
  g.closePath();
  g.clip();
  g.fillStyle = '#8f5a45'; g.fillRect(x - r * 2, y - r * 2, r * 4, r * 4);
  g.fillStyle = 'rgba(200,190,170,0.7)';
  for (let yy = y - r * 2; yy < y + r * 2; yy += 6) {
    g.fillRect(x - r * 2, yy, r * 4, 1.2);
    for (let xx = x - r * 2 + ((yy / 6) % 2) * 6; xx < x + r * 2; xx += 12) g.fillRect(xx, yy, 1.2, 6);
  }
  g.restore();
  g.strokeStyle = 'rgba(60,50,40,0.35)'; g.lineWidth = 1;
  g.beginPath(); g.arc(x, y, r * 1.05, 0, Math.PI * 2); g.stroke();
}
function drip(g, x, y, w, len, a = 0.22, col = '60,55,45') {
  const gr = g.createLinearGradient(0, y, 0, y + len);
  gr.addColorStop(0, `rgba(${col},${a})`); gr.addColorStop(1, `rgba(${col},0)`);
  g.fillStyle = gr;
  for (let i = 0; i < 5; i++) { const xx = x + rnd() * w; g.fillRect(xx, y, 2 + rnd() * 5, len * (0.5 + rnd() * 0.5)); }
  g.fillRect(x, y, w, len * 0.25);
}

// ---------- Hanoi textures (one tile = one 4 m bay x one 3.4 m floor) ----------
function upperFacade(kind) {
  return canvasTex(256, 218, (g, w, h) => {
    seed = 1000 + kind * 77;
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
      // moulded surround + sill, with drip stains below; louvres faded and dusty
      g.strokeStyle = 'rgba(0,0,0,0.18)'; g.lineWidth = 2; g.strokeRect(x0 - 8, y0 - 10, x1 - x0 + 16, y1 - y0 + 14);
      g.fillStyle = '#e6e0d2'; g.fillRect(x0 - 16, y0 - 18, x1 - x0 + 32, 8);
      g.fillStyle = 'rgba(30,40,35,0.6)'; g.fillRect(x0 + 6, y0 + 6, x1 - x0 - 12, y1 - y0 - 12);
      g.fillStyle = 'rgba(160,190,200,0.25)'; g.fillRect(x0 + 10, y0 + 10, 30, y1 - y0 - 20);
      g.fillStyle = '#d9d4c8'; g.fillRect(x0 - 14, y1 + 2, x1 - x0 + 28, 8);
      drip(g, x0 - 10, y1 + 10, x1 - x0 + 20, 26, 0.28);
      peel(g, 30, 200, 9);
      peel(g, 226, 60, 6);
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
      // rust running down from the AC unit, laundry on the railing, dusty glass
      drip(g, 200, 86, 28, 60, 0.35, '120,70,35');
      for (const [x, c] of [[90, '#d84b3c'], [112, '#f2f2f2'], [130, '#3f6fb5'], [150, '#e8c547']]) { g.fillStyle = c; g.fillRect(x, 150, 14, 18 + rnd() * 10); }
      g.fillStyle = 'rgba(120,110,90,0.18)'; g.fillRect(48, 120, 160, 54);
      drip(g, 20, 186, 216, 24, 0.3);
      peel(g, 14, 110, 7);
    } else {
      // newer building: wide window band
      g.fillStyle = '#5d6b78'; g.fillRect(16, 44, 224, 120);
      const gr = g.createLinearGradient(0, 44, 0, 164);
      gr.addColorStop(0, '#a9c3d6'); gr.addColorStop(1, '#46627a');
      g.fillStyle = gr; g.fillRect(22, 50, 212, 108);
      g.fillStyle = '#5d6b78'; g.fillRect(126, 50, 4, 108); g.fillRect(74, 50, 3, 108); g.fillRect(178, 50, 3, 108);
      drip(g, 16, 164, 224, 30, 0.2);
    }
    speckle(g, w, h, 2500, 0.05);
  }, 2);
}

function shopFacade(kind) {
  const signs = [['#c62828', '#ffd54f'], ['#1565c0', '#ffffff'], ['#2e7d32', '#fff59d'], ['#ef6c00', '#ffffff'], ['#6a1b9a', '#ffe082']];
  return canvasTex(256, 218, (g, w, h) => {
    seed = 2000 + kind * 91;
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
    // sun-faded, dusty signboard and grime along the top of the shopfront
    g.fillStyle = 'rgba(230,220,200,0.18)'; g.fillRect(8, 10, 240, 44);
    drip(g, 8, 54, 240, 14, 0.35);
    speckle(g, w, h, 2500, 0.05);
  }, 2);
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

// Hanoi wall colours (ochre "vàng Hà Nội" dominates)
// warm old-quarter shophouse paints: Hanoi yellow, cream, pink, ochre, white, pale green
const WALL_COLORS = ['#ecc152', '#f0cf73', '#f3e3c0', '#f7efdc', '#f2c4b4', '#e9a99b', '#e8a865', '#d98f55', '#cfe3c3', '#b5d8bd', '#f8f5ee', '#ecd39a', '#f1b98c', '#d7e5e6'];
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
const _pp = new THREE.Vector3();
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
  constructor({ scene, collision, data, location, hybrid = false, baseY = 0, sunDir = new THREE.Vector3(0.3, 0.8, 0.4) }) {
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

    // lake: mirror-like jade water, stone embankment, granite kerb, grassy islets with reeds
    const WATER_Y = -0.75;
    this.waterLevel = WATER_Y;
    const waterShapes = [], wallGeos = [], bottomGeos = [];
    for (const w of water) {
      const sh = new THREE.Shape(w.outer.map((p) => new THREE.Vector2(p.x, -p.z)));
      for (const inn of w.inners) sh.holes.push(new THREE.Path(inn.map((p) => new THREE.Vector2(p.x, -p.z))));
      waterShapes.push(sh);
      const bg = new THREE.ShapeGeometry(new THREE.Shape(w.outer.map((p) => new THREE.Vector2(p.x, -p.z))));
      bg.rotateX(-Math.PI / 2);
      bg.translate(0, -2.6, 0);
      bottomGeos.push(bg);
      wallGeos.push(wallAlong(w.outer, -2.6, 0.12));
    }
    this.islets = [];
    if (waterShapes.length && !hybrid) {
      const waterMesh = buildLakeWater(waterShapes, WATER_Y, sunDir);
      group.add(waterMesh);
      this.water = waterMesh;
      const bottom = new THREE.Mesh(mergeGeometries(bottomGeos), new THREE.MeshStandardMaterial({ color: 0x2a3a26, roughness: 1 }));
      group.add(bottom);
      collision.add(bottom);
      const wallTex = stoneWallTexture();
      const walls = new THREE.Mesh(mergeGeometries(wallGeos), new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.95 }));
      walls.receiveShadow = true;
      group.add(walls);
      collision.add(walls);
      for (const w of water) group.add(buildShoreEdge(w.outer, WATER_Y));
      waterMesh.hideInReflection.push(bottom, walls);
      const isleGeos = [];
      for (const r of islands) {
        const isl = buildIslet(r, WATER_Y);
        isleGeos.push(isl.geometry);
        this.islets.push({ ring: r, height: isl.height });
        let per = 0;
        for (let i = 1; i < r.length; i++) per += Math.hypot(r[i].x - r[i - 1].x, r[i].z - r[i - 1].z);
        group.add(buildReeds(r, WATER_Y, Math.min(400, Math.floor(per * 1.2))));
      }
      if (isleGeos.length) {
        const gt = grassTexture();
        const isle = new THREE.Mesh(mergeGeometries(isleGeos), new THREE.MeshStandardMaterial({ map: gt, vertexColors: true, roughness: 1 }));
        isle.receiveShadow = true;
        group.add(isle);
        collision.add(isle);
        waterMesh.hideInReflection.push(isle);
      }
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
    const W = { ground: baseY };
    const upperMats = [0, 1, 2].map((k) => weathered(new THREE.MeshStandardMaterial({ map: upperFacade(k), vertexColors: true, roughness: 0.88 }), { ...W, strength: k === 2 ? 0.45 : 1 }));
    const shopMats = [0, 1, 2].map((k) => weathered(new THREE.MeshStandardMaterial({ map: shopFacade(k), vertexColors: true, roughness: 0.8 }), { ...W, strength: 0.8 }));
    const roofMat = weathered(new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.95 }), { ...W, roof: true });
    const ledgeMat = weathered(new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.9 }), { ...W, strength: 1.1 });
    const upperGeos = [[], [], []], shopGeos = [[], [], []], roofGeos = [], ledgeGeos = [];
    const tanks = [];
    this.special = [];
    const FLOOR = 3.4, BAY = 4;
    // landmarks built by hand in landmarks.js; other building outlines drawn inside them are dropped
    const HAND = /Tháp Hòa Phong|Bưu điện Hà Nội|Tràng Tiền Plaza/i;
    const handRings = [];
    this.fountains = [];
    for (const e of els) {
      const t = e.tags || {};
      if (t.building && HAND.test(t.name || '') && e.type === 'way' && e.geometry) handRings.push(e.geometry.map(P));
      if (t.amenity === 'fountain') {
        const g = e.geometry || (e.members || []).flatMap((m) => m.geometry || []);
        if (g.length) {
          const q = g.map(P);
          const cx = q.reduce((a, p) => a + p.x, 0) / q.length, cz = q.reduce((a, p) => a + p.z, 0) / q.length;
          this.fountains.push({ id: e.id, x: cx, z: cz, r: Math.max(...q.map((p) => Math.hypot(p.x - cx, p.z - cz))) });
        }
      }
    }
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
        if (/Tháp Bút/i.test(name)) { this.special.push({ kind: 'penTower', pts }); continue; }
        // the Ngọc Sơn shore precinct is mapped as one building=yes outline, and Đài Nghiên as a part
        // floating at 5-6 m: both are built by hand in landmarks.js
        if (t.landuse === 'religious') continue;
        if (t.min_height && this.bridges.some((b) => [b.pts[0], b.pts[b.pts.length - 1]].some((q) => pts.some((p) => Math.hypot(p.x - q.x, p.z - q.z) < 8)))) continue;
        if (t.amenity === 'restaurant' && /Thủy Tạ/i.test(name)) { this.special.push({ kind: 'thuyTa', pts, name }); continue; }
        if (/Tháp Hòa Phong/i.test(name)) { this.special.push({ kind: 'hoaPhong', pts, name }); continue; }
        if (t.historic === 'memorial' && /Cảm Tử/i.test(name)) { this.special.push({ kind: 'camTu', pts, name }); continue; }
        if (/Bưu điện Hà Nội/i.test(name)) { this.special.push({ kind: 'postOffice', pts, name }); continue; }
        if (/Tràng Tiền Plaza/i.test(name)) { this.special.push({ kind: 'trangTien', pts, name }); continue; }
        // the white corner block facing Quảng trường Đông Kinh Nghĩa Thục, with the big slogan
        if (t['addr:street'] === 'Phố Lê Thái Tổ' && t['addr:housenumber'] === '3B') { this.special.push({ kind: 'hangGaiCorner', pts, front: true }); continue; }
        // the new block on the old Hàm Cá Mập site, its face to the square one huge LED screen
        if (e.id === 1428301215) { this.special.push({ kind: 'ledBlock', pts }); continue; }
        if (t['addr:street'] === 'Phố Hàng Gai' && t['addr:housenumber'] === '2') { this.special.push({ kind: 'hangGaiCorner', pts, front: false }); continue; }
        {
          const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length, cz = pts.reduce((a, p) => a + p.z, 0) / pts.length;
          if (handRings.some((r) => pointInPoly(cx, cz, r))) continue;
        }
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
        // older facades: a protruding moulded ledge at every floor line and a parapet cap on top
        if (style !== 2 && height < 40) {
          const ledgeCol = wallColor.clone().lerp(_c.set(0xffffff), 0.25);
          for (let y = groundH; y < height - 0.5; y += FLOOR) ledgeGeos.push(paint(ledgeRing(pts, y - 0.1, 0.16, 0.22), ledgeCol));
          ledgeGeos.push(paint(ledgeRing(pts, height - 0.18, 0.12, 0.3), ledgeCol));
          // stainless rooftop water tank (bồn inox), on most Hanoi houses
          if (style === 1 && (h0 * 31) % 1 < 0.6 && Math.abs(polyArea(pts)) > 25) {
            let cx = 0, cz = 0;
            for (const p of pts) { cx += p.x; cz += p.z; }
            cx /= pts.length; cz /= pts.length;
            if (pointInPoly(cx, cz, pts)) tanks.push({ x: cx, y: height, z: cz, rot: h0 * 6.28 });
          }
        }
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
    addMerged(ledgeGeos, ledgeMat);
    if (tanks.length) {
      const tankGeo = mergeGeometries([
        new THREE.CylinderGeometry(0.55, 0.55, 1.7, 16).rotateZ(Math.PI / 2).translate(0, 1.05, 0),
        new THREE.BoxGeometry(1.5, 0.5, 0.9).translate(0, 0.25, 0),
      ].map(nonIdx));
      const tm = new THREE.InstancedMesh(tankGeo, new THREE.MeshStandardMaterial({ color: 0xd9dcdf, metalness: 0.85, roughness: 0.32 }), tanks.length);
      const mt = new THREE.Matrix4(), qq = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), pp = new THREE.Vector3();
      tanks.forEach((t, k) => { mt.compose(pp.set(t.x, t.y, t.z), qq.setFromAxisAngle(new THREE.Vector3(0, 1, 0), t.rot), one); tm.setMatrixAt(k, mt); });
      tm.castShadow = true;
      tm.userData.noCollide = true;
      group.add(tm);
    }
    group.add(bgroup);
    collision.add(bgroup);

    // Tượng đài Lý Thái Tổ: not drawn in OSM, it stands where the two paved paths of the park cross
    {
      const c = P({ lat: 21.0275302, lon: 105.8542091 });
      if (Math.abs(c.x) < 3000 && Math.abs(c.z) < 3000) {
        const pts = [];
        for (let i = 0; i < 8; i++) pts.push({ x: c.x + Math.cos(i * Math.PI / 4) * 6.5, z: c.z + Math.sin(i * Math.PI / 4) * 6.5 });
        this.special.push({ kind: 'lyThaiTo', pts, center: c });
      }
    }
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
          if (rnd() < 0.6) trees.push({ x: px + nx * (7 + rnd() * 6), z: pz + nz * (7 + rnd() * 6), old: rnd() < 0.3 });
          // old lộc vừng / si trunks leaning out over the water
          else if (rnd() < 0.5) trees.push({ x: px + nx * 3, z: pz + nz * 3, lean: Math.atan2(-nx, -nz) });
        }
        acc = ((acc - L) % 11 + 11) % 11;
      }
    }
    // islets are wooded (Gò Rùa, Ngọc Sơn): keep clear of the buildings on them
    for (const isl of this.islets) {
      const r = isl.ring;
      const area = Math.abs(polyArea(r));
      let bx0 = Infinity, bx1 = -Infinity, bz0 = Infinity, bz1 = -Infinity;
      for (const p of r) { bx0 = Math.min(bx0, p.x); bx1 = Math.max(bx1, p.x); bz0 = Math.min(bz0, p.z); bz1 = Math.max(bz1, p.z); }
      // the temple islet (Ngọc Sơn) has a few huge spreading banyans rather than a thicket
      const templeIsle = this.special.some((sp) => sp.kind === 'temple' && sp.pts.some((p) => pointInPoly(p.x, p.z, r)));
      const n = templeIsle ? Math.min(10, Math.max(4, Math.floor(area / 200))) : Math.min(40, Math.max(2, Math.floor(area / 90)));
      const landing = this.bridges.flatMap((b) => b.pts).filter((p) => pointInPoly(p.x, p.z, r));
      // the temple halls (built in landmarks.js along the bridge axis) stay clear of trunks; the
      // banyans grow in the courtyard corners and behind, their crowns spreading over the roofs
      const tsp = templeIsle && this.special.find((sp) => sp.kind === 'temple' && sp.pts.some((p) => pointInPoly(p.x, p.z, r)));
      let onHalls = () => false;
      if (tsp && landing.length) {
        const tc = tsp.pts.reduce((a, p) => ({ x: a.x + p.x / tsp.pts.length, z: a.z + p.z / tsp.pts.length }), { x: 0, z: 0 });
        const e = landing.reduce((a, p) => (Math.hypot(p.x - tc.x, p.z - tc.z) < Math.hypot(a.x - tc.x, a.z - tc.z) ? p : a));
        const b = this.bridges.find((bb) => bb.pts.includes(e));
        const q = b.pts[b.pts.indexOf(e) === 0 ? 1 : b.pts.length - 2];
        const dl = Math.hypot(e.x - q.x, e.z - q.z) || 1, dx = (e.x - q.x) / dl, dz = (e.z - q.z) / dl;
        onHalls = (x, z) => {
          const v = (x - tc.x) * dx + (z - tc.z) * dz, u = (x - tc.x) * dz - (z - tc.z) * dx;
          return Math.abs(u) < 10 && v > -12 && v < 11;
        };
      }
      for (let k = 0, tries = 0; k < n && tries < n * 10; tries++) {
        const x = bx0 + rnd() * (bx1 - bx0), z = bz0 + rnd() * (bz1 - bz0);
        if (!pointInPoly(x, z, r) || distRing(x, z, r) < 1.5) continue;
        if (templeIsle ? onHalls(x, z) : this.special.some((sp) => sp.pts.some((p) => Math.hypot(p.x - x, p.z - z) < 6))) continue;
        if (landing.some((p) => Math.hypot(p.x - x, p.z - z) < 15)) continue;   // keep the gate pavilion clear
        trees.push({ x, z, y: isl.height(x, z), island: true, old: templeIsle || (area > 1500 && rnd() < 0.35) });
        k++;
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
    // park and tree-row trees never land on the temple islet: it gets its own banyans above
    const templeIsles = this.islets.filter((isl) => this.special.some((sp) => sp.kind === 'temple' && sp.pts.some((p) => pointInPoly(p.x, p.z, isl.ring))));
    const clear = this.treeClear || [];   // set by landmarks.js (gates, paths, Tháp Bút's hill)
    this.treePts = trees.filter((p) => p.island || (roadClear(p.x, p.z) && !this.isWater(p.x, p.z) && !templeIsles.some((isl) => pointInPoly(p.x, p.z, isl.ring)) && !clear.some((c) => Math.hypot(p.x - c.x, p.z - c.z) < c.r)));
    this.willows = this.willows.filter((p) => roadClear(p.x, p.z) && !clear.some((c) => Math.hypot(p.x - c.x, p.z - c.z) < c.r));
    const treeGroup = buildRealTrees(this.treePts, this.willows);
    group.add(treeGroup);
    // tree trunks in a 16 m grid, for bumping people and cars off them
    this.trunkGrid = new Map();
    for (const t of treeGroup.userData.trunks) {
      const k = `${Math.floor(t.x / 16)},${Math.floor(t.z / 16)}`;
      if (!this.trunkGrid.has(k)) this.trunkGrid.set(k, []);
      this.trunkGrid.get(k).push(t);
    }
    for (const sp of this.special) if (sp.kind === 'lyThaiTo') {   // the statue's pedestal blocks like a trunk
      const t = { x: sp.center.x, z: sp.center.z, r: 2.4 };
      const k = `${Math.floor(t.x / 16)},${Math.floor(t.z / 16)}`;
      if (!this.trunkGrid.has(k)) this.trunkGrid.set(k, []);
      this.trunkGrid.get(k).push(t);
    }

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
    // a lamp set off one road can land in the middle of another (junctions, dual carriageways,
    // squares): keep only those that stand clear of every carriageway and of the landmark clearings
    const onRoad = (x, z) => this.driveWays.some((wy) => wy.pts.some((p, i) => i > 0 && distSeg(x, z, wy.pts[i - 1], p) < wy.width / 2 + 0.3));
    const lampClear = this.treeClear || [];
    group.add(buildLamps(lampPts.filter((p) => !this.isWater(p.x, p.z) && !onRoad(p.x, p.z)
      && !lampClear.some((c) => Math.hypot(p.x - c.x, p.z - c.z) < c.r))));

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

  // Push a circle (x, z, radius) out of nearby tree trunks; returns the push or null.
  pushOutOfTrunks(pos, radius) {
    if (!this.trunkGrid) return null;
    const gx = Math.floor(pos.x / 16), gz = Math.floor(pos.z / 16);
    let hit = null;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const cell = this.trunkGrid.get(`${gx + i},${gz + j}`);
      if (!cell) continue;
      for (const t of cell) {
        const dx = pos.x - t.x, dz = pos.z - t.z, d = Math.hypot(dx, dz), m = t.r + radius;
        if (d >= m || d < 1e-4) continue;
        pos.x = t.x + dx / d * m; pos.z = t.z + dz / d * m;
        hit = { nx: dx / d, nz: dz / d };
      }
    }
    return hit;
  }

  // ---------------- pedestrians ----------------
  spawnPedestrians(n, near) {
    for (let k = 0; k < n; k++) {
      const human = createHuman();
      human.root.rotation.order = 'YXZ';
      human.root.visible = false;
      this.scene.add(human.root);
      const ped = { human, pos: new THREE.Vector3(), offPos: new THREE.Vector3(), shove: new THREE.Vector3(), yaw: 0, speed: 1 + rnd() * 0.6, side: 0, fall: null };
      this.placePed(ped, near, 10, 160);
      this.pedestrians.push(ped);
    }
    // swap the blocky figures for the scanned people once they have loaded
    loadCrowd().then((models) => {
      if (!models.length || this.disposed) return;
      this.pedestrians.forEach((ped, k) => {
        const person = createCrowdPerson(models[k % models.length]);
        person.root.rotation.order = 'YXZ';
        person.root.position.copy(ped.human.root.position);
        person.root.rotation.copy(ped.human.root.rotation);
        person.root.visible = ped.human.root.visible;
        person.animate(0, ped.speed);   // into the walk pose straight away, never the T-pose
        this.scene.remove(ped.human.root);
        this.scene.add(person.root);
        ped.human = person;
      });
    });
  }

  placePed(ped, near, rMin, rMax) {
    const pool = this.walkWays;
    ped.w = null;
    ped.human.root.visible = false;
    if (!pool.length) return;
    for (let tries = 0; tries < 80; tries++) {
      const w = pool[Math.floor(rnd() * pool.length)];
      const i = 1 + Math.floor(rnd() * (w.pts.length - 1));
      const p = w.pts[i];
      const d = Math.hypot(p.x - near.x, p.z - near.z);
      if (d < rMin || d > rMax) continue;
      // not on top of someone else
      if (this.pedestrians.some((o) => o !== ped && o.w && Math.hypot(o.offPos.x - p.x, o.offPos.z - p.z) < 3)) continue;
      ped.w = w; ped.i = i; ped.dir = rnd() < 0.5 ? 1 : -1;
      if (ped.dir === -1) ped.i = i - 1;
      const isRoad = DRIVE.has(w.hw);
      ped.side = isRoad ? (w.width / 2 + 1.3) * (rnd() < 0.5 ? 1 : -1) : (rnd() - 0.5) * Math.max(0, w.width - 1.2);
      const prev = w.pts[Math.min(w.pts.length - 1, Math.max(0, ped.i - ped.dir))];
      ped.pos.set(prev.x, this.baseY, prev.z);
      ped.offPos.copy(ped.pos);
      ped.shove.set(0, 0, 0);
      ped.fall = null;
      const root = ped.human.root;
      root.rotation.set(0, 0, 0);
      root.position.copy(ped.offPos);
      root.visible = true;
      return;
    }
  }

  // knocked down by a car: thrown along the car's path, tumbling, then rolling to a stop on the road
  hitPed(ped, car) {
    const v = car.vel, sp = Math.hypot(v.x, v.z);
    const ax = ped.offPos.x - car.pos.x, az = ped.offPos.z - car.pos.z, ad = Math.hypot(ax, az) || 1;
    const vx = v.x * 0.85 + ax / ad * sp * 0.25, vz = v.z * 0.85 + az / ad * sp * 0.25;
    ped.fall = {
      p: ped.offPos.clone(), vx, vy: 2.2 + sp * 0.14, vz,
      heading: Math.atan2(vx, vz), angle: 0, spin: 6 + sp * 0.45, roll: (Math.random() - 0.5) * 2, t: 0,
    };
    car.vel.multiplyScalar(0.88);
  }

  updateFall(ped, dt) {
    const f = ped.fall, root = ped.human.root;
    f.t += dt;
    const g = this.collision.groundAt(f.p.x, f.p.y + 2, f.p.z, 10);
    const gy = g ? g.y : this.baseY;
    f.vy -= 9.81 * dt;
    f.p.x += f.vx * dt; f.p.y += f.vy * dt; f.p.z += f.vz * dt;
    if (this.pushOutOfTrunks(f.p, 0.3)) { f.vx *= -0.3; f.vz *= -0.3; }
    const flat = Math.hypot(f.vx, f.vz);
    if (f.p.y <= gy) {
      f.p.y = gy;
      if (f.vy < -2) f.vy = -f.vy * 0.3; else f.vy = 0;
      const k = Math.max(0, 1 - dt * 2.2);   // scraping along the asphalt
      f.vx *= k; f.vz *= k;
      // rolling over and over while sliding, then settling flat on the back or the front
      if (flat > 1.2) f.angle += (flat / 0.45) * dt;
      else {
        const rest = Math.round((f.angle - Math.PI / 2) / Math.PI) * Math.PI + Math.PI / 2;
        f.angle += (rest - f.angle) * Math.min(1, dt * 5);
      }
    } else f.angle += f.spin * dt;
    f.roll *= Math.max(0, 1 - dt * 1.5);
    root.position.set(f.p.x, f.p.y + 0.18 * Math.abs(Math.sin(f.angle)), f.p.z);
    root.rotation.set(-f.angle, f.heading, f.roll);
    // lie there a while, then the body is cleared away and someone else walks on elsewhere
    if (f.t > 9) ped.respawn = true;
  }

  updatePedestrians(dt, cars, player) {
    const focus = player && player.root.visible ? player.pos : (cars.find((c) => c.driven)?.pos || player?.pos);
    const peds = this.pedestrians;
    for (const ped of peds) {
      const root = ped.human.root;
      if (!ped.w || ped.respawn) {
        ped.respawn = false;
        if (focus) this.placePed(ped, focus, ped.w ? 70 : 10, 180);
        continue;
      }
      if (ped.fall) { this.updateFall(ped, dt); continue; }
      if (focus && Math.hypot(ped.pos.x - focus.x, ped.pos.z - focus.z) > 220) { this.placePed(ped, focus, 60, 180); continue; }
      let blocked = false;
      for (const c of cars) {
        const dx = ped.offPos.x - c.pos.x, dz = ped.offPos.z - c.pos.z;
        if (Math.abs(c.pos.y - ped.offPos.y) > 2) continue;
        // inside the car's footprint (a rectangle along its heading)?
        const s = Math.sin(c.yaw), co = Math.cos(c.yaw);
        const along = dx * s + dz * co, across = dx * co - dz * s;
        const hl = c.spec.length / 2 + 0.3, hw = c.spec.width / 2 + 0.3;
        if (Math.abs(along) > hl || Math.abs(across) > hw) continue;
        if (c.vel.length() > 4) { this.hitPed(ped, c); break; }
        // a slow car just nudges people out of the way
        const out = hw - Math.abs(across);
        ped.shove.x += co * Math.sign(across || 1) * out; ped.shove.z -= s * Math.sign(across || 1) * out;
        blocked = true;
      }
      if (ped.fall) continue;
      const w = ped.w;
      const tgt = w.pts[ped.i];
      const dx = tgt.x - ped.pos.x, dz = tgt.z - ped.pos.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.6) {
        ped.i += ped.dir;
        if (ped.i < 0 || ped.i >= w.pts.length) { ped.dir = -ped.dir; ped.i += ped.dir * 2; ped.i = Math.max(0, Math.min(w.pts.length - 1, ped.i)); }
        continue;
      }
      const step = Math.min(d, ped.speed * dt * (blocked ? 0.3 : 1));
      ped.pos.x += dx / d * step;
      ped.pos.z += dz / d * step;
      // offset sideways (sidewalk / spread across path), plus whatever pushed them aside lately
      const nx = -dz / d, nz = dx / d;
      ped.shove.multiplyScalar(Math.max(0, 1 - dt * 0.4));
      const tmp = _pp.set(ped.pos.x + nx * ped.side * ped.dir + ped.shove.x, 0, ped.pos.z + nz * ped.side * ped.dir + ped.shove.z);
      this.pushOutOfTrunks(tmp, 0.3);
      const gy = this.collision.groundAt(tmp.x, this.baseY + 6, tmp.z, 14);
      const y = gy && gy.y > this.baseY - 4 && !(this.hybrid && gy.y > this.baseY + 3) ? gy.y : this.baseY;
      ped.offPos.set(tmp.x, y, tmp.z);
      const ty = Math.atan2(dx, dz);
      let dy = ty - ped.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      ped.yaw += dy * Math.min(1, dt * 6);
    }
    // people never walk through each other or through the player
    const R = 0.32;
    for (let i = 0; i < peds.length; i++) {
      const a = peds[i];
      if (!a.w || a.fall) continue;
      for (let j = i + 1; j < peds.length; j++) {
        const b = peds[j];
        if (!b.w || b.fall) continue;
        const dx = b.offPos.x - a.offPos.x, dz = b.offPos.z - a.offPos.z;
        if (Math.abs(dx) > 2 * R || Math.abs(dz) > 2 * R) continue;
        const d = Math.hypot(dx, dz) || 0.01;
        if (d >= 2 * R) continue;
        const k = (2 * R - d) / d * 0.5;
        a.offPos.x -= dx * k; a.offPos.z -= dz * k; a.shove.x -= dx * k; a.shove.z -= dz * k;
        b.offPos.x += dx * k; b.offPos.z += dz * k; b.shove.x += dx * k; b.shove.z += dz * k;
      }
      if (player && player.root.visible) {
        const dx = a.offPos.x - player.pos.x, dz = a.offPos.z - player.pos.z;
        const d = Math.hypot(dx, dz) || 0.01, m = R + player.radius;
        if (d < m && Math.abs(a.offPos.y - player.pos.y) < 1.5) {
          const k = (m - d) / d * 0.5;
          a.offPos.x += dx * k; a.offPos.z += dz * k; a.shove.x += dx * k; a.shove.z += dz * k;
          player.pos.x -= dx * k; player.pos.z -= dz * k;
          player.root.position.copy(player.pos);
        }
      }
    }
    for (const ped of peds) {
      if (!ped.w || ped.fall) continue;
      const root = ped.human.root;
      root.position.copy(ped.offPos);
      root.rotation.set(0, ped.yaw, 0);
      ped.human.animate(dt, ped.speed);
    }
  }

  update(dt) {
    windUniform.value += dt;
    if (this.water) this.water.material.uniforms.time.value += dt * 0.35;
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
// a moulded band running round a footprint, standing proud of the wall by `out` metres
function ledgeRing(pts, y, out, h) {
  const pos = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    const L = Math.hypot(b.x - a.x, b.z - a.z);
    if (L < 0.3) continue;
    let nx = -(b.z - a.z) / L, nz = (b.x - a.x) / L;
    const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
    if (pointInPoly(mx + nx * 0.3, mz + nz * 0.3, pts)) { nx = -nx; nz = -nz; }
    const ax = a.x + nx * out, az = a.z + nz * out, bx = b.x + nx * out, bz = b.z + nz * out;
    const y0 = y, y1 = y + h;
    // outer face, top, bottom (winding chosen so each faces away from the wall)
    const quads = [
      [[ax, y0, az], [bx, y0, bz], [bx, y1, bz], [ax, y1, az]],
      [[a.x, y1, a.z], [ax, y1, az], [bx, y1, bz], [b.x, y1, b.z]],
      [[a.x, y0, a.z], [b.x, y0, b.z], [bx, y0, bz], [ax, y0, az]],
    ];
    for (const q of quads) for (const k of [0, 1, 2, 0, 2, 3]) pos.push(...q[k]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return fixWinding(g);
}
// make every triangle's normal point away from the footprint centre line (cheap heuristic:
// outer faces point outward horizontally, top faces up, bottom faces down)
function fixWinding(g) {
  const p = g.attributes.position.array;
  const v0 = new THREE.Vector3(), v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), nn = new THREE.Vector3();
  for (let i = 0; i < p.length; i += 18) {
    // the first triangle of each quad decides; quads come in order outer, top, bottom
    const kind = (i / 18) % 3;
    v0.fromArray(p, i); v1.fromArray(p, i + 3); v2.fromArray(p, i + 6);
    nn.subVectors(v1, v0).cross(v2.clone().sub(v0));
    let flip = false;
    if (kind === 1) flip = nn.y < 0;
    else if (kind === 2) flip = nn.y > 0;
    else {
      // outer face: normal should point from the wall edge towards the offset edge
      const qa = new THREE.Vector3().fromArray(p, i + 18 + 3); // top quad: vertex 1 = offset point a'
      const qw = new THREE.Vector3().fromArray(p, i + 18);     // top quad: vertex 0 = wall point a
      const outDir = qa.sub(qw);
      flip = nn.x * outDir.x + nn.z * outDir.z < 0;
    }
    if (flip) for (let t = 0; t < 2; t++) {
      const o = i + t * 9;
      for (let j = 0; j < 3; j++) { const tmp = p[o + 3 + j]; p[o + 3 + j] = p[o + 6 + j]; p[o + 6 + j] = tmp; }
    }
  }
  g.attributes.position.needsUpdate = true;
  g.computeVertexNormals();
  return g;
}
function distRing(x, z, r) {
  let d = Infinity;
  for (let i = 1; i < r.length; i++) d = Math.min(d, distSeg(x, z, r[i - 1], r[i]));
  return d;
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
