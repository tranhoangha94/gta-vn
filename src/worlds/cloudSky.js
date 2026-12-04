import * as THREE from 'three';

// Bright tropical day sky for the city maps: saturated blue overhead, pale haze at the horizon and
// big soft cumulus clouds painted with fbm noise (shaded darker underneath, bright on top towards
// the sun). One draw of a sphere around the camera; the lake mirror picks it up for free.
export function buildCloudSky(sunDir) {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      sunDir: { value: sunDir.clone().normalize() },
      time: { value: 0 },
      cover: { value: 0.38 },
      zenith: { value: new THREE.Color(0x1a5ec9) },
      horizon: { value: new THREE.Color(0xb6d3ec) },
    },
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() {
        vDir = position;
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww;   // on the far plane
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 sunDir;
      uniform float time;
      uniform float cover;
      uniform vec3 zenith;
      uniform vec3 horizon;
      varying vec3 vDir;

      float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
      }
      float fbm(vec2 p) {
        float v = 0.0, a = 0.5;
        mat2 r = mat2(0.8, -0.6, 0.6, 0.8);
        for (int i = 0; i < 5; i++) { v += a * noise(p); p = r * p * 2.03; a *= 0.5; }
        return v;
      }

      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        float hu = max(h, 0.0);
        vec3 col = mix(horizon, zenith, pow(hu, 0.5));
        float sd = max(dot(d, sunDir), 0.0);
        col += vec3(1.0, 0.92, 0.78) * (pow(sd, 6.0) * 0.12 + pow(sd, 900.0) * 6.0);

        if (h > 0.0) {
          // project onto a cloud deck; drift slowly with the wind
          vec2 p = d.xz / (h + 0.1) * 0.65 + vec2(time * 0.004, time * 0.0015);
          // big puffy cells: low-frequency mask with billowy detail eating at the edges
          float base = fbm(p * 0.42);
          float detail = fbm(p * 2.1 + 7.3);
          float dens = base + (detail - 0.5) * 0.38;
          float cov = smoothstep(cover, cover + 0.1, dens);
          // light comes from the sun side: compare with density a step towards the sun
          vec2 toSun = normalize(sunDir.xz + 1e-4) * 0.12;
          float dens2 = fbm((p + toSun) * 0.42) + (fbm((p + toSun) * 2.1 + 7.3) - 0.5) * 0.38;
          float lit = clamp(0.62 + (dens - dens2) * 5.0, 0.0, 1.0);
          // flat grey-blue bases, bright billowy tops
          float core = smoothstep(cover + 0.08, cover + 0.26, dens);
          vec3 shadowCol = vec3(0.56, 0.63, 0.75);
          vec3 cloudCol = mix(shadowCol, vec3(1.08, 1.06, 1.02), lit * (1.0 - core * 0.35));
          cloudCol = mix(cloudCol, horizon * 1.05, (1.0 - smoothstep(0.02, 0.35, h)) * 0.55);
          float fade = smoothstep(0.015, 0.12, h);
          col = mix(col, cloudCol, cov * fade);
        } else {
          col = horizon * mix(1.0, 0.92, clamp(-h * 4.0, 0.0, 1.0));
        }
        // whitish haze band low on the horizon
        col = mix(col, horizon * 1.04, (1.0 - smoothstep(0.0, 0.09, abs(h))) * 0.6);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide,
    depthWrite: false,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), mat);
  sky.scale.setScalar(40000);
  sky.frustumCulled = false;
  sky.renderOrder = -1;
  sky.userData.noCollide = true;
  return sky;
}
