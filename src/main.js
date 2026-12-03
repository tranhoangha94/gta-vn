import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { CollisionWorld } from './physics.js';
import { Input } from './input.js';
import { Vehicle, resolveCarCollisions } from './vehicle.js';
import { Character } from './character.js';
import { ChaseCamera } from './camera.js';
import { GameAudio } from './audio.js';
import { PAINTS } from './models.js';
import { PRESETS, parseMapsUrl } from './locations.js';
import { RealWorld } from './worlds/real.js';
import { OfflineCity, BLOCK, HALF_N, LANE } from './worlds/offline.js';
import { spawnTraffic } from './traffic.js';
import { OSMCity, loadOSM } from './worlds/osm.js';
import { spawnOSMTraffic, recycleOSMTraffic } from './osmTraffic.js';

const $ = (id) => document.getElementById(id);
const DEG = Math.PI / 180;

// ---------------- renderer / scene ----------------
const canvas = $('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.85;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

let scene, camera, sky, sun, hemi, collision, world, chase, player, vehicles = [], active = null, city = null;
let mode = null; // 'real' | 'offline'
let state = 'menu';
let currentLocation = null;
const input = new Input(canvas);
const audio = new GameAudio();

function buildScene(realMode) {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 60000);

  const sunDir = new THREE.Vector3().setFromSphericalCoords(1, (90 - 48) * DEG, 200 * DEG);
  sky = new Sky();
  sky.scale.setScalar(40000);
  const u = sky.material.uniforms;
  u.turbidity.value = 3.5;
  u.rayleigh.value = 1.4;
  u.mieCoefficient.value = 0.004;
  u.mieDirectionalG.value = 0.82;
  u.sunPosition.value.copy(sunDir);
  scene.add(sky);

  // image-based lighting from the same sky, for car paint/glass reflections
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const envSky = new Sky();
  envSky.scale.setScalar(1000);
  Object.assign(envSky.material.uniforms.sunPosition.value, sunDir);
  for (const k of ['turbidity', 'rayleigh', 'mieCoefficient', 'mieDirectionalG']) envSky.material.uniforms[k].value = u[k].value;
  envScene.add(envSky);
  const ground = new THREE.Mesh(new THREE.CircleGeometry(900, 16).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x4a4a48 }));
  ground.position.y = -2;
  envScene.add(ground);
  scene.environment = pmrem.fromScene(envScene, 0.02).texture;
  scene.environmentIntensity = realMode ? 0.8 : 0.45;
  pmrem.dispose();

  hemi = new THREE.HemisphereLight(0xcfe2ff, 0x5d5348, realMode ? 0.9 : 0.55);
  scene.add(hemi);
  sun = new THREE.DirectionalLight(0xfff2df, realMode ? 2.4 : 2.7);
  sun.userData.dir = sunDir.clone();
  scene.add(sun, sun.target);
  if (!realMode) {
    renderer.shadowMap.enabled = true;
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const s = sun.shadow.camera;
    s.left = s.bottom = -90;
    s.right = s.top = 90;
    s.near = 1;
    s.far = 600;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.04;
    scene.fog = new THREE.Fog(0xb9cde0, 260, 1300);
  } else {
    // real mode: shadows of the car onto photogrammetry are faked with contact blobs
    renderer.shadowMap.enabled = false;
    scene.fog = new THREE.Fog(0xc4d4e4, 1500, 14000);
  }
  collision = new CollisionWorld();
  chase = new ChaseCamera(camera, collision);
}

window.addEventListener('resize', () => {
  renderer.setSize(window.innerWidth, window.innerHeight);
  if (camera) {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
  }
});

// ---------------- menu ----------------
const presetSel = $('preset');
for (const p of PRESETS) {
  const o = document.createElement('option');
  o.value = p.id;
  o.textContent = p.name;
  presetSel.appendChild(o);
}
// Token can live in .env.local (gitignored): VITE_CESIUM_ION_TOKEN=eyJ...  or  VITE_GOOGLE_MAPS_API_KEY=AIza...
const envToken = (import.meta.env.VITE_CESIUM_ION_TOKEN || import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
$('apiKey').value = envToken || localStorage.getItem('rc_api_key') || '';
presetSel.value = localStorage.getItem('rc_preset') || PRESETS[0].id;
$('quality').value = localStorage.getItem('rc_quality') || '10';
let tab = localStorage.getItem('rc_tab') || (envToken ? 'real' : 'osm');
function setTab(t) {
  tab = t;
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === t));
  for (const k of ['osm', 'real', 'offline']) $(`tab-${k}`).classList.toggle('hidden', t !== k);
  $('locBlock').classList.toggle('hidden', t === 'offline');
  showError('');
}
setTab(tab);
document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
$('keyHelpBtn').addEventListener('click', (e) => { e.preventDefault(); $('keyHelp').classList.toggle('hidden'); });

