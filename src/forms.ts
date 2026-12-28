// Single landforms: a stack, an arch and a patch of scree. Each is an outline that the rock then breaks in its own way.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { type Outline, Rock } from "./fabric.ts";
import { contour, keepBodies } from "./mesh.ts";
import { fbm, hash, noise } from "./noise.ts";
import { stone } from "./stone.ts";
import { Bedding, Column } from "./strata.ts";
import type { Style } from "./styles.ts";
import { shapeOf, talus } from "./talus.ts";

export type Form = { geometry: THREE.BufferGeometry; bedding: Bedding };
const BURY = 0.7;

function form(style: Style, outline: Outline, options: { seed: number; cell: number; size: [number, number, number]; small?: number }): Form {
  const { seed, cell, size: [x, y, z], small = 0.6 } = options, f = style.fabric;
  const bedding = new Bedding(style.structure, new Column(style.beds, seed, { least: cell * 1.2, scale: 0.8, range: [-20, 30] })), rock = new Rock({ ...f, setback: f.setback * small, fallen: [f.fallen[0], f.fallen[1] * small], recess: f.recess * small, master: undefined }, bedding, { seed, cell });
  const geometry = keepBodies(contour({ distance: (a, b, c) => rock.distance(outline, a, b, c), outline, reach: rock.reach }, { min: [-x / 2 - 1, -BURY, -z / 2 - 1], max: [x / 2 + 1, y + 1, z / 2 + 1], cell }), 0.01, (_, h) => h < 0);
  geometry.computeVertexNormals();
  return { geometry, bedding };
}
/** A pillar that the sea or the wind has cut off. */
export function stack(style: Style, options: { seed?: number; height?: number; width?: number; cell?: number } = {}): Form {
  const { seed = 1, height = 9, width = 4.4, cell = 0.12 } = options;
  return form(style, (x, y, z) => Math.max((Math.hypot(x * 1.1, z) - width / 2 - 0.5 * (y / height - 0.5) ** 2 * width * 0.5 + 0.03 * y) * 0.92 + fbm(x * 0.35, y * 0.2, z * 0.35, seed + 5, 3) * 1.1, y - height + 0.6 + fbm(x * 0.5, 3, z * 0.5, seed + 6, 2) * 1.4), { seed, cell, size: [width + 2, height, width + 2] });
}
/** A gate of rock. One walks through at its middle. */
export function arch(style: Style, options: { seed?: number; span?: number; height?: number; cell?: number } = {}): Form & { gate: { width: number; height: number } } {
  const { seed = 1, span = 4.6, height = 6.6, cell = 0.13 } = options, gate = { width: span - 1.4, height: height * 0.5 };
  const outline: Outline = (x, y, z) => {
    const body = Math.max(Math.abs(x) - span / 2 - 2.4 + y * 0.12, Math.abs(z) - 1.75 + y * 0.03, y - height + 0.5 + x * 0.06) * 0.95 + fbm(x * 0.3, y * 0.3, z * 0.3, seed + 5, 3) * 1.1;
    const hole = (Math.hypot(x / (span / 2), Math.max(0, y) / (height * 0.68)) - 1) * (span / 2) * 0.85 + noise(x * 0.5, y * 0.5, z * 0.5, seed + 7) * 0.2;
    return Math.max(body, -hole);
  };
  return { ...form(style, outline, { seed, cell, size: [span + 6, height, 4.6], small: 0.45 }), gate };
}

export type Loose = { geometry: THREE.BufferGeometry; /** where each stone came from, and how it turned */ stones: { from: [number, number, number]; size: number; position: THREE.Vector3; turn: THREE.Quaternion }[]; column: Column };
/** A patch of broken stones that rest on level ground and on each other, as one mesh. `part` numbers the stones. */
export function scree(style: Style, options: { seed?: number; size?: number; count?: number; sizes?: [number, number]; detail?: number } = {}): Loose {
  const { seed = 1, size = 4, count = 60, sizes = [0.14, 0.75], detail = 9 } = options, column = new Column(style.beds, seed + 3, { least: 0.06, scale: 0.5 }), models = Array.from({ length: 7 }, (_, i) => stone(style, { seed: seed * 20 + i, column, detail, worn: 0.1 }).geometry), h = size / 2;
  const { blocks } = talus({ seed, floor: () => 0, area: { x: [-h - 1, h + 1], z: [-h - 1, h + 1] }, cell: 0.07, foot: { from: [-h * 0.8, -h * 0.7], to: [h * 0.8, -h * 0.7], away: [0, 1] }, debris: 0, repose: style.loose.repose, shapes: models.map((m) => shapeOf(m)), blocks: count, sizes, power: 1.9, sorting: 0.35, source: (x, z, r) => [x * 3, r * 9, z * 3] });
  const parts = blocks.filter((b) => Math.hypot(b.position[0], b.position[2]) < h + 0.4).map((b, i) => {
    const turn = new THREE.Quaternion().fromArray(b.turn), position = new THREE.Vector3().fromArray(b.position), g = models[b.shape].clone().applyMatrix4(new THREE.Matrix4().compose(position, turn, new THREE.Vector3(b.size, b.size, b.size)));
    g.setAttribute("part", new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(i), 1));
    return { g, stone: { from: b.from ?? [0, hash(i) * 9, 0] as [number, number, number], size: b.size, position, turn } };
  });
  return { geometry: mergeGeometries(parts.map((p) => p.g)), stones: parts.map((p) => p.stone), column };
}
