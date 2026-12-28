import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { quarry } from "../src/heap.ts";
import { hash } from "../src/noise.ts";
import { Column } from "../src/strata.ts";
import { style } from "../src/styles.ts";
import { Field, SINK, sizeOf, slump, support, talus, type TalusOptions } from "../src/talus.ts";

const s = style("limestone"), stones = quarry(s, new Column(s.beds, 1), { count: 5 }), floor = (_: number, z: number) => -0.04 * z;
const run = (change: Partial<TalusOptions> = {}) => talus({ seed: 3, floor, area: { x: [-10, 10], z: [-2, 18] }, foot: { from: [-9, 0], to: [9, 0], away: [0, 1] }, wall: (_, z) => z < 0, debris: 6, repose: 35, shapes: stones.shapes, blocks: 320, sizes: [0.25, 2.2], ...change });
const pile = run();

describe("fine debris", () => {
  test("comes to rest at its angle of repose and no steeper, and none of it is lost", () => {
    const base = new Field(-10, -10, 10, 10, 0.25, () => 0), heap = new Field(-10, -10, 10, 10, 0.25, () => 0);
    heap.data[40 + 40 * heap.nx] = 400;
    slump(heap, base, 33, 4000);
    let steepest = 0, sum = 0;
    for (let k = 1; k < heap.nz; k++) for (let i = 1; i < heap.nx; i++) {
      const at = i + k * heap.nx, h = heap.data[at];
      sum += h;
      steepest = Math.max(steepest, Math.abs(h - heap.data[at - 1]) / 0.25, Math.abs(h - heap.data[at - heap.nx]) / 0.25);
    }
    expect((Math.atan(steepest) * 180) / Math.PI).toBeWithin(30, 35);
    expect(sum).toBeCloseTo(400, 0);
  });
});

describe("blocks", () => {
  test("most of them find a place", () => {
    expect(pile.blocks.length).toBeGreaterThan(320 * 0.8);
    expect(pile.blocks.length + pile.lost).toBe(320);
  });
  test("each one is carried on at least two sides of its middle", () => {
    for (const b of pile.blocks) {
      expect(b.contacts.length).toBeGreaterThanOrEqual(3);
      expect(support(b.contacts, b.position[0], b.position[2])).toBeUndefined();
    }
  });
  test("support says which way a block falls", () => {
    expect(support([[1, 0, 0], [1, 0, 1], [1, 0, -1]], 0, 0)![0]).toBeCloseTo(-1, 6);
    expect(support([[1, 0, 0], [-1, 0, 1], [-1, 0, -1]], 0, 0)).toBeUndefined();
  });
  test("none floats, and none sinks deeper than it may into the ground", () => {
    const p = new THREE.Vector3(), q = new THREE.Quaternion();
    for (const b of pile.blocks) {
      const { points } = stones.shapes[b.shape];
      let gap = Infinity, ground = Infinity;
      for (let i = 0; i < points.length; i += 3) {
        p.set(points[i], points[i + 1], points[i + 2]).multiplyScalar(b.size).applyQuaternion(q.fromArray(b.turn));
        ground = Math.min(ground, b.position[1] + p.y - pile.ground.at(b.position[0] + p.x, b.position[2] + p.z));
      }
      for (const [, y] of b.contacts) gap = Math.min(gap, Math.abs(y - b.position[1]) / b.size);
      expect(ground).toBeGreaterThan(-b.size * SINK - 1e-3);
      expect(gap).toBeLessThan(1);
    }
  });
  test("two large blocks do not stand in each other", () => {
    const large = pile.blocks.filter((b) => b.size > 0.9), p = new THREE.Vector3(), q = new THREE.Quaternion();
    // Every point of one, seen from the other, has to lie outside the ball that fits in it.
    for (const a of large) for (const b of large) if (a !== b) {
      const { points } = stones.shapes[b.shape], inner = stones.shapes[a.shape].thin * a.size * 0.62;
      for (let i = 0; i < points.length; i += 3) {
        p.set(points[i], points[i + 1], points[i + 2]).multiplyScalar(b.size).applyQuaternion(q.fromArray(b.turn)).add(new THREE.Vector3(...b.position));
        expect(p.distanceTo(new THREE.Vector3(...a.position))).toBeGreaterThan(inner);
      }
    }
  });
  test("large blocks roll farther than small ones", () => {
    const sorted = [...pile.blocks].sort((a, b) => b.size - a.size), n = Math.floor(sorted.length / 5), mean = (l: typeof sorted) => l.reduce((m, b) => m + b.run, 0) / l.length;
    expect(mean(sorted.slice(0, n))).toBeGreaterThan(mean(sorted.slice(-n)) * 1.25);
  });
  test("sizes follow the power law that was asked for", () => {
    for (const power of [1.2, 2.3, 3]) {
      const sizes = Array.from({ length: 6000 }, (_, i) => sizeOf(hash(i, 5), [0.1, 40], power));
      const over = (d: number) => sizes.filter((x) => x > d).length;
      expect(Math.log(over(0.2) / over(0.4)) / Math.log(2)).toBeCloseTo(power, 0);
      expect(Math.min(...sizes)).toBeGreaterThanOrEqual(0.1);
    }
  });
  test("the same seed gives the same fall, another seed gives another", () => {
    expect(run().blocks).toEqual(pile.blocks);
    expect(run({ seed: 4 }).blocks).not.toEqual(pile.blocks);
  });
  test("nothing lies in the cliff", () => {
    for (const b of pile.blocks) expect(b.position[2]).toBeGreaterThan(-0.1);
  });
});