function showError(msg) {
  if (!$('realError')) return;
  const el = $('realError');
  el.innerHTML = msg;
  el.classList.toggle('hidden', !msg);
}

$('playBtn').addEventListener('click', () => {
  audio.start();
  localStorage.setItem('rc_tab', tab);
  if (tab === 'offline') { startOffline(); return; }
  const key = $('apiKey').value.trim();
  if (tab === 'real' && !key) { showError('Cần token để tải ảnh 3D thật. Cách miễn phí: đăng ký <b>ion.cesium.com</b> (không cần thẻ) và dán <i>Default Token</i> vào đây. Hoặc chọn tab <b>Bản đồ thật</b> để chơi ngay không cần gì.'); return; }
  let loc = null;
  const url = $('mapsUrl').value.trim();
  if (url) {
    loc = parseMapsUrl(url);
    if (!loc) { showError('Không đọc được toạ độ từ link. Link cần có dạng <code>@vĩ_độ,kinh_độ</code> (copy từ thanh địa chỉ Google Maps).'); return; }
  } else {
    loc = PRESETS.find((p) => p.id === presetSel.value);
  }
  showError('');
  localStorage.setItem('rc_preset', presetSel.value);
  if (tab === 'osm') { startOSM(loc); return; }
  localStorage.setItem('rc_api_key', key);
  localStorage.setItem('rc_quality', $('quality').value);
  startReal(loc, key, +$('quality').value);
});

// ---------------- game start ----------------
function resetGame() {
  if (world) world.dispose();
  if (city) city.dispose();
  world = city = null;
  vehicles = [];
  active = null;
  player = null;
}

let loadInfo = null;

function startReal(loc, key, errorTarget) {
  resetGame();
  mode = 'real';
  currentLocation = loc;
  buildScene(true);
  world = new RealWorld({ scene, camera, renderer, collision, apiKey: key, location: loc, errorTarget });
  camera.position.set(0, 380, 260);
  camera.lookAt(0, 0, 0);
  loadInfo = { phase: 1, t: 0, stable: 0, groundY: -1e9 };
  $('menu').classList.add('hidden');
  $('loading').classList.remove('hidden');
  $('loadText').textContent = `Đang tải bản đồ 3D: ${loc.name}`;
  $('loadSub').textContent = `${loc.lat.toFixed(5)}, ${loc.lon.toFixed(5)}`;
  state = 'loading';
}

// Lowest surface under (x,z): looks through tree canopies / awnings / overpasses
// that a single downward ray from high up would hit first.
// Only looks a short way down: coarse low-detail tiles can sit hundreds of metres under the
// real surface, so "the lowest hit" would be wrong.
function findStreetLevel(x, z, fromY) {
  const g = collision.groundAt(x, fromY, z, 20000);
  if (!g) return null;
  let best = g;
  for (let k = 0; k < 4; k++) {
    const below = collision.groundAt(x, best.y - 0.25, z, 12);
    if (!below || best.y - below.y < 1.5 || g.y - below.y > 12) break;
    best = below;
  }
  return best;
}

