// Broken rock under a cliff. Fine debris is a heap at its angle of repose. Blocks come down on it one by one, the
// big ones first and farthest, because a big block rolls over what stops a small one. Each settles on the ground and on
// the blocks already there, turns until it stands on at least three points around its middle, and otherwise rolls on.
import * as THREE from "three";
import { clamp, hash, step } from "./noise.ts";

export type Height = (x: number, z: number) => number;

/** Heights on a square grid. */
export class Field {
  readonly nx: number;
  readonly nz: number;
  readonly data: Float32Array;
  constructor(readonly x0: number, readonly z0: number, x1: number, z1: number, readonly cell: number, from?: Height) {
    this.nx = Math.ceil((x1 - x0) / cell) + 1;
    this.nz = Math.ceil((z1 - z0) / cell) + 1;
    this.data = new Float32Array(this.nx * this.nz);
    if (from) for (let k = 0; k < this.nz; k++) for (let i = 0; i < this.nx; i++) this.data[i + k * this.nx] = from(x0 + i * cell, z0 + k * cell);
  }
  at(x: number, z: number): number {
    const u = clamp((x - this.x0) / this.cell, 0, this.nx - 1.001), v = clamp((z - this.z0) / this.cell, 0, this.nz - 1.001), i = Math.floor(u), k = Math.floor(v), a = u - i, b = v - k, p = i + k * this.nx, d = this.data;
    return (d[p] * (1 - a) + d[p + 1] * a) * (1 - b) + (d[p + this.nx] * (1 - a) + d[p + this.nx + 1] * a) * b;
  }
  slope(x: number, z: number, e = this.cell): [number, number] {
    return [(this.at(x + e, z) - this.at(x - e, z)) / (2 * e), (this.at(x, z + e) - this.at(x, z - e)) / (2 * e)];
  }
  inside(x: number, z: number, edge = 0) {
    return x >= this.x0 + edge && z >= this.z0 + edge && x <= this.x0 + (this.nx - 1) * this.cell - edge && z <= this.z0 + (this.nz - 1) * this.cell - edge;
  }
}

/**
 * Let loose material slide until nothing is steeper than `repose` degrees. `floor` never moves, only what lies on it.
 * Where `wall` is true, nothing can lie.
 */
export function slump(ground: Field, floor: Field, repose: number, turns = 400, wall?: Uint8Array): void {
  const { nx, nz, data, cell } = ground, limit = Math.tan((repose * Math.PI) / 180), ways = [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [-1, -1], [1, -1]];
  for (let turn = 0; turn < turns; turn++) {
    let moved = 0;
    for (let n = 0; n < nx * nz; n++) {
      const at = turn % 2 ? nx * nz - 1 - n : n, i = at % nx, k = (at - i) / nx, loose = data[at] - floor.data[at];
      if (loose <= 1e-5) continue;
      let most = 0, to = -1;
      for (const [di, dk] of ways) {
        const a = i + di, b = k + dk;
        if (a < 0 || b < 0 || a >= nx || b >= nz || wall?.[a + b * nx]) continue;
        const over = data[at] - data[a + b * nx] - limit * cell * Math.hypot(di, dk);
        if (over > most) { most = over; to = a + b * nx; }
      }
      if (to < 0) continue;
      const share = Math.min(loose, most * 0.5);
      data[at] -= share;
      data[to] += share;
      moved = Math.max(moved, share);
    }
    if (moved < 2e-3) break;
  }
}

/** Shape of a stone for settling: points on its surface round its middle, for a mean size of one metre. */
export type Shape = { points: Float32Array; /** half of its shortest side */ thin: number };
export function shapeOf(geometry: THREE.BufferGeometry, most = 260): Shape {
  const p = geometry.attributes.position, every = Math.max(1, Math.floor(p.count / most)), points: number[] = [];
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox!;
  for (let i = 0; i < p.count; i += every) points.push(p.getX(i), p.getY(i), p.getZ(i));
  return { points: Float32Array.from(points), thin: Math.min(max.x - min.x, max.y - min.y, max.z - min.z) / 2 };
}

export type Block = {
  shape: number;
  size: number;
  position: [number, number, number];
  turn: [number, number, number, number];
  /** Where it came to rest: points in the world that carry it. */
  contacts: [number, number, number][];
  /** Metres it sank into what carries it. */
  sunk: number;
  /** Metres from the foot of the cliff. */
  run: number;
  /** Where it broke off, if a cliff was given. */
  from?: [number, number, number];
};

