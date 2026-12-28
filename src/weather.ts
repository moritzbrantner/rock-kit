// What the sky does to a rock. Four numbers per vertex, worked out from the shape alone, so that rock made here and
// rock from any other source weather by the same rule:
//   sky    share of the light from all around that reaches the place
//   flow   rain water that runs over it, collected down the surface
//   hollow how far it lies in a corner or a dip where water and dust stay
//   rain   how freely rain and snow fall on it from above
import * as THREE from "three";
import { clamp } from "./noise.ts";

export type Ground = (x: number, z: number) => number;

/** Coarse picture of everything solid around a place, for asking what stands in the way. */
export class Surroundings {
  private readonly filled: Uint8Array;
  private readonly n: [number, number, number];
  private readonly min: THREE.Vector3;

  constructor(objects: THREE.Object3D[], readonly size = 0.5, private readonly ground?: Ground) {
    const box = new THREE.Box3();
    for (const o of objects) {
      o.updateMatrixWorld(true);
      box.expandByObject(o);
    }
    box.expandByScalar(size * 2);
    this.min = box.min;
    this.n = [0, 1, 2].map((a) => Math.max(1, Math.ceil((box.max.getComponent(a) - box.min.getComponent(a)) / size))) as [number, number, number];
    const [nx, ny, nz] = this.n;
    if (nx * ny * nz > 200e6) throw new Error("The surroundings are too large for this cell size");
    this.filled = new Uint8Array(nx * ny * nz);
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    for (const root of objects) root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh) return;
      const p = mesh.geometry.attributes.position, index = mesh.geometry.index, count = index?.count ?? p.count;
      for (let i = 0; i < count; i += 3) {
        const [i0, i1, i2] = index ? [index.getX(i), index.getX(i + 1), index.getX(i + 2)] : [i, i + 1, i + 2];
        a.fromBufferAttribute(p, i0).applyMatrix4(mesh.matrixWorld);
        b.fromBufferAttribute(p, i1).applyMatrix4(mesh.matrixWorld);
        c.fromBufferAttribute(p, i2).applyMatrix4(mesh.matrixWorld);
        const steps = Math.max(1, Math.ceil(Math.sqrt(Math.max(a.distanceToSquared(b), b.distanceToSquared(c), c.distanceToSquared(a))) / (size * 0.7)));
        for (let u = 0; u <= steps; u++) for (let v = 0; v <= steps - u; v++) {
          const w = steps - u - v;
          this.fill((a.x * u + b.x * v + c.x * w) / steps, (a.y * u + b.y * v + c.y * w) / steps, (a.z * u + b.z * v + c.z * w) / steps);
        }
      }
    });
  }
  private cell(x: number, y: number, z: number) {
    const i = Math.floor((x - this.min.x) / this.size), j = Math.floor((y - this.min.y) / this.size), k = Math.floor((z - this.min.z) / this.size), [nx, ny, nz] = this.n;
    return i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz ? -1 : i + nx * (j + ny * k);
  }
  private fill(x: number, y: number, z: number) {
    const at = this.cell(x, y, z);
    if (at >= 0) this.filled[at] = 1;
  }
  solid(x: number, y: number, z: number): boolean {
    const at = this.cell(x, y, z);
    return at >= 0 && this.filled[at] === 1;
  }
  /** Can the sky be seen this way? Looks `far` metres. */
  open(x: number, y: number, z: number, dx: number, dy: number, dz: number, far: number): boolean {
    const step = this.size * 0.85;
    for (let t = 0; t < far; t += step) {
      const px = x + dx * t, py = y + dy * t, pz = z + dz * t, at = this.cell(px, py, pz);
      if (at < 0) {
        if (!this.ground) return true;
      } else if (this.filled[at]) return false;
      if (this.ground && py < this.ground(px, pz) - this.size * 0.5) return false;
    }
    return true;
  }
}

// Directions spread evenly over a sphere.
const ways = Array.from({ length: 34 }, (_, i) => {
  const y = 1 - (2 * i + 1) / 34, r = Math.sqrt(1 - y * y), a = i * 2.399963;
  return [r * Math.cos(a), y, r * Math.sin(a)];
});
const down = [[0, 1, 0], [0.26, 0.966, 0], [-0.26, 0.966, 0], [0, 0.966, 0.26], [0, 0.966, -0.26]];

export type WeatherOptions = {
  /** Distance in metres at which something still shades. */
  far?: number;
  /** Metres after which running water has spread out or dried. */
  dries?: number;
};