function updateLoading(dt) {
  const L = loadInfo;
  L.t += dt;
  world.update();
  const prog = world.loadProgress;
  if (world.fatalError) return failReal(world.fatalError);
  if (L.phase === 1) {
    // Stay high above the ellipsoid (real ground is never far below it) while coarse tiles,
    // whose flat triangles can sit hundreds of metres under the surface, refine.
    $('loadBar').style.width = `${Math.min(30, L.t * 2)}%`;
    if (L.t < dt * 2) { camera.position.set(0, 380, 260); camera.lookAt(0, 0, 0); }
    const g = collision.groundAt(0, 9000, 0, 20000);
    if (g) {
      L.stable = Math.abs(g.y - L.groundY) < 0.5 ? L.stable + dt : 0;
      L.groundY = g.y;
    }
    const plausible = g && g.y > -150 && g.y < 6000;
    if ((plausible && L.stable > 1 && prog > 0.99) || (L.t > 40 && g)) {
      if (g.y > 300) { camera.position.set(0, g.y + 380, 260); camera.lookAt(0, g.y, 0); L.stable = 0; return; }
      L.phase = 2;
      L.t = 0;
      L.stable = 0;
      camera.position.set(0, g.y + 45, 70);
      camera.lookAt(0, g.y, 0);
    } else if (L.t > 60) {
      return failReal('timeout');
    }
  } else if (L.phase === 2) {
    $('loadBar').style.width = `${30 + prog * 40}%`;
    // finer tiles keep replacing coarse ones: follow the surface as it refines
    const g2 = collision.groundAt(0, L.groundY + 3000, 0, 20000);
    if (g2 && g2.y > L.groundY - 30) {
      L.stable = Math.abs(g2.y - L.groundY) < 0.5 ? L.stable + dt : 0;
      if (Math.abs(g2.y - L.groundY) > 0.5) {
        L.groundY = g2.y;
        camera.position.set(0, g2.y + 45, 70);
        camera.lookAt(0, g2.y, 0);
      }
    }
    if ((prog > 0.995 && L.t > 1.5 && L.stable > 1) || L.t > 25) {
      const g = findStreetLevel(0, 0, L.groundY + 60) || { y: L.groundY };
      L.groundY = g.y;
      L.phase = 3;
      L.t = 0;
      // look along the spawn heading from street level so those tiles stream in at full detail
      // world frame from ReorientationPlugin: +Z north, +X west, +Y up
      const h = currentLocation.heading * DEG;
      const dx = -Math.sin(h), dz = Math.cos(h);
      camera.position.set(-dx * 8, g.y + 3, -dz * 8);
      camera.lookAt(dx * 30, g.y + 1, dz * 30);
    }
  } else if (L.phase === 3) {
    $('loadBar').style.width = `${70 + prog * 30}%`;
    if ((prog > 0.995 && L.t > 1.2) || L.t > 15) {
      const g = findStreetLevel(0, 0, L.groundY + 40) || { y: L.groundY };
      spawnReal(g.y);
    }
  }
  $('loadSub').textContent = `${currentLocation.lat.toFixed(5)}, ${currentLocation.lon.toFixed(5)} · ${world.visibleTileCount} tiles`;
}

function failReal(err) {
  let msg = `Không tải được bản đồ 3D (${String(err).slice(0, 160)}).`;
  if (/^eyJ/.test($('apiKey').value.trim()) && /40[013]/.test(err)) {
    msg = 'Cesium ion từ chối token (lỗi 401/403). Kiểm tra token đúng là <i>Default Token</i> và tài khoản ion đã thêm asset <b>Google Photorealistic 3D Tiles</b> (Asset Depot → tìm "Google Photorealistic" → Add to my assets).';
  } else if (/40[03]/.test(err) || /API key|PERMISSION|denied/i.test(err)) {
    msg = 'Google từ chối API key (lỗi 400/403). Kiểm tra: key đúng, đã bật <b>Map Tiles API</b>, project đã bật billing, và giới hạn website của key cho phép <code>http://localhost:5173/*</code>.';
  } else if (/429/.test(err)) {
    msg = 'Vượt hạn mức Map Tiles API (lỗi 429). Thử lại sau hoặc tăng quota trong Google Cloud.';
  } else if (err === 'timeout') {
    msg = 'Hết thời gian chờ dữ liệu 3D ở vị trí này. Có thể khu vực không có dữ liệu, hoặc mạng chậm.';
  }
  resetGame();
  state = 'menu';
  $('loading').classList.add('hidden');
  $('menu').classList.remove('hidden');
  showError(msg);
}

// Google has true 3D only in some cities; elsewhere (e.g. Hanoi) the tiles are satellite
// imagery draped on flat terrain. Measure the relief around the spawn to tell which.
function terrainRelief(groundY) {
  let lo = Infinity, hi = -Infinity;
  for (let x = -150; x <= 150; x += 30) for (let z = -150; z <= 150; z += 30) {
    const g = collision.groundAt(x, groundY + 600, z, 1500);
    if (g && g.y > groundY - 60) { lo = Math.min(lo, g.y); hi = Math.max(hi, g.y); }
  }
  return hi - lo;
}

