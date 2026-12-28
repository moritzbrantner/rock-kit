// How a rock breaks. Beds, joints and cooling columns divide the ground into blocks. A rock's surface is an outline
// (any signed distance) that is then taken away block by block: each one stands proud or back, soft beds weather in,
// corners wear round, water widens the cracks. So ledges, chimneys and columns come from the same rule everywhere.
import { clamp, fbm, hash, noise, step } from "./noise.ts";
import type { Bed, Bedding, Place } from "./strata.ts";

/** Metres to an outline, negative inside. It must not change faster than the point moves. */
export type Outline = (x: number, y: number, z: number) => number;

export type Fabric = {
  /** Blocks between two sets of joints, or cooling columns. */
  pattern: "joints" | "columns";
  /** Metres: the smallest and largest distance between joints, or the width of a column. */
  spacing: [number, number];
  /** Metres by which blocks stand proud of or behind each other. */
  setback: number;
  /** Share of the blocks that have fallen out, and how deep the gap is. */
  fallen: [number, number];
  /** 0 cuts the outline straight through the blocks, 1 keeps or drops each block whole. */
  whole: number;
  /** How far the worst bed weathers back, in metres. */
  recess: number;
  /** Radius of worn corners in metres. */
  round: number;
  /** Open cracks: depth and width in metres. */
  crack: [number, number];
  /** Great joints through all beds: distance apart, depth, width. */
  master?: [number, number, number];
  /** Rills that rain dissolves down steep faces: depth and distance apart. */
  flutes?: [number, number];
  /** Metres of unevenness on every face. */
  rough: number;
  /** Lengths of a column between its cross breaks. */
  sections?: [number, number];
};

type Site = { x: number; y: number; walls: Float64Array | undefined; i: number; j: number };

export type Block = { bed: Bed; /** a number that names the block */ id: number; /** metres to the nearest side of the block */ wall: number };

export type RockOptions = {
  seed?: number;
  /** Size of the mesh's cells. Blocks that it cannot show are left out. */
  cell?: number;
  /** 0..2: how much the hardness of the beds shows. */
  contrast?: number;
  /** 0..1: how far joints open and blocks fall. Loose stones are one block, so they have little. */
  jointed?: number;
  /** 0..1.5: how strongly corners are worn. */
  worn?: number;
  /** Repeat after these metres along u and s, for modules that fit in any order. */
  wrap?: { u: number; s: number };
  /** 0..1 at a place: 0 keeps the shared pattern, 1 lets this rock differ. For the rims of modules. */
  own?: (u: number, s: number) => number;
  /** Seed for what differs. */
  ownSeed?: number;
};

export class Rock {
  readonly seed: number;
  readonly cell: number;
  /** An outline that lies farther away than this from a point says enough about it. */
  readonly reach: number;
  private readonly at: Place = { u: 0, s: 0, v: 0 };
  private readonly sites = new Map<number, Site>();
  // The block found last: its walls and its middle, and the distances to them.
  private wu = 0; private wv = 0; private ws = 0; private du = 0; private dv = 0; private ds = 0; private name = 0; private ju = 0; private jv = 0;

  constructor(readonly fabric: Fabric, readonly bedding: Bedding, readonly options: RockOptions = {}) {
    this.seed = options.seed ?? 1;
    this.cell = options.cell ?? 0;
    const f = fabric, j = options.jointed ?? 1;
    const across = f.whole * (f.pattern === "columns" ? f.spacing[1] * 0.6 + (f.sections?.[1] ?? 0) * 0.5 : f.spacing[1] * 0.71 + 0.6);
    this.reach = f.setback + f.fallen[1] * j + f.recess * (options.contrast ?? 1) + f.round * 1.5 + f.crack[0] * j + (f.master?.[1] ?? 0) * j + (f.flutes?.[0] ?? 0) + f.rough * 2 + across;
  }

