// What rock looks like. Photographs are laid on along the beds, so their layers follow a fold and jump at a fault. The
// bed at each point gives colour and hardness, however coarse the mesh. Weather lies on top: streaks, lichen, moss,
// snow and the tide. `surface.ts` does the same sums without a GPU and bakes them into the files.
import * as THREE from "three";
import { Bedding, Column } from "./strata.ts";
import type { Style } from "./styles.ts";

/** Amounts from 0 to 1 unless noted. */
export type Weather = {
  rain: number;
  lichen: number;
  moss: number;
  /** Depth of snow. */
  snow: number;
  /** Everything wet, as after a shower. */
  wet: number;
  /** Height of the water in metres, and how far spray and tide reach above it. */
  water: number;
  tide: number;
  /** Degrees in plan of the side that lichen prefers. Moss prefers the other. 0 = +X, 90 = +Z. */
  light: number;
};
export const noWeather: Weather = { rain: 0, lichen: 0, moss: 0, snow: 0, wet: 0, water: -1e4, tide: 1, light: 30 };
export const usualWeather = (style: Style): Weather => ({ ...noWeather, ...style.growth.usual });

/** One photograph: colour, relief, and the metres it spans. */
export type Photograph = { color: THREE.Texture; normal: THREE.Texture; span: number };
export type Photographs = (name: string) => Photograph;

const COLUMN = 4096;
/** The pile of beds as a picture that a shader can look up: colour and hardness, and which beds are soft. */
export function columnPixels(bedding: Bedding) {
  const { column } = bedding, data = new Uint8Array(COLUMN * 2 * 4), span = column.to - column.from;
  for (let i = 0; i < COLUMN; i++) {
    const bed = column.at(column.from + ((i + 0.5) / COLUMN) * span);
    data.set([...bed.tone.map((t) => Math.min(255, t * 110)), bed.hardness * 255], i * 4);
    // Sand that wind laid down lies in slanting sheets, another way in every bed.
    data.set([bed.soft * 255, ((bed.id * 97) % 255), 0, 255], (COLUMN + i) * 4);
  }
  return data;
}

const vertexHead = /* glsl */ `
  attribute vec4 weather;
  #ifdef ROCK_SKIN
    varying vec2 vSkin;
  #endif
  #ifdef ROCK_REST
    attribute vec3 rest;
  #endif
  #ifdef ROCK_LOOSE
    attribute vec3 origin;
  #endif
  uniform mat3 uAxes;
  varying vec3 vRest, vBedNormal, vPlace, vUp;
  varying vec4 vWeather;
  varying mat3 vToView;`;
const vertexBody = /* glsl */ `
  {
    vec4 rockAt = vec4( transformed, 1.0 );
    mat3 rockTurn = mat3( 1.0 );
    float rockSize = 1.0;
    #ifdef USE_INSTANCING
      rockAt = instanceMatrix * rockAt;
      rockSize = length( instanceMatrix[ 0 ].xyz );
      rockTurn = mat3( instanceMatrix ) / rockSize;
    #endif
    vPlace = ( modelMatrix * rockAt ).xyz;
    #ifdef ROCK_REST
      vRest = rest;
    #else
      vRest = transformed * rockSize;
    #endif
    #ifdef ROCK_LOOSE
      vRest += origin;
    #endif
    #ifdef ROCK_SKIN
      vSkin = uv;
    #endif
    vBedNormal = transpose( uAxes ) * normal;
    vToView = normalMatrix * rockTurn * uAxes;
    vUp = ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz;
    #ifdef ROCK_NO_WEATHER
      float rockTop = normalize( mat3( modelMatrix ) * rockTurn * normal ).y;
      vWeather = vec4( 0.62 + 0.38 * rockTop, 0.25, 0.2, clamp( rockTop * 1.6 + 0.35, 0.0, 1.0 ) );
    #else
      vWeather = weather;
    #endif
  }`;

