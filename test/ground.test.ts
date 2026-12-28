import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { bake, readPictures, simplify, unwrap } from "../src/bake.ts";
import { arch, scree, stack } from "../src/forms.ts";
import { usualWeather } from "../src/material.ts";
import { rim } from "../src/mesh.ts";
import { litter, outcrop, terrainHost } from "../src/outcrop.ts";
import { stone } from "../src/stone.ts";
import { Bedding, Column } from "../src/strata.ts";
import { styles } from "../src/styles.ts";
import { surface } from "../src/surface.ts";
import { shapeOf } from "../src/talus.ts";
import { Surroundings, weather } from "../src/weather.ts";
import sharp from "sharp";

/** Lowest and highest point of every separate body. */
function bodies(g: THREE.BufferGeometry): { low: number; high: number }[] {
  const p = g.attributes.position, index = g.index!.array, parent = Array.from({ length: p.count }, (_, i) => i), root = (i: number): number => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  for (let i = 0; i < index.length; i += 3) { parent[root(index[i + 1])] = root(index[i]); parent[root(index[i + 2])] = root(index[i]); }
  const all = new Map<number, { low: number; high: number }>();
  for (const i of new Set(index)) { const b = all.get(root(i)) ?? { low: Infinity, high: -Infinity }, y = p.getY(i); b.low = Math.min(b.low, y); b.high = Math.max(b.high, y); all.set(root(i), b); }
  return [...all.values()];
}
const slope = (x: number, z: number) => 0.2 * x - 0.1 * z, host = terrainHost(slope), flat = terrainHost(() => 0);

describe("nothing floats", () => {
  for (const s of styles) test(s.id, () => {
    for (const seed of [1, 2]) {
      const bedding = new Bedding(s.structure, new Column(s.beds, seed, { least: 0.3, scale: 0.7 })), made = outcrop(s, bedding, flat, { seed, cell: 0.24, at: [0, 0, 0], size: [7, 5], height: 3 });
      for (const b of bodies(made.geometry)) expect(b.low).toBeLessThan(-0.05);
      expect(bodies(stone(s, { seed, size: 1.4, detail: 12, column: bedding.column }).geometry)).toHaveLength(1);
    }
    for (const form of [stack(s, { cell: 0.26 }), arch(s, { cell: 0.26 })]) {
      for (const b of bodies(form.geometry)) expect(b.low).toBeLessThan(0);
      // Open only where it was cut, deep in the ground.
      for (const i of rim(form.geometry)) expect(form.geometry.attributes.position.getY(i)).toBeLessThan(-0.4);
    }
  });
  test("loose stones on a slope touch the ground and do not sink away", () => {
    const [s] = styles, bedding = new Bedding(s.structure, new Column(s.beds, 1, { least: 0.3 })), made = outcrop(s, bedding, host, { cell: 0.24, at: [0, 0, 0], size: [6, 4], height: 2 }), shapes = [1, 2, 3].map((seed) => shapeOf(stone(s, { seed, column: bedding.column, detail: 9 }).geometry)), stones = litter(made, host, [0, 0, 0], shapes, { count: 25 });
    expect(stones.length).toBeGreaterThan(15);
    const v = new THREE.Vector3(), q = new THREE.Quaternion();
    for (const b of stones) {
      const { points } = shapes[b.shape];
      let low = Infinity, high = -Infinity;
      for (let i = 0; i < points.length; i += 3) {
        v.fromArray(points, i).multiplyScalar(b.size).applyQuaternion(q.fromArray(b.turn)).add(new THREE.Vector3().fromArray(b.position));
        const h = host.above(v.x, v.y, v.z) - made.bank(v.x, v.y, v.z);
        low = Math.min(low, h);
        high = Math.max(high, h);
      }
      expect(low).toBeLessThan(0);
      expect(high).toBeGreaterThan(b.size * 0.2);
    }
  });
  test("every stone of a scree patch is one of the listed ones", () => {
    const made = scree(styles[0], { count: 30, detail: 7 }), part = made.geometry.attributes.part;
    expect(new Set(part.array).size).toBe(made.stones.length);
    expect(made.stones.length).toBeGreaterThan(15);
  });
});

test("a baked rock needs no shader: it has coordinates, tangents and three pictures", async () => {
  const s = styles[1], plain = async (r: number, g: number, b: number) => new Uint8Array(await sharp({ create: { width: 16, height: 16, channels: 3, background: { r, g, b } } }).png().toBuffer());
  const pictures = await readPictures([s.look.face, s.look.plane, "moss", "lichen"], async (name) => ({ span: 2, color: await plain(name === "moss" ? 60 : 180, 110, 70), normal: await plain(128, 128, 255) }));
  const column = new Column(s.beds, 2, { least: 0.1, scale: 0.4 }), bedding = new Bedding(s.structure, column), fine = stone(s, { seed: 2, size: 1.5, detail: 14, origin: { bedding, at: [0, 0, 0] } }).geometry, mesh = new THREE.Mesh(fine);
  weather(mesh, new Surroundings([mesh], 0.2));
  const low = await unwrap(await simplify(fine, 300), 128), look = surface(s, bedding, pictures, usualWeather(s), 0.02), { material, filled } = await bake(low, fine, (p, q, n, a, b, c, d) => look(p, q, n, a, b, c, d), { size: 128, name: "test" });
  expect(low.index!.count / 3).toBeLessThanOrEqual(300);
  for (const v of low.attributes.uv.array) expect(v >= 0 && v <= 1).toBe(true);
  expect(low.attributes.tangent.itemSize).toBe(4);
  expect(filled).toBeGreaterThan(0.35);
  for (const map of [material.map, material.normalMap, material.roughnessMap]) {
    const { width, channels } = await sharp(map!.userData.image.bytes).metadata();
    expect([width! >= 64, channels]).toEqual([true, 3]);
  }
  // Red rock stays red.
  const { channels: [r, , b] } = await sharp(material.map!.userData.image.bytes).stats();
  expect(r.mean).toBeGreaterThan(b.mean * 1.2);
});
