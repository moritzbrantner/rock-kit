import { describe, expect, test } from "bun:test";
import type * as THREE from "three";
import { Rock } from "../src/fabric.ts";
import { clip, contour, keepBodies, rim } from "../src/mesh.ts";
import { hash } from "../src/noise.ts";
import { stone, stoneOutline } from "../src/stone.ts";
import { Bedding, Column, flat } from "../src/strata.ts";
import { style, styles } from "../src/styles.ts";

const made = (id: string, options = {}, structure = flat) => new Rock(style(id).fabric, new Bedding(structure, new Column(style(id).beds, 3)), { seed: 2, ...options });
/** Depth of a vertical face at a height, averaged along the cliff. */
const face = (rock: Rock, y: number) => {
  let sum = 0;
  for (let i = 0; i < 60; i++) {
    const x = i * 0.71 - 20;
    let low = -6, high = 4;
    for (let z = high; z > low; z -= 0.05) if (rock.distance((_, __, c) => c, x, y, z) <= 0) { sum += z; break; }
  }
  return sum / 60;
};
const volume = (g: THREE.BufferGeometry) => {
  const p = g.attributes.position.array, i = g.index!.array;
  let v = 0;
  for (let k = 0; k < i.length; k += 3) {
    const [a, b, c] = [i[k] * 3, i[k + 1] * 3, i[k + 2] * 3];
    v += (p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])) / 6;
  }
  return v;
};

describe("how rock breaks", () => {
  test("hard beds stand out and soft beds weather back, more so with more contrast", () => {
    for (const id of ["sandstone", "limestone", "slate"]) {
      const rock = made(id), beds = rock.bedding.column.beds.filter((b) => b.bottom > 0 && b.top < 26);
      const mean = (soft: boolean, r: Rock) => {
        const list = beds.filter((b) => (soft ? b.hardness < 0.35 || (id === "slate" && b.hardness < 0.6) : b.hardness > 0.85));
        return list.reduce((n, b) => n + face(r, (b.bottom + b.top) / 2), 0) / list.length;
      };
      const step = mean(false, rock) - mean(true, rock), more = made(id, { contrast: 2 });
      expect(step).toBeGreaterThan(0.15);
      expect(mean(false, more) - mean(true, more)).toBeGreaterThan(step + 0.1);
    }
  });
  test("neighbouring pieces of one field agree on every bed and block", () => {
    const structure = { ...flat, dip: 20, toward: 30 }, a = made("sandstone", {}, structure), b = made("sandstone", {}, structure);
    for (let i = 0; i < 200; i++) {
      const p = [hash(i, 1) * 30, hash(i, 2) * 20, hash(i, 3) * 4 - 2] as const;
      expect(a.block(...p)).toEqual(b.block(...p));
      expect(a.distance((_, __, z) => z, ...p)).toBe(b.distance((_, __, z) => z, ...p));
    }
  });
  test("basalt breaks into columns with mostly six sides, upright on their flow", () => {
    const rock = made("basalt"), sides = new Map<number, Set<number>>();
    // Walk a level in small steps. Two blocks that follow each other are neighbours.
    const bed = rock.bedding.column.beds.find((b) => !b.soft && b.bottom > 0)!, y = bed.bottom + 5.03, step = 0.04, n = 320;
    const id = (i: number, k: number) => rock.block(i * step, y, k * step).id;
    const rows = Array.from({ length: n }, (_, k) => Array.from({ length: n }, (_, i) => id(i, k)));
    const inner = new Set(rows.flat()), touch = new Map<string, number>();
    for (let k = 0; k < n; k++) for (let i = 0; i < n; i++) {
      if (i === 0 || k === 0 || i === n - 1 || k === n - 1) inner.delete(rows[k][i]);
      for (const other of [rows[k]?.[i + 1], rows[k + 1]?.[i]]) if (other !== undefined && other !== rows[k][i]) {
        const key = [rows[k][i], other].sort().join();
        touch.set(key, (touch.get(key) ?? 0) + 1);
      }
    }
    for (const [key, length] of touch) if (length > 3) {
      const [a, b] = key.split(",").map(Number);
      for (const [p, q] of [[a, b], [b, a]]) sides.set(p, (sides.get(p) ?? new Set()).add(q));
    }
    const counts = [...inner].map((c) => sides.get(c)?.size ?? 0);
    expect(counts.length).toBeGreaterThan(40);
    expect(counts.reduce((a, b) => a + b, 0) / counts.length).toBeWithin(5.6, 6.4);
    expect(counts.filter((c) => c === 6).length / counts.length).toBeGreaterThan(0.4);
    // The same column stands above and below.
    let same = 0;
    for (let i = 0; i < 100; i++) {
      const x = hash(i, 5) * 12, z = hash(i, 6) * 12, low = rock.block(x, bed.bottom + 1, z).wall, high = rock.block(x, bed.top - 1, z).wall;
      if (Math.abs(Math.min(low, 0.3) - Math.min(high, 0.3)) < 0.3) same++;
    }
    expect(same).toBeGreaterThan(90);
  });
  test("every kind of rock makes one closed solid with its faces outwards", () => {
    for (const s of styles) {
      const { geometry } = stone(s, { seed: 5, size: 1.4, column: new Column(s.beds, 1) });
      expect(rim(geometry).size).toBe(0);
      expect(volume(geometry)).toBeWithin(0.5, 3.2);
    }
  });
  test("loose blocks have the shape of their rock: slate is flat, granite is round, basalt is a drum", () => {
    const thin = (id: string) => {
      let sum = 0;
      for (let i = 0; i < 12; i++) { const h = [...stoneOutline(style(id), i, 1).half].sort((a, b) => a - b); sum += h[0] / h[2]; }
      return sum / 12;
    };
    expect(thin("slate")).toBeLessThan(0.32);
    expect(thin("granite")).toBeGreaterThan(0.55);
    expect(style("basalt").loose.drum).toBe(true);
  });
  test("a stone shows the bed it broke from", () => {
    const bedding = new Bedding({ ...flat, dip: 12 }, new Column(style("sandstone").beds, 8)), at: [number, number, number] = [4, 7.2, -3];
    const loose = stone(style("sandstone"), { seed: 3, origin: { bedding, at } });
    expect(loose.origin).toEqual(at);
    const rock = new Rock(style("sandstone").fabric, bedding);
    // The stone's own middle, sent back to where it came from, lies in that bed.
    expect(rock.block(...loose.origin).bed).toBe(bedding.bed(...at));
  });
});

