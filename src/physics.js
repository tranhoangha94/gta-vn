import * as THREE from 'three';
import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree } from 'three-mesh-bvh';

// BVH-accelerated raycasts: needed to collide against dense photogrammetry meshes every frame.
THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

const DOWN = new THREE.Vector3(0, -1, 0);
const _o = new THREE.Vector3();
const _n = new THREE.Vector3();

// All world queries (ground height, walls, camera occlusion) go through here,
// so cars and people collide with whatever world is loaded: Google 3D tiles or the offline city.
export class CollisionWorld {
  constructor() {
    this.roots = [];
    this.raycaster = new THREE.Raycaster();
    this.raycaster.firstHitOnly = true;
  }

  add(obj) { this.roots.push(obj); }

  cast(origin, dir, far) {
    const rc = this.raycaster;
    rc.set(origin, dir);
    rc.near = 0;
    rc.far = far;
    const hits = rc.intersectObjects(this.roots, true);
    for (const h of hits) {
      if (h.object.userData.noCollide) continue;
      if (h.face) {
        _n.copy(h.face.normal).transformDirection(h.object.matrixWorld);
        // A back-face hit means the ray started inside geometry: flip so the normal faces the ray.
        if (_n.dot(dir) > 0) _n.negate();
        h.worldNormal = _n.clone();
      } else {
        h.worldNormal = new THREE.Vector3(0, 1, 0);
      }
      return h;
    }
    return null;
  }

  // Ground under (x, z), searching downward from height `fromY`.
  groundAt(x, fromY, z, far = 60) {
    _o.set(x, fromY, z);
    const h = this.cast(_o, DOWN, far);
    if (!h) return null;
    return { y: h.point.y, normal: h.worldNormal, object: h.object };
  }
}

export function buildBVH(object) {
  object.traverse((c) => {
    if (c.isMesh && c.geometry && !c.geometry.boundsTree && c.geometry.index !== undefined) {
      try { c.geometry.computeBoundsTree(); } catch (e) { /* non-indexable geometry: plain raycast */ }
    }
  });
}

export function disposeBVH(object) {
  object.traverse((c) => {
    if (c.isMesh && c.geometry && c.geometry.boundsTree) c.geometry.disposeBoundsTree();
  });
}