async function spawnReal(groundY) {
  const relief = terrainRelief(groundY);
  if (relief < 15) {
    // Flat imagery only: keep the photographed ground, add OSM buildings/landmarks/traffic on it.
    state = 'loading-osm';
    $('loadText').textContent = 'Khu này Google chỉ có ảnh vệ tinh — đang dựng toà nhà từ OpenStreetMap…';
    let data = null;
    try { data = await loadOSM(currentLocation, 750, (m) => { $('loadSub').textContent = m; }); } catch (e) { data = null; }
    if (data && world) {
      city = new OSMCity({ scene, collision, data, location: currentLocation, hybrid: true, baseY: groundY });
      const sp = city.findSpawn(0, 0, -(currentLocation.heading || 0) * DEG);
      const g = findStreetLevel(sp.x, sp.z, groundY + 40) || { y: groundY };
      active = new Vehicle(scene, collision, { type: 'scooter', color: 0xd32f2f, position: new THREE.Vector3(sp.x, g.y, sp.z), yaw: sp.yaw });
      vehicles.push(active);
      const curb = currentLocation.driveLeft ? -3.2 : 3.2; // parked ahead at the kerb, not behind the camera
      const back = new THREE.Vector3(sp.x + Math.sin(sp.yaw) * 9 - Math.cos(sp.yaw) * curb, g.y + 1, sp.z + Math.cos(sp.yaw) * 9 + Math.sin(sp.yaw) * curb);
      vehicles.push(new Vehicle(scene, collision, { type: 'sedan', color: PAINTS[2], position: back, yaw: sp.yaw }));
      vehicles.push(...spawnOSMTraffic(scene, collision, city, active.pos, 14, 30));
      city.spawnPedestrians(55, active.pos);
      player = new Character(scene, collision, active.pos.clone());
      player.setVisible(false);
      chase.yaw = sp.yaw;
      chase.target.set(sp.x, g.y + 1.7, sp.z);
      // the city now has real buildings: let the sun cast their shadows
      renderer.shadowMap.enabled = true;
      sun.castShadow = true;
      sun.shadow.mapSize.set(2048, 2048);
      Object.assign(sun.shadow.camera, { left: -90, bottom: -90, right: 90, top: 90, near: 1, far: 700 });
      sun.shadow.bias = -0.0004;
      sun.shadow.normalBias = 0.04;
      scene.fog = new THREE.Fog(0xc9ccc4, 300, 3000);
      beginPlay();
      toast('Ảnh vệ tinh Google + toà nhà OpenStreetMap', 4);
      return;
    }
  }
  spawnRealPlain(groundY);
}

function spawnRealPlain(groundY) {
  const h = currentLocation.heading * DEG;
  const yaw = -h; // compass heading -> yaw (car faces (sin yaw, cos yaw); north = +Z, east = -X)
  const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
  const right = new THREE.Vector3(-Math.cos(yaw), 0, Math.sin(yaw));
  active = new Vehicle(scene, collision, { type: 'sport', color: PAINTS[0], position: new THREE.Vector3(0, groundY, 0), yaw });
  vehicles.push(active);
  // a few parked cars nearby to swap into, only where the ground is road-level
  const spots = [[-9, 0, 'suv', 2], [-18, 0, 'sedan', 1], [9, 0.0, 'taxi', 0], [0, 0, null, 0]];
  for (const [f, r, type, paint] of spots) {
    if (!type) continue;
    const p = new THREE.Vector3().addScaledVector(fwd, f).addScaledVector(right, r);
    const g = collision.groundAt(p.x, groundY + 2.5, p.z, 6);
    if (!g || Math.abs(g.y - groundY) > 1.2) continue;
    p.y = g.y;
    // make sure nothing (wall, baked car) occupies that spot
    const blocked = collision.cast(new THREE.Vector3(p.x, p.y + 0.8, p.z).addScaledVector(fwd, -2.5), fwd, 5);
    if (blocked) continue;
    vehicles.push(new Vehicle(scene, collision, { type, color: PAINTS[paint + 3], position: p, yaw }));
  }
  player = new Character(scene, collision, new THREE.Vector3(0, groundY, 0));
  player.setVisible(false);
  chase.yaw = yaw;
  chase.target.set(0, groundY + 1.7, 0);
  beginPlay();
}

async function startOSM(loc) {
  resetGame();
  mode = 'osm';
  currentLocation = loc;
  buildScene(false);
  // Hanoi haze: softer, warmer sky and fog
  scene.fog = new THREE.Fog(0xc9ccc4, 160, 900);
  $('menu').classList.add('hidden');
  $('loading').classList.remove('hidden');
  $('loadText').textContent = `Đang dựng bản đồ: ${loc.name}`;
  $('loadSub').textContent = `${loc.lat.toFixed(5)}, ${loc.lon.toFixed(5)}`;
  $('loadBar').style.width = '15%';
  state = 'loading-osm';
  let data;
  try {
    data = await loadOSM(loc, 750, (m) => { $('loadSub').textContent = m; });
  } catch (e) {
    resetGame();
    state = 'menu';
    $('loading').classList.add('hidden');
    $('menu').classList.remove('hidden');
    showError(`Không tải được dữ liệu OpenStreetMap (${String(e.message || e).slice(0, 120)}). Máy chủ Overpass có thể đang bận — thử lại sau ít phút.`);
    return;
  }
  $('loadBar').style.width = '55%';
  $('loadSub').textContent = `Đang dựng ${data.elements?.length || 0} đối tượng bản đồ…`;
  await new Promise((r) => setTimeout(r, 30));
  city = new OSMCity({ scene, collision, data, location: loc });
  $('loadBar').style.width = '90%';
  await new Promise((r) => setTimeout(r, 30));
  const prefYaw = -(loc.heading || 0) * DEG;
  const sp = city.findSpawn(0, 0, prefYaw);
  active = new Vehicle(scene, collision, { type: 'scooter', color: 0xd32f2f, position: new THREE.Vector3(sp.x, 0.05, sp.z), yaw: sp.yaw });
  vehicles.push(active);
  // a parked car right behind
  const curb = currentLocation.driveLeft ? -3.2 : 3.2;
  const back = new THREE.Vector3(sp.x + Math.sin(sp.yaw) * 9 - Math.cos(sp.yaw) * curb, 0.05, sp.z + Math.cos(sp.yaw) * 9 + Math.sin(sp.yaw) * curb);
  vehicles.push(new Vehicle(scene, collision, { type: 'sedan', color: PAINTS[2], position: back, yaw: sp.yaw }));
  const traffic = spawnOSMTraffic(scene, collision, city, active.pos, 14, 30);
  vehicles.push(...traffic);
  city.spawnPedestrians(55, active.pos);
  player = new Character(scene, collision, active.pos.clone());
  player.setVisible(false);
  chase.yaw = sp.yaw;
  chase.target.set(sp.x, 1.7, sp.z);
  beginPlay();
}

