// Loose stone. A block that broke from a cliff is bounded by the joints and beds it broke along, so its shape follows
// the kind of rock: cubes of limestone, plates of slate, six-sided drums of basalt, worn cushions of granite.
import * as THREE from "three";
import { type Outline, Rock } from "./fabric.ts";
import { contour, keepBodies } from "./mesh.ts";
import { fbm, hash } from "./noise.ts";
import { Bedding, type Column } from "./strata.ts";
import type { Style } from "./styles.ts";

export type StoneOptions = {
  seed: number;
  /** Mean of its three sizes in metres. */
  size?: number;
  /** Cells along its size. */
  detail?: number;
  /** The bed it came from. Its height in the pile decides colour and layers. */
  origin?: { bedding: Bedding; at: [number, number, number] };
  column?: Column;
  /** 0 as it broke, 1 rolled by water or frost. */
  worn?: number;
  /** Other proportions than the usual ones of its kind: along, up, across. */
  shape?: [number, number, number];
};

/** A closed outline round the origin with the usual shape of a loose block, `size` metres across. */
export function stoneOutline(style: Style, seed: number, size: number, worn = 0, shape: [number, number, number] = style.loose.shape): { outline: Outline; half: [number, number, number] } {
  const { loose } = style, r = (i: number) => hash(seed, i, 41), mean = (shape[0] + shape[1] + shape[2]) / 3;
  const half = shape.map((s, i) => (s / mean) * size * 0.5 * (0.8 + r(i) * 0.42)) as [number, number, number];
  const planes: number[] = [];
  if (loose.drum) {
    const turn = r(5) * 1.05, sides = r(6) < 0.22 ? 5 : 6;
    for (let k = 0; k < sides; k++) {
      const a = turn + ((k + (r(10 + k) - 0.5) * 0.3) / sides) * Math.PI * 2;
      planes.push(Math.cos(a), 0, Math.sin(a), half[0] * (0.9 + r(20 + k) * 0.18));
    }
    for (const up of [1, -1]) {
      const tip = (r(30 + up) - 0.5) * 0.4, way = r(33 + up) * 6.28, l = Math.hypot(1, tip);
      planes.push((Math.cos(way) * tip) / l, up / l, (Math.sin(way) * tip) / l, half[1] * (0.85 + r(36 + up) * 0.3));
    }
  } else {
    // Three pairs of faces from the beds and joints, not quite square, then corners knocked off.
    for (let axis = 0; axis < 3; axis++) for (const sign of [1, -1]) {
      const n = [0, 1, 2].map((a) => (a === axis ? sign : (hash(seed, axis * 8 + sign, a, 43) - 0.5) * (axis === 1 ? 0.16 : 0.5))), l = Math.hypot(...n);
      planes.push(n[0] / l, n[1] / l, n[2] / l, half[axis] * (0.86 + hash(seed, axis * 8 + sign, 9, 43) * 0.2));
    }
  }
  for (let k = 0; k < loose.faces; k++) {
    const y = hash(seed, k, 1, 47) * 2 - 1, a = hash(seed, k, 2, 47) * 6.283, c = Math.sqrt(1 - y * y), n = [Math.cos(a) * c, y, Math.sin(a) * c];
    // The farthest corner of the block in that direction, cut back by a little or a lot.
    const corner = Math.abs(n[0]) * half[0] + Math.abs(n[1]) * half[1] + Math.abs(n[2]) * half[2];
    planes.push(n[0], n[1], n[2], corner * (0.72 + hash(seed, k, 3, 47) * 0.2));
  }
  const round = Math.max(0.02, Math.min(0.42, loose.round + worn * 0.3)) * Math.min(...half) * 2, f = 2.1 / size, bump = size * (0.035 + worn * 0.01);
  const outline: Outline = (x, y, z) => {
    let far = -Infinity, sum = 0;
    for (let i = 0; i < planes.length; i += 4) {
      const d = x * planes[i] + y * planes[i + 1] + z * planes[i + 2] - planes[i + 3] + round;
      if (d > far) far = d;
      if (d > 0) sum += d * d;
    }
    return (far > 0 ? Math.sqrt(sum) : far) - round + fbm(x * f + seed, y * f, z * f, seed, 2) * bump * 2;
  };
  return { outline, half };
}

/** A loose stone as a mesh round its own middle. Its beds lie as they did in the ground until something turns it. */
export function stone(style: Style, options: StoneOptions): { geometry: THREE.BufferGeometry; origin: [number, number, number] } {
  const { seed, size = 1, detail = 14, worn = 0 } = options, at = options.origin?.at ?? [0, 0, 0], { outline } = stoneOutline(style, seed, size, worn, options.shape);
  const cell = size / detail, reach = size * 1.15;
  const bedding = options.origin?.bedding ?? new Bedding(style.structure, options.column!);
  const rock = new Rock({ ...style.fabric, pattern: "joints", recess: Math.min(style.fabric.recess, size * 0.09), rough: Math.min(style.fabric.rough, size * 0.03), round: 0, flutes: undefined }, bedding, { seed, cell, jointed: 0, contrast: 1 });
  const distance = (x: number, y: number, z: number) => rock.distance((a, b, c) => outline(a - at[0], b - at[1], c - at[2]), x + at[0], y + at[1], z + at[2]);
  const geometry = keepBodies(contour({ distance, outline, reach: size * 0.35 }, { min: [-reach, -reach, -reach], max: [reach, reach, reach], cell }), 1);
  geometry.computeVertexNormals();
  return { geometry, origin: at };
}
