// Rock that breaks out of the ground. The ground can be a height function or any closed mesh. The outcrop is the part
// of the bedrock that stands above it, so its ledges follow the dip of the beds and not the slope. It always reaches
// below the ground, and the ground banks up against it, so there is no gap and no cut to see.
import * as THREE from "three";
import { MeshBVH } from "three-mesh-bvh";
import { type Outline, Rock } from "./fabric.ts";
import { contour, keepBodies, subset } from "./mesh.ts";
import { clamp, fbm, hash, noise, step } from "./noise.ts";
import { toppling } from "./stand.ts";
import type { Bedding } from "./strata.ts";
import type { Style } from "./styles.ts";
import { type Block, type Shape, sizeOf } from "./talus.ts";

export interface Host {
  /** Metres above the surface, negative below it. */
  above(x: number, y: number, z: number): number;
  /** Straight away from the ground. */
  up(x: number, y: number, z: number): [number, number, number];
}

export function terrainHost(height: (x: number, z: number) => number): Host {
  const slope = (x: number, z: number) => {
    const e = 0.15;
    return [(height(x + e, z) - height(x - e, z)) / (2 * e), (height(x, z + e) - height(x, z - e)) / (2 * e)];
  };
  return {
    above(x, y, z) {
      const [a, b] = slope(x, z);
      return (y - height(x, z)) / Math.sqrt(1 + a * a + b * b);
    },
    up(x, _, z) {
      const [a, b] = slope(x, z), l = Math.sqrt(1 + a * a + b * b);
      return [-a / l, 1 / l, -b / l];
    },
  };
}

/** Any mesh with an inside. Its triangles must be in world coordinates. */
export function meshHost(geometry: THREE.BufferGeometry): Host {
  const bvh = new MeshBVH(geometry, { indirect: true }), p = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), hit = { point: new THREE.Vector3(), distance: 0, faceIndex: 0 };
  if (!geometry.attributes.normal) geometry.computeVertexNormals();
  const index = geometry.index!, position = geometry.attributes.position, normals = geometry.attributes.normal, bary = new THREE.Vector3();
  const nearest = (x: number, y: number, z: number) => {
    bvh.closestPointToPoint(p.set(x, y, z), hit);
    const f = hit.faceIndex * 3, i = index.getX(f), j = index.getX(f + 1), k = index.getX(f + 2);
    THREE.Triangle.getBarycoord(hit.point, a.fromBufferAttribute(position, i), b.fromBufferAttribute(position, j), c.fromBufferAttribute(position, k), bary);
    n.set(0, 0, 0).addScaledVector(a.fromBufferAttribute(normals, i), bary.x).addScaledVector(b.fromBufferAttribute(normals, j), bary.y).addScaledVector(c.fromBufferAttribute(normals, k), bary.z).normalize();
  };
  return {
    above(x, y, z) {
      nearest(x, y, z);
      return p.sub(hit.point).dot(n) < 0 ? -hit.distance : hit.distance;
    },
    up(x, y, z) {
      nearest(x, y, z);
      return [n.x, n.y, n.z];
    },
  };
}

export type OutcropOptions = {
  seed?: number;
  cell?: number;
  /** Middle of the outcrop, on or near the surface. */
  at: [number, number, number];
  /** Metres: along the strike of the beds, and across it. */
  size: [number, number];
  /** Metres that it stands above the ground at its best place. */
  height: number;
  /** How deep it reaches into the ground. */
  bury?: number;
};
export type Outcrop = {
  geometry: THREE.BufferGeometry;
  /** Metres by which the ground rises here to lie against the rock. */
  bank(x: number, y: number, z: number): number;
  rock: Rock;
  outline: Outline;
};