function startOffline() {
  resetGame();
  mode = 'offline';
  currentLocation = { name: 'Thành phố Cảng (giả lập)' };
  buildScene(false);
  $('menu').classList.add('hidden');
  $('loading').classList.remove('hidden');
  $('loadText').textContent = 'Đang xây thành phố…';
  $('loadBar').style.width = '40%';
  setTimeout(() => {
    city = new OfflineCity({ scene, collision });
    vehicles = spawnTraffic(scene, collision, city, 22);
    active = new Vehicle(scene, collision, { type: 'sport', color: PAINTS[0], position: new THREE.Vector3(-LANE, 0, 26), yaw: 0 });
    vehicles.push(active);
    // parked by the kerb just ahead
    vehicles.push(new Vehicle(scene, collision, { type: 'suv', color: PAINTS[3], position: new THREE.Vector3(-7.2, 0, 42), yaw: 0 }));
    player = new Character(scene, collision, new THREE.Vector3(-LANE, 0, 26));
    player.setVisible(false);
    chase.yaw = 0;
    chase.target.set(-LANE, 1.7, 26);
    beginPlay();
  }, 30);
}

function beginPlay() {
  $('loading').classList.add('hidden');
  $('hud').classList.remove('hidden');
  $('minimap').classList.toggle('hidden', mode === 'real' && !city);
  $('place').textContent = currentLocation.name;
  input.enabled = true;
  state = 'playing';
  hadLock = false;
  $('clickToPlay').classList.remove('hidden');
  input.requestLock();
  toast(mode === 'real' ? 'Bản đồ 3D thật từ Google · F để xuống xe' : mode === 'osm' ? 'Bản đồ thật từ OpenStreetMap · F để xuống xe / lấy xe' : 'Thành phố giả lập · F để xuống xe / cướp xe');
}

// ---------------- pause ----------------
let hadLock = false;
input.onLockChange = (locked) => {
  if (locked) {
    hadLock = true;
    $('clickToPlay').classList.add('hidden');
    if (state === 'paused') resume();
  } else if (state === 'playing' && hadLock) {
    pause();
  }
};
function pause() {
  state = 'paused';
  $('pause').classList.remove('hidden');
  audio.updateCar(false, 0, 0, 0, 0, false);
  audio.horn(false);
}
function resume() {
  state = 'playing';
  $('pause').classList.add('hidden');
  clock.getDelta();
}
$('resumeBtn').addEventListener('click', () => { resume(); input.requestLock(); });
$('muteBtn').addEventListener('click', () => {
  audio.setMuted(!audio.muted);
  $('muteBtn').textContent = audio.muted ? 'Bật âm thanh' : 'Tắt âm thanh';
});
$('menuBtn').addEventListener('click', () => {
  resetGame();
  state = 'menu';
  input.enabled = false;
  $('pause').classList.add('hidden');
  $('hud').classList.add('hidden');
  $('menu').classList.remove('hidden');
});

// ---------------- HUD helpers ----------------
let toastTimer = 0;
function toast(msg, t = 3) {
  $('toast').textContent = msg;
  $('toast').classList.remove('hidden');
  toastTimer = t;
}
(function buildCompass() {
  const names = { 0: 'B', 45: 'ĐB', 90: 'Đ', 135: 'ĐN', 180: 'N', 225: 'TN', 270: 'T', 315: 'TB' };
  let html = '';
  for (let r = 0; r < 3; r++) {
    for (let a = 0; a < 360; a += 15) {
      html += names[a] ? `<span class="card">${names[a]}</span>` : `<span>${a % 45 === 0 ? '' : '·'}</span>`;
    }
  }
  $('compassStrip').innerHTML = html;
})();

