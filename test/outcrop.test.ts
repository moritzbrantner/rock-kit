import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { contour, rim } from "../src/mesh.ts";
import { fbm, hash } from "../src/noise.ts";
import { type Host, meshHost, outcrop, sites, terrainHost } from "../src/outcrop.ts";
import { Bedding, Column } from "../src/strata.ts";
import { styles } from "../src/styles.ts";

const hill = (x: number, z: number) => 3 * Math.sin(x * 0.2) + 0.35 * z + fbm(x * 0.2, 0, z * 0.2, 1, 3);
const ball = contour({ distance: (x, y, z) => Math.hypot(x, y, z) - 7 - fbm(x * 0.2, y * 0.2, z * 0.2, 2, 2) * 1.5 }, { min: [-9, -9, -9], max: [9, 9, 9], cell: 0.5 });
ball.computeVertexNormals();
const grounds: [string, Host, [number, number, number]][] = [["a hillside", terrainHost(hill), [2, hill(2, 1), 1]], ["the underside of a ball", meshHost(ball), [1, -7, 1]], ["the side of a ball", meshHost(ball), [6.8, 0, -1.5]]];

describe("outcrops", () => {
  for (const [name, host, at] of grounds) for (const s of styles) test(`${s.id} on ${name} is rooted in the ground, with no edge to see`, () => {
    const bedding = new Bedding({ ...s.structure, dip: 25, toward: 40 }, new Column(s.beds, 2, { least: 0.3 })), made = outcrop(s, bedding, host, { seed: 3, cell: 0.28, at, size: [6, 4], height: 2.4 });
    const p = made.geometry.attributes.position, open = rim(made.geometry);
    let highest = 0, shown = 0;
    for (let i = 0; i < p.count; i++) {
      const h = host.above(p.getX(i), p.getY(i), p.getZ(i));
      highest = Math.max(highest, h);
      if (h > 0) shown++;
      // The mesh ends only where the ground covers it.
      if (open.has(i)) expect(h).toBeLessThan(-0.25);
    }
    expect(highest).toBeWithin(1, 4.2);
    expect(shown).toBeGreaterThan(p.count * 0.3);
  });
  test("ledges lie along the beds, not along the slope", () => {
    const s = styles[1], bedding = new Bedding({ ...s.structure, dip: 30, toward: 90 }, new Column(s.beds, 2, { least: 0.3 })), made = outcrop(s, bedding, terrainHost((x) => x * 0.3), { seed: 5, cell: 0.2, at: [0, 0, 0], size: [8, 5], height: 3 }), g = made.geometry, i = g.index!.array, p = g.attributes.position;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), up = new THREE.Vector3(...bedding.normal(0, 0, 0)), slope = new THREE.Vector3(-0.3, 1, 0).normalize();
    let along = 0, down = 0;
    for (let k = 0; k < i.length; k += 3) {
      a.fromBufferAttribute(p, i[k]);
      b.fromBufferAttribute(p, i[k + 1]).sub(a).cross(c.fromBufferAttribute(p, i[k + 2]).sub(a));
      const area = b.length();
      b.normalize();
      if (b.dot(up) > 0.97) along += area;
      if (b.dot(slope) > 0.97) down += area;
    }
    expect(along).toBeGreaterThan(down * 2);
  });
  test("the ground banks up at the foot and nowhere else", () => {
    const s = styles[0], made = outcrop(s, new Bedding(s.structure, new Column(s.beds, 1)), terrainHost(() => 0), { at: [0, 0, 0], size: [6, 4], height: 2 });
    expect(made.bank(0, 0, 0)).toBeGreaterThan(0.1);
    expect(made.bank(9, 0, 9)).toBe(0);
  });
  test("places keep their distance", () => {
    const points = Array.from({ length: 300 }, (_, i): [number, number, number] => { const x = hash(i, 1) * 30, z = hash(i, 2) * 30; return [x, hill(x, z), z]; }), chosen = sites(terrainHost(hill), points, { count: 8, apart: 6 });
    expect(chosen.length).toBeGreaterThan(4);
    for (const a of chosen) for (const b of chosen) if (a !== b) expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).toBeGreaterThan(6);
  });
});