  private joints(bed: Bed, p: Place) {
    const { spacing } = this.fabric, { wrap } = this.options, thick = bed.top - bed.bottom;
    let size = clamp(thick * (bed.kind.joints ?? 1.4), Math.max(spacing[0], this.cell * 3.2), Math.max(spacing[1], this.cell * 4));
    let n = 0;
    if (wrap) {
      n = Math.max(1, Math.round(wrap.u / size));
      size = wrap.u / n;
    }
    // Each bed has joints of its own, because they stop at a weak layer.
    const shift = wrap ? hash(bed.id, this.seed, 7) * size : hash(bed.id, this.seed, 7) * 50;
    let u = p.u + shift, v = p.v + hash(bed.id, this.seed, 8) * 50;
    if (!wrap) {
      u += noise(p.v * 0.13, p.s * 0.05, bed.id, this.seed + 5) * size * 0.45;
      v += noise(p.u * 0.13, p.s * 0.05, bed.id, this.seed + 6) * size * 0.45;
    }
    const line = (k: number, row: number, salt: number, period: number) => k + (hash(period ? ((k % period) + period) % period : k, row, bed.id + salt * 131, this.seed) - 0.5) * 0.62;
    const find = (x: number, row: number, salt: number, period: number): [number, number, number] => {
      let k = Math.floor(x), low = line(k, row, salt, period);
      if (x < low) { k--; low = line(k, row, salt, period); }
      let high = line(k + 1, row, salt, period);
      if (x >= high) { k++; low = high; high = line(k + 1, row, salt, period); }
      return [k, low, high];
    };
    const [a, low, high] = find(u / size, 0, 1, n), depth = size * 1.15, ka = n ? ((a % n) + n) % n : a;
    const [b, near, far] = find(v / depth + hash(ka, bed.id, this.seed, 9), ka, 2, 0);
    const uu = u / size, vv = v / depth + hash(ka, bed.id, this.seed, 9);
    this.wu = Math.min(uu - low, high - uu) * size;
    this.wv = Math.min(vv - near, far - vv) * depth;
    this.du = ((low + high) / 2 - uu) * size;
    this.dv = ((near + far) / 2 - vv) * depth;
    this.ju = ka;
    this.jv = b;
    const s = this.bedding.column.wrap(p.s);
    this.ws = Math.min(s - bed.bottom, bed.top - s);
    this.ds = (bed.bottom + bed.top) / 2 - s;
    this.name = Math.floor(hash(ka, b, bed.id, this.seed) * 1e9);
  }

  private site(i: number, j: number, size: number, period: number): Site {
    const key = i * 65536 + j;
    let site = this.sites.get(key);
    if (!site) {
      const h = period ? ((i % period) + period) % period : i;
      site = { i, j, x: (i + (j & 1) * 0.5 + (hash(h, j, this.seed, 21) - 0.5) * 0.52) * size, y: (j * 0.866 + (hash(h, j, this.seed, 22) - 0.5) * 0.52) * size, walls: undefined };
      this.sites.set(key, site);
    }
    return site;
  }
  private columns(bed: Bed, p: Place) {
    const { fabric, options: { wrap } } = this;
    let size = Math.max(fabric.spacing[0], this.cell * 3), n = 0;
    if (wrap) {
      n = Math.max(1, Math.round(wrap.u / size));
      size = wrap.u / n;
    }
    const j0 = Math.round(p.v / size / 0.866);
    let best: Site | undefined, least = Infinity;
    for (let j = j0 - 1; j <= j0 + 1; j++) {
      const i0 = Math.round(p.u / size - (j & 1) * 0.5);
      for (let i = i0 - 1; i <= i0 + 1; i++) {
        const s = this.site(i, j, size, n), d = (s.x - p.u) ** 2 + (s.y - p.v) ** 2;
        if (d < least) { least = d; best = s; }
      }
    }
    const site = best!;
    if (!site.walls) {
      const walls: number[] = [];
      for (let j = site.j - 2; j <= site.j + 2; j++) for (let i = site.i - 3; i <= site.i + 3; i++) {
        if (i === site.i && j === site.j) continue;
        const o = this.site(i, j, size, n), dx = o.x - site.x, dy = o.y - site.y, l = Math.hypot(dx, dy);
        if (l < size * 2.4) walls.push(dx / l, dy / l, l / 2);
      }
      site.walls = Float64Array.from(walls);
    }
    let wall = Infinity;
    const x = p.u - site.x, y = p.v - site.y;
    for (let k = 0; k < site.walls.length; k += 3) wall = Math.min(wall, site.walls[k + 2] - x * site.walls[k] - y * site.walls[k + 1]);
    this.wu = wall;
    this.wv = Infinity;
    this.du = -x;
    this.dv = -y;
    const own = n ? ((site.i % n) + n) % n : site.i;
    this.ju = own;
    this.jv = site.j;
    // Cross breaks, at heights of the column's own, but never through a weak bed.
    const s = this.bedding.column.wrap(p.s), thick = bed.top - bed.bottom, [low, high] = fabric.sections ?? [1, 2], piece = (low + high) / 2;
    const count = Math.max(1, Math.round(thick / piece)), h = thick / count, cut = (k: number) => (k <= 0 || k >= count ? k : k + (hash(own, site.j, k + bed.id * 64, this.seed + 3) - 0.5) * 0.8);
    const t = (s - bed.bottom) / h;
    let k = Math.floor(t);
    if (t < cut(k)) k--;
    else if (t >= cut(k + 1)) k++;
    const a = cut(k), b = cut(k + 1);
    this.ws = Math.min(t - a, b - t) * h;
    this.ds = ((a + b) / 2 - t) * h;
    this.name = Math.floor(hash(own, site.j, bed.id * 64 + k, this.seed) * 1e9);
  }

  private find(x: number, y: number, z: number): Bed {
    const p = this.bedding.place(x, y, z, this.at), bed = this.bedding.column.at(p.s);
    if (this.fabric.pattern === "columns" && !bed.soft) this.columns(bed, p);
    else this.joints(bed, p);
    return bed;
  }

  /** The block a point belongs to. */
  block(x: number, y: number, z: number): Block {
    const bed = this.find(x, y, z);
    return { bed, id: this.name, wall: Math.min(this.wu, this.wv, this.ws) };
  }