/** Add the attribute `weather` (sky, flow, hollow, rain) to a mesh. The mesh must already stand where it will stand. */
export function weather(mesh: THREE.Mesh, around: Surroundings, options: WeatherOptions = {}): THREE.Mesh {
  const { geometry } = mesh, { far = 14, dries = 7 } = options;
  if (!geometry.index) throw new Error("Weather needs an indexed mesh, because water runs from vertex to vertex");
  if (!geometry.attributes.normal) geometry.computeVertexNormals();
  mesh.updateWorldMatrix(true, false);
  const count = geometry.attributes.position.count, p = new Float32Array(count * 3), n = new Float32Array(count * 3), v = new THREE.Vector3(), turn = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
  for (let i = 0; i < count; i++) {
    v.fromBufferAttribute(geometry.attributes.position, i).applyMatrix4(mesh.matrixWorld).toArray(p, i * 3);
    v.fromBufferAttribute(geometry.attributes.normal, i).applyMatrix3(turn).normalize().toArray(n, i * 3);
  }
  // Vertices that share a place but not a normal are one place for the water.
  const { links, starts, area, same } = neighbours(p, geometry.index.array);
  const out = new Float32Array(count * 4), h = around.size;
  for (let i = 0; i < count; i++) {
    const nx = n[i * 3], ny = n[i * 3 + 1], nz = n[i * 3 + 2], x = p[i * 3] + nx * h * 1.25, y = p[i * 3 + 1] + ny * h * 1.25, z = p[i * 3 + 2] + nz * h * 1.25;
    let seen = 0, all = 0, near = 0, sides = 0;
    for (const [dx, dy, dz] of ways) {
      const c = dx * nx + dy * ny + dz * nz;
      if (c <= 0.05) continue;
      sides += c;
      if (!around.open(x, y, z, dx, dy, dz, h * 3)) near += c;
      // What looks down sees the ground, which gives back some light.
      all += c;
      if (dy < -0.12) seen += around.open(x, y, z, dx, dy, dz, h * 3) ? c * 0.5 : 0;
      else if (around.open(x, y, z, dx, dy, dz, far)) seen += c;
    }
    let rain = 0;
    for (const [dx, dy, dz] of down) if (around.open(x, y, z, dx, dy, dz, far)) rain += 0.2;
    out[i * 4] = all ? seen / all : 0;
    out[i * 4 + 2] = near / (sides || 1);
    out[i * 4 + 3] = rain * clamp(ny * 1.6 + 0.35);
  }

  // Rain falls on what looks up, and runs from each place to the lower ones around it.
  const water = new Float32Array(count), order = Array.from({ length: count }, (_, i) => i).filter((i) => same[i] === i).sort((a, b) => p[b * 3 + 1] - p[a * 3 + 1]);
  for (let i = 0; i < count; i++) water[same[i]] += area[i] * Math.max(0, n[i * 3 + 1]) * out[i * 4 + 3];
  const drop: number[] = [], to: number[] = [], long: number[] = [];
  for (const i of order) {
    drop.length = to.length = long.length = 0;
    let sum = 0;
    for (let k = starts[i]; k < starts[i + 1]; k++) {
      const j = links[k], fall = p[i * 3 + 1] - p[j * 3 + 1];
      if (fall <= 0) continue;
      const l = Math.hypot(p[i * 3] - p[j * 3], fall, p[i * 3 + 2] - p[j * 3 + 2]), w = (fall / l) ** 3;
      sum += w;
      drop.push(w);
      to.push(j);
      long.push(l);
    }
    for (let k = 0; k < to.length; k++) water[to[k]] += (water[i] * drop[k] / sum) * Math.exp(-long[k] / dries);
  }
  for (let i = 0; i < count; i++) {
    const w = water[same[i]] / Math.sqrt(area[i] + 1e-6);
    out[i * 4 + 1] = clamp(Math.log1p(w * 2.2) / 2.6);
  }
  geometry.setAttribute("weather", new THREE.BufferAttribute(out, 4));
  return mesh;
}

/** The mesh as a graph: who touches whom, and the area each vertex stands for. */
function neighbours(p: Float32Array, index: ArrayLike<number>) {
  const count = p.length / 3, area = new Float32Array(count), same = new Int32Array(count), seen = new Map<string, number>();
  for (let i = 0; i < count; i++) {
    const key = `${Math.round(p[i * 3] * 2e3)},${Math.round(p[i * 3 + 1] * 2e3)},${Math.round(p[i * 3 + 2] * 2e3)}`, first = seen.get(key);
    if (first === undefined) seen.set(key, i);
    same[i] = first ?? i;
  }
  const degree = new Int32Array(count + 1);
  for (let i = 0; i < index.length; i++) degree[same[index[i]] + 1] += 2;
  for (let i = 0; i < count; i++) degree[i + 1] += degree[i];
  const starts = degree.slice(), links = new Int32Array(starts[count]), fill = degree.slice();
  for (let i = 0; i < index.length; i += 3) {
    const t = [same[index[i]], same[index[i + 1]], same[index[i + 2]]], [a, b, c] = t.map((k) => k * 3);
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const third = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 6;
    for (let k = 0; k < 3; k++) {
      area[index[i + k]] += third;
      links[fill[t[k]]++] = t[(k + 1) % 3];
      links[fill[t[k]]++] = t[(k + 2) % 3];
    }
  }
  return { links, starts, area, same };
}
