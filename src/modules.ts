// Cliff modules. Every one is cut from the same endless wall, whose beds, joints and unevenness repeat after one
// module in both directions. So any rim meets any other rim exactly, with the same ledges on both sides. In the
// middle each module goes its own way. Corners are two such walls that cross.
import type * as THREE from "three";
import { Cave, caveModule, doorAir } from "./cave.ts";
import { type Outline, Rock } from "./fabric.ts";
import { clip, contour, keepBodies } from "./mesh.ts";
import { clamp, noise, step } from "./noise.ts";
import { Bedding, Column } from "./strata.ts";
import type { Style } from "./styles.ts";
import type { Sample } from "./surface.ts";

type V3 = [number, number, number];
export const moduleKinds = ["wall", "wall-b", "top", "outer", "inner", "outer-top", "inner-top", "door"] as const;
export type ModuleKind = (typeof moduleKinds)[number];
/** Width and height of a module in metres. */
export const MODULE = 6;
/** Metres behind the face at which a wall with a door ends, and a cave module begins. */
export const DOOR_DEPTH = 4.5;
/** Metres of land that a top module brings along behind its edge. */
export const LEDGE = 4;

export type CliffModule = {
  geometry: THREE.BufferGeometry;
  bedding: Bedding;
  rock: Rock;
  /** Where the next module to the right goes, and its turn about +Y in degrees. */
  next: { position: V3; yaw: number };
  /** From the module to the wall it was cut from, and how much of each wall a place belongs to. */
  walls(p: V3, n: V3): { p: V3; n: V3; share: number; back(v: V3): V3 }[];
};

// The wall is shifted a little against the module, so that no joint lies exactly on a rim.
const OFF = [0.071, 0.053];

const turns = {
  outer: { to: (v: V3): V3 => [-v[2], v[1], v[0]], back: (v: V3): V3 => [v[2], v[1], -v[0]] },
  inner: { to: (v: V3): V3 => [v[2], v[1], -v[0]], back: (v: V3): V3 => [-v[2], v[1], v[0]] },
};

