// Draws the blocks that `talus` laid down: a few stones, many times, each with the bed it broke from.
import * as THREE from "three";
import { hash } from "./noise.ts";
import { stone } from "./stone.ts";
import type { Column } from "./strata.ts";
import type { Style } from "./styles.ts";
import { type Block, type Height, type Shape, shapeOf } from "./talus.ts";

export type Quarry = { near: THREE.BufferGeometry[]; far: THREE.BufferGeometry[]; shapes: Shape[] };
/** Stones of one style, one metre across, in a finer and a coarser form. */
export function quarry(style: Style, column: Column, options: { count?: number; seed?: number; worn?: number; detail?: number } = {}): Quarry {
  const { count = 9, seed = 1, worn = 0, detail = 17 } = options, near: THREE.BufferGeometry[] = [], far: THREE.BufferGeometry[] = [];
  for (let i = 0; i < count; i++) {
    near.push(stone(style, { seed: seed * 100 + i, column, worn, detail }).geometry);
    far.push(stone(style, { seed: seed * 100 + i, column, worn, detail: Math.max(6, Math.round(detail * 0.45)) }).geometry);
  }
  return { near, far, shapes: far.map((g) => shapeOf(g)) };
}

const G = 9.81;
export type Heap = { object: THREE.Group; /** Pose every block for a moment. */ at(time: number): void; /** seconds until all lie still */ seconds: number };

/** `material` must be made with `loose`. With `drop`, the blocks fall one after the other within so many seconds. */
export function heap(blocks: Block[], stones: Quarry, material: THREE.Material, options: { drop?: number; ground?: Height; large?: number } = {}): Heap {
  const { drop = 0, ground, large = 0.95 } = options, object = new THREE.Group(), sets: { mesh: THREE.InstancedMesh; list: Block[] }[] = [];
  object.name = "heap";
  for (const [sizes, geometries] of [[(b: Block) => b.size >= large, stones.near], [(b: Block) => b.size < large, stones.far]] as const) geometries.forEach((geometry, shape) => {
    const list = blocks.filter((b) => b.shape === shape && sizes(b));
    if (!list.length) return;
    const own = geometry.clone(), origin = new Float32Array(list.length * 3);
    list.forEach((b, i) => origin.set(b.from ?? [0, 0, 0], i * 3));
    own.setAttribute("origin", new THREE.InstancedBufferAttribute(origin, 3));
    const mesh = new THREE.InstancedMesh(own, material, list.length);
    mesh.name = `stones-${shape}`;
    mesh.frustumCulled = false;
    sets.push({ mesh, list });
    object.add(mesh);
  });
  const order = new Map(blocks.map((b, i) => [b, i])), m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), spin = new THREE.Quaternion(), s = new THREE.Vector3(), axis = new THREE.Vector3();
  const start = (i: number) => (i / Math.max(1, blocks.length)) * drop;
  const flight = (b: Block) => {
    const from = b.from ?? b.position, height = Math.max(0.2, from[1] - b.position[1]);
    return { from, fall: Math.sqrt((2 * height) / G), roll: 0.5 + b.run * 0.16 };
  };
  const at = (time: number) => {
    for (const { mesh, list } of sets) {
      list.forEach((b, i) => {
        p.fromArray(b.position);
        q.fromArray(b.turn);
        s.setScalar(b.size);
        const n = order.get(b)!, t = drop ? time - start(n) : Infinity;
        if (t < 0) s.setScalar(0);
        else if (t < Infinity) {
          const { from, fall, roll } = flight(b), long = fall + roll;
          if (t < long) {
            // It drops, lands near the foot, and hops down the slope, lower every time.
            const go = t < fall ? 0.3 * (t / fall) : 0.3 + 0.7 * (1 - (1 - (t - fall) / roll) ** 2), x = from[0] + (b.position[0] - from[0]) * go, z = from[2] + (b.position[2] - from[2]) * go;
            const floor = Math.max(b.position[1] * go + (ground?.(x, z) ?? b.position[1]) * (1 - go), b.position[1] - (ground?.(b.position[0], b.position[2]) ?? 0) + (ground?.(x, z) ?? 0));
            const k = Math.max(0, (t - fall) / roll), hop = t < fall ? 0 : Math.abs(Math.sin(k * Math.PI * 3)) * (1 - k) ** 2 * b.size * 1.6;
            p.set(x, t < fall ? Math.max(floor, from[1] - (G * t * t) / 2) : floor + hop, z);
            axis.set(b.position[2] - from[2] + 0.01, 0, from[0] - b.position[0]).normalize();
            q.premultiply(spin.setFromAxisAngle(axis, -((1 - t / long) ** 2) * (4 + 5 * hash(n, 7))));
          }
        }
        mesh.setMatrixAt(i, m.compose(p, q, s));
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
  };
  at(Infinity);
  return { object, at, seconds: drop + 4 };
}
