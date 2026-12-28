import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { Cave, caveModule } from "../src/cave.ts";
import { cliffModule, DOOR_DEPTH, MODULE, type ModuleKind, moduleKinds } from "../src/modules.ts";
import { style, styles } from "../src/styles.ts";

/** Pieces of the outline that a module has in the plane x = 0 (or y = 0), seen from there. */
type Rim = [number, number, number, number][];
function outline(g: THREE.BufferGeometry, m: THREE.Matrix4, axis: "x" | "y" = "x"): Rim {
  const p = g.attributes.position, index = g.index!, v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], out: Rim = [], other = axis === "x" ? "y" : "x";
  for (let i = 0; i < index.count; i += 3) {
    v.forEach((c, k) => c.fromBufferAttribute(p, index.getX(i + k)).applyMatrix4(m));
    for (let k = 0; k < 3; k++) {
      const a = v[k], b = v[(k + 1) % 3];
      if (Math.abs(a[axis]) < 1e-4 && Math.abs(b[axis]) < 1e-4 && Math.max(a.z, b.z) > -3) out.push([a[other], a.z, b[other], b.z]);
    }
  }
  return out;
}
/** The farthest that any end of the first outline lies from the second. */
const gap = (a: Rim, b: Rim) => Math.max(...a.flatMap(([x, y, u, v]) => [[x, y], [u, v]]).filter((p) => p[1] > -3).map(([x, y]) => Math.min(...b.map(([p, q, r, s]) => {
  const dx = r - p, dy = s - q, t = Math.min(1, Math.max(0, ((x - p) * dx + (y - q) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - p - dx * t, y - q - dy * t);
}))));
const CLOSE = 0.006, still = new THREE.Matrix4();

describe("cliff modules", () => {
  test("a cave begins where the wall with a door ends", () => {
    for (const id of ["limestone", "sandstone"]) {
      const door = cliffModule(style(id), "door", { cell: 0.15 }).geometry, cave = new Cave(style(id), caveModule("straight")), { rock } = cave.walls();
      // Both seen from the middle of the door, looking in.
      const a = outline(door, new THREE.Matrix4().makeRotationY(Math.PI / 2).multiply(new THREE.Matrix4().makeTranslation(-MODULE / 2, 0, DOOR_DEPTH))).filter((e) => Math.abs(e[1]) < 1.9), b = outline(rock, new THREE.Matrix4().makeTranslation(3, 0, 0)).filter((e) => e[0] > 0.05 && e[2] > 0.05);
      expect(a.length).toBeGreaterThan(15);
      expect(gap(b, a)).toBeLessThan(0.012);
    }
  });
  for (const style of styles) {
    const made = new Map(moduleKinds.map((k) => [k, cliffModule(style, k, { cell: 0.25 })])), get = (k: ModuleKind) => made.get(k)!;
    const end = (k: ModuleKind) => {
      const { next, geometry } = get(k);
      return outline(geometry, new THREE.Matrix4().compose(new THREE.Vector3(...next.position), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (next.yaw * Math.PI) / 180), new THREE.Vector3(1, 1, 1)).invert());
    };
    test(`${style.id}: any module ends where any other begins, to 6 mm`, () => {
      for (const row of [["wall", "wall-b", "outer", "inner", "door"], ["top", "outer-top", "inner-top"]] as ModuleKind[][]) {
        const first = outline(get(row[0]).geometry, still);
        expect(first.length).toBeGreaterThan(15);
        for (const k of row) for (const rim of [outline(get(k).geometry, still), end(k)]) {
          expect(gap(rim, first)).toBeLessThan(CLOSE);
          expect(gap(first, rim)).toBeLessThan(CLOSE);
        }
      }
    });
    test(`${style.id}: a module stands on another without a gap`, () => {
      const crown = outline(get("wall").geometry, new THREE.Matrix4().makeTranslation(0, -MODULE, 0), "y");
      expect(crown.length).toBeGreaterThan(15);
      for (const k of ["wall", "wall-b", "top"] as const) expect(gap(outline(get(k).geometry, still, "y"), crown)).toBeLessThan(CLOSE);
    });
    test(`${style.id}: the middles differ`, () => {
      const mean = (k: ModuleKind) => { const p = get(k).geometry.attributes.position; let s = 0; for (let i = 0; i < p.count; i++) s += p.getZ(i); return s / p.count; };
      expect(Math.abs(mean("wall") - mean("wall-b"))).toBeGreaterThan(1e-3);
    });
  }
});