/** Lets the bedrock stand out of the ground at one place. */
export function outcrop(style: Style, bedding: Bedding, host: Host, options: OutcropOptions): Outcrop {
  const { seed = 1, cell = 0.16, at, size: [long, wide], height, bury = Math.max(0.6, height * 0.22) } = options;
  // A small outcrop has no room for the deep gaps of a cliff, or it would come apart.
  const f = style.fabric, small = clamp(Math.min(long, wide, height * 2) / 11, 0.25, 1), half = 0.5 + 0.5 * small;
  const build = (turn: number) => new Rock({ ...f, spacing: [f.spacing[0], f.spacing[1] * half], setback: f.setback * half, fallen: [f.fallen[0], f.fallen[1] * half], recess: f.recess * small, round: f.round * half, crack: [f.crack[0] * half, f.crack[1]], master: f.master && [f.master[0] * 0.55, f.master[1] * 0.6 * small, f.master[2] * 0.7] }, bedding, { seed: seed + turn * 131, cell });
  let rock = build(0);
  const up = new THREE.Vector3(...host.up(...at));
  // Along the strike of the beds, across it on the ground, and up from the ground.
  const strike = new THREE.Vector3(...bedding.axes[2] as [number, number, number]).projectOnPlane(up).normalize(), across = new THREE.Vector3().crossVectors(up, strike);
  const beds = new THREE.Vector3(...bedding.axes[1] as [number, number, number]);
  // Beds that rise to one side end there in a steep face, and slope into the ground on the other. That is a scarp.
  const rise = beds.dot(across), steep = THREE.MathUtils.clamp(rise / Math.max(0.12, beds.dot(up)), -1.1, 1.1);
  const outline: Outline = (x, y, z) => {
    const dx = x - at[0], dy = y - at[1], dz = z - at[2], a = dx * strike.x + dy * strike.y + dz * strike.z, b = dx * across.x + dy * across.y + dz * across.z, h = host.above(x, y, z);
    const wander = fbm(a * 0.35 + 3, b * 0.35, h * 0.12, seed + 3, 3), ends = Math.abs(a) / (long / 2), sides = b / (wide / 2);
    // The crest runs along the strike, dips here and there, and leans with the beds.
    const crest = height * (0.62 + 0.55 * noise(a * 0.42, 0, 0, seed + 5) + 0.45) * (1 - ends ** 3) - Math.max(0, sides * Math.sign(steep || 1)) * height * Math.min(1, Math.abs(steep)) * 0.9;
    const edge = (Math.hypot(ends, sides) - 1) * Math.min(long, wide) * 0.5 + h * 0.2;
    return Math.max(h - Math.min(height, crest), edge) * 0.85 + wander * 0.9;
  };
  // Down to the depth it is buried, the rock is simply there. Below that, nobody will ever look.
  const reach = Math.max(long, wide) / 2 + height * 0.5 + 1, box = [0, 1, 2].map((i) => {
    const v = Math.abs(strike.getComponent(i)) * (long / 2 + 1) + Math.abs(across.getComponent(i)) * (wide / 2 + 1), u = up.getComponent(i);
    return [at[i] - Math.min(reach, v) - Math.max(0, -u) * (height + 1) - Math.max(0, u) * (bury + 1.5) - 1.4, at[i] + Math.min(reach, v) + Math.max(0, u) * (height + 1) + Math.max(0, -u) * (bury + 1.5) + 1.4];
  });
  const slack = [0, 1, 2].map((i) => (i === 1 ? 1 : 0) * reach * Math.sqrt(1 - up.y * up.y));
  // A short high outcrop falls away steeply, and there the outline changes faster than the point moves.
  const steepest = Math.hypot(1, (height * 5) / long) + 0.3;
  // Seen from the outcrop, with its own up as up, take away what would tip over.
  const M = new THREE.Matrix4().makeBasis(strike, up, across).setPosition(...at), local = M.clone().invert(), v = new THREE.Vector3(), spot = { min: [-long / 2 - 1.4, -bury, -wide / 2 - 1.4], max: [long / 2 + 1.4, height + 1.2, wide / 2 + 1.4], cell: Math.max(cell * 1.15, Math.cbrt((long + 2.8) * (wide + 2.8) * (height + bury + 1.2) / 60_000)) } satisfies Parameters<typeof toppling>[1];
  const statics = (r: Rock) => toppling((a, h, b) => { v.set(a, h, b).applyMatrix4(M); return outline(v.x, v.y, v.z) > r.reach ? 1 : r.distance(outline, v.x, v.y, v.z); }, spot, (a, h, b) => { v.set(a, h, b).applyMatrix4(M); return host.above(v.x, v.y, v.z); });
  // Where most of it would fall, the rock has cracked in other places.
  let best = statics(rock);
  for (let turn = 1; turn < 6 && best.stands < 0.8; turn++) {
    const other = build(turn), next = statics(other);
    if (next.stands > best.stands) [rock, best] = [other, next];
  }
  const whole = contour({ distance: (x, y, z) => { const d = rock.distance(outline, x, y, z); if (d > 0) return d; v.set(x, y, z).applyMatrix4(local); return Math.max(d, best.field(v.x, v.y, v.z)); }, outline: (x, y, z) => outline(x, y, z) / steepest, reach: rock.reach }, { min: box.map(([low], i) => low - slack[i]) as [number, number, number], max: box.map(([, high], i) => high + slack[i]) as [number, number, number], cell });
  const p = whole.attributes.position, depth = Float32Array.from({ length: p.count }, (_, i) => host.above(p.getX(i), p.getY(i), p.getZ(i)));
  const cut = subset(whole, (a, b, c) => Math.max(depth[a], depth[b], depth[c]) > -bury);
  const geometry = keepBodies(cut, 0.01, (x, y, z) => host.above(x, y, z) < -bury * 0.5);
  geometry.computeVertexNormals();
  return {
    geometry, rock, outline,
    bank(x, y, z) {
      const d = outline(x, y, z), rough = noise(x * 1.1, y * 1.1, z * 1.1, seed + 8) + 0.7 * noise(x * 0.5, y * 0.5, z * 0.5, seed + 9);
      return Math.min(0.42, height * 0.16) * step(1.25 + rough * 1.6, -0.5, d) * (0.75 + 0.35 * rough);
    },
  };
}

