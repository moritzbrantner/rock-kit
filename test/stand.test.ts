import { expect, test } from "bun:test";
import { hanging, toppling } from "../src/stand.ts";

const box = (x: number, y: number, z: number, from: number[], to: number[]) => Math.max(from[0] - x, x - to[0], from[1] - y, y - to[1], from[2] - z, z - to[2]);

test("an arch keeps its roof, and a slab that hangs from it falls", () => {
  const gate = (x: number, y: number, z: number) => Math.min(box(x, y, z, [-5, -1, -1], [-3, 6, 1]), box(x, y, z, [3, -1, -1], [5, 6, 1]), box(x, y, z, [-5, 4, -1], [5, 6, 1]), box(x, y, z, [0, 1.5, -0.6], [1.2, 4.1, 0.6]));
  const falls = hanging(gate, { min: [-6, -1, -2], max: [6, 7, 2], cell: 0.25 }, () => 0);
  // Pillar and roof stay.
  expect(falls(-4, 2, 0)).toBeLessThan(0);
  expect(falls(0.5, 5, 0)).toBeLessThan(0);
  // Where the reach is short, a ledge breaks off beyond it.
  const ledge = hanging((x, y, z) => Math.min(box(x, y, z, [-5, -1, -1], [-3, 6, 1]), box(x, y, z, [-5, 2, -1], [2, 3, 1])), { min: [-6, -1, -2], max: [6, 7, 2], cell: 0.25 }, () => 0, () => 1);
  expect(ledge(-2.6, 2.5, 0)).toBeLessThan(0);
  expect(ledge(0, 2.5, 0)).toBeGreaterThan(0);
  // The slab goes, with its own skin.
  for (const y of [1.6, 2, 3]) expect(falls(0.6, y, 0)).toBeGreaterThan(0);
  expect(falls(1.2, 2, 0)).toBeGreaterThan(0);
});

test("a stone that leans out too far or stands on a neck tips over", () => {
  const region = { min: [-4, -1, -4] as [number, number, number], max: [4, 5, 4] as [number, number, number], cell: 0.2 }, ground = (_: number, y: number) => y;
  const tower = (shift: number, foot: number) => toppling((x, y, z) => Math.min(box(x, y, z, [-foot, -1, -foot], [foot, 1.1, foot]), box(x, y, z, [shift - 1.5, 1, -1.5], [shift + 1.5, 3, 1.5])), region, ground).field;
  expect(tower(0, 1)(0, 2, 0)).toBeLessThan(0);
  expect(tower(0.4, 1)(0, 2, 0)).toBeLessThan(0);
  expect(tower(1.3, 1)(1.3, 2, 0)).toBeGreaterThan(0);
  expect(tower(0, 0.3)(0, 2, 0)).toBeGreaterThan(0);
  // What is left of it stays.
  expect(tower(1.3, 1)(0, 0.5, 0)).toBeLessThan(0);
});
