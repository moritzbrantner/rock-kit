// Water at the foot of a cliff. It knows how deep it is and how near the rock is, and breaks there.
import * as THREE from "three";
import { mirrorFor } from "./mirror.ts";

export type Sea = { object: THREE.Mesh; at(time: number): void; level(metres: number): void };

export type SeaOptions = {
  x: [number, number];
  z: [number, number];
  cell?: number;
  /** Metres out to the horizon. 0 for a pool. */
  far?: number;
  shallow?: string;
  deep?: string;
  /** Height of the swell and strength of the foam, 1 for an open coast. */
  swell?: number;
  foam?: number;
};
/** Water over `floor`, a height. `rock` is the distance to the nearest rock at the water line. */
export function sea(floor: (x: number, z: number) => number, rock: (x: number, z: number) => number, options: SeaOptions): Sea {
  const { x: [x0, x1], z: [z0, z1], cell = 0.45, far = 420, swell = 1, foam = 1 } = options;
  // Fine squares near the rock, and a coarse ring out to the horizon.
  const line = (a: number, b: number) => {
    const inner = Array.from({ length: Math.ceil((b - a) / cell) + 1 }, (_, i) => a + i * cell), outer: number[] = [];
    if (far) for (let d = cell * 2, at = 0; at < far; d *= 1.45) outer.push(at += d);
    return [...outer.map((d) => a - d).reverse(), ...inner, ...outer.map((d) => inner.at(-1)! + d)];
  };
  const xs = line(x0, x1), zs = line(z0, z1), row = xs.length, position = new Float32Array(row * zs.length * 3), shore = new Float32Array(row * zs.length * 2), index: number[] = [];
  zs.forEach((z, k) => xs.forEach((x, i) => {
    const at = i + k * row, inside = x >= x0 - 8 && x <= x1 + 8 && z >= z0 - 8 && z <= z1 + 8;
    position.set([x, 0, z], at * 3);
    shore.set([inside ? floor(x, z) : -6, inside ? rock(x, z) : 20], at * 2);
    if (i + 1 < row && k + 1 < zs.length) index.push(at, at + row, at + 1, at + 1, at + row, at + row + 1);
  }));
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(position.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  geometry.setAttribute("shore", new THREE.BufferAttribute(shore, 2));
  geometry.setIndex(index);
  const waves = /* glsl */ `
    uniform float uTime, uLevel, uFar, uSwell, uFoam;
    float seaHash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
    float seaNoise( vec2 p ) {
      vec2 i = floor( p ), f = p - i, u = f * f * ( 3.0 - 2.0 * f );
      return mix( mix( seaHash( i ), seaHash( i + vec2( 1, 0 ) ), u.x ), mix( seaHash( i + vec2( 0, 1 ) ), seaHash( i + 1.0 ), u.x ), u.y );
    }
    // Long swell that comes in from the open side. x is the height, yz the slope.
    vec3 seaSwell( vec2 p ) {
      vec3 sum = vec3( 0.0 );
      p += 1.7 * vec2( sin( p.y * 0.09 ), sin( p.x * 0.07 ) );
      vec4 a = vec4( p.x * 0.17 + p.y * 0.36, p.x * -0.11 + p.y * 0.61, p.x * 0.42 + p.y * 0.83, p.x * -0.7 + p.y * 1.1 ) + uTime * vec4( 1.0, 1.35, 1.75, 2.1 );
      vec4 h = vec4( 0.15, 0.085, 0.04, 0.02 ) * uSwell, c = cos( a ) * h;
      sum.x = dot( sin( a ), h );
      sum.yz = vec2( c.x * 0.17 - c.y * 0.11 + c.z * 0.42 - c.w * 0.7, c.x * 0.36 + c.y * 0.61 + c.z * 0.83 + c.w * 1.1 );
      return sum;
    }`;
  const material = new THREE.MeshStandardMaterial({ name: "water", roughness: 0.12, metalness: 0, transparent: true, depthWrite: true }), mesh = new THREE.Mesh(geometry, material);
  const uniforms = { ...mirrorFor(mesh), uTime: { value: 0 }, uLevel: { value: 0 }, uShallow: { value: new THREE.Color(options.shallow ?? "#2c6a63") }, uDeep: { value: new THREE.Color(options.deep ?? "#0b2a33") }, uFar: { value: far || 1e5 }, uSwell: { value: swell }, uFoam: { value: foam } };
  material.customProgramCacheKey = () => "rock-kit water";
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader.replace("#include <common>", `#include <common>\nattribute vec2 shore;\nvarying vec2 vShore;\nvarying vec3 vAt;\n${waves}`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        transformed.y += seaSwell( position.xz ).x * smoothstep( 0.0, 2.5, uLevel - shore.x ) * ( 1.0 - smoothstep( 60.0, 160.0, length( position.xz ) ) );
        vShore = shore;
        vAt = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nuniform vec3 uShallow, uDeep;\nuniform sampler2D uMirror;\nuniform mat4 uMirrorMatrix;\nvarying vec2 vShore;\nvarying vec3 vAt;\n${waves}\nvec3 seaNormal; vec2 seaSlope; float seaRough, seaFoam;`)
      .replace("#include <map_fragment>", `
        {
          float away = length( vViewPosition ), depth = uLevel - vShore.x;
          vec2 at = vAt.xz, slope = seaSwell( at ).yz * 0.8;
          // Wind waves. Each bends the next, so that no crest stays straight, and each fades before it is finer than a pixel.
          float pixel = max( length( dFdx( at ) ), length( dFdy( at ) ) ), size = 1.9, high = 0.034 * mix( 0.45, 1.0, min( uSwell, 1.0 ) ), lost = 0.0;
          vec2 way = normalize( vec2( 0.35, 0.94 ) ), p = at;
          for ( int i = 0; i < 9; i ++ ) {
            float seen = 1.0 - smoothstep( 0.6, 2.2, pixel * size ), a = dot( p, way ) * size + uTime * sqrt( 9.8 * size ) * 0.42;
            float gust = 0.55 + 0.9 * seaNoise( at * 0.11 * float( 1 + i % 3 ) + uTime * 0.05 + float( i ) );
            slope += way * cos( a ) * high * size * seen * gust * exp( sin( a ) - 0.6 );
            lost += high * size * ( 1.0 - seen );
            p += way.yx * vec2( 1.0, -1.0 ) * sin( a * 0.53 + float( i ) ) * 0.35 / size;
            way = mat2( 0.62, 0.785, -0.785, 0.62 ) * way * ( i % 2 == 0 ? 1.0 : -1.0 );
            way = normalize( way + vec2( 0.15, 0.5 ) );
            size *= 1.57; high *= 0.58;
          }
          float murk = 1.0 - exp( -max( depth, 0.0 ) * 0.85 );
          vec3 color = mix( uShallow, uDeep, smoothstep( 0.2, 0.95, murk ) );
          // Foam rides up the beach in lines and churns round the rock.
          float n = seaNoise( at * 0.8 + uTime * 0.1 ), lace = seaNoise( at * 2.9 + slope * 3.0 - uTime * 0.17 ) * 0.5 + seaNoise( mat2( 0.8, 0.6, -0.6, 0.8 ) * at * 7.0 + uTime * 0.1 ) * 0.32 + seaNoise( at.yx * 17.0 ) * 0.18;
          float line = 0.5 + 0.5 * sin( depth * 5.2 + uTime * 0.8 + n * 5.0 );
          float beach = smoothstep( 1.0, 0.0, depth ) * ( 0.35 + 0.65 * line * line );
          float surge = 0.5 + 0.5 * sin( uTime * 1.1 + at.x * 0.45 + n * 5.0 ), rocks = smoothstep( 1.3 + surge * 1.6 + n * 0.8, 0.0, vShore.y );
          // Thin streaks drift off behind the foam.
          float trail = 0.55 * smoothstep( 6.5, 1.5, vShore.y ) * smoothstep( 0.62, 0.8, seaNoise( vec2( at.x * 0.5 + at.y * 0.3, at.y * 1.4 - uTime * 0.1 ) + n ) );
          seaFoam = uFoam * smoothstep( 0.5, 0.74, max( max( beach, rocks ), trail ) * 0.75 + lace * 0.5 - 0.06 );
          color = mix( color, vec3( 0.74, 0.79, 0.8 ), seaFoam * 0.85 );
          float thin = smoothstep( 0.0, 0.12, depth );
          diffuseColor.rgb = color;
          diffuseColor.a = max( mix( 0.3, 0.97, murk ), seaFoam * 0.9 ) * thin * ( 1.0 - smoothstep( uFar * 0.35, uFar * 0.8, length( at ) ) );
          vec3 facing = normalize( vec3( -slope.x, 1.0, -slope.y ) );
          seaSlope = slope;
          seaNormal = normalize( ( viewMatrix * vec4( facing, 0.0 ) ).xyz );
          seaRough = mix( clamp( 0.1 + lost * 0.5, 0.1, 0.5 ), 0.85, seaFoam );
        }`)
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = seaRough;")
      .replace("#include <normal_fragment_maps>", "normal = seaNormal;")
      .replace("#include <opaque_fragment>", `
        {
          // The mirror picture takes the place of the sky in the reflection. Waves pull it apart, more so up and down.
          vec4 seen = uMirrorMatrix * vec4( vAt.x, uLevel, vAt.z, 1.0 );
          vec2 uv = seen.xy / seen.w, pull = ( viewMatrix * vec4( seaSlope.x, 0.0, seaSlope.y, 0.0 ) ).xy;
          pull = vec2( pull.x * 0.45, ( seaSlope.y + seaSlope.x * 0.3 ) * 0.75 );
          vec3 held = texture2D( uMirror, uv + pull * 0.55 ).rgb * 0.4 + texture2D( uMirror, uv + pull ).rgb * 0.35 + texture2D( uMirror, uv + pull * vec2( 1.0, 1.7 ) ).rgb * 0.25;
          float grazing = 1.0 - max( dot( normalize( vViewPosition ), seaNormal ), 0.0 ), glass = ( 0.03 + 0.97 * pow( grazing, 4.2 ) ) * ( 1.0 - seaFoam );
          vec3 glint = reflectedLight.directSpecular;
          outgoingLight = mix( reflectedLight.directDiffuse + reflectedLight.indirectDiffuse, held, clamp( glass, 0.0, 0.92 ) ) + min( glint, vec3( 6.0 ) );
          diffuseColor.a = max( diffuseColor.a, glass * smoothstep( 0.0, 0.05, uLevel - vShore.x ) );
        }
        #include <opaque_fragment>`);
  };
  mesh.name = "sea";
  mesh.receiveShadow = true;
  mesh.userData.guide = true;
  return { object: mesh, at(time) { uniforms.uTime.value = time; }, level(metres) { uniforms.uLevel.value = metres; mesh.position.y = metres; } };
}
