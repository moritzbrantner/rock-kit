import { describe, expect, test } from "bun:test";
import { hash } from "../src/noise.ts";
import { Bedding, Column, type Structure } from "../src/strata.ts";
import { style, styles } from "../src/styles.ts";

const column = new Column(style("sandstone").beds, 4);
const structure = (change: Partial<Structure> = {}): Structure => ({ dip: 0, toward: 0, folds: [], faults: [], ...change });
const spots = Array.from({ length: 60 }, (_, i) => [hash(i, 1) * 60 - 30, hash(i, 2) * 30, hash(i, 3) * 60 - 30] as const);

describe("beds", () => {
  test("a pile has no gaps, and no bed follows one of its own kind", () => {
    for (const s of styles) {
      const { beds } = new Column(s.beds, 9);
      for (let i = 1; i < beds.length; i++) {
        expect(beds[i].bottom).toBeCloseTo(beds[i - 1].top, 6);
        expect(beds[i].kind).not.toBe(beds[i - 1].kind);
      }
    }
  });
  test("looking up a height gives the bed around it, also in a pile that repeats", () => {
    const repeating = new Column(style("limestone").beds, 2, { period: 6 });
    for (const [x] of spots) {
      const bed = column.at(x);
      expect(x).toBeGreaterThanOrEqual(bed.bottom);
      expect(x).toBeLessThan(bed.top);
      expect(repeating.at(x)).toBe(repeating.at(x + 18));
    }
    expect(repeating.beds.at(-1)!.top).toBeCloseTo(6, 6);
  });
});

describe("what happened to the ground", () => {
  test("tilted beds slope down by their dip, towards their direction, and not along the strike", () => {
    const b = new Bedding(structure({ dip: 25, toward: 40 }), column), t = (40 * Math.PI) / 180, k = Math.tan((25 * Math.PI) / 180);
    for (const [x, y, z] of spots) {
      const here = b.place(x, y, z).s, d = 7;
      // Go down the dip by its slope and stay on the same bedding plane.
      expect(b.place(x + Math.cos(t) * d, y - k * d, z + Math.sin(t) * d).s).toBeCloseTo(here, 6);
      expect(b.place(x - Math.sin(t) * d, y, z + Math.cos(t) * d).s).toBeCloseTo(here, 6);
    }
  });
  test("a fold lifts a bed by its amplitude at the crest and drops it in the trough", () => {
    const b = new Bedding(structure({ folds: [{ wavelength: 20, amplitude: 3, azimuth: 0 }] }), column);
    // On the crest, the bed that was at 10 m is found 3 m higher.
    expect(b.place(5, 13, 0).s).toBeCloseTo(10, 6);
    expect(b.place(15, 7, 0).s).toBeCloseTo(10, 6);
  });
  test("a fault moves one side only, down its own slope, by the throw", () => {
    const fault = { at: [0, 0, 0] as [number, number, number], toward: 0, dip: 60, throw: 4 }, plain = new Bedding(structure(), column), b = new Bedding(structure({ faults: [fault] }), column);
    const drop = 4 * Math.sin(Math.PI / 3);
    expect(b.place(-9, 5, 0).s).toBeCloseTo(plain.place(-9, 5, 0).s, 6);
    // The hanging wall went down, so at one height it shows beds from higher up.
    expect(b.place(9, 5, 0).s).toBeCloseTo(5 + drop, 6);
    const up = new Bedding(structure({ faults: [{ ...fault, throw: -4 }] }), column);
    expect(up.place(9, 5, 0).s).toBeCloseTo(5 - drop, 6);
  });
  test("a fault cuts beds that were folded and tilted before it", () => {
    const old = { dip: 20, toward: 70, folds: [{ wavelength: 25, amplitude: 2, azimuth: 10 }] }, fault = { at: [2, 3, 1] as [number, number, number], toward: 120, dip: 70, throw: 3 };
    const before = new Bedding(structure(old), column), after = new Bedding(structure({ ...old, faults: [fault] }), column);
    const a = (120 * Math.PI) / 180, d = (70 * Math.PI) / 180, slip = [Math.cos(a) * Math.cos(d) * 3, -Math.sin(d) * 3, Math.sin(a) * Math.cos(d) * 3], n = [Math.cos(a) * Math.sin(d), Math.cos(d), Math.sin(a) * Math.sin(d)];
    for (const [x, y, z] of spots) {
      const hanging = (x - 2) * n[0] + (y - 3) * n[1] + (z - 1) * n[2] > 0;
      expect(after.place(x, y, z).s).toBeCloseTo(hanging ? before.place(x - slip[0], y - slip[1], z - slip[2]).s : before.place(x, y, z).s, 6);
    }
  });
  test("the normal stands across the beds", () => {
    const b = new Bedding(structure({ dip: 35, toward: 10, folds: [{ wavelength: 30, amplitude: 1.5, azimuth: 60 }] }), column);
    for (const [x, y, z] of spots.slice(0, 20)) {
      const n = b.normal(x, y, z), s = b.place(x, y, z).s, e = 0.05;
      expect(b.place(x + n[0] * e, y + n[1] * e, z + n[2] * e).s - s).toBeGreaterThan(e * 0.9);
    }
  });
});