export type TalusOptions = {
  seed?: number;
  /** The ground before anything fell. */
  floor: Height;
  area: { x: [number, number]; z: [number, number] };
  cell?: number;
  /** Where rubble arrives: a line along the foot of the cliff, and the way down from it. */
  foot: { from: [number, number]; to: [number, number]; away: [number, number] };
  /** Is this place inside the cliff? */
  wall?: (x: number, z: number) => boolean;
  /** Cubic metres of fine debris for each metre of cliff. */
  debris?: number;
  /** Degrees. */
  repose?: number;
  shapes: Shape[];
  blocks?: number;
  /** Smallest and largest block in metres. */
  sizes?: [number, number];
  /** N(larger than D) falls as D to this power. Rockfalls measure about 2 to 3. */
  power?: number;
  /** 0 puts every size everywhere, 1 sorts them fully by distance. */
  sorting?: number;
  /** Tell where on the cliff a block broke off, for its colour. */
  source?: (x: number, z: number, random: number) => [number, number, number];
};

/** Sizes with N(>D) falling as D^-power between two limits. `u` is a random number in 0..1. */
export function sizeOf(u: number, [low, high]: [number, number], power: number): number {
  const a = low ** -power, b = high ** -power;
  return (a - u * (a - b)) ** (-1 / power);
}

/** The most a block may press into the ground or its neighbours, as a share of its size. */
export const SINK = 0.09;