describe("meshing", () => {
  const ball = { distance: (x: number, y: number, z: number) => Math.hypot(x, y, z) - 2 };
  test("a ball has the volume of a ball", () => {
    const g = contour({ ...ball, outline: ball.distance, reach: 0 }, { min: [-3, -3, -3], max: [3, 3, 3], cell: 0.2 });
    expect(volume(g)).toBeCloseTo((4 / 3) * Math.PI * 8, 0);
    expect(rim(g).size).toBe(0);
  });
  test("a cube keeps its edges and corners", () => {
    const cube = (x: number, y: number, z: number) => Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) - 1.03;
    const g = contour({ distance: cube }, { min: [-2, -2, -2], max: [2, 2, 2], cell: 0.25 });
    g.computeBoundingBox();
    expect(g.boundingBox!.max.x).toBeCloseTo(1.03, 2);
    expect(volume(g)).toBeCloseTo(2.06 ** 3, 1);
  });
  test("cutting leaves a rim exactly in the plane, and crumbs go", () => {
    const g = clip(contour(ball, { min: [-3, -3, -3], max: [3, 3, 3], cell: 0.2 }), [1, 0, 0], 0.5), p = g.attributes.position;
    for (const i of rim(g)) expect(p.getX(i)).toBeCloseTo(0.5, 5);
    const two = contour({ distance: (x, y, z) => Math.min(ball.distance(x, y, z), Math.hypot(x - 2.7, y, z) - 0.4) }, { min: [-3, -3, -3], max: [4, 3, 3], cell: 0.2 });
    expect(keepBodies(two).index!.count).toBeLessThan(two.index!.count);
  });
});
