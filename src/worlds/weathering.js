import * as THREE from 'three';

// Procedural, non-repeating ageing for building materials, computed in world space so it never
// tiles with the facade texture: rain streaks running down from every floor ledge and from the
// roof edge, a dirty splash band at street level, black mould and moss blotches, faded plaster,
// and grime on roofs. Hanoi's humid climate makes all of this very visible on old buildings.

const NOISE = /* glsl */`
float wh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float wn(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(wh(i), wh(i + vec2(1, 0)), u.x), mix(wh(i + vec2(0, 1)), wh(i + vec2(1, 1)), u.x), u.y);
}
float wfbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * wn(p); p = p * 2.03 + 17.1; a *= 0.5; }
  return v;
}`;

export function weathered(material, { ground = 0, floor = 3.4, strength = 1, roof = false } = {}) {
  material.onBeforeCompile = (sh) => {
    sh.uniforms.wGround = { value: ground };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 wPos;\nvarying vec3 wNor;')
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        {
          vec4 wp = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            wp = instanceMatrix * wp;
          #endif
          wPos = (modelMatrix * wp).xyz;
          wNor = normalize(mat3(modelMatrix) * objectNormal);
        }`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 wPos;\nvarying vec3 wNor;\nuniform float wGround;\n${NOISE}`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        {
          vec3 n = normalize(wNor);
          float y = wPos.y - wGround;
          float dirt = 0.0, mould = 0.0, fade = 0.0;
          if (abs(n.y) < 0.5) {
            // wall: coordinate along the facade
            vec2 t = normalize(vec2(-n.z, n.x));
            float u = dot(wPos.xz, t);
            float col = wfbm(vec2(u * 1.7, 3.1)) ;
            float col2 = wn(vec2(u * 6.0, 0.5));
            // streaks hanging under each floor ledge, fading downwards
            float d = mod(${floor.toFixed(2)} - mod(y - 0.4, ${floor.toFixed(2)}), ${floor.toFixed(2)}); // floor lines sit at 3.8 + k*3.4 m
            float ledge = exp(-d * 1.1) * smoothstep(0.35, 0.8, col) * (0.6 + 0.4 * col2);
            // long streaks over the whole height
            float longS = smoothstep(0.55, 0.85, wfbm(vec2(u * 0.9, y * 0.04))) * smoothstep(0.3, 0.9, col2);
            dirt += ledge * 0.55 + longS * 0.35;
            // splash band + soot at street level
            dirt += (1.0 - smoothstep(0.0, 1.8, y)) * (0.45 + 0.3 * wn(vec2(u * 2.0, y * 3.0)));
            // black mould / moss blotches, more of them low down and under ledges
            float bl = wfbm(vec2(u * 0.35, y * 0.35) + 31.0);
            mould = smoothstep(0.58, 0.78, bl) * (0.5 + 0.5 * exp(-d * 0.8));
            // sun-bleached, flaking plaster
            fade = smoothstep(0.6, 0.85, wfbm(vec2(u * 0.22, y * 0.22) + 7.0));
          } else {
            // roofs and ledge tops: grime, water marks, moss
            float g = wfbm(wPos.xz * 0.3);
            dirt += 0.35 + g * 0.5;
            mould = smoothstep(0.55, 0.75, wfbm(wPos.xz * 0.12 + 5.0));
          }
          dirt = clamp(dirt * ${strength.toFixed(2)}, 0.0, 1.0);
          vec3 c = diffuseColor.rgb;
          float lum = dot(c, vec3(0.299, 0.587, 0.114));
          c = mix(c, mix(c, vec3(lum), 0.35) * 1.12, fade * 0.5);
          c *= mix(vec3(1.0), vec3(0.58, 0.55, 0.5), dirt * 0.8);
          c = mix(c, vec3(0.13, 0.14, 0.1), mould * 0.55 * ${strength.toFixed(2)});
          diffuseColor.rgb = c;
        }`);
  };
  material.customProgramCacheKey = () => `weathered-${floor}-${strength}-${roof}`;
  return material;
}
