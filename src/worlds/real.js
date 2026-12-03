import * as THREE from 'three';
import { TilesRenderer } from '3d-tiles-renderer';
import {
  GoogleCloudAuthPlugin, CesiumIonAuthPlugin, GLTFExtensionsPlugin, ReorientationPlugin, TilesFadePlugin,
} from '3d-tiles-renderer/plugins';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { buildBVH, disposeBVH } from '../physics.js';

const DEG = Math.PI / 180;

// Google Photorealistic 3D Tiles, re-centred so the chosen lat/lon is the world origin,
// +Y up, +Z north, +X west (metres) — the plugin's OBJECT_FRAME convention.
export class RealWorld {
  constructor({ scene, camera, renderer, collision, apiKey, location, errorTarget }) {
    this.scene = scene;
    this.camera = camera;
    this.renderer = renderer;
    this.location = location;
    this.fatalError = null;

    const tiles = new TilesRenderer();
    // Cesium ion tokens are JWTs ("eyJ..."); ion asset 2275207 = Google Photorealistic 3D Tiles,
    // available on ion's free Community plan. Otherwise treat it as a Google Maps API key.
    this.provider = /^eyJ/.test(apiKey) ? 'ion' : 'google';
    if (this.provider === 'ion') {
      tiles.registerPlugin(new CesiumIonAuthPlugin({ apiToken: apiKey, assetId: '2275207', autoRefreshToken: true, useRecommendedSettings: false }));
    } else {
      tiles.registerPlugin(new GoogleCloudAuthPlugin({ apiToken: apiKey, autoRefreshToken: true, useRecommendedSettings: false }));
    }
    const draco = new DRACOLoader().setDecoderPath(`${import.meta.env.BASE_URL}draco/`);
    tiles.registerPlugin(new GLTFExtensionsPlugin({ dracoLoader: draco }));
    tiles.registerPlugin(new ReorientationPlugin({ lat: location.lat * DEG, lon: location.lon * DEG, height: 0, recenter: true }));
    tiles.registerPlugin(new TilesFadePlugin());
    tiles.errorTarget = errorTarget; // set after the Google plugin, which applies its own default
    tiles.lruCache.minSize = 900;
    tiles.lruCache.maxSize = 1600;
    tiles.downloadQueue.maxJobs = 24;
    tiles.parseQueue.maxJobs = 4;

    // Runs before other plugins (fade) see the model: photogrammetry already contains
    // real-world lighting, so show the textures exactly as captured (unlit, no tone mapping).
    tiles.registerPlugin({
      name: 'PHOTO_MATERIAL_PLUGIN',
      priority: -1000,
      processTileModel(s) {
        s.traverse((c) => {
          if (!c.isMesh) return;
          const old = c.material;
          const mat = new THREE.MeshBasicMaterial({ map: old.map || null, color: old.map ? 0xffffff : (old.color || 0xffffff), toneMapped: false });
          old.dispose();
          c.material = mat;
        });
        buildBVH(s);
      },
    });
    tiles.addEventListener('dispose-model', ({ scene: s }) => disposeBVH(s));
    tiles.addEventListener('load-error', (e) => {
      if (!e.tile || e.tile === tiles.root) {
        const msg = String(e.error?.message || e.error || '');
        this.fatalError = msg;
      }
    });

    tiles.setCamera(camera);
    tiles.setResolutionFromRenderer(camera, renderer);
    scene.add(tiles.group);
    collision.add(tiles.group);
    this.tiles = tiles;
  }

  get loadProgress() { return this.tiles.loadProgress; }
  get visibleTileCount() { return this.tiles.visibleTiles.size; }

  update() {
    this.camera.updateMatrixWorld();
    this.tiles.setResolutionFromRenderer(this.camera, this.renderer);
    this.tiles.update();
  }

  // local metres -> lat/lon (good to a few cm within a few km of the origin)
  toLatLon(x, z) {
    const { lat, lon } = this.location;
    const mLat = 111132.92 - 559.82 * Math.cos(2 * lat * DEG) + 1.175 * Math.cos(4 * lat * DEG);
    const mLon = 111412.84 * Math.cos(lat * DEG) - 93.5 * Math.cos(3 * lat * DEG);
    return { lat: lat + z / mLat, lon: lon - x / mLon };
  }

  getAttributions() {
    return this.tiles.getAttributions();
  }

  dispose() {
    this.scene.remove(this.tiles.group);
    this.tiles.dispose();
  }
}