const fragmentHead = /* glsl */ `
  uniform mat3 uAxes;
  uniform sampler2D uFace, uFaceNormal, uPlane, uPlaneNormal, uMoss, uLichen, uColumn;
  uniform vec3 uFaceTone, uPlaneTone, uStreak, uLichenTone, uMossTone, uFaceMean, uPlaneMean;
  uniform vec4 uSpan;            // face, plane, moss, lichen
  uniform vec4 uColumnRange;     // from, span, repeats, bump
  uniform vec2 uLamina;
  uniform float uRelief, uRoughness;
  uniform vec4 uFold[ 2 ];       // k along dip, k along strike, amplitude, phase
  uniform vec3 uFaultAt[ 2 ], uFaultNormal[ 2 ], uFaultSlip[ 2 ];
  uniform vec4 uGrowth;          // rain, lichen, moss, snow
  uniform vec4 uWaterline;       // height, tide, wet, light angle
  uniform vec4 uMark;            // bed bottom, top, strength
  varying vec3 vRest, vBedNormal, vPlace, vUp;
  varying vec4 vWeather;
  varying mat3 vToView;
  #ifdef ROCK_SKIN
    varying vec2 vSkin;
  #endif
  float rockOpen = 1.0, rockCover = 0.0;

  vec3 rockPlace( vec3 p ) {
    for ( int i = 0; i < 2; i ++ ) if ( dot( p - uFaultAt[ i ], uFaultNormal[ i ] ) > 0.0 ) p -= uFaultSlip[ i ];
    vec3 q = transpose( uAxes ) * p;
    float s = q.y;
    for ( int i = 0; i < 2; i ++ ) s -= uFold[ i ].z * sin( q.x * uFold[ i ].x + q.z * uFold[ i ].y + uFold[ i ].w );
    return vec3( q.x, s, q.z );
  }
  vec4 rockColumn( float s, float row ) {
    return texture2D( uColumn, vec2( ( s - uColumnRange.x ) / uColumnRange.y, row ) );
  }
  float rockGrey( vec3 c ) { return dot( c, vec3( 0.3, 0.55, 0.15 ) ); }
  float rockHash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
  float rockNoise( vec2 p ) {
    vec2 i = floor( p ), f = fract( p );
    f = f * f * ( 3.0 - 2.0 * f );
    return mix( mix( rockHash( i ), rockHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( rockHash( i + vec2( 0.0, 1.0 ) ), rockHash( i + 1.0 ), f.x ), f.y );
  }`;