/** Good places for outcrops: where the ground is steep or stands out, apart from each other. */
export function sites(host: Host, points: [number, number, number][], options: { seed?: number; count: number; apart: number; steep?: number }): [number, number, number][] {
  const { seed = 1, count, apart, steep = 1 } = options, chosen: [number, number, number][] = [];
  const scored = points.map((p, i) => {
    const [, y] = host.up(...p), e = 2.2;
    const around = [[e, 0], [-e, 0], [0, e], [0, -e]].reduce((n, [a, b]) => n + host.above(p[0] + a, p[1], p[2] + b), 0) / 4;
    return { p, score: steep * (1 - Math.abs(y)) * 2 + around * 0.6 + hash(i, seed, 91) * 0.7 };
  }).sort((a, b) => b.score - a.score);
  for (const { p } of scored) {
    if (chosen.length >= count) break;
    if (chosen.every((q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) > apart)) chosen.push(p);
  }
  return chosen;
}

/** Loose stones round an outcrop, more of them close to it. Each lies with its underside in the ground. */
export function litter(made: Outcrop, host: Host, at: [number, number, number], shapes: Shape[], options: { seed?: number; count?: number; sizes?: [number, number]; spread?: number } = {}): Block[] {
  const { seed = 1, count = 30, sizes = [0.12, 0.9], spread = 7 } = options, blocks: Block[] = [], v = new THREE.Vector3(), turn = new THREE.Quaternion(), up = new THREE.Vector3(), y = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < count * 12 && blocks.length < count; i++) {
    const r = (k: number) => hash(i, seed, k, 83), n = up.set(...host.up(...at)), a = r(0) * 6.283, far = Math.sqrt(r(1)) * spread;
    v.set(Math.cos(a) * far, 0, Math.sin(a) * far).applyQuaternion(turn.setFromUnitVectors(y, n)).add(new THREE.Vector3(...at));
    // Down or up to the ground, wherever that is from here.
    for (let k = 0; k < 6; k++) v.addScaledVector(up.set(...host.up(v.x, v.y, v.z)), -host.above(v.x, v.y, v.z));
    const d = made.outline(v.x, v.y, v.z), size = sizeOf(r(2), sizes, 2.1), shape = Math.floor(r(3) * shapes.length);
    if (d < size * 0.3 || r(4) > Math.exp(-(d - size * 0.3) / 1.1) || blocks.some((b) => Math.hypot(b.position[0] - v.x, b.position[1] - v.y, b.position[2] - v.z) < (b.size + size) * 0.55)) continue;
    turn.setFromUnitVectors(y, up).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler((r(5) - 0.5) * 0.6, r(6) * 6.283, (r(7) - 0.5) * 0.6)));
    const low = [...Array(shapes[shape].points.length / 3).keys()].map((k) => new THREE.Vector3().fromArray(shapes[shape].points, k * 3).applyQuaternion(turn).dot(up) * size).sort((p, q) => p - q);
    const sunk = size * 0.22, lift = -low[0] - sunk + made.bank(v.x, v.y, v.z);
    v.addScaledVector(up, lift);
    blocks.push({ shape, size, position: v.toArray(), turn: turn.toArray() as Block["turn"], contacts: [], sunk, run: d, from: [at[0], at[1] + (r(8) - 0.3) * 2, at[2]] });
  }
  return blocks;
}
