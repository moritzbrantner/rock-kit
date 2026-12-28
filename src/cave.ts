// Caves in bedded rock. Water makes rooms and passages, sediment makes the floor, and a route through all of it stays
// clear by construction: whatever the rock does to the walls, nothing may enter it. Water that seeps through the
// joints in the ceiling leaves stalactites, and below each one, where the drops land, a stalagmite.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { Rock } from "./fabric.ts";
import { clip, contour, keepBodies, subset } from "./mesh.ts";
import { clamp, fbm, hash, mix, noise, step } from "./noise.ts";
import { Bedding, Column, flat, type Structure } from "./strata.ts";
import type { Style } from "./styles.ts";

type P3 = [number, number, number];
/** An oval room. `at` is the middle of its floor. */
export type Room = { at: P3; radius: [number, number]; height: number; /** a basin in its floor, filled to a hand below the brim */ pool?: { x: number; z: number; radius: number; depth: number } };
/** A passage along points on its floor. */
export type Way = { points: P3[]; /** half its width and its height, at the widest */ radius: number; height: number };
/** Where another module joins: a point on the floor and the way out, along an axis. */
export type Opening = { at: P3; out: [number, number] };
export type CaveSpec = {
  seed: number;
  rooms: Room[];
  ways: Way[];
  openings?: Opening[];
  /** Metres that stay clear all along each passage, and above its floor. */
  width?: number;
  headroom?: number;
  cell?: number;
  /** 0..1.5 */
  dripstone?: number;
  structure?: Partial<Structure>;
  /** Repeat the beds after these metres, so that modules on another level still match. */
  period?: number;
};
type Piece = { a: P3; b: P3; dx: number; dz: number; long: number; way: Way; i: number };
export type Drip = { x: number; z: number; ceiling: number; floor: number; /** length from above and from below */ down: number; up: number; radius: number; joined: boolean };
/** Water that runs down a wall and leaves a frozen fall. Rows of points from the top down to the floor. */
export type Flow = { rows: { at: P3; out: [number, number]; half: number; bulge: number }[]; seed: number };

const soft = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};
/** The passage where two modules join: 3 m wide, 3.1 m high. */
export const DOOR = { half: 1.5, height: 3.1 };
const doorway = (across: number, h: number) => {
  // An upright oval on a flat floor.
  const y = Math.max(0, h - 1.4) / (DOOR.height - 1.4), x = Math.abs(across) / DOOR.half;
  return (Math.hypot(x, y) - 1) * 1.45;
};

/** Metres of air at a door, `across` it and `y` over its floor. Negative in rock. Every module agrees on this. */
export const doorAir = (bedding: Bedding, across: number, y: number, floor = 0) => -doorway(across, y - floor) + 0.24 * (1 - bedding.column.at(y).hardness);

export class Cave {
  readonly width: number;
  readonly headroom: number;
  readonly cell: number;
  readonly rock: Rock;
  readonly bedding: Bedding;
  readonly drips: Drip[] = [];
  readonly flows: Flow[] = [];
  /** Points along each passage, close together. */
  readonly route: { at: P3; way: number }[] = [];
  private readonly steps: P3[] = [];
  private readonly nearby = new Map<number, { rooms: Room[]; pieces: Piece[] }>();
  private readonly plan = new Map<number, Float32Array>();