/** The heart of the look. `diffuseColor`, `rockNormal` and `rockRough` come out of it. */
const fragmentColor = /* glsl */ `
  float rockRough = uRoughness;
  vec3 rockFlat, rockNormal;
  {
    vec3 m = normalize( vBedNormal ), color = vec3( 0.0 ), n = m;
    float far = length( vViewPosition ), close = 1.0 - smoothstep( 5.0, 16.0, far ), grey = 0.0, large = 1.0;
  #ifdef ROCK_SKIN
    // Rock from elsewhere keeps its own pictures. Only the weather is ours.
    color = diffuseColor.rgb * texture2D( map, vSkin ).rgb;
    grey = rockGrey( color ) / max( 0.02, rockGrey( textureLod( map, vSkin, 5.0 ).rgb ) );
    #ifdef USE_ROUGHNESSMAP
      rockRough *= texture2D( roughnessMap, vSkin ).g;
    #endif
  #else
    vec3 q = rockPlace( vRest ), w = pow( abs( m ), vec3( 5.0 ) );
    w /= w.x + w.y + w.z;
    vec3 dqx = dFdx( q ), dqy = dFdy( q );
    vec4 bed = rockColumn( q.y, 0.25 ), kind = rockColumn( q.y, 0.75 );
    float soft = kind.r;
    // Soft beds are finer and flakier, so their photograph is pressed together.
    vec2 press = vec2( 1.0, 1.0 + soft * 1.3 ) / uSpan.x;
    if ( w.x > 0.015 ) {
      vec2 at = q.zy * press, gx = dqx.zy * press, gy = dqy.zy * press;
      vec3 c = textureGrad( uFace, at, gx, gy ).rgb, t = textureGrad( uFaceNormal, at, gx, gy ).xyz * 2.0 - 1.0;
      color += c * uFaceTone * w.x; grey += rockGrey( c / uFaceMean ) * w.x;
      n += vec3( 0.0, t.y, t.x ) * uRelief * w.x;
    }
    if ( w.z > 0.015 ) {
      vec2 at = q.xy * press + 0.37, gx = dqx.xy * press, gy = dqy.xy * press;
      vec3 c = textureGrad( uFace, at, gx, gy ).rgb, t = textureGrad( uFaceNormal, at, gx, gy ).xyz * 2.0 - 1.0;
      color += c * uFaceTone * w.z; grey += rockGrey( c / uFaceMean ) * w.z;
      n += vec3( t.x, t.y, 0.0 ) * uRelief * w.z;
    }
    if ( w.y > 0.015 ) {
      vec2 at = q.xz / uSpan.y, gx = dqx.xz / uSpan.y, gy = dqy.xz / uSpan.y;
      vec3 c = textureGrad( uPlane, at, gx, gy ).rgb, t = textureGrad( uPlaneNormal, at, gx, gy ).xyz * 2.0 - 1.0;
      color += c * uPlaneTone * w.y; grey += rockGrey( c / uPlaneMean ) * w.y;
      n += vec3( t.x, 0.0, t.y ) * uRelief * w.y;
    }
    vec2 side = w.y > max( w.x, w.z ) ? q.xz : w.x > w.z ? q.zy : q.xy;
    vec2 sideX = w.y > max( w.x, w.z ) ? dqx.xz : w.x > w.z ? dqx.zy : dqx.xy, sideY = w.y > max( w.x, w.z ) ? dqy.xz : w.x > w.z ? dqy.zy : dqy.xy;
    // The same rock eight metres wide breaks the repeat, and at a quarter of a metre it gives grain up close.
    vec2 broad = vec2( side.x * 0.8 + side.y * 0.6, side.y * 0.8 - side.x * 0.6 ) * 0.121;
    large = rockGrey( textureGrad( uPlane, broad, sideX * 0.121, sideY * 0.121 ).rgb / uPlaneMean );
    color *= mix( 1.0, large, 0.5 );
    if ( close > 0.0 ) {
      vec3 fine = textureGrad( uPlaneNormal, side * 2.7, sideX * 2.7, sideY * 2.7 ).xyz * 2.0 - 1.0;
      float grain = rockGrey( textureGrad( uPlane, side * 2.7, sideX * 2.7, sideY * 2.7 ).rgb / uPlaneMean );
      color *= mix( 1.0, grain, 0.45 * close );
      n += ( w.y > max( w.x, w.z ) ? vec3( fine.x, 0.0, fine.y ) : w.x > w.z ? vec3( 0.0, fine.y, fine.x ) : vec3( fine.xy, 0.0 ) ) * 0.55 * close;
    }
    // The beds: colour, thin layers inside them, and the shadow under each hard one.
    color *= bed.rgb * 2.318;
    float steep = 1.0 - abs( m.y );
    if ( uLamina.x > 0.0 ) {
      float slant = ( kind.g - 0.5 ) * 0.7 * ( 1.0 - soft ), at = ( q.y + ( q.x + q.z * 0.4 ) * slant ) / uLamina.y;
      float fade = 1.0 - smoothstep( 0.35, 1.0, fwidth( at ) ), a = rockNoise( vec2( at, 3.5 ) ), b = rockNoise( vec2( at * 0.31, 9.5 ) );
      color *= 1.0 + uLamina.x * steep * ( ( a - 0.5 ) * 0.5 * fade + ( b - 0.5 ) * 0.6 );
      n.y += uLamina.x * steep * fade * ( rockNoise( vec2( at + 0.4, 3.5 ) ) - rockNoise( vec2( at - 0.4, 3.5 ) ) ) * 0.8;
    }
    float e = 0.05, above = rockColumn( q.y + e, 0.25 ).a, below = rockColumn( q.y - e, 0.25 ).a;
    n.y -= ( above - below ) * uColumnRange.w * steep;
    color *= 1.0 - 0.45 * steep * max( 0.0, above - bed.a ) - 0.25 * soft * steep;
    if ( uMark.z > 0.0 && q.y > uMark.x && q.y < uMark.y ) color = mix( color, vec3( 1.0, 0.45, 0.08 ) * ( 0.35 + rockGrey( color ) * 1.2 ), uMark.z );
  #endif

    vec3 smoothNormal = normalize( vToView * m );
    vec3 worldNormal = normalize( ( vec4( smoothNormal, 0.0 ) * viewMatrix ).xyz );
    float sky = vWeather.x, flow = vWeather.y, hollow = vWeather.z, open = vWeather.w, up = worldNormal.y;
    float lum = clamp( grey * large, 0.0, 2.0 );
    vec3 aw = abs( worldNormal );
    vec2 lay = aw.y > max( aw.x, aw.z ) ? vPlace.xz : aw.x > aw.z ? vPlace.zy : vPlace.xy;
    float across = aw.x > aw.z ? vPlace.z : vPlace.x;

    // Rain: dark streaks where water runs down a face, thin and long.
    float drip = rockNoise( vec2( across * 3.1, vPlace.y * 0.13 ) ) * 0.6 + rockNoise( vec2( across * 9.7, vPlace.y * 0.35 + 7.0 ) ) * 0.4;
    float streak = uGrowth.x * smoothstep( 0.62, 0.2, up ) * smoothstep( 1.0 - flow * 1.15, 1.35 - flow * 1.15, drip + 0.25 );
    color *= mix( vec3( 1.0 ), uStreak, streak * 0.9 );
    color *= mix( 1.0, 0.72, uGrowth.x * hollow * 0.8 );

    // Lichen: on open rock on the side it likes, not where water runs.
    vec2 toward = vec2( cos( uWaterline.w ), sin( uWaterline.w ) );
    float aspect = 0.5 + 0.5 * dot( worldNormal.xz, toward );
    vec3 patch_ = texture2D( uLichen, lay / uSpan.w ).rgb;
    float spots = clamp( 1.25 - rockGrey( patch_ ) * 2.1 + ( rockNoise( lay * 0.7 ) - 0.5 ) * 0.7, 0.0, 1.0 );
    float dry = vPlace.y - uWaterline.x, splash = smoothstep( uWaterline.y * 0.9, uWaterline.y * 1.6, dry );
    float grows = uGrowth.y * mix( 0.25, 1.0, aspect ) * smoothstep( 0.2, 0.75, sky ) * ( 1.0 - 0.7 * flow ) * splash;
    float lichen = smoothstep( 1.02 - grows, 1.2 - grows, spots );
    float zone = uWaterline.x > -1000.0 ? smoothstep( uWaterline.y * 5.5, uWaterline.y * 2.2, dry ) : 0.35;
    float gold = smoothstep( 0.45, 0.62, rockNoise( lay * 0.43 + 31.0 ) * 0.6 + zone * 0.5 );
    vec3 crust = mix( vec3( 0.42, 0.44, 0.36 ), uLichenTone, gold ) * ( 0.55 + 0.9 * rockGrey( patch_ ) );
    crust = mix( crust, crust * clamp( rockGrey( color ) * 5.0, 0.25, 1.0 ), 0.75 );
    color = mix( color, crust, lichen * 0.8 );

    // Moss: where water stays, more in the shade, and first in the cracks.
    float wetness = 0.55 * hollow + 0.45 * flow + 0.25 * smoothstep( 0.3, 0.9, up ) * open;
    float moist = uGrowth.z * wetness * mix( 1.35, 0.75, aspect ) * smoothstep( -0.35, 0.35, up + 0.25 ) * smoothstep( 0.05, 0.3, sky ) * splash;
    float cushion = smoothstep( 0.42, 0.6, moist * 1.7 + ( 0.5 - lum * 0.5 ) * 0.5 + ( rockNoise( lay * 1.3 ) - 0.5 ) * 0.35 );
    vec3 green = texture2D( uMoss, lay / uSpan.z ).rgb;
    color = mix( color, green * uMossTone, cushion );
    float cover = cushion;
    rockRough = mix( rockRough + ( 0.5 - clamp( lum, 0.0, 1.0 ) ) * 0.12, 0.96, max( cushion, lichen * 0.8 ) );

    // Water: a dark wet band that thins out above the tide, and gloss after rain.
    float lap = dry - uWaterline.y * ( rockNoise( vec2( across * 0.6, 4.0 ) ) * 0.5 + rockNoise( lay * 2.1 ) * 0.35 + 0.25 );
    float soaked = smoothstep( uWaterline.y * 0.35, -uWaterline.y * 0.15, lap ), algae = smoothstep( uWaterline.y * 0.9, 0.0, lap );
    color *= mix( vec3( 1.0 ), vec3( 0.42, 0.4, 0.34 ), algae * 0.75 );
    float wet = max( soaked, uWaterline.z * max( open, flow ) * ( 1.0 - 0.6 * cushion ) );
    color *= mix( 1.0, 0.5, wet );
    rockRough = mix( rockRough, 0.22 + 0.25 * lum * 0.5, wet * 0.85 );
    n = normalize( mix( n, m, cover * 0.6 ) );

    // Snow: lies where it can fall and not slide off, deepest in dips.
    float slope = up + ( 0.5 - lum * 0.5 ) * 0.22 + ( rockNoise( lay * 2.3 ) - 0.5 ) * 0.16 + hollow * 0.2;
    float snow = smoothstep( 0.98 - uGrowth.w * 0.72, 1.1 - uGrowth.w * 0.72, slope ) * smoothstep( 0.15, 0.55, open ) * step( 0.001, uGrowth.w ) * ( 1.0 - soaked );
    float sparkle = rockNoise( lay * 90.0 ) * close;
    color = mix( color, vec3( 0.80, 0.84, 0.90 ) * ( 0.94 + 0.06 * sparkle ), snow );
    n = normalize( mix( n, m, snow * 0.85 ) );
    rockCover = max( cover * 0.6, snow * 0.85 );
    rockRough = mix( rockRough, 0.62, snow );

    diffuseColor.rgb = color;
    rockNormal = normalize( vToView * n );
    rockFlat = smoothNormal;
    // Corners and undersides see less of the sky. Snow and wet do not change that.
    rockOpen = mix( 0.26, 1.0, sky ) * mix( 1.0, 0.72, hollow );
  }`;