const miniCtx = $('minimap').getContext('2d');
function drawMinimap(focusPos, camYaw) {
  const g = miniCtx, W = 180, S = 0.55;
  g.save();
  g.clearRect(0, 0, W, W);
  g.beginPath();
  g.arc(W / 2, W / 2, W / 2, 0, Math.PI * 2);
  g.clip();
  g.fillStyle = '#4b5563';
  g.fillRect(0, 0, W, W);
  g.translate(W / 2, W / 2);
  // rotate so camera forward is up. Screen up = -y; world forward = (sin yaw, cos yaw) on x/z.
  // world is right-handed with +Z north / +X west: rotating by yaw+PI puts the camera's
  // forward at the top and keeps west on the left (no mirroring)
  g.rotate(Math.PI + camYaw);
  g.translate(-focusPos.x * S, -focusPos.z * S);
  if (city && city.minimap) {
    const m = city.minimap;
    g.drawImage(m.canvas, m.minX * S, m.minZ * S, m.w * S, m.h * S);
  } else {
    g.fillStyle = '#9aa3ad';
    const roadW = 18 * S;
    for (let k = -HALF_N; k <= HALF_N; k++) {
      g.fillRect(k * BLOCK * S - roadW / 2, -HALF_N * BLOCK * S, roadW, HALF_N * 2 * BLOCK * S);
      g.fillRect(-HALF_N * BLOCK * S, k * BLOCK * S - roadW / 2, HALF_N * 2 * BLOCK * S, roadW);
    }
  }
  if (city && city.parks) {
    g.fillStyle = '#5f8a4a';
    for (const [x, z] of city.parks) g.fillRect((x - 24) * S, (z - 24) * S, 48 * S, 48 * S);
  }
  for (const v of vehicles) {
    if (v === active) continue;
    g.fillStyle = v.ai ? '#f5f5f5' : '#5fb3ff';
    g.beginPath();
    g.arc(v.pos.x * S, v.pos.z * S, 2.2, 0, Math.PI * 2);
    g.fill();
  }
  g.restore();
  // player arrow (always points up = camera forward; rotate by player yaw relative to camera)
  const py = (active ? active.yaw : player.yaw) - camYaw;
  g.save();
  g.translate(W / 2, W / 2);
  g.rotate(-py);
  g.fillStyle = '#ff9d00';
  g.beginPath();
  g.moveTo(0, -8); g.lineTo(6, 6); g.lineTo(0, 3); g.lineTo(-6, 6);
  g.closePath();
  g.fill();
  g.restore();
}

// ---------------- gameplay ----------------
const clock = new THREE.Clock();
let driftScore = 0, driftIdle = 0, totalScore = 0, photo = false, attribT = 0;
const GEARS = [0, 18, 38, 62, 92, 128, 170, 999];

function nearestEnterable() {
  let best = null, bd = 4.2;
  for (const v of vehicles) {
    const d = Math.hypot(v.pos.x - player.pos.x, v.pos.z - player.pos.z);
    if (d < bd && Math.abs(v.pos.y - player.pos.y) < 2.5) { bd = d; best = v; }
  }
  return best;
}

function toggleVehicle() {
  if (active) {
    if (active.speedKmh > 25) { toast('Giảm tốc trước khi xuống xe'); return; }
    // step out on the driver's side (left)
    const left = new THREE.Vector3(Math.cos(active.yaw), 0, -Math.sin(active.yaw));
    const p = active.pos.clone().addScaledVector(left, 1.6);
    const g = collision.groundAt(p.x, active.pos.y + 1.5, p.z, 5);
    if (!g || Math.abs(g.y - active.pos.y) > 1.5) {
      p.copy(active.pos).addScaledVector(left, -1.6);
    }
    const g2 = collision.groundAt(p.x, active.pos.y + 1.5, p.z, 5);
    p.y = g2 ? g2.y : active.pos.y;
    player.pos.copy(p);
    player.vel.set(0, 0, 0);
    player.yaw = active.yaw;
    player.onGround = true;
    player.setVisible(true);
    active.input = { throttle: 0, brake: 0, steer: 0, handbrake: true, nitro: false };
    active.driven = false;
    active = null;
    audio.door();
  } else {
    const v = nearestEnterable();
    if (!v) return;
    if (v.ai) {
      v.ai = null; // carjack: the AI driver gives up the car
      toast('Bạn đã lấy chiếc xe này');
    }
    active = v;
    active.driven = true;
    player.setVisible(false);
    audio.door();
  }
}

