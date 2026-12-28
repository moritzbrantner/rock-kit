import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { MeshBVH } from "three-mesh-bvh";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { Cave, caveKinds, caveModule, stalactiteRadius, windingCave } from "../src/cave.ts";
import { style, styles } from "../src/styles.ts";

const caves = [[3, "limestone", 1.6], [8, "sandstone", 2.4]].map(([seed, id, width]) => new Cave(style(id as string), windingCave(seed as number, { width: width as number, rooms: 2, cell: 0.26, dripstone: 1.2 })));

describe("caves", () => {
  for (const cave of caves) {
    const { rock, floor } = cave.walls(), drip = cave.dripstone()!, bare = (g: THREE.BufferGeometry) => { const c = new THREE.BufferGeometry(); c.setAttribute("position", g.attributes.position); c.setIndex(g.index); return c; };
    const bvh = new MeshBVH(mergeGeometries([bare(rock), bare(floor), bare(drip)])), ray = new THREE.Ray(), up = new THREE.Vector3(0, 1, 0);
    test(`${cave.style.id}: a walker of the promised width and height gets all the way through the finished mesh`, () => {
      // The walker is a row of upright bodies along the route, tested against triangles, not against the field.
      for (const { at: [x, , z] } of cave.route) for (let k = 0; k < 9; k++) {
        const a = (k * Math.PI) / 4, r = k === 8 ? 0 : cave.width / 2 - 0.08, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r, y = cave.floor(px, pz);
        ray.origin.set(px, y + 0.35, pz);
        ray.direction.copy(up);
        const roof = bvh.raycastFirst(ray, THREE.DoubleSide), ground = bvh.raycastFirst(new THREE.Ray(ray.origin.clone().setY(y + 1), new THREE.Vector3(0, -1, 0)), THREE.DoubleSide);
        expect((roof?.distance ?? 99) + 0.35).toBeGreaterThan(cave.headroom - 0.1);
        expect(Math.abs(ground!.distance - 1)).toBeLessThan(0.2);
        if (k < 8) {
          ray.origin.set(x, y + 1.1, z);
          ray.direction.set(Math.cos(a), 0, Math.sin(a));
          expect(bvh.raycastFirst(ray, THREE.DoubleSide)?.distance ?? 99).toBeGreaterThan(cave.width / 2 - 0.1);
        }
      }
    });
    test(`${cave.style.id}: the route is never too steep to walk`, () => {
      for (let i = 1; i < cave.route.length; i++) {
        const a = cave.route[i - 1].at, b = cave.route[i].at, long = Math.hypot(a[0] - b[0], a[2] - b[2]);
        if (long > 0.05) expect((Math.atan(Math.abs(cave.floor(a[0], a[2]) - cave.floor(b[0], b[2])) / long) * 180) / Math.PI).toBeLessThan(38);
      }
    });
    test(`${cave.style.id}: a game gets the same answers from the queries as from the mesh`, () => {
      for (const { at: [x, , z] } of cave.route.filter((_, i) => i % 5 === 0)) {
        expect(cave.stands(x, z)).toBe(true);
        ray.origin.set(x, cave.floor(x, z) + 1, z);
        ray.direction.copy(up);
        const hit = bvh.raycastFirst(ray, THREE.DoubleSide)!;
        const tip = cave.drips.filter((d) => Math.hypot(d.x - x, d.z - z) < d.radius * 2.2).length;
        if (!tip) expect(Math.abs(ray.origin.y + hit.distance - cave.ceiling(x, z)!)).toBeLessThan(0.3);
      }
      const { min } = cave.bounds();
      expect(cave.stands(min[0] + 0.3, min[2] + 0.3)).toBe(false);
    });
    test(`${cave.style.id}: every stalactite hangs from rock, and every stalagmite stands on the floor below its drip`, () => {
      expect(cave.drips.length).toBeGreaterThan(20);
      for (const d of cave.drips) {
        expect(cave.distance(d.x, d.ceiling + 0.06, d.z)).toBeLessThan(0.02);
        expect(cave.distance(d.x, d.ceiling - 0.05, d.z)).toBeGreaterThan(0);
        expect(d.floor).toBeCloseTo(cave.floor(d.x, d.z), 6);
        expect(d.down + d.up).toBeLessThanOrEqual(d.ceiling - d.floor + 1e-6);
        if (d.up || d.joined) expect(cave.offRoute(d.x, d.z) - cave.width / 2).toBeGreaterThan(d.radius);
        else expect(d.ceiling - d.down - d.floor).toBeGreaterThan(d.down > 0.1 && cave.offRoute(d.x, d.z) < cave.width / 2 ? cave.headroom : 0);
      }
    });
  }
  test("in a module, nothing hangs in a door or beyond it", () => {
    for (const kind of caveKinds) {
      const cave = new Cave(styles[0], caveModule(kind)), places = [...cave.drips.map((d) => [d.x, d.z]), ...cave.flows.flatMap((f) => f.rows.map((r) => [r.at[0], r.at[2]]))];
      for (const { at, out } of cave.spec.openings!) for (const [x, z] of places) expect((x - at[0]) * out[0] + (z - at[2]) * out[1]).toBeLessThan(-0.4);
    }
  });
  test("stalactites have the shape that all of them grow towards", () => {
    for (const a of [0.002, 0.01]) for (const h of [0.2, 0.8, 1.5]) {
      const r = stalactiteRadius(h, a) / a;
      expect(a * (0.75 * r ** (4 / 3) - r ** (2 / 3) - Math.log(r) / 3 + 0.25)).toBeCloseTo(h, 5);
    }
  });
});