export type RockMaterial = THREE.MeshStandardMaterial & { rock: { set(weather: Partial<Weather>): void; mark(bottom?: number, top?: number): void; bedding(bedding: Bedding): void } };

/** Rock of one style. `rest` says that the mesh carries where each point lay in the ground, `loose` that each instance does. */
export function rockMaterial(style: Style, bedding: Bedding, photographs: Photographs, options: { rest?: boolean; loose?: boolean; weathered?: boolean; weather?: Weather; /** keep this material's own pictures and only add weather */ skin?: THREE.MeshStandardMaterial } = {}): RockMaterial {
  const { look, growth } = style, face = photographs(look.face), plane = photographs(look.plane), moss = photographs("moss"), lichen = photographs("lichen");
  const column = new THREE.DataTexture(columnPixels(bedding), COLUMN, 2, THREE.RGBAFormat);
  column.minFilter = column.magFilter = THREE.LinearFilter;
  column.needsUpdate = true;
  const zero = () => new THREE.Vector4(), uniforms = {
    uAxes: { value: new THREE.Matrix3() },
    uFace: { value: face.color }, uFaceNormal: { value: face.normal }, uPlane: { value: plane.color }, uPlaneNormal: { value: plane.normal }, uMoss: { value: moss.color }, uLichen: { value: lichen.color }, uColumn: { value: column },
    uFaceTone: { value: new THREE.Vector3(...look.faceTone) }, uPlaneTone: { value: new THREE.Vector3(...look.planeTone) }, uStreak: { value: new THREE.Vector3(...growth.streak) }, uLichenTone: { value: new THREE.Vector3(...growth.lichen) }, uMossTone: { value: new THREE.Vector3(...growth.moss) },
    uFaceMean: { value: mean(face.color) }, uPlaneMean: { value: mean(plane.color) },
    uSpan: { value: new THREE.Vector4(face.span, plane.span, moss.span, lichen.span) }, uColumnRange: { value: zero() }, uLamina: { value: new THREE.Vector2(...look.lamina) },
    uRelief: { value: look.relief }, uRoughness: { value: look.roughness },
    uFold: { value: [zero(), zero()] }, uFaultAt: { value: [new THREE.Vector3(), new THREE.Vector3()] }, uFaultNormal: { value: [new THREE.Vector3(), new THREE.Vector3()] }, uFaultSlip: { value: [new THREE.Vector3(), new THREE.Vector3()] },
    uGrowth: { value: zero() }, uWaterline: { value: zero() }, uMark: { value: zero() },
  };
  const now: Weather = { ...(options.weather ?? usualWeather(style)) };
  const { skin } = options, material = (skin ? skin.clone() : new THREE.MeshStandardMaterial({ name: `${style.id} rock`, roughness: 1, metalness: 0 })) as RockMaterial;
  if (skin) {
    material.metalness = 0;
    material.metalnessMap = null;
    material.vertexColors = false;
    uniforms.uRoughness.value = skin.roughness;
  }
  material.rock = {
    set(change) {
      Object.assign(now, change);
      uniforms.uGrowth.value.set(now.rain, now.lichen, now.moss, now.snow);
      uniforms.uWaterline.value.set(now.water, now.tide, now.wet, (now.light * Math.PI) / 180);
    },
    mark(bottom, top) { uniforms.uMark.value.set(bottom ?? 0, top ?? 0, bottom === undefined ? 0 : 0.8, 0); },
    bedding(next) {
      const { axes, folds, faults } = next.numbers(), [a, b, c] = axes;
      uniforms.uAxes.value.set(a[0], b[0], c[0], a[1], b[1], c[1], a[2], b[2], c[2]);
      for (const i of [0, 1]) {
        const f = folds[i], g = faults[i];
        uniforms.uFold.value[i].set(f?.kx ?? 0, f?.kv ?? 0, f?.a ?? 0, f?.phase ?? 0);
        uniforms.uFaultNormal.value[i].fromArray(g?.n ?? [0, 0, 0]);
        uniforms.uFaultAt.value[i].fromArray(g?.at ?? [0, 0, 0]);
        uniforms.uFaultSlip.value[i].fromArray((g?.d ?? [0, 0, 0]).map((v) => v * (g?.slip ?? 0)));
      }
      column.image.data!.set(columnPixels(next));
      column.wrapS = next.column.options.period ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
      column.needsUpdate = true;
      uniforms.uColumnRange.value.set(next.column.from, next.column.to - next.column.from, 0, style.fabric.recess * 0.5);
    },
  };
  material.rock.set({});
  material.rock.bedding(bedding);
  const defines = [options.rest && "ROCK_REST", options.loose && "ROCK_LOOSE", options.weathered === false && "ROCK_NO_WEATHER", skin && "ROCK_SKIN"].filter(Boolean).map((d) => `#define ${d}\n`).join("");
  material.customProgramCacheKey = () => `rock ${defines}`;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader.replace("#include <common>", `${defines}#include <common>\n${vertexHead}`).replace("#include <worldpos_vertex>", `#include <worldpos_vertex>\n${vertexBody}`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${fragmentHead}`)
      .replace("#include <map_fragment>", fragmentColor)
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = rockRough;")
      .replace("#include <normal_fragment_maps>", skin ? "#include <normal_fragment_maps>\nnormal = normalize( mix( normal, nonPerturbedNormal, rockCover ) );" : "normal = rockNormal; nonPerturbedNormal = rockFlat;")
      .replace("#include <aomap_fragment>", `reflectedLight.indirectDiffuse *= rockOpen;
        reflectedLight.indirectSpecular *= rockOpen * rockOpen;
        // Sunlit rock and ground nearby send some light into recesses that the sky does not reach.
        #if NUM_DIR_LIGHTS > 0
          reflectedLight.indirectDiffuse += directionalLights[ 0 ].color * BRDF_Lambert( material.diffuseColor ) * vec3( 1.0, 0.86, 0.72 ) * 0.16 * ( 1.0 - 0.6 * rockOpen );
        #endif`);
  };
  return material;
}

/**
 * The same weather on a rock from any other source: a scan, a bundle, a model of your own. It keeps its own pictures.
 * Give the mesh its `weather` first. `growth` says whose lichen and moss it gets.
 */
export function weatheredMaterial(skin: THREE.MeshStandardMaterial, growth: Style, photographs: Photographs, weather?: Weather): RockMaterial {
  const bedding = new Bedding({ dip: 0, toward: 0, folds: [], faults: [] }, new Column(growth.beds, 1, { range: [-2, 2] }));
  return rockMaterial(growth, bedding, photographs, { skin, weather });
}

/** Average colour of a photograph, linear. The archive writes it down. Without it, any middle grey will do. */
function mean(texture: THREE.Texture): THREE.Vector3 {
  const known = texture.userData.mean as number[] | undefined;
  return new THREE.Vector3(...(known ?? [0.3, 0.3, 0.3]) as [number, number, number]);
}