  constructor(readonly style: Style, readonly spec: CaveSpec) {
    this.width = spec.width ?? 1.6;
    this.headroom = spec.headroom ?? 2.2;
    this.cell = spec.cell ?? 0.18;
    this.bedding = new Bedding({ ...(spec.openings ? flat : style.structure), ...spec.structure }, new Column(style.beds, spec.seed, { least: this.cell * 1.3, scale: 0.55, ...(spec.period ? { period: spec.period } : { range: [-40, 40] as [number, number] }) }));
    const f = style.fabric;
    // Slow water smooths what frost would have split.
    this.rock = new Rock({ ...f, setback: f.setback * 0.55, fallen: [f.fallen[0] * 0.5, f.fallen[1] * 0.5], recess: f.recess * 0.45, round: Math.max(0.16, f.round), crack: [f.crack[0] * 0.5, f.crack[1]], master: undefined, flutes: undefined, rough: 0.12, whole: Math.min(0.3, f.whole) }, this.bedding, { seed: spec.seed, cell: this.cell });
    spec.ways.forEach((way, w) => {
      for (let i = 1; i < way.points.length; i++) {
        const a = way.points[i - 1], b = way.points[i], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[2] - a[2]) / 0.4));
        for (let k = i === 1 ? 0 : 1; k <= n; k++) this.route.push({ way: w, at: [0, 1, 2].map((c) => mix(a[c], b[c], k / n)) as P3 });
      }
    });
    for (const r of this.route) this.steps.push(r.at);
    for (const r of spec.rooms) this.steps.push(r.at, ...[0, 1, 2, 3, 4, 5, 6, 7].map((k): P3 => [r.at[0] + Math.cos((k * Math.PI) / 4) * r.radius[0] * 0.75, r.at[1] + 0.12, r.at[2] + Math.sin((k * Math.PI) / 4) * r.radius[1] * 0.75]));
    if (spec.dripstone ?? 0.6) {
      this.seep(spec.dripstone ?? 0.6);
      this.run(spec.dripstone ?? 0.6);
    }
  }

  /** The rooms and pieces of passage that matter around a place on the plan. */
  private near(x: number, z: number) {
    const i = Math.floor(x / 1.5), k = Math.floor(z / 1.5), key = i * 65536 + k;
    let found = this.nearby.get(key);
    if (!found) {
      const cx = (i + 0.5) * 1.5, cz = (k + 0.5) * 1.5, pieces: Piece[] = [], reach = 6.5;
      const rooms = this.spec.rooms.filter((r) => Math.hypot(r.at[0] - cx, r.at[2] - cz) < Math.max(...r.radius) + reach);
      for (const way of this.spec.ways) for (let n = 1; n < way.points.length; n++) {
        const a = way.points[n - 1], b = way.points[n], dx = b[0] - a[0], dz = b[2] - a[2], long = dx * dx + dz * dz || 1, t = clamp(((cx - a[0]) * dx + (cz - a[2]) * dz) / long);
        if (Math.hypot(cx - a[0] - dx * t, cz - a[2] - dz * t) < reach + way.radius) pieces.push({ a, b, dx, dz, long, way, i: n });
      }
      this.nearby.set(key, found = { rooms, pieces });
    }
    return found;
  }
  /** Something that depends on the plan alone, remembered on a grid of 12 cm and smoothed between. */
  private planned(slot: 0 | 1, x: number, z: number): number {
    const cell = 0.12, tile = 16, u = x / cell, v = z / cell, i = Math.floor(u), k = Math.floor(v), a = u - i, b = v - k;
    const get = (p: number, q: number) => {
      const ti = Math.floor(p / tile), tk = Math.floor(q / tile), key = (ti * 65536 + tk) * 2 + slot;
      let data = this.plan.get(key);
      if (!data) this.plan.set(key, data = new Float32Array(tile * tile).fill(NaN));
      const at = p - ti * tile + (q - tk * tile) * tile;
      if (data[at] !== data[at]) data[at] = slot ? this.offRouteExact(p * cell, q * cell) : this.floorExact(p * cell, q * cell);
      return data[at];
    };
    return mix(mix(get(i, k), get(i + 1, k), a), mix(get(i, k + 1), get(i + 1, k + 1), a), b);
  }
  /** Metres from the middle of the nearest passage, on the plan. */
  offRoute(x: number, z: number): number {
    return this.planned(1, x, z);
  }
  /** Height of the floor. */
  floor(x: number, z: number): number {
    return this.planned(0, x, z);
  }

  /** Height of the water in a room's pool. */
  water(room: Room): number | undefined {
    const { pool } = room;
    return pool && this.level(pool.x, pool.z) - pool.depth * 0.25;
  }
  /** Height of the floor in the middle of the nearest passage or room, smoothed over a stride or two. */
  private level(x: number, z: number): number {
    let sum = 0, all = 0;
    for (const [a, h, b] of this.steps) {
      const w = 1 / ((a - x) ** 2 + (b - z) ** 2 + 0.25) ** 2;
      sum += h * w;
      all += w;
    }
    return sum / all;
  }
  private offRouteExact(x: number, z: number): number {
    let near = Infinity;
    for (const { at } of this.route) near = Math.min(near, (at[0] - x) ** 2 + (at[2] - z) ** 2);
    return Math.sqrt(near);
  }
  private floorExact(x: number, z: number): number {
    const off = this.offRouteExact(x, z), bank = step(this.width * 0.6, this.width * 0.6 + 3, off), { seed, openings = [] } = this.spec;
    let calm = 1, level = this.level(x, z);
    for (const o of openings) {
      const along = -((x - o.at[0]) * o.out[0] + (z - o.at[2]) * o.out[1]), across = (x - o.at[0]) * o.out[1] - (z - o.at[2]) * o.out[0];
      if (Math.abs(across) > 2.7) continue;
      calm = Math.min(calm, step(0.3, 1.8, along));
      level = mix(level, o.at[1], step(1.5, 0.3, along));
    }
    let basin = 0;
    for (const { pool: p } of this.spec.rooms) if (p) basin += p.depth * step(p.radius * 1.25, p.radius * 0.35, Math.hypot(x - p.x, z - p.z) + noise(x * 0.8, 0, z * 0.8, seed + 64) * p.radius * 0.35);
    return level - basin + calm * (bank * (0.35 + 0.5 * fbm(x * 0.4, 0, z * 0.4, seed + 61, 2)) + noise(x * 0.9, 0, z * 0.9, seed + 62) * 0.07 + noise(x * 2.7, 0, z * 2.7, seed + 63) * 0.02);
  }

  /** Metres into the open space that water made, negative inside it. No beds, no floor. */
  private void_(x: number, y: number, z: number): number {
    const { seed, openings = [] } = this.spec, { rooms, pieces } = this.near(x, z);
    let d = 9;
    for (const r of rooms) {
      const e = Math.hypot((x - r.at[0]) / r.radius[0], Math.max(0, y - r.at[1] - r.height * 0.25) / (r.height * 0.75), (z - r.at[2]) / r.radius[1]) - 1;
      d = soft(d, e * Math.min(r.radius[0], r.radius[1], r.height * 0.75), 1.4);
    }
    for (const { a, b, dx, dz, long, way: w, i } of pieces) {
      const t = clamp(((x - a[0]) * dx + (z - a[2]) * dz) / long);
      const off = Math.hypot(x - a[0] - dx * t, z - a[2] - dz * t), h = y - mix(a[1], b[1], t);
      // A round tube under the ceiling with a slot that the stream cut below it. Its width comes and goes.
      const swell = 1 + 0.3 * noise((a[0] + dx * t) * 0.3, i, (a[2] + dz * t) * 0.3, seed + 71), r = w.radius * swell, c = w.height - r * 0.8;
      const tube = Math.hypot(off, (h - c) * 1.15) - r, slot = Math.max(off - Math.max(this.width / 2 + 0.3, r * 0.62), h - c);
      d = soft(d, soft(tube, slot, 0.9), 1.1);
    }
    for (const o of openings) {
      const along = -((x - o.at[0]) * o.out[0] + (z - o.at[2]) * o.out[1]), across = (x - o.at[0]) * o.out[1] - (z - o.at[2]) * o.out[0], t = step(2.4, 0.9, along);
      if (t > 0 && Math.abs(across) < 2.7) d = mix(d, doorway(across, y - o.at[1]), t);
    }
    return d;
  }
  /** Space that must stay clear, negative inside it. */
  private corridor(x: number, y: number, z: number): number {
    let d = 9;
    for (const { a, b, dx, dz, long } of this.near(x, z).pieces) {
      const t = clamp(((x - a[0]) * dx + (z - a[2]) * dz) / long);
      const off = Math.hypot(x - a[0] - dx * t, z - a[2] - dz * t), h = y - mix(a[1], b[1], t);
      d = Math.min(d, Math.max(off - this.width / 2 - 0.18, Math.abs(h - this.headroom / 2) - this.headroom / 2 - 0.25));
    }
    return d;
  }
  /** Metres of air to the nearest rock or floor, negative in rock. The one answer that mesh, dripstone and games share. */
  distance(x: number, y: number, z: number): number {
    const { openings = [] } = this.spec, floor = y - this.floor(x, z);
    if (floor < -1) return floor;
    let wall = this.rock.distance((a, b, c) => -this.void_(a, b, c), x, y, z);
    // At an opening every module has the same walls, with the same beds.
    for (const o of openings) {
      const along = -((x - o.at[0]) * o.out[0] + (z - o.at[2]) * o.out[1]), across = (x - o.at[0]) * o.out[1] - (z - o.at[2]) * o.out[0], t = step(1.7, 0.7, along);
      if (t > 0 && Math.abs(across) < 2.7) wall = mix(wall, doorAir(this.bedding, across, y, o.at[1]), t);
    }
    return Math.min(Math.max(wall, -this.corridor(x, y, z)), floor);
  }

  /** The first rock above a place, from `from` metres over the floor. */
  ceiling(x: number, z: number, from = 0.9): number | undefined {
    const y0 = this.floor(x, z) + from;
    let y = y0, before = y0;
    if (this.distance(x, y, z) <= 0) return undefined;
    for (let i = 0; i < 400; i++) {
      const d = this.distance(x, y, z);
      if (d <= 0) {
        // Close to a joint the distance is small even in the open, so only its sign counts.
        let low = before, high = y;
        for (let k = 0; k < 12; k++) {
          const middle = (low + high) / 2;
          if (this.distance(x, middle, z) > 0) low = middle;
          else high = middle;
        }
        return low;
      }
      before = y;
      y += Math.min(0.3, Math.max(0.05, d * 0.6));
    }
    return undefined;
  }
  /** Can a body of this radius and height stand here, clear of rock and dripstone? */
  stands(x: number, z: number, radius = this.width / 2, height = this.headroom): boolean {
    for (let k = 0; k <= 8; k++) {
      const a = (k * Math.PI) / 4, r = k === 8 ? 0 : radius, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r, top = this.ceiling(px, pz, 0.5);
      if (top === undefined || top - this.floor(px, pz) < height) return false;
    }
    return this.drips.every((d) => {
      const off = Math.hypot(d.x - x, d.z - z) - radius;
      if (d.up || d.joined) return off > d.radius * 1.7;
      return off > d.radius || d.ceiling - d.down - this.floor(d.x, d.z) >= height;
    }) && this.flows.every(({ rows }) => rows.every((r) => r.at[1] > this.floor(x, z) + height || Math.hypot(r.at[0] - x, r.at[2] - z) > radius + r.bulge + r.half * 0.5));
  }
  /** Floor, room above it and free width on a grid, for a game's path finding. -1 in `clear` is rock. */
  grid(cell = 0.5) {
    const box = this.bounds(), nx = Math.ceil((box.max[0] - box.min[0]) / cell), nz = Math.ceil((box.max[2] - box.min[2]) / cell), floor: number[] = [], clear: number[] = [];
    for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
      const x = box.min[0] + (i + 0.5) * cell, z = box.min[2] + (k + 0.5) * cell, h = this.floor(x, z), top = this.ceiling(x, z);
      floor.push(Math.round(h * 100) / 100);
      clear.push(top === undefined ? -1 : Math.round((top - h) * 100) / 100);
    }
    return { origin: [box.min[0], box.min[2]], cell, size: [nx, nz], floor, clear };
  }

  private seep(amount: number) {
    const { rooms, seed } = this.spec, spots: [number, number, number][] = [];
    for (const [k, r] of rooms.entries()) {
      const n = Math.round(r.radius[0] * r.radius[1] * 9 * amount);
      for (let i = 0; i < n; i++) {
        const a = hash(i, k, seed, 81) * 6.283, d = Math.sqrt(hash(i, k, seed, 82)) * 0.95;
        spots.push([r.at[0] + Math.cos(a) * d * r.radius[0], r.at[2] + Math.sin(a) * d * r.radius[1], hash(i, k, seed, 83)]);
      }
    }
    this.route.forEach(({ at }, i) => {
      if (hash(i, seed, 84) < 0.5 * amount) spots.push([at[0] + (hash(i, seed, 85) - 0.5) * 3, at[2] + (hash(i, seed, 86) - 0.5) * 3, hash(i, seed, 87)]);
    });
    for (const [x, z, chance] of spots) {
      const ceiling = this.inside(x, z, 0.5) ? this.ceiling(x, z) : undefined;
      if (ceiling === undefined) continue;
      const floor = this.floor(x, z), gap = ceiling - floor;
      // A ragged edge just below the ceiling would leave the stalactite inside the rock.
      if (gap < 1 || this.distance(x, ceiling - 0.05, z) <= 0) continue;
      // Water comes through the joints, and in some places much more than in others.
      const joint = Math.exp(-this.rock.block(x, ceiling + 0.12, z).wall / 0.16), wet = step(-0.15, 0.5, noise(x * 0.35, 0, z * 0.35, seed + 88));
      const rate = (0.15 + 0.85 * joint) * (0.3 + 0.7 * wet);
      if (chance > rate * 1.1) continue;
      let down = Math.min(gap * 0.72, (0.12 + 1.9 * rate * chance ** 0.35 * hash(Math.floor(x * 97), Math.floor(z * 89), seed)) * Math.sqrt(gap / 3)), up = down * (0.25 + 1.1 * hash(Math.floor(x * 83), seed, 5) ** 2);
      let radius = 0.035 + 0.1 * down ** 0.8, joined = false;
      const near = this.offRoute(x, z) - this.width / 2 - 0.2;
      if (near < radius * 1.6 + 0.12) {
        // Over the route nothing stands on the floor, and what hangs leaves room for a head.
        up = 0;
        down = Math.min(down, gap - this.headroom - 0.25);
      } else if (down + up > gap * 0.8 || (near > 0.45 && rate > 0.5 && hash(Math.floor(x * 71), Math.floor(z * 73), seed, 91) < 0.3)) joined = true;
      // Most small ones drip too little to build anything below.
      if (!joined && down < 0.4 && hash(Math.floor(x * 41), Math.floor(z * 43), seed, 96) < 0.6) up = 0;
      if (down < 0.1 || this.drips.some((d) => Math.hypot(d.x - x, d.z - z) < (d.radius + radius) * 1.25 + 0.05)) continue;
      if (joined) {
        radius = Math.min(near / 1.7, Math.max(radius * 1.35, 0.05 * gap));
        down = gap * 0.6;
        up = gap - down;
      }
      this.drips.push({ x, z, ceiling, floor, down, up: up < 0.08 ? 0 : up, radius, joined });
      // A large one stands in a cluster: the same wet place feeds several smaller ones round it.
      if (radius > 0.075 && spots.length < 4000) for (let k = 0; k < 2 + hash(Math.floor(x * 61), seed, 92) * 6; k++) {
        const a = hash(Math.floor(x * 67), k, seed, 93) * 6.283, far = radius * (1.5 + hash(Math.floor(z * 59), k, seed, 94) * 2.4) + 0.06;
        spots.push([x + Math.cos(a) * far, z + Math.sin(a) * far, 0.004 + 0.12 * hash(Math.floor(z * 53), k, seed, 98)]);
      }
    }
  }

  /** Nothing may hang in a door or beyond it, because the next module begins there. */
  private inside(x: number, z: number, room: number): boolean {
    return (this.spec.openings ?? []).every(({ at, out }) => (x - at[0]) * out[0] + (z - at[2]) * out[1] < -room);
  }

  /** Find wet places on the walls, and follow the water down them. */
  private run(amount: number) {
    const { rooms, seed } = this.spec, starts: { x: number; z: number; way: number; top: number }[] = [];
    rooms.forEach((r, k) => {
      const n = Math.round((r.radius[0] + r.radius[1]) * 1.1 * amount);
      for (let i = 0; i < n; i++) starts.push({ x: r.at[0], z: r.at[2], way: ((i + hash(i, k, seed, 103) * 0.8) / n) * Math.PI * 2, top: 0.45 + hash(i, k, seed, 104) * 0.35 });
    });
    for (const [i, s] of starts.entries()) {
      if (hash(i, seed, 105) > 0.62) continue;
      const dx = Math.cos(s.way), dz = Math.sin(s.way), base = this.floor(s.x, s.z), room = this.ceiling(s.x, s.z);
      if (room === undefined) continue;
      // Straight out to the wall, at any height.
      const wall = (y: number, x: number, z: number) => {
        let t = 0;
        if (this.distance(x, y, z) <= 0) return undefined;
        for (; t < 12; t += 0.12) if (this.distance(x + dx * t, y, z + dz * t) <= 0) return t;
        return undefined;
      };
      const rows: Flow["rows"] = [], top = base + (room - base) * s.top;
      let last: number | undefined;
      for (let y = top; ; y -= 0.14) {
        const found = wall(y, s.x, s.z);
        if (found === undefined) break;
        // Water clings: it never jumps far in or out, and piles up on every ledge.
        const reach: number = last === undefined ? found : Math.min(last + 0.05, Math.max(found, last - 0.22)), x = s.x + dx * reach, z = s.z + dz * reach;
        last = reach;
        const down = (top - y) / Math.max(0.5, top - base);
        rows.push({ at: [x, y, z], out: [-dx, -dz], half: (0.32 + 0.75 * down ** 0.7) * (0.8 + 0.5 * hash(i, seed, 106)), bulge: 0.12 + 0.3 * down });
        if (y < this.floor(x, z) - 0.05) break;
      }
      if (rows.length < 7 || rows.at(-1)!.at[1] > this.floor(rows.at(-1)!.at[0], rows.at(-1)!.at[2]) + 0.1) continue;
      if (!rows.every((r) => this.inside(r.at[0], r.at[2], r.half + 0.2))) continue;
      if (rows.some((r) => this.offRoute(r.at[0], r.at[2]) < this.width / 2 + 0.35 + r.bulge + r.half * 0.5)) continue;
      if (this.flows.some((f) => Math.hypot(f.rows[0].at[0] - rows[0].at[0], f.rows[0].at[2] - rows[0].at[2]) < 1.6)) continue;
      this.flows.push({ rows, seed: i });
    }
  }

  bounds(): { min: P3; max: P3 } {
    const box = new THREE.Box3(), v = new THREE.Vector3();
    for (const r of this.spec.rooms) box.expandByPoint(v.set(r.at[0] - r.radius[0], r.at[1], r.at[2] - r.radius[1])).expandByPoint(v.set(r.at[0] + r.radius[0], r.at[1] + r.height, r.at[2] + r.radius[1]));
    for (const w of this.spec.ways) for (const p of w.points) box.expandByPoint(v.set(p[0] - w.radius * 1.3, p[1], p[2] - w.radius * 1.3)).expandByPoint(v.set(p[0] + w.radius * 1.3, p[1] + w.height + 0.3, p[2] + w.radius * 1.3));
    const c = this.cell, snap = (n: number, up: number) => (up ? Math.ceil(n / c) : Math.floor(n / c)) * c;
    return { min: [snap(box.min.x - 2.4, 0), snap(box.min.y - 0.9, 0), snap(box.min.z - 2.4, 0)], max: [snap(box.max.x + 2.4, 1), snap(box.max.y + 2, 1), snap(box.max.z + 2.4, 1)] };
  }

  /** Walls and floor, seen from the inside. */
  walls(): { rock: THREE.BufferGeometry; floor: THREE.BufferGeometry } {
    const box = this.bounds(), { openings = [] } = this.spec;
    let whole = keepBodies(contour({ distance: (x, y, z) => this.distance(x, y, z), outline: (x, y, z) => Math.min(-this.void_(x, y, z), y - this.floor(x, z)), reach: this.rock.reach + 0.8 }, { ...box, cell: this.cell }), 0.3);
    for (const { at, out } of openings) whole = clip(whole, [out[0], 0, out[1]], at[0] * out[0] + at[2] * out[1]);
    whole.computeVertexNormals();
    const p = whole.attributes.position, low = Uint8Array.from({ length: p.count }, (_, i) => (Math.abs(p.getY(i) - this.floor(p.getX(i), p.getZ(i))) < this.cell * 0.3 ? 1 : 0));
    const floor = (a: number, b: number, c: number) => low[a] + low[b] + low[c] === 3;
    return { rock: subset(whole, (a, b, c) => !floor(a, b, c)), floor: subset(whole, floor) };
  }

  /** Stalactites, stalagmites and columns. `rest` keeps the grain of each one upright. */
  dripstone(): THREE.BufferGeometry | undefined {
    const parts: THREE.BufferGeometry[] = [];
    for (const [i, d] of this.drips.entries()) {
      if (d.joined) parts.push(column(d.radius, d.ceiling - d.floor, i).translate(d.x, d.floor, d.z));
      else {
        parts.push(stalactite(d.radius, d.down, i).translate(d.x, d.ceiling, d.z));
        if (d.up) parts.push(stalagmite(d.radius * (1 + 0.55 * hash(i, 97)), d.up, i).translate(d.x, d.floor, d.z));
      }
    }
    for (const flow of this.flows) parts.push(cascade(flow));
    return parts.length ? mergeGeometries(parts) : undefined;
  }
}

