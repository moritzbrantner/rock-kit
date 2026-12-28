// The bedding field. Layers are laid down flat, then folded, tilted and broken by faults. To learn which bed a point
// lies in, undo that history in reverse. Every rock in the kit asks the same field, so a bed runs on through
// neighbouring pieces, and a block that fell from a cliff still knows where it came from.
import { hash } from "./noise.ts";

const RAD = Math.PI / 180;

export type Fold = { /** metres from crest to crest */ wavelength: number; amplitude: number; /** degrees, the way the folds march */ azimuth: number; phase?: number };
export type Fault = {
  /** A point on the fault. */
  at: [number, number, number];
  /** Degrees. The fault slopes down towards this side. */
  toward: number;
  /** Degrees from the horizontal. */
  dip: number;
  /** Metres that the hanging wall slid down the fault. Negative pushes it up. */
  throw: number;
};
export type Structure = {
  /** Degrees from the horizontal. */
  dip: number;
  /** Degrees in plan, 0 = +X, 90 = +Z: the way the beds slope down. */
  toward: number;
  folds: Fold[];
  faults: Fault[];
};
export const flat: Structure = { dip: 0, toward: 0, folds: [], faults: [] };

/** One kind of layer in a style. */
export type Lithology = {
  name: string;
  /** How often it comes. */
  weight: number;
  /** Metres. */
  thickness: [number, number];
  /** 0 crumbles, 1 stands. */
  hardness: number;
  /** Multiplies the photograph's colour, linear. */
  tone: [number, number, number];
  /** Take the photograph of the bedding plane or of the soft bed instead of the face. */
  soft?: boolean;
  /** Joint spacing as a multiple of the thickness. */
  joints?: number;
  /** Hollows weathered out of this bed, 0..1. */
  hollows?: number;
};
export type Bed = { id: number; bottom: number; top: number; hardness: number; tone: [number, number, number]; kind: Lithology; soft: number };

const STEP = 0.25;

/** The pile of beds, thinnest detail first merged away by `least`. With `period`, it repeats after that many metres. */
export class Column {
  readonly beds: Bed[] = [];
  readonly from: number;
  readonly to: number;
  private readonly bins: Int32Array;

  constructor(readonly kinds: Lithology[], readonly seed: number, readonly options: { range?: [number, number]; period?: number; least?: number; scale?: number } = {}) {
    const { period, scale = 1, least = 0 } = options, [from, to] = period ? [0, period] : options.range ?? [-90, 130];
    this.from = from;
    this.to = to;
    const total = kinds.reduce((n, k) => n + k.weight, 0);
    let at = from, before = -1;
    for (let id = 0; at < to - 1e-6; id++) {
      // Beds of one kind do not follow each other. They would be one bed.
      let pick = 0, most = -1;
      const draw = hash(seed, id, 1) * (total - (before >= 0 && kinds.length > 1 ? kinds[before].weight : 0));
      let sum = 0;
      for (let k = 0; k < kinds.length; k++) {
        if (k === before && kinds.length > 1) continue;
        sum += kinds[k].weight;
        if (most < 0 && draw <= sum) { pick = k; most = k; }
      }
      const kind = kinds[pick], share = hash(seed, id, 2), [low, high] = kind.thickness;
      let thick = Math.max(least, low * (high / low) ** share * scale);
      // The last bed of a repeating pile fills what is left.
      if (at + thick > to - Math.max(least, low * scale)) thick = to - at;
      const drift = 0.9 + hash(seed, id, 3) * 0.2, warm = (hash(seed, id, 4) - 0.5) * 0.08;
      this.beds.push({ id, bottom: at, top: at + thick, kind, soft: kind.soft ? 1 : 0, hardness: Math.min(1, Math.max(0, kind.hardness + (hash(seed, id, 5) - 0.5) * 0.24)), tone: [kind.tone[0] * (drift + warm), kind.tone[1] * drift, kind.tone[2] * (drift - warm)] });
      at += thick;
      before = pick;
    }
    this.bins = new Int32Array(Math.ceil((to - from) / STEP) + 1);
    for (let i = 0, bed = 0; i < this.bins.length; i++) {
      while (bed < this.beds.length - 1 && this.beds[bed].top <= from + i * STEP) bed++;
      this.bins[i] = bed;
    }
  }

