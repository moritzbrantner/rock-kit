// A piece of coast to put a kind of rock to the test: a cliff, a headland with an arch through it, a stack that the
// sea has cut off, and the beach at their feet. The outline is the same for every rock. What differs is how it breaks.
import * as THREE from "three";
import { type Outline, Rock } from "./fabric.ts";
import { sheet, withGround } from "./ground.ts";
import { contour, keepBodies } from "./mesh.ts";
import { quarry } from "./heap.ts";
import { hanging } from "./stand.ts";
import { clamp, fbm, noise, step } from "./noise.ts";
import { Bedding, Column, type Structure } from "./strata.ts";
import type { Style } from "./styles.ts";
import { talus } from "./talus.ts";

const blend = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};

export type CoastOptions = { seed?: number; cell?: number; structure?: Partial<Structure> };

export function coast(style: Style, options: CoastOptions = {}) {
  const { seed = 5, cell = 0.24 } = options;
  const bedding = new Bedding({ ...style.structure, ...options.structure }, new Column(style.beds, seed, { least: cell * 1.15, range: [-60, 60] }));
  const rock = new Rock(style.fabric, bedding, { seed, cell });

  /** Height of the land behind the edge. */
  const land = (x: number, z: number) => 12.6 + 0.16 * Math.min(x, 20) + fbm(x * 0.06, 0, z * 0.06, seed + 2, 2) * 2.4 - 0.05 * z;
  const bed = (x: number, z: number) => {
    const shore = step(-6, 9, x), foot = Math.max(0, z + 1);
    return -2.2 + shore * 3.6 - foot * (0.05 + shore * 0.085) + fbm(x * 0.12, 1, z * 0.12, seed + 3, 3) * 0.5;
  };
  const plan = (x: number, y: number, z: number) => {
    const wave = fbm(x * 0.11, y * 0.05, z * 0.11, seed + 7, 2) * 3.4;
    // The mainland comes forward on the right and frames the view.
    const face = 0.5 + 7.5 * step(11, 24, x) - 3 * step(5, -8, x);
    const main = Math.max(z - face, 5.2 - x - (z < -14 ? 40 : 0)) * 0.92;
    const wall = Math.max(Math.abs(z + 4.6) - 3.5, x - 9, -13.6 - x);
    const stack = (Math.hypot((x + 20.4) * 1.05, z + 3.2) - 3.1 - 0.05 * (12 - y)) * 0.92;
    return blend(blend(main, wall, 2.5), stack, 0.8) + wave * 0.5 + (y - 5) * 0.05;
  };
  const outline: Outline = (x, y, z) => {
    const arch = 3.9 - Math.hypot(Math.max(0, Math.abs(x + 7.6) - 0.8), Math.max(0, y - 2.4) * 0.72);
    const crest = land(x, z) - 1.2 * step(-10, -20, x);
    return Math.max(plan(x, y, z), y - crest, z < 6 && z > -16 ? arch * 0.95 : -9);
  };
  const region = { min: [-27, -2.6, -17] as [number, number, number], max: [27, 18.5, 11] as [number, number, number], cell };
  // What only hangs from the roof of the arch has long since dropped into the sea, and waves break low ledges off.
  const hung = hanging((x, y, z) => rock.distance(outline, x, y, z), { min: [-14.5, -2.4, -11], max: [-1, 10, 3], cell: 0.3 }, bed, (y) => (y < 3.6 ? 0.7 : Infinity));
  // The back of the land is never seen. It ends in the air behind the turf.
  const cliff = keepBodies(contour({ distance: (x, y, z) => Math.max(rock.distance(outline, x, y, z), hung(x, y, z)), outline, reach: rock.reach }, region), 0.004, (x, y, z) => y < bed(x, z) + 0.2);
  cliff.computeVertexNormals();

  // Turf lies where there is rock to carry it. It ends short of the edge and leaves the clefts open.
  const G = 0.3, gx = Math.ceil(54 / G) + 1, gz = Math.ceil(29 / G) + 1;
  let carried: Float32Array = new Float32Array(gx * gz);
  const tops = new Float32Array(gx * gz);
  for (let k = 0; k < gz; k++) for (let i = 0; i < gx; i++) {
    const x = -27 + i * G, z = -17 + k * G, top = land(x, z) - 1.2 * step(-10, -20, x);
    tops[i + k * gx] = top;
  }
  const P = cliff.attributes.position;
  for (let i = 0; i < P.count; i++) {
    const at = Math.round((P.getX(i) + 27) / G) + Math.round((P.getZ(i) + 17) / G) * gx;
    if (P.getY(i) > tops[at] - 0.95) carried[at] = 1;
  }
  for (let turn = 0; turn < 5; turn++) carried = carried.map((v, at) => {
    const i = at % gx, k = Math.floor(at / gx), get = (a: number, b: number) => carried[Math.min(gx - 1, Math.max(0, a)) + Math.min(gz - 1, Math.max(0, b)) * gx];
    return v * 0.4 + (get(i - 1, k) + get(i + 1, k) + get(i, k - 1) + get(i, k + 1)) * 0.15;
  });
  const carries = (x: number, z: number) => {
    const u = Math.min(gx - 1.001, Math.max(0, (x + 27) / G)), v = Math.min(gz - 1.001, Math.max(0, (z + 17) / G)), i = Math.floor(u), k = Math.floor(v), a = u - i, b = v - k;
    return (carried[i + k * gx] * (1 - a) + carried[i + 1 + k * gx] * a) * (1 - b) + (carried[i + (k + 1) * gx] * (1 - a) + carried[i + 1 + (k + 1) * gx] * a) * b;
  };
  const edge: Outline = (x, y, z) => {
    const back = (0.55 - carries(x, z)) * 2 + noise(x * 0.9, 0, z * 0.9, seed + 11) * 0.25 + noise(x * 2.1, 0, z * 2.1, seed + 12) * 0.12;
    const top = y - land(x, z) + 1.2 * step(-10, -20, x) - 0.12 + noise(x * 0.9, 0, z * 0.9, seed + 13) * 0.12;
    const k = 0.5, h = Math.max(k - Math.abs(back - top), 0) / k;
    return Math.max(Math.max(back, top) + h * h * k * 0.25, -0.75 - top);
  };
  const turf = contour({ distance: edge, outline: edge, reach: 0.4 }, { min: [-27, 8, -17], max: [27, 18.5, 11], cell: cell * 1.3 });
  turf.computeVertexNormals();
  // What has come down lies on the beach and in the shallows.
  const stones = quarry(style, bedding.column, { count: 8, seed: 3, worn: 0.25 }), front = new Map<number, number>();
  const faceOf = (x: number) => {
    const k = Math.round(x * 2);
    let z = front.get(k);
    if (z === undefined) {
      for (z = 13; z > -8 && outline(k / 2, Math.max(0.4, bed(k / 2, z)) + 0.4, z) > 0;) z -= 0.25;
      front.set(k, z);
    }
    return z;
  };
  const fallen = talus({
    seed: seed + 1, floor: bed, area: { x: [2, 27], z: [-6, 17] }, cell: 0.22, foot: { from: [7, 2], to: [26, 8.6], away: [-0.33, 0.94] }, wall: (x, z) => outline(x, bed(x, z) + 0.5, z) < 0.1, debris: 1.6, repose: style.loose.repose, shapes: stones.shapes,
    blocks: 340, sizes: [0.28, 2.6], power: 1.9, sorting: 0.6, source: (x, _, r) => [x, 2 + r * 9, faceOf(x)],
  });
  const ground = (x: number, z: number) => (fallen.ground.inside(x, z) ? Math.max(bed(x, z), fallen.ground.at(x, z)) : bed(x, z));
  const beach = sheet(ground, { x: [-60, 60], z: [-50, 60], cell: 0.5 }, (x, z) => 0.75 * step(8, 1, z - faceOf(clamp(x, 0, 26)) + noise(x * 0.4, 0, z * 0.4, seed) * 3) * step(-2, 6, x));
  return { rock, bedding, outline, cliff, stones, fallen: fallen.blocks, faceOf, turf: withGround(turf), beach, bed: ground, land };
}
