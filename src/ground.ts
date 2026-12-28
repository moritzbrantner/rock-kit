// What rock stands in and wears on top: sand, scree, silt and turf. One photograph on a surface that looks up,
// laid on in metres, with a wet edge along the water.
import * as THREE from "three";
import type { Photograph } from "./material.ts";

export type GroundMaterial = THREE.MeshStandardMaterial & { ground: { water(level: number, reach?: number): void } };

/** `second` shows through where the vertex attribute `mixed` says so. */
export function groundMaterial(first: Photograph, options: { second?: Photograph; tint?: string; secondTint?: string; rough?: number; water?: number; reach?: number; sides?: boolean } = {}): GroundMaterial {
  const second = options.second ?? first, uniforms = {
    uOne: { value: first.color }, uOneNormal: { value: first.normal }, uTwo: { value: second.color }, uTwoNormal: { value: second.normal },
    uMetres: { value: new THREE.Vector2(first.span, second.span) }, uTintOne: { value: new THREE.Color(options.tint ?? "#ffffff") }, uTintTwo: { value: new THREE.Color(options.secondTint ?? "#ffffff") }, uShore: { value: new THREE.Vector2(options.water ?? -1e4, options.reach ?? 0.5) },
  };
  const material = new THREE.MeshStandardMaterial({ name: "ground", roughness: options.rough ?? 0.95, metalness: 0 }) as GroundMaterial;
  material.ground = { water(level, reach) { uniforms.uShore.value.set(level, reach ?? uniforms.uShore.value.y); } };
  material.customProgramCacheKey = () => "rock-kit ground";
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nattribute float mixed;\nattribute float shade;\nvarying vec3 vAt, vWorldNormal;\nvarying float vMixed, vShade;")
      .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nvAt = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;\nvWorldNormal = mat3( modelMatrix ) * normal;\nvMixed = mixed;\nvShade = shade;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>
        uniform sampler2D uOne, uOneNormal, uTwo, uTwoNormal;
        uniform vec2 uMetres, uShore;
        uniform vec3 uTintOne, uTintTwo;
        varying vec3 vAt, vWorldNormal;
        varying float vMixed, vShade;
        float groundRough; vec3 groundNormal; float groundOpen;`)
      .replace("#include <map_fragment>", `
        {
          vec3 facing = normalize( vWorldNormal ), a = abs( facing );
          vec2 at = a.y > 0.5 ? vAt.xz : a.x > a.z ? vAt.zy : vAt.xy;
          vec2 turned = vec2( at.x * 0.8 + at.y * 0.6, at.y * 0.8 - at.x * 0.6 );
          vec3 one = texture2D( uOne, at / uMetres.x ).rgb, two = texture2D( uTwo, at / uMetres.y ).rgb;
          float broad = dot( texture2D( uOne, turned * 0.083 ).rgb, vec3( 0.333 ) ) / max( 0.02, dot( textureLod( uOne, vec2( 0.5 ), 9.0 ).rgb, vec3( 0.333 ) ) );
          float high = dot( two, vec3( 0.333 ) ) / max( 0.02, dot( textureLod( uTwo, vec2( 0.5 ), 9.0 ).rgb, vec3( 0.333 ) ) );
          float t = smoothstep( 0.35, 0.65, vMixed + ( high - 1.0 ) * 0.35 );
          vec3 color = mix( one * uTintOne * mix( 1.0, broad, 0.6 ), two * uTintTwo, t );
          vec3 bump = mix( texture2D( uOneNormal, at / uMetres.x ).xyz, texture2D( uTwoNormal, at / uMetres.y ).xyz, t ) * 2.0 - 1.0;
          float dry = vAt.y - uShore.x, soaked = 1.0 - smoothstep( 0.0, uShore.y, dry + ( high - 1.0 ) * 0.1 * uShore.y );
          color *= mix( 1.0, 0.48, soaked );
          groundRough = mix( roughness, 0.3, soaked );
          vec3 n = normalize( facing + ( a.y > 0.5 ? vec3( bump.x, 0.0, bump.y ) : a.x > a.z ? vec3( 0.0, bump.y, bump.x ) : vec3( bump.xy, 0.0 ) ) * mix( 1.0, 0.35, soaked ) );
          diffuseColor.rgb = color;
          groundNormal = normalize( ( viewMatrix * vec4( n, 0.0 ) ).xyz );
          groundOpen = vShade;
        }`)
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = groundRough;")
      .replace("#include <normal_fragment_maps>", "normal = groundNormal;")
      .replace("#include <aomap_fragment>", "reflectedLight.indirectDiffuse *= groundOpen;\nreflectedLight.indirectSpecular *= groundOpen;");
  };
  return material;
}

/** A square sheet that follows a height, with the attributes the material reads. */
export function sheet(height: (x: number, z: number) => number, area: { x: [number, number]; z: [number, number]; cell: number }, mixed?: (x: number, z: number, y: number) => number): THREE.BufferGeometry {
  const nx = Math.ceil((area.x[1] - area.x[0]) / area.cell), nz = Math.ceil((area.z[1] - area.z[0]) / area.cell), row = nx + 1;
  const position = new Float32Array(row * (nz + 1) * 3), blend = new Float32Array(row * (nz + 1)), index: number[] = [];
  for (let k = 0; k <= nz; k++) for (let i = 0; i <= nx; i++) {
    const at = i + k * row, x = area.x[0] + ((area.x[1] - area.x[0]) * i) / nx, z = area.z[0] + ((area.z[1] - area.z[0]) * k) / nz, y = height(x, z);
    position.set([x, y, z], at * 3);
    blend[at] = mixed?.(x, z, y) ?? 0;
    if (i < nx && k < nz) index.push(at, at + row, at + 1, at + 1, at + row, at + row + 1);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return withGround(geometry, blend);
}
export function withGround(geometry: THREE.BufferGeometry, mixed?: Float32Array) {
  const { count } = geometry.attributes.position;
  geometry.setAttribute("mixed", new THREE.BufferAttribute(mixed ?? new Float32Array(count), 1));
  geometry.setAttribute("shade", new THREE.BufferAttribute(new Float32Array(count).fill(1), 1));
  return geometry;
}