/** A frozen fall: folds that hang side by side, with a small step wherever the water slowed down. */
function cascade({ rows, seed }: Flow): THREE.BufferGeometry {
  const across = 44, position: number[] = [], index: number[] = [];
  rows.forEach(({ at, out, half: wide, bulge }, k) => {
    // The fall frays at its sides, and each of its tongues begins at a height of its own.
    const half = wide * (0.85 + 0.35 * noise(at[1] * 0.9, 0, seed, 109));
    for (let i = 0; i <= across; i++) {
      const a = (i / across) * 2 - 1, round = Math.sqrt(Math.max(0, 1 - a * a)), fold = Math.abs(Math.sin(a * wide * 6.5 + seed + 0.9 * noise(a * 2, at[1] * 0.6, seed, 107)));
      const ledge = 0.5 + 0.5 * Math.sin(at[1] * 7.5 + noise(a * 1.4, at[1] * 1.1, seed, 108) * 3.5), start = step(0, 4, k - 5 * (0.5 + noise(a * 2.6, 0, seed, 110)));
      const off = (bulge * round * (0.35 + 0.95 * fold ** 0.7 + 0.32 * ledge) + 0.05) * start - 0.16 * (1 - round) - 0.12 * (1 - start);
      position.push(at[0] - out[1] * a * half + out[0] * off, at[1], at[2] + out[0] * a * half + out[1] * off);
      if (k && i) {
        const p = k * (across + 1) + i, q = p - across - 1;
        index.push(q - 1, p, p - 1, q - 1, q, p);
      }
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  // Whichever way the wall faces, the outside of the fall looks into the room.
  const n = geometry.attributes.normal, m = (across >> 1) + (across + 1) * (rows.length >> 1), { out } = rows[0];
  if (n.getX(m) * out[0] + n.getZ(m) * out[1] < 0) {
    for (let i = 0; i < index.length; i += 3) [index[i], index[i + 1]] = [index[i + 1], index[i]];
    geometry.setIndex(index);
    geometry.computeVertexNormals();
  }
  return geometry;
}

/** Turned stone with ripples: rings of [radius, height], closed at a tip. */
function turned(rings: [number, number][], seed: number, ripple: number): THREE.BufferGeometry {
  const sides = 14, position: number[] = [], index: number[] = [], long = Math.abs(rings[0][1] - rings.at(-1)![1]);
  const bend = [(hash(seed, 1, 95) - 0.5) * 0.05 * long, (hash(seed, 2, 95) - 0.5) * 0.05 * long];
  rings.forEach(([r, y], k) => {
    const t = Math.abs(y - rings[0][1]) / (long || 1), sway = Math.sin(t * Math.PI);
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * Math.PI * 2, fold = 1 + ripple * (0.5 * Math.sin(y * 31 + seed) + 0.5 * Math.sin(y * 13 + a + seed * 2)) + 0.13 * noise(Math.cos(a) * 1.6 + seed, y * 1.6, Math.sin(a) * 1.6, 96) + 0.07 * Math.sin(a * 5 + seed);
      position.push(Math.cos(a) * r * fold + bend[0] * sway, y, Math.sin(a) * r * fold + bend[1] * sway);
      if (k) {
        const p = (k - 1) * sides + s, q = (k - 1) * sides + ((s + 1) % sides);
        index.push(p, q, p + sides, q, q + sides, p + sides);
      }
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}
/**
 * Every stalactite grows towards one shape (Short, Baygents and Goldstein, 2005): with its radius as r and a scale a,
 * the height above the tip is z/a = 3/4 (r/a)^(4/3) - (r/a)^(2/3) - 1/3 ln(r/a). Slim at the tip, ever fuller above.
 */
export function stalactiteRadius(height: number, scale: number): number {
  let low = scale, high = scale * 400;
  const z = (r: number) => scale * (0.75 * (r / scale) ** (4 / 3) - (r / scale) ** (2 / 3) - Math.log(r / scale) / 3 + 0.25);
  for (let i = 0; i < 40; i++) {
    const middle = (low + high) / 2;
    if (z(middle) < height) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}
/** With `closed`, the end above the ceiling has a lid, for a piece that somebody may see from above. */
export function stalactite(radius: number, length: number, seed = 0, closed = false): THREE.BufferGeometry {
  // Find the scale whose curve has this radius at this height.
  let low = 1e-6, high = radius;
  for (let i = 0; i < 40; i++) {
    const middle = Math.sqrt(low * high);
    if (stalactiteRadius(length, middle) > radius) high = middle;
    else low = middle;
  }
  const n = Math.max(6, Math.min(22, Math.round(length / 0.07))), rings: [number, number][] = [...(closed ? [[1e-4, 0.12] as [number, number]] : []), [radius * 1.45, 0.1], [radius * 1.12, -length * 0.02]];
  for (let i = 1; i <= n; i++) {
    // The last rings lie closer together, so that the tip is round. Water that paused left a collar here and there.
    const t = 1 - (1 - i / n) ** 1.5, collar = 1 + 0.12 * (hash(i, seed, 89) - 0.5);
    rings.push([i === n ? 1e-4 : Math.max(0.008, stalactiteRadius(length * (1 - t), low) * collar), -length * t]);
  }
  return turned(rings, seed, 0.05);
}
/** Drops splash, so what grows from the floor is thicker and ends in a dome. */
export function stalagmite(radius: number, length: number, seed = 0): THREE.BufferGeometry {
  const n = Math.max(6, Math.min(20, Math.round(length / 0.08))), rings: [number, number][] = [];
  for (let i = n; i >= 0; i--) {
    const t = 1 - (1 - i / n) ** 1.8;
    rings.push([i === n ? 1e-4 : radius * (0.5 + 0.5 * (1 - t) ** 1.4) * Math.sqrt(1 - t ** 6), length * t]);
  }
  return turned([...rings, [radius * 1.5, -0.1]], seed + 50, 0.07);
}
export function column(radius: number, length: number, seed = 0): THREE.BufferGeometry {
  const n = Math.max(12, Math.min(34, Math.round(length / 0.1))), rings: [number, number][] = [];
  for (let i = n; i >= 0; i--) {
    const t = i / n, waist = 0.55 + 1.1 * Math.abs(t - 0.45) ** 1.7;
    rings.push([radius * waist * 1.5, mix(-0.1, length + 0.12, t)]);
  }
  return turned(rings, seed + 90, 0.09);
}

/** A cave with rooms strung on a winding route that goes down, from the entrance at the first point. */
export function windingCave(seed: number, options: { rooms?: number; width?: number; dripstone?: number; dip?: number; cell?: number } = {}): CaveSpec {
  const { rooms: count = 3, width = 1.6 } = options, rooms: Room[] = [], ways: Way[] = [], r = (i: number, k: number) => hash(i, k, seed, 99);
  let at: P3 = [0, 0, 0], way = -Math.PI / 2 + (r(0, 9) - 0.5) * 0.3;
  for (let i = 0; i < count; i++) {
    const size = 3.4 + r(i, 1) * 2.6 + (i === 1 ? 1.6 : 0), long = (i ? 7 : 5.5) + r(i, 2) * 3 + size + (i ? rooms[i - 1].radius[0] * 0.8 : 0);
    const next: P3 = [at[0] + Math.cos(way) * long, at[1] - long * (0.1 + r(i, 3) * 0.13), at[2] + Math.sin(way) * long], side = (r(i, 4) - 0.5) * 3.4;
    const points: P3[] = [at];
    for (let k = 1; k < 6; k++) {
      const t = k / 6, sway = Math.sin(t * Math.PI * (1 + Math.round(r(i, 5)))) * side;
      points.push([mix(at[0], next[0], t) - Math.sin(way) * sway, mix(at[1], next[1], t) + (r(i * 10 + k, 6) - 0.5) * 0.3, mix(at[2], next[2], t) + Math.cos(way) * sway]);
    }
    points.push(next);
    const tight = Math.max(width / 2 + 0.45, 1.1 + r(i, 7) * 0.7);
    ways.push({ points, radius: tight, height: Math.max(2.9, tight * 2 + 0.7 + r(i, 8)) });
    const wide = size * (0.75 + r(i, 10) * 0.35), hand = r(i, 13) < 0.5 ? 1 : -1, off = Math.min(size, wide) * 0.62, basin = Math.min(size, wide) * 0.36;
    rooms.push({ at: next, radius: [size, wide], height: 3.4 + size * 0.38 + r(i, 11) * 1.2, ...(off - basin > width / 2 + 0.2 ? { pool: { x: next[0] - Math.sin(way) * off * hand, z: next[2] + Math.cos(way) * off * hand, radius: basin, depth: 0.55 } } : {}) });
    at = next;
    way += (r(i, 12) - 0.5) * 1.5;
  }
  return { seed, rooms, ways, width, dripstone: options.dripstone, cell: options.cell, structure: options.dip === undefined ? undefined : { dip: options.dip } };
}

export const caveKinds = ["straight", "bend", "junction", "chamber", "end", "ramp"] as const;
export type CaveKind = (typeof caveKinds)[number];
/** Metres after which the beds of a cave module repeat. A ramp climbs by as much, so its beds still meet. */
export const CAVE_STEP = 3;
/** A cave module. Its doors lie on a plan of 3 m squares, so any door fits any other. */
export function caveModule(kind: CaveKind, seed = 4): CaveSpec {
  const w: Opening = { at: [-3, 0, 0], out: [-1, 0] }, e: Opening = { at: [3, 0, 0], out: [1, 0] }, s: Opening = { at: [0, 0, 3], out: [0, 1] }, way = (...points: P3[]): Way => ({ points, radius: 1.55, height: 3.2 });
  const base = { seed, width: 1.6, headroom: 2.2, cell: 0.15, dripstone: 0.7, period: CAVE_STEP };
  switch (kind) {
    case "straight": return { ...base, rooms: [], ways: [way([-3, 0, 0], [0, 0, 0.12], [3, 0, 0])], openings: [w, e] };
    case "bend": return { ...base, rooms: [], ways: [way([-3, 0, 0], [-1.2, 0, 0], [-0.35, 0, 0.35], [0, 0, 1.2], [0, 0, 3])], openings: [w, s] };
    case "junction": return { ...base, rooms: [{ at: [0, 0, 0.2], radius: [2.1, 2], height: 3.7 }], ways: [way([-3, 0, 0], [3, 0, 0]), way([0, 0, 0], [0, 0, 3])], openings: [w, e, s] };
    case "chamber": return { ...base, dripstone: 1.1, rooms: [{ at: [0, 0, 0], radius: [4.6, 4.4], height: 5.4 }], ways: [way([-6, 0, 0], [0, 0, 0], [6, 0, 0]), way([0, 0, 0], [0, 0, 6])], openings: [{ at: [-6, 0, 0], out: [-1, 0] }, { at: [6, 0, 0], out: [1, 0] }, { at: [0, 0, 6], out: [0, 1] }] };
    case "end": return { ...base, dripstone: 1, rooms: [{ at: [0.4, 0, 0], radius: [2.3, 2.2], height: 3.6 }], ways: [way([-3, 0, 0], [0.4, 0, 0])], openings: [w] };
    case "ramp": return { ...base, dripstone: 0.4, rooms: [], ways: [way([-6, 0, 0], [-4.8, 0, 0], [-2.4, 0.75, 0.2], [2.4, 2.25, -0.2], [4.8, 3, 0], [6, 3, 0])], openings: [{ at: [-6, 0, 0], out: [-1, 0] }, { at: [6, 3, 0], out: [1, 0] }] };
  }
}
