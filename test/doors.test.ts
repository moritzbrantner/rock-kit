import { describe, expect, test } from "bun:test";
import { Cave, caveKinds, caveModule } from "../src/cave.ts";
import { style } from "../src/styles.ts";

type Rim = [number, number, number, number][];
const gap = (a: Rim, b: Rim) => Math.max(...a.flatMap(([x, y, u, v]) => [[x, y], [u, v]]).map(([x, y]) => Math.min(...b.map(([p, q, r, s]) => {
  const dx = r - p, dy = s - q, t = Math.min(1, Math.max(0, ((x - p) * dx + (y - q) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - p - dx * t, y - q - dy * t);
}))));

for (const id of ["limestone", "sandstone"]) describe(`${id} cave modules`, () => {
  const made = caveKinds.map((kind) => { const cave = new Cave(style(id), caveModule(kind)); return { kind, cave, ...cave.walls() }; });
  test("every door has the same rim, also when it is turned round", () => {
    const rims: { name: string; rim: Rim }[] = [];
    for (const { kind, cave, rock, floor } of made) for (const { at, out } of cave.spec.openings!) {
      const rim: Rim = [];
      for (const g of [rock, floor]) {
        const p = g.attributes.position, index = g.index!, seen = (i: number) => { const x = p.getX(i) - at[0], z = p.getZ(i) - at[2]; return [x * out[0] + z * out[1], x * out[1] - z * out[0], p.getY(i) - at[1]]; };
        for (let i = 0; i < index.count; i += 3) for (let k = 0; k < 3; k++) {
          const a = seen(index.getX(i + k)), b = seen(index.getX(i + ((k + 1) % 3)));
          if (Math.abs(a[0]) < 1e-4 && Math.abs(b[0]) < 1e-4 && Math.abs(a[1]) < 2.2 && Math.abs(b[1]) < 2.2) rim.push([a[1], a[2], b[1], b[2]]);
        }
      }
      rims.push({ name: `${kind} ${out}`, rim });
    }
    const [first] = rims, turned = first.rim.map(([a, b, c, d]) => [-a, b, -c, d]) as Rim;
    expect(first.rim.length).toBeGreaterThan(20);
    for (const { name, rim } of rims) for (const other of [first.rim, turned]) expect([name, gap(rim, other) < 0.006, gap(other, rim) < 0.006]).toEqual([name, true, true]);
  });
  test("one can walk from every door to every other", () => {
    for (const { cave, kind } of made) for (const { at } of cave.route) expect([kind, at, cave.stands(at[0], at[2], 0.75, 2.1)]).toEqual([kind, at, true]);
  });
  test("a ramp ends one step higher", () => {
    const ramp = made.find((m) => m.kind === "ramp")!.cave;
    expect(ramp.floor(-6, 0)).toBeCloseTo(0, 3);
    expect(ramp.floor(6, 0)).toBeCloseTo(3, 3);
  });
});
