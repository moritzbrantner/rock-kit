// The look of a rock at one point, worked out without a GPU. It follows the shader in `material.ts` line by line, so
// that a file made for a game shows the same rock as the page. Change both together.
import type { Weather } from "./material.ts";
import type { Bedding, Place } from "./strata.ts";
import type { Style } from "./styles.ts";

type V3 = [number, number, number];
const linear = Float32Array.from({ length: 256 }, (_, i) => { const c = i / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
const clamp = (x: number, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
/** GLSL's smoothstep, which also runs downwards. */
const smoothstep = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const grey = (c: V3) => c[0] * 0.3 + c[1] * 0.55 + c[2] * 0.15;
const fract = (x: number) => x - Math.floor(x);
const hash = (x: number, y: number) => fract(Math.sin(x * 127.1 + y * 311.7) * 43758.5453);
const noise = (x: number, y: number) => {
  const i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, u = a * a * (3 - 2 * a), v = b * b * (3 - 2 * b);
  return mix(mix(hash(i, j), hash(i + 1, j), u), mix(hash(i, j + 1), hash(i + 1, j + 1), u), v);
};

/** A repeating picture with smaller copies of itself. */
export class Picture {
  readonly levels: { size: number; data: Float32Array }[] = [];
  readonly mean: V3;
  constructor(size: number, pixels: Uint8Array, colour: boolean) {
    const data = new Float32Array(size * size * 3), channels = pixels.length / (size * size);
    for (let i = 0; i < size * size; i++) for (let c = 0; c < 3; c++) data[i * 3 + c] = colour ? linear[pixels[i * channels + c]] : (pixels[i * channels + c] / 255) * 2 - 1;
    this.levels.push({ size, data });
    while (this.levels.at(-1)!.size > 1) {
      const from = this.levels.at(-1)!, n = from.size / 2, next = new Float32Array(n * n * 3);
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) for (let c = 0; c < 3; c++) {
        const p = (y * 2 * from.size + x * 2) * 3 + c;
        next[(y * n + x) * 3 + c] = (from.data[p] + from.data[p + 3] + from.data[p + from.size * 3] + from.data[p + from.size * 3 + 3]) / 4;
      }
      this.levels.push({ size: n, data: next });
    }
    this.mean = [...this.levels.at(-1)!.data] as V3;
  }
  /** `u` and `v` in repeats, as glTF counts them. `step` is the size of a sample in repeats. */
  at(u: number, v: number, step: number, out: V3): V3 {
    const { size, data } = this.levels[clamp(Math.round(Math.log2(Math.max(1, step * this.levels[0].size))), 0, this.levels.length - 1)];
    const x = fract(u) * size - 0.5, y = fract(v) * size - 0.5, i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j;
    const x0 = (i + size) % size, x1 = (i + 1) % size, y0 = (j + size) % size, y1 = (j + 1) % size;
    for (let c = 0; c < 3; c++) {
      const p = data[(y0 * size + x0) * 3 + c], q = data[(y0 * size + x1) * 3 + c], r = data[(y1 * size + x0) * 3 + c], s = data[(y1 * size + x1) * 3 + c];
      out[c] = (p + (q - p) * a) * (1 - b) + (r + (s - r) * a) * b;
    }
    return out;
  }
}
export type Pictures = (name: string) => { color: Picture; normal: Picture; span: number };

export type Sample = { color: V3; /** in the world */ normal: V3; rough: number; open: number };

/** Prepare a style for sampling. `grain` is the size of a texel in metres. */
export function surface(style: Style, bedding: Bedding, pictures: Pictures, weather: Weather, grain: number) {
  const { look, growth } = style, face = pictures(look.face), plane = pictures(look.plane), moss = pictures("moss"), lichen = pictures("lichen");
  const [A, B, C] = bedding.axes, q: Place = { u: 0, s: 0, v: 0 }, c: V3 = [0, 0, 0], t: V3 = [0, 0, 0], color: V3 = [0, 0, 0], n: V3 = [0, 0, 0], bump = style.fabric.recess * 0.5;
  const { column } = bedding, way = [Math.cos((weather.light * Math.PI) / 180), Math.sin((weather.light * Math.PI) / 180)], tide = weather.water > -1000;
  /** `rest` is where the point lay in the ground, `place` where it is now, `N` its smooth normal in both. */
  return (rest: V3, place: V3, N: V3, sky: number, flow: number, hollow: number, open: number): Sample => {
    bedding.place(rest[0], rest[1], rest[2], q);
    const m: V3 = [N[0] * A[0] + N[1] * A[1] + N[2] * A[2], N[0] * B[0] + N[1] * B[1] + N[2] * B[2], N[0] * C[0] + N[1] * C[1] + N[2] * C[2]];
    let wx = Math.abs(m[0]) ** 5, wy = Math.abs(m[1]) ** 5, wz = Math.abs(m[2]) ** 5;
    const sum = wx + wy + wz;
    wx /= sum; wy /= sum; wz /= sum;
    const bed = column.at(q.s), softness = bed.soft;
    color.fill(0);
    n[0] = m[0]; n[1] = m[1]; n[2] = m[2];
    let g = 0;
    const px = 1 / face.span, py = (1 + softness * 1.3) / face.span, lay = (u: number, v: number, photo: typeof face, tone: V3, w: number, step: number, to: [number, number]) => {
      photo.color.at(u, v, step, c);
      photo.normal.at(u, v, step, t);
      for (let k = 0; k < 3; k++) color[k] += c[k] * tone[k] * w;
      g += grey([c[0] / photo.color.mean[0], c[1] / photo.color.mean[1], c[2] / photo.color.mean[2]]) * w;
      n[to[0]] += t[0] * look.relief * w;
      n[to[1]] += t[1] * look.relief * w;
    };
    if (wx > 0.015) lay(q.v * px, q.s * py, face, look.faceTone, wx, grain * px, [2, 1]);
    if (wz > 0.015) lay(q.u * px + 0.37, q.s * py + 0.37, face, look.faceTone, wz, grain * px, [0, 1]);
    if (wy > 0.015) lay(q.u / plane.span, q.v / plane.span, plane, look.planeTone, wy, grain / plane.span, [0, 2]);
    const flat = wy > Math.max(wx, wz), sx = flat ? q.u : wx > wz ? q.v : q.u, sy = flat ? q.v : q.s, over = (p: V3) => grey([p[0] / plane.color.mean[0], p[1] / plane.color.mean[1], p[2] / plane.color.mean[2]]);
    const large = over(plane.color.at((sx * 0.8 + sy * 0.6) * 0.121, (sy * 0.8 - sx * 0.6) * 0.121, grain * 0.121, c));
    // A baked texel is too coarse for the finest grain, so only half of its colour is kept.
    const grain2 = over(plane.color.at(sx * 2.7, sy * 2.7, grain * 2.7, c));
    plane.normal.at(sx * 2.7, sy * 2.7, grain * 2.7, t);
    const [f0, f1] = flat ? [0, 2] : wx > wz ? [2, 1] : [0, 1];
    n[f0] += t[0] * 0.55;
    n[f1] += t[1] * 0.55;
    const shade = mix(1, large, 0.5) * mix(1, grain2, 0.45);
    for (let k = 0; k < 3; k++) color[k] *= shade * bed.tone[k];
    const steep = 1 - Math.abs(m[1]);
    if (look.lamina[0]) {
      const slant = (((bed.id * 97) % 255) / 255 - 0.5) * 0.7 * (1 - softness), at = (q.s + (q.u + q.v * 0.4) * slant) / look.lamina[1], fade = 1 - smoothstep(0.35, 1, grain / look.lamina[1]);
      const k = 1 + look.lamina[0] * steep * ((noise(at, 3.5) - 0.5) * 0.5 * fade + (noise(at * 0.31, 9.5) - 0.5) * 0.6);
      for (let i = 0; i < 3; i++) color[i] *= k;
      n[1] += look.lamina[0] * steep * fade * (noise(at + 0.4, 3.5) - noise(at - 0.4, 3.5)) * 0.8;
    }
    const above = column.at(q.s + 0.05).hardness, below = column.at(q.s - 0.05).hardness;
    n[1] -= (above - below) * bump * steep;
    const under = 1 - 0.45 * steep * Math.max(0, above - bed.hardness) - 0.25 * softness * steep;
    for (let k = 0; k < 3; k++) color[k] *= under;

    const lum = clamp(g * large, 0, 2), up = N[1], ax = Math.abs(N[0]), ay = Math.abs(N[1]), az = Math.abs(N[2]);
    const lu = ay > Math.max(ax, az) ? place[0] : ax > az ? place[2] : place[0], lv = ay > Math.max(ax, az) ? place[2] : place[1], across = ax > az ? place[2] : place[0];
    const drip = noise(across * 3.1, place[1] * 0.13) * 0.6 + noise(across * 9.7, place[1] * 0.35 + 7) * 0.4;
    const streak = weather.rain * smoothstep(0.62, 0.2, up) * smoothstep(1 - flow * 1.15, 1.35 - flow * 1.15, drip + 0.25), dirt = mix(1, 0.72, weather.rain * hollow * 0.8);
    for (let k = 0; k < 3; k++) color[k] *= mix(1, growth.streak[k], streak * 0.9) * dirt;

    const aspect = 0.5 + 0.5 * (N[0] * way[0] + N[2] * way[1]);
    lichen.color.at(lu / lichen.span, lv / lichen.span, grain / lichen.span, c);
    const p = grey(c), spots = clamp(1.25 - p * 2.1 + (noise(lu * 0.7, lv * 0.7) - 0.5) * 0.7);
    const dry = place[1] - weather.water, splash = smoothstep(weather.tide * 0.9, weather.tide * 1.6, dry);
    const grows = weather.lichen * mix(0.25, 1, aspect) * smoothstep(0.2, 0.75, sky) * (1 - 0.7 * flow) * splash, crusted = smoothstep(1.02 - grows, 1.2 - grows, spots) * 0.8;
    const zone = tide ? smoothstep(weather.tide * 5.5, weather.tide * 2.2, dry) : 0.35, gold = smoothstep(0.45, 0.62, noise(lu * 0.43 + 31, lv * 0.43 + 31) * 0.6 + zone * 0.5), dull = [0.42, 0.44, 0.36];
    const dark = mix(1, clamp(grey(color) * 5, 0.25, 1), 0.75);
    for (let k = 0; k < 3; k++) color[k] = mix(color[k], mix(dull[k], growth.lichen[k], gold) * (0.55 + 0.9 * p) * dark, crusted);

    const wetness = 0.55 * hollow + 0.45 * flow + 0.25 * smoothstep(0.3, 0.9, up) * open;
    const moist = weather.moss * wetness * mix(1.35, 0.75, aspect) * smoothstep(-0.35, 0.35, up + 0.25) * smoothstep(0.05, 0.3, sky) * splash;
    const cushion = smoothstep(0.42, 0.6, moist * 1.7 + (0.5 - lum * 0.5) * 0.5 + (noise(lu * 1.3, lv * 1.3) - 0.5) * 0.35);
    moss.color.at(lu / moss.span, lv / moss.span, grain / moss.span, c);
    for (let k = 0; k < 3; k++) color[k] = mix(color[k], c[k] * growth.moss[k], cushion);
    let rough = mix(look.roughness + (0.5 - clamp(lum)) * 0.12, 0.96, Math.max(cushion, crusted * 0.9));

    const lap = dry - weather.tide * (noise(across * 0.6, 4) * 0.5 + noise(lu * 2.1, lv * 2.1) * 0.35 + 0.25), soaked = smoothstep(weather.tide * 0.35, -weather.tide * 0.15, lap), algae = smoothstep(weather.tide * 0.9, 0, lap) * 0.75;
    const wet = Math.max(soaked, weather.wet * Math.max(open, flow) * (1 - 0.6 * cushion)), weed = [0.42, 0.4, 0.34];
    for (let k = 0; k < 3; k++) color[k] *= mix(1, weed[k], algae) * mix(1, 0.5, wet);
    rough = mix(rough, 0.22 + 0.25 * lum * 0.5, wet * 0.85);
    for (let k = 0; k < 3; k++) n[k] = mix(n[k], m[k], cushion * 0.6);

    const slope = up + (0.5 - lum * 0.5) * 0.22 + (noise(lu * 2.3, lv * 2.3) - 0.5) * 0.16 + hollow * 0.2;
    const snow = weather.snow > 0.001 ? smoothstep(0.98 - weather.snow * 0.72, 1.1 - weather.snow * 0.72, slope) * smoothstep(0.15, 0.55, open) * (1 - soaked) : 0, white = [0.8, 0.84, 0.9];
    for (let k = 0; k < 3; k++) { color[k] = mix(color[k], white[k] * 0.96, snow); n[k] = mix(n[k], m[k], snow * 0.85); }
    rough = mix(rough, 0.62, snow);

    const w: V3 = [n[0] * A[0] + n[1] * B[0] + n[2] * C[0], n[0] * A[1] + n[1] * B[1] + n[2] * C[1], n[0] * A[2] + n[1] * B[2] + n[2] * C[2]], l = Math.hypot(w[0], w[1], w[2]) || 1;
    return { color: [color[0], color[1], color[2]], normal: [w[0] / l, w[1] / l, w[2] / l], rough: clamp(rough, 0.04, 1), open: mix(0.26, 1, sky) * mix(1, 0.72, hollow) };
  };
}
export const encode = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