  /** Noise with so many waves per metre along u and s. In a repeating wall the waves are fitted to the repeat. */
  private waves(u: number, s: number, third: number, ku: number, ks: number, seed: number): number {
    const { u: pu, s: ps } = this.options.wrap!, nu = Math.max(1, Math.round(pu * ku)), ns = Math.max(1, Math.round(ps * ks));
    return noise((u * nu) / pu, (s * ns) / ps, third, seed, nu, ns);
  }

  /** Metres to the weathered surface, negative in rock. */
  distance(outline: Outline, x: number, y: number, z: number): number {
    const f = this.fabric, o = this.options, joint = o.jointed ?? 1, worn = o.worn ?? 1;
    const bed = this.find(x, y, z), { u, s } = this.at, own = o.own ? o.own(u, s) : 1;
    const columns = f.pattern === "columns" && !bed.soft;
    const whole = (columns ? f.whole : f.whole * (f.pattern === "columns" ? 0 : 1)) * joint;
    let e: number;
    if (whole > 0) {
      const [a, b, c] = this.bedding.axes, du = this.du * whole, ds = this.ds * whole, dv = this.dv * whole;
      e = outline(x + a[0] * du + b[0] * ds + c[0] * dv, y + a[1] * du + b[1] * ds + c[1] * dv, z + a[2] * du + b[2] * ds + c[2] * dv);
    } else e = outline(x, y, z);

    // What this block has lost.
    const { ju, jv } = this, shared = this.seed + 40, apart = (o.ownSeed ?? this.seed) + 40;
    const chance = (salt: number) => {
      const a = hash(ju, jv, bed.id * 8 + salt, shared);
      return own >= 1 && apart === shared ? a : a + (hash(ju, jv, bed.id * 8 + salt, apart) - a) * own;
    };
    // A column is one piece from top to bottom, whatever breaks across it.
    e += (chance(1) - 0.35) * f.setback * joint;
    if (chance(2) < f.fallen[0]) e += f.fallen[1] * joint * (0.4 + 0.6 * chance(3));
    e += f.recess * (o.contrast ?? 1) * (1 - bed.hardness) ** 1.3;
    if (e > this.reach || e < -this.reach - 1) return e;

    const wall = Math.min(this.wu, this.wv);
    if (f.crack[0]) e += f.crack[0] * joint * Math.exp(-wall / f.crack[1]);
    if (f.master && joint > 0) {
      const [every, depth, width] = f.master, k = Math.round(u / every);
      let near = Infinity;
      // Modules meet in a great joint, so that the seam is where a crack belongs.
      if (o.wrap) near = Math.abs(u - Math.round(u / o.wrap.u) * o.wrap.u);
      else {
        const wander = noise(this.at.v * 0.1, s * 0.12, 3, this.seed + 9) * 1.2;
        for (let i = k - 1; i <= k + 1; i++) near = Math.min(near, Math.abs(u + wander - (i + (hash(i, this.seed, 12) - 0.5) * 0.7) * every));
      }
      e += depth * joint * Math.exp(-((near / width) ** 2));
    }
    if (f.flutes && bed.hardness > 0.5) {
      const [depth, apartness] = f.flutes, k = 1 / apartness;
      const n = o.wrap ? this.waves(u, s, z * 0.4 * k, k, k * 0.1, 77) : noise(x * k, y * k * 0.1, z * k, this.seed + 77);
      e += depth * (1 - Math.min(1, Math.abs(n) * 3.2)) ** 1.5;
    }
    if (bed.kind.hollows) {
      const k = 1.5, n = o.wrap ? this.waves(u, s, z * k, 1.5, 2, 31) : noise(x * k, y * k * 1.35, z * k, this.seed + 31);
      e += bed.kind.hollows * 0.55 * step(0.12, 0.5, n);
    }
    if (f.rough) e += f.rough * 2 * (o.wrap ? this.waves(u, s, z, 1, 1, 55) * 0.5 + this.waves(u, s, z * 2, 2, 2, 56) * 0.25 : fbm(x * 0.9, y * 0.9, z * 0.9, this.seed + 55, 3));

    // Round the block's own corners, less and less towards the inside, where nothing wears it.
    const wu = this.wu, wv = this.wv, ws = this.ws;
    const r = Math.min(f.round * worn, (wall === Infinity ? 1 : wall + 1) , 4) * clamp(1.2 + e / (f.round * 0.9 + 0.1));
    let d: number;
    if (r > 1e-3) {
      const qe = Math.max(e + r, 0), qu = Math.max(r - wu, 0) * joint, qv = Math.max(r - wv, 0) * joint, qs = Math.max(r - ws, 0) * joint;
      d = Math.min(Math.max(e, -wu, -wv, -ws) + r, 0) + Math.sqrt(qe * qe + qu * qu + qv * qv + qs * qs) - r;
    } else d = e;
    // Two blocks meet in a wall. Near it, the wall is what a mesh has to find.
    if (joint > 0) {
      const w = Math.min(wu, wv, ws) + 1e-4;
      if (d > w) d = w;
      else if (d < -w) d = -w;
    }
    return d;
  }
}