function update(dt) {
  if (input.justPressed('KeyP')) { photo = !photo; document.body.classList.toggle('photo', photo); }
  if (input.justPressed('KeyC')) chase.mode = (chase.mode + 1) % 3;
  if (input.justPressed('KeyF')) toggleVehicle();

  const camYaw = chase.yaw;
  if (active) {
    const v = active;
    v.input.throttle = input.down('KeyW', 'ArrowUp') ? 1 : 0;
    v.input.brake = input.down('KeyS', 'ArrowDown') ? 1 : 0;
    v.input.steer = (input.down('KeyA', 'ArrowLeft') ? 1 : 0) - (input.down('KeyD', 'ArrowRight') ? 1 : 0);
    v.input.handbrake = input.down('Space');
    v.input.nitro = input.down('ShiftLeft', 'ShiftRight');
    if (input.justPressed('KeyL')) v.setLights(!v.lightsOn);
    if (input.justPressed('KeyR')) { v.resetUpright(); toast('Đã đặt lại xe'); }
    audio.horn(input.down('KeyH'));
    player.pos.copy(v.pos);
  } else {
    audio.horn(false);
    const f = (input.down('KeyW', 'ArrowUp') ? 1 : 0) - (input.down('KeyS', 'ArrowDown') ? 1 : 0);
    const r = (input.down('KeyD', 'ArrowRight') ? 1 : 0) - (input.down('KeyA', 'ArrowLeft') ? 1 : 0);
    const dir = new THREE.Vector3(Math.sin(camYaw) * f - Math.cos(camYaw) * r, 0, Math.cos(camYaw) * f + Math.sin(camYaw) * r);
    if (dir.lengthSq() > 1) dir.normalize();
    player.update(dt, dir, input.down('ShiftLeft', 'ShiftRight'), input.justPressed('Space'));
    if (input.justPressed('KeyR')) { player.pos.y += 2; player.onGround = false; }
    // cars push the player around
    for (const v of vehicles) {
      const dx = player.pos.x - v.pos.x, dz = player.pos.z - v.pos.z;
      const d = Math.hypot(dx, dz);
      const reach = v.spec.width * 0.5 + 0.35 + (v.spec.length - v.spec.width) * 0.5 * Math.abs((dx * Math.sin(v.yaw) + dz * Math.cos(v.yaw)) / (d || 1));
      if (d < reach && Math.abs(player.pos.y - v.pos.y) < 1.8) {
        const k = (reach - d) / (d || 1);
        player.pos.x += dx * k;
        player.pos.z += dz * k;
        const sp = v.vel.length();
        if (sp > 5) { player.vel.set(dx / (d || 1) * sp * 0.8, 0, dz / (d || 1) * sp * 0.8); player.vy = 3 + sp * 0.15; player.onGround = false; chase.addShake(0.5); }
      }
    }
  }

  // vehicles
  const obstacles = vehicles.slice();
  if (!active) obstacles.push(player);
  for (const v of vehicles) {
    const idle = v !== active && !v.ai && v.onGround && v.vel.lengthSq() < 0.01;
    if (idle) continue;
    v.cheap = !!v.ai && v.pos.distanceToSquared(camera.position) > 70 * 70;
    if (v.ai) {
      const far = v.pos.distanceToSquared(camera.position) > 350 * 350;
      v.ai.update(dt, obstacles);
      if (far) { v.update(Math.min(dt, 1 / 30)); continue; }
    }
    v.update(dt);
  }
  resolveCarCollisions(vehicles);
  if (city) city.updatePedestrians(dt, vehicles, active ? null : player);
  if (city && city.update) city.update(dt);
  if (city && city.driveWays) {
    const fpos = active ? active.pos : player.pos;
    recycleOSMTraffic(city, vehicles, fpos, camera);
    // fell into the lake (hybrid: the photographed lake is a flat surface, so "in water" = over it, at ground level)
    const waterLine = city.hybrid ? city.baseY + 0.3 : -0.9;
    const inWater = (o) => o.pos.y < waterLine && city.isWater(o.pos.x, o.pos.z);
    if (active && inWater(active)) { toast('Xe rơi xuống hồ! Đưa về bờ…'); active.respawnSafe(); chase.addShake(0.6); }
    if (!active && inWater(player)) { toast('Rơi xuống hồ! Đưa về bờ…'); player.pos.copy(player.lastSafe); player.pos.y += 0.5; player.vy = 0; }
  }

  // feedback
  if (active) {
    if (active.impact > 3) { chase.addShake(Math.min(1, active.impact / 15)); audio.impact(active.impact); }
    const kmh = active.speedKmh;
    let gi = 1;
    while (gi < GEARS.length - 1 && kmh > GEARS[gi]) gi++;
    const rpm01 = active.forwardSpeed < -0.5 ? Math.min(1, kmh / 30) : THREE.MathUtils.clamp((kmh - GEARS[gi - 1]) / (GEARS[gi] - GEARS[gi - 1]), 0, 1) * 0.8 + (kmh < 3 ? 0 : 0.15);
    audio.updateCar(true, kmh, rpm01, Math.max(active.input.throttle, active.boosting ? 1 : 0), active.driftAmount, active.boosting);
    $('speed').textContent = Math.round(kmh);
    $('gear').textContent = active.forwardSpeed < -0.5 ? 'R' : kmh < 1 ? 'N' : gi;
    $('nitroFill').style.width = `${active.nitro * 100}%`;
    // drift scoring
    if (active.driftAmount > 0.25) {
      driftScore += dt * active.speedKmh * active.driftAmount * 2;
      driftIdle = 0;
      $('drift').textContent = `DRIFT ${Math.round(driftScore)}`;
      $('drift').classList.remove('hidden');
    } else if (driftScore > 0) {
      driftIdle += dt;
      if (active.impact > 4) { driftScore = 0; $('drift').classList.add('hidden'); toast('Drift hỏng!'); }
      if (driftIdle > 0.8) {
        totalScore += Math.round(driftScore);
        if (driftScore > 30) toast(`+${Math.round(driftScore)} điểm drift · tổng ${totalScore}`);
        driftScore = 0;
        $('drift').classList.add('hidden');
      }
    }
  } else {
    audio.updateCar(false, 0, 0, 0, 0, false);
    $('drift').classList.add('hidden');
  }
  $('speedo').classList.toggle('hidden', !active);

  // prompt
  if (!active) {
    const v = nearestEnterable();
    $('prompt').textContent = v ? (v.ai ? 'Nhấn F để lấy xe' : `Nhấn F để lên xe (${v.spec.name})`) : '';
    $('prompt').classList.toggle('hidden', !v);
  } else $('prompt').classList.add('hidden');

  // camera
  const focus = active
    ? { pos: active.root.position, yaw: active.yaw, speed: active.forwardSpeed, inCar: true, boost: active.boosting }
    : { pos: player.pos, yaw: player.yaw, speed: player.speed, inCar: false };
  chase.update(dt, input, focus);

  // sun + shadow follow the player
  const fp = focus.pos;
  sun.position.copy(fp).addScaledVector(sun.userData.dir, 300);
  sun.target.position.copy(fp);
  sky.position.copy(camera.position);

  if (world) world.update();

  // HUD: compass + coordinates
  const fx = Math.sin(chase.yaw), fz = Math.cos(chase.yaw);
  const heading = ((Math.atan2(-fx, fz) / DEG) + 360) % 360; // north = +Z, east = -X
  $('compassStrip').style.left = `${150 - ((heading + 360) * 2 + 15)}px`;
  if (world) {
    const ll = world.toLatLon(fp.x, fp.z);
    $('coords').textContent = `${ll.lat.toFixed(6)}, ${ll.lon.toFixed(6)} · ${Math.round(heading)}°`;
    attribT -= dt;
    if (attribT <= 0) {
      attribT = 1;
      const a = world.getAttributions().filter((x) => x.type === 'string').map((x) => x.value).join(' ');
      $('attribution').textContent = `Google${a ? ' · ' + a : ''}${city ? ' · © OpenStreetMap' : ''}`;
    }
    if (city && city.minimap) drawMinimap(fp, chase.yaw);
  } else if (city && city.toLatLon) {
    const ll = city.toLatLon(fp.x, fp.z);
    $('coords').textContent = `${ll.lat.toFixed(6)}, ${ll.lon.toFixed(6)} · ${Math.round(heading)}°`;
    $('attribution').textContent = '© OpenStreetMap contributors (ODbL)';
    drawMinimap(fp, chase.yaw);
  } else {
    $('coords').textContent = `X ${fp.x.toFixed(0)}  Z ${fp.z.toFixed(0)} · ${Math.round(heading)}°`;
    $('attribution').textContent = '';
    drawMinimap(fp, chase.yaw);
  }
  if (toastTimer > 0) { toastTimer -= dt; if (toastTimer <= 0) $('toast').classList.add('hidden'); }
}

function frame() {
  requestAnimationFrame(frame);
  const dt = Math.min(clock.getDelta(), 1 / 20);
  if (state === 'loading' && world) {
    updateLoading(dt);
    renderer.render(scene, camera);
  } else if (state === 'playing') {
    update(dt);
    renderer.render(scene, camera);
  } else if (state === 'paused' && scene) {
    if (world) world.update();
    renderer.render(scene, camera);
  }
  input.endFrame();
}
frame();

// debug/testing hook
window.__game = { renderer, get scene() { return scene; }, update: (dt) => update(dt), get state() { return state; }, get active() { return active; }, get player() { return player; }, get vehicles() { return vehicles; }, get camera() { return camera; }, get world() { return world; }, get city() { return city; }, pause: () => pause(), get collision() { return collision; }, startOffline };