export function talus(options: TalusOptions): { ground: Field; top: Field; blocks: Block[]; lost: number } {
  const { seed = 1, floor, area, foot, shapes, blocks: count = 300, sizes = [0.25, 2.4], power = 2.3, repose = 35, sorting = 0.75, debris = 4 } = options;
  const cell = options.cell ?? 0.2, base = new Field(area.x[0], area.z[0], area.x[1], area.z[1], cell, floor), ground = new Field(area.x[0], area.z[0], area.x[1], area.z[1], cell, floor);
  const { nx, nz } = ground, wall = new Uint8Array(nx * nz);
  if (options.wall) for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) wall[i + k * nx] = options.wall(area.x[0] + i * cell, area.z[0] + k * cell) ? 1 : 0;
  const along = [foot.to[0] - foot.from[0], foot.to[1] - foot.from[1]], length = Math.hypot(...along), away = Math.hypot(...foot.away), ax = foot.away[0] / away, az = foot.away[1] / away;

  // Fine debris arrives at the foot, more under the gullies, and slides out until it lies still.
  if (debris > 0) {
    const steps = Math.ceil(length / cell), portions = 14;
    for (let round = 0; round < portions; round++) {
      for (let i = 0; i <= steps; i++) {
        const t = i / steps, gully = 0.25 + 1.5 * step(0.35, 0.8, hash(Math.floor((t * length) / 3.2), seed, 71)) * (0.5 + 0.5 * Math.sin((t * length * Math.PI * 2) / 3.2 - 1.5));
        for (let d = 0; d < 4; d++) {
          const x = foot.from[0] + along[0] * t + ax * (d + 0.5) * cell, z = foot.from[1] + along[1] * t + az * (d + 0.5) * cell;
          if (!ground.inside(x, z)) continue;
          const at = Math.round((x - ground.x0) / cell) + Math.round((z - ground.z0) / cell) * nx;
          if (!wall[at]) ground.data[at] += (debris * gully) / portions / (cell * 4) ;
        }
      }
      slump(ground, base, repose, 60, wall);
    }
    slump(ground, base, repose, 400, wall);
  }

  // Blocks, the largest first. `top` is the ground with everything on it.
  const top = new Field(area.x[0], area.z[0], area.x[1], area.z[1], cell);
  top.data.set(ground.data);
  const reach = (() => { // how far the fine heap extends, so that blocks have a slope to sort themselves on
    let far = 4;
    for (let at = 0; at < nx * nz; at++) if (ground.data[at] - base.data[at] > 0.08) far = Math.max(far, (ground.x0 + (at % nx) * cell - foot.from[0]) * ax + (ground.z0 + Math.floor(at / nx) * cell - foot.from[1]) * az);
    return far;
  })();
  const drawn = Array.from({ length: count }, (_, i) => sizeOf(hash(i, seed, 1, 73), sizes, power)).sort((a, b) => b - a), result: Block[] = [];
  let lost = 0;
  const turn = new THREE.Quaternion(), tip = new THREE.Quaternion(), v = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), n = new THREE.Vector3();
  const high = new Map<number, number>(), spot = new Float64Array(3 * Math.max(...shapes.map((q) => q.points.length)));
  drawn.forEach((size, i) => {
    const r = (k: number) => hash(i, seed, k, 79), shape = shapes[Math.floor(r(0) * shapes.length)], t = r(1);
    const rank = Math.log(size / sizes[0]) / Math.log(sizes[1] / sizes[0]), share = clamp(sorting * rank ** 0.8 + (1 - sorting) * r(2) + (r(3) - 0.5) * 0.36, 0.02, 1.12);
    let x = foot.from[0] + along[0] * t + ax * share * reach, z = foot.from[1] + along[1] * t + az * share * reach;
    // It starts as it fell, more or less flat, and swings into place.
    turn.setFromAxisAngle(up, r(4) * 6.283).multiply(tip.setFromAxisAngle(v.set(r(5) - 0.5, 0, r(6) - 0.5).normalize(), (r(7) - 0.5) * 0.5));
    for (let attempt = 0; attempt < 26; attempt++) {
      if (!ground.inside(x, z, size)) break;
      const place = settle(x, z);
      if (place) {
        for (const [at, y] of high) top.data[at] = Math.max(top.data[at], y + place.y + place.sunk);
        result.push({ shape: shapes.indexOf(shape), size, position: [x, place.y, z], turn: turn.toArray() as Block["turn"], contacts: place.contacts, sunk: place.sunk, run: (x - foot.from[0]) * ax + (z - foot.from[1]) * az, ...(options.source ? { from: options.source(x, z, r(8)) } : {}) });
        return;
      }
      // Roll on, down the slope it stands on.
      const [sx, sz] = top.slope(x, z, Math.max(cell, size * 0.4)), l = Math.hypot(sx, sz);
      const a = r(20 + attempt) * 6.283, k = l > 0.05 ? 1 : 0;
      x += (k * (-sx / (l || 1)) + (0.45 + (1 - k)) * Math.cos(a)) * size * 0.4;
      z += (k * (-sz / (l || 1)) + (0.45 + (1 - k)) * Math.sin(a)) * size * 0.4;
    }
    lost++;

    /** Lower the block at a place until it touches, and tip it towards the side without support. */
    function settle(px: number, pz: number): { y: number; contacts: [number, number, number][]; sunk: number } | undefined {
      const sink = size * SINK, half = size * 0.42;
      if (options.wall?.(px - ax * half, pz - az * half)) return;
      let before = 0, step = 0.22;
      for (let swing = 0; swing < 22; swing++) {
        let y = -Infinity;
        for (let k = 0; k < shape.points.length; k += 3) {
          v.set(shape.points[k], shape.points[k + 1], shape.points[k + 2]).multiplyScalar(size).applyQuaternion(turn).toArray(spot, k);
          if (v.y < size * 0.15) y = Math.max(y, top.at(px + v.x, pz + v.z) - v.y);
        }
        // Everything within the depth it sinks carries it.
        const contacts: [number, number, number][] = [];
        for (let k = 0; k < shape.points.length; k += 3) if (spot[k + 1] < size * 0.15) {
          const h = top.at(px + spot[k], pz + spot[k + 2]);
          if (y + spot[k + 1] - h < sink) contacts.push([px + spot[k], h, pz + spot[k + 2]]);
        }
        const lean = support(contacts, px, pz, size * 0.03);
        if (!lean) {
          // Balanced on top of others it would not stay for long.
          let round = 0;
          for (let k = 0; k < 8; k++) round += top.at(px + Math.cos(k * 0.785) * size * 0.85, pz + Math.sin(k * 0.785) * size * 0.85) / 8;
          if (y - round > size * 0.62) return;
          high.clear();
          for (let k = 0; k < shape.points.length; k += 3) {
            const gx = Math.round((px + spot[k] - ground.x0) / cell), gz = Math.round((pz + spot[k + 2] - ground.z0) / cell);
            if (gx < 0 || gz < 0 || gx >= nx || gz >= nz) return;
            const at = gx + gz * nx;
            if (wall[at]) return;
            if (spot[k + 1] - sink > (high.get(at) ?? -Infinity)) high.set(at, spot[k + 1] - sink);
          }
          return { y: y - sink, contacts, sunk: sink };
        }
        // Turn about the points that carry it, towards the empty side. If it swings back, it is nearly there.
        const way = Math.atan2(lean[1], lean[0]);
        if (swing && Math.cos(way - before) < 0) step *= 0.5;
        before = way;
        n.set(lean[1], 0, -lean[0]).normalize();
        turn.premultiply(tip.setFromAxisAngle(n, Math.max(0.012, step)));
      }
    }
  });
  return { ground, top, blocks: result, lost };
}

/** Is a middle carried? Gives nothing if it is, and otherwise the way in which it would fall. */
export function support(contacts: [number, number, number][], x: number, z: number, margin = 0): [number, number] | undefined {
  // The middle is carried if no straight line through it leaves every contact on one side.
  if (!contacts.length) return [1, 0];
  const angles = contacts.filter((c) => Math.hypot(c[0] - x, c[2] - z) > margin).map((c) => Math.atan2(c[2] - z, c[0] - x)).sort((a, b) => a - b);
  if (!angles.length) return [1, 0];
  let gap = angles[0] + Math.PI * 2 - angles.at(-1)!, middle = angles.at(-1)! + gap / 2;
  for (let i = 1; i < angles.length; i++) if (angles[i] - angles[i - 1] > gap) {
    gap = angles[i] - angles[i - 1];
    middle = angles[i - 1] + gap / 2;
  }
  return gap < Math.PI ? undefined : [Math.cos(middle), Math.sin(middle)];
}
