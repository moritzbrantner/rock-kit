// A straight cliff of a given length and height: the smallest thing that shows how a kind of rock stands.
import type * as THREE from "three";
import { type Outline, Rock, type RockOptions } from "./fabric.ts";
import { contour, keepBodies } from "./mesh.ts";
import { fbm } from "./noise.ts";
import { Bedding, Column, type Structure } from "./strata.ts";
import type { Style } from "./styles.ts";

export type CliffOptions = {
  seed?: number;
  cell?: number;
  width: number;
  height: number;
  /** Metres of rock behind the face. */
  depth?: number;
  structure?: Partial<Structure>;
  contrast?: number;
  /** Metres by which the face wanders. */
  wander?: number;
  /** Metres that the face leans back for each metre of height. */
  lean?: number;
  /** Cut the ends, the back and the foot clean, as in a drawing. */
  sawn?: boolean;
  rock?: RockOptions;
};
export function cliff(style: Style, options: CliffOptions): { geometry: THREE.BufferGeometry; rock: Rock; bedding: Bedding; outline: Outline } {
  const { seed = 1, cell = 0.2, width, height, depth = 5, wander = 1.6, lean = 0.06, sawn = false } = options;
  const bedding = new Bedding({ ...style.structure, ...options.structure }, new Column(style.beds, seed, { least: cell * 1.15 })), rock = new Rock(style.fabric, bedding, { seed, cell, contrast: options.contrast, ...options.rock });
  const outline: Outline = (x, y, z) => Math.max((z + (y - height / 2) * lean + fbm(x * 0.12, y * 0.09, seed, seed + 3, 2) * wander * 2) * 0.96, y - height + fbm(x * 0.13, 2, z * 0.13, seed + 4, 2) * 1.6);
  const ends = (x: number, y: number, z: number) => Math.max(Math.abs(x) - width / 2, -depth - z, -y);
  const distance = sawn ? (x: number, y: number, z: number) => Math.max(rock.distance(outline, x, y, z), ends(x, y, z)) : (x: number, y: number, z: number) => rock.distance(outline, x, y, z);
  const edge = sawn ? cell * 3 : 0, front = Math.min(4, 1.5 + wander + rock.reach * 0.5);
  const solid = { distance, outline: sawn ? (x: number, y: number, z: number) => Math.max(outline(x, y, z) , ends(x, y, z)) : outline, reach: rock.reach };
  const geometry = keepBodies(contour(solid, { min: [-width / 2 - edge, -edge - (sawn ? 0 : 0.6), -depth - edge], max: [width / 2 + edge, height + 2.4, front], cell }), 0.01, (_, y) => y < 0.3);
  geometry.computeVertexNormals();
  return { geometry, rock, bedding, outline };
}
/** The front of a cliff at a height: the first rock that a level line from the front meets. */
export function faceAt(rock: Rock, outline: Outline, x: number, y: number, from = 5, to = -5): number {
  for (let z = from; z > to; z -= 0.12) if (rock.distance(outline, x, y, z) <= 0) return z;
  return to;
}