  /** Height inside one repeat of the pile. */
  wrap(s: number): number {
    const { from, to } = this;
    if (this.options.period) return from + ((((s - from) % (to - from)) + (to - from)) % (to - from));
    return s < from ? from : s > to ? to : s;
  }
  /** The bed at a stratigraphic height. */
  at(s: number): Bed {
    const h = this.wrap(s);
    let i = this.bins[Math.min(this.bins.length - 1, Math.floor((h - this.from) / STEP))];
    while (i < this.beds.length - 1 && this.beds[i].top <= h) i++;
    return this.beds[i];
  }
}

/** Where a point lay before the ground moved: `u` down the dip, `s` up through the beds, `v` along the strike. */
export type Place = { u: number; s: number; v: number };

export class Bedding {
  /** Unit axes of the tilted beds in the world: down the dip, up through the beds, along the strike. */
  readonly axes: [number[], number[], number[]];
  private readonly folds: { kx: number; kv: number; a: number; phase: number }[];
  private readonly faults: { at: number[]; n: number[]; d: number[]; slip: number }[];

  constructor(readonly structure: Structure, readonly column: Column) {
    const d = structure.dip * RAD, t = structure.toward * RAD, c = Math.cos(d), s = Math.sin(d), x = Math.cos(t), z = Math.sin(t);
    this.axes = [[c * x, -s, c * z], [s * x, c, s * z], [-z, 0, x]];
    this.folds = structure.folds.filter((f) => f.amplitude).map((f) => {
      const k = (Math.PI * 2) / f.wavelength, a = f.azimuth * RAD - t;
      return { kx: k * Math.cos(a), kv: k * Math.sin(a), a: f.amplitude, phase: (f.phase ?? 0) * RAD };
    });
    this.faults = structure.faults.filter((f) => f.throw).map((f) => {
      const a = f.toward * RAD, dip = f.dip * RAD, hx = Math.cos(a), hz = Math.sin(a);
      return { at: f.at, n: [hx * Math.sin(dip), Math.cos(dip), hz * Math.sin(dip)], d: [hx * Math.cos(dip), -Math.sin(dip), hz * Math.cos(dip)], slip: f.throw };
    });
  }

  /** Undo the faults, then the tilt, then the folds. */
  place(x: number, y: number, z: number, out: Place = { u: 0, s: 0, v: 0 }): Place {
    for (const { at, n, d, slip } of this.faults) {
      if ((x - at[0]) * n[0] + (y - at[1]) * n[1] + (z - at[2]) * n[2] > 0) {
        x -= d[0] * slip;
        y -= d[1] * slip;
        z -= d[2] * slip;
      }
    }
    const [a, b, c] = this.axes;
    out.u = x * a[0] + y * a[1] + z * a[2];
    out.v = x * c[0] + y * c[1] + z * c[2];
    let s = x * b[0] + y * b[1] + z * b[2];
    for (const f of this.folds) s -= f.a * Math.sin(out.u * f.kx + out.v * f.kv + f.phase);
    out.s = s;
    return out;
  }
  /** Metres to the nearest fault. The rock beside it is crushed. */
  crushed(x: number, y: number, z: number): number {
    let near = Infinity;
    for (const { at, n } of this.faults) near = Math.min(near, Math.abs((x - at[0]) * n[0] + (y - at[1]) * n[1] + (z - at[2]) * n[2]));
    return near;
  }
  /** Up through the beds at a point, a unit vector in the world. */
  normal(x: number, y: number, z: number): [number, number, number] {
    const e = 0.02, p = this.place(x, y, z).s;
    const n: [number, number, number] = [this.place(x + e, y, z).s - p, this.place(x, y + e, z).s - p, this.place(x, y, z + e).s - p], l = Math.hypot(...n) || 1;
    return [n[0] / l, n[1] / l, n[2] / l];
  }
  bed(x: number, y: number, z: number): Bed {
    return this.column.at(this.place(x, y, z).s);
  }
  /** For the shader: the same history as plain numbers. */
  numbers() {
    return { axes: this.axes, folds: this.folds, faults: this.faults };
  }
}