/** The face looks along +Z, the module runs from x = 0 to 6 and from y = 0 to 6, and rock lies behind z = 0. */
export function cliffModule(style: Style, kind: ModuleKind, options: { seed?: number; cell?: number } = {}): CliffModule {
  const { seed = 3, cell = 0.15 } = options, f = style.fabric;
  // Steep beds repeat too, if they lie at 45 degrees and the pile repeats after the right height.
  const steep = style.structure.dip > 30, period = steep ? MODULE / Math.SQRT2 : MODULE;
  const bedding = new Bedding({ dip: steep ? 45 : 0, toward: 0, folds: [], faults: [] }, new Column(style.beds, seed, { least: cell * 1.2, period, scale: style.fabric.pattern === "columns" ? 1 : 0.8 }));
  const edge = (x: number, y: number) => step(0.35, 1.5, Math.min(x, MODULE - x, y, MODULE - y));
  // Seen from the bed coordinates of a point, how far inside the module is it?
  const own = (u: number, s: number) => {
    const x = steep ? (u - s) / Math.SQRT2 : u, y = steep ? (u + s) / Math.SQRT2 : s;
    return edge(((x % MODULE) + MODULE) % MODULE, ((y % MODULE) + MODULE) % MODULE);
  };
  const rock = new Rock({ ...f, whole: f.pattern === "columns" ? 1 : Math.min(0.5, f.whole), recess: Math.min(f.recess, 0.9), setback: f.setback * 0.9, fallen: [f.fallen[0], Math.min(0.8, f.fallen[1])], master: f.master && [f.master[0], 0.35, f.master[2] * 0.6] }, bedding, { seed, cell, wrap: { u: period, s: period }, own: kind === "wall" ? () => 0 : own, ownSeed: seed * 31 + moduleKinds.indexOf(kind) });
  const w = 1 / MODULE, uneven = (x: number, y: number) => noise(x * w * 2, y * w * 2, 0.5, seed + 201, 2, 2) * 0.55 + noise(x * w * 4, y * w * 4, 0.5, seed + 202, 4, 4) * 0.2;
  const top = kind.endsWith("top");
  const wall: Outline = (x, y, z) => {
    const face = (z + uneven(x, y)) * 0.93;
    if (!top) return face;
    const crest = y - 4.7 - noise(x * w * 3, 0.5, z * 0.4, seed + 203, 3) * 0.5 + z * 0.05, k = 0.5, h = Math.max(k - Math.abs(face - crest), 0) / k;
    return Math.max(face, crest) + h * h * k * 0.25;
  };
  const M = MODULE, turn = kind.startsWith("outer") ? turns.outer : kind.startsWith("inner") ? turns.inner : undefined, outer = turn === turns.outer;
  // Corners are made round their own corner, and moved so that the module starts at x = 0.
  const second = (q: V3): V3 => turn!.to([q[0] - M, q[1], q[2]]);
  // Far from the corner only one of the two walls counts, or the joints of the other would show.
  const alone = (p: V3) => (outer ? (p[2] + uneven(p[0], p[1])) * 0.93 < -rock.reach * 0.75 - 0.3 : p[2] > 1.3);
  const pair = (one: (p: V3) => number): Outline => (x, y, z) => {
    const p: V3 = [x, y, z];
    if (!turn) return one(p);
    const q = second(p);
    if (alone(q) || alone(p)) return one(alone(q) && alone(p) ? (outer === p[2] > q[2] ? p : q) : alone(q) ? p : q);
    return outer ? Math.max(one(p), one(q)) : Math.min(one(p), one(q));
  };
  // The way into a cave. Behind the face it has the profile of every cave door.
  const inside = kind === "door" ? new Cave(style, { ...caveModule("end"), dripstone: 0 }).bedding : undefined, air = (p: V3) => (inside ? doorAir(inside, p[0] - M / 2, p[1]) : -9);
  const distance = pair((p) => {
    const open = air(p);
    if (open > -1 && wall(p[0], p[1], p[2]) < -2.4) return open;
    return Math.max(open, rock.distance((x, y, z) => wall(x - OFF[0], y - OFF[1], z), p[0] + OFF[0], p[1] + OFF[1], p[2]));
  }), outline = pair((p) => Math.max(air(p), wall(p[0], p[1], p[2])));
  const out = Math.ceil((rock.reach * 0.5 + 0.9) / cell) * cell, deep = Math.ceil((top ? LEDGE : inside ? DOOR_DEPTH : Math.min(4.6, rock.reach + 1)) / cell - 1e-6) * cell, slack = cell * 3;
  const region = !turn ? { min: [-slack, -slack, -deep - slack] as V3, max: [M + slack, M + slack, out] as V3 }
    : outer ? { min: [-slack, -slack, -M - slack] as V3, max: [M + out, M + slack, out] as V3 }
      : { min: [-slack, -slack, -deep - slack] as V3, max: [M + deep + slack, M + slack, M + slack] as V3 };
  let geometry = contour({ distance, outline, reach: rock.reach }, { ...region, cell });
  geometry = clip(clip(clip(geometry, [-1, 0, 0], 0), [0, -1, 0], 0), [0, 1, 0], M);
  if (!turn) geometry = clip(clip(geometry, [1, 0, 0], M), [0, 0, -1], deep);
  else if (outer) geometry = clip(geometry, [0, 0, -1], M);
  else geometry = clip(clip(clip(geometry, [0, 0, 1], M), [0, 0, -1], deep), [1, 0, 0], M + deep);
  // A hollow inside the rock may be cut by a rim. Then the next module has the other half of it.
  const rims = (x: number, y: number, z: number) => Math.min(Math.abs(x), Math.abs(y), Math.abs(y - M), Math.abs(!turn ? x - M : outer ? z + M : z - M)) < 1e-4;
  geometry = keepBodies(geometry, 0, rims);
  geometry.computeVertexNormals();
  return {
    geometry, bedding, rock,
    next: !turn ? { position: [M, 0, 0], yaw: 0 } : outer ? { position: [M, 0, -M], yaw: 90 } : { position: [M, 0, M], yaw: -90 },
    walls(p, n) {
      if (!turn) return [{ p, n, share: 1, back: (v) => v }];
      const q = second(p), share = outer ? step(-0.3, 0.3, q[2] - p[2]) : step(-0.3, 0.3, p[2] - q[2]);
      return [{ p, n, share: 1 - share, back: (v: V3) => v }, { p: q, n: turn.to(n), share, back: turn.back }].filter((s) => s.share > 0);
    },
  };
}

export type Look = (rest: V3, place: V3, n: V3, sky: number, flow: number, hollow: number, open: number, part?: number) => Sample;
/** Weather of the common wall by place, so that streaks and shade also meet at the rims. */
export function rimWeather(plain: CliffModule): (x: number, y: number) => [number, number, number, number] {
  const N = 32, sum = new Float32Array(N * N * 4), n = new Float32Array(N * N), P = plain.geometry.attributes.position, W = plain.geometry.attributes.weather;
  const wrap = (i: number) => ((i % N) + N) % N;
  for (let i = 0; i < P.count; i++) {
    const at = wrap(Math.floor((P.getX(i) / MODULE) * N)) + wrap(Math.floor((P.getY(i) / MODULE) * N)) * N;
    n[at]++;
    for (let c = 0; c < 4; c++) sum[at * 4 + c] += W.getComponent(i, c);
  }
  return (x, y) => {
    const out: [number, number, number, number] = [0, 0, 0, 0], i = Math.floor((x / MODULE) * N), k = Math.floor((y / MODULE) * N);
    let all = 0;
    for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) {
      const at = wrap(i + a) + wrap(k + b) * N, w = 1 / (1 + a * a + b * b);
      all += n[at] * w;
      for (let c = 0; c < 4; c++) out[c] += sum[at * 4 + c] * w;
    }
    return out.map((v) => v / (all || 1)) as typeof out;
  };
}
/** Lay a look on a module so that its pictures run on across every rim. */
export function tiledLook(module: CliffModule, look: Look, rim: ReturnType<typeof rimWeather>, top = false): Look {
  const M = MODULE, band = 0.9;
  return (_, place, n, ...weather) => {
    const total: Sample = { color: [0, 0, 0], normal: [0, 0, 0], rough: 0, open: 0 };
    const add = (p: V3, q: V3, w: number, numbers: number[], back: (v: V3) => V3) => {
      const rest: V3 = [p[0] + OFF[0], p[1] + OFF[1], p[2]], s = look(rest, rest, q, numbers[0], numbers[1], numbers[2], numbers[3]), m = back(s.normal);
      for (let c = 0; c < 3; c++) { total.color[c] += s.color[c] * w; total.normal[c] += m[c] * w; }
      total.rough += s.rough * w;
      total.open += s.open * w;
    };
    for (const { p, n: q, share, back } of module.walls(place, n)) {
      const dx = Math.min(p[0], M - p[0]), dy = top ? p[1] : Math.min(p[1], M - p[1]), near = 1 - step(0, band, Math.min(dx, dy)), common = near > 0 ? rim(p[0], p[1]) : weather, numbers = common.map((c, i) => weather[i]! + (c! - weather[i]!) * near);
      const wx = 0.5 * (1 - step(0, band, dx)), wy = 0.5 * (1 - step(0, band, dy)), x2 = p[0] < M / 2 ? p[0] + M : p[0] - M, y2 = p[1] < M / 2 ? p[1] + M : p[1] - M;
      add(p, q, share * (1 - wx) * (1 - wy), numbers, back);
      if (wx > 0) add([x2, p[1], p[2]], q, share * wx * (1 - wy), numbers, back);
      if (wy > 0) add([p[0], y2, p[2]], q, share * (1 - wx) * wy, numbers, back);
      if (wx > 0 && wy > 0) add([x2, y2, p[2]], q, share * wx * wy, numbers, back);
    }
    const l = Math.hypot(...total.normal) || 1;
    return { ...total, rough: clamp(total.rough), normal: total.normal.map((v) => v / l) as V3 };
  };
}
