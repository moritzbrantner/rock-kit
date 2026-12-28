// From a signed distance to triangles, by dual contouring: one vertex per cell, set where the faces that cross the
// cell meet. Edges and corners of blocks stay sharp. Cells far from the surface are never looked at.
import * as THREE from "three";

export type Solid = {
  distance(x: number, y: number, z: number): number;
  /** A cheap distance, and how far the true surface can lie from where it is zero. */
  outline?(x: number, y: number, z: number): number;
  reach?: number;
};
export type Region = { min: [number, number, number]; max: [number, number, number]; cell: number };

const CHUNK = 6;
/** Growing array of numbers. */
class Pile {
  data = new Float32Array(1 << 14);
  length = 0;
  push3(a: number, b: number, c: number) {
    if (this.length + 3 > this.data.length) {
      const next = new Float32Array(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
    this.data[this.length++] = a;
    this.data[this.length++] = b;
    this.data[this.length++] = c;
  }
}

export function contour(solid: Solid, region: Region): THREE.BufferGeometry {
  const { min, cell } = region, n = region.max.map((m, i) => Math.max(1, Math.round((m - min[i]) / cell)));
  const [nx, ny, nz] = n, sx = nx + 1, sy = ny + 1, layer = sx * sy, total = layer * (nz + 1);
  if (total > 60e6) throw new Error(`This region needs ${(total / 1e6).toFixed(0)} million points. Use larger cells.`);
  const value = new Float32Array(total).fill(NaN);
  const cx = Math.ceil(nx / CHUNK), cy = Math.ceil(ny / CHUNK), cz = Math.ceil(nz / CHUNK);
  const active: [number, number, number][] = [];
  const span = CHUNK * cell, half = span / 2, corner = half * Math.sqrt(3) + (solid.reach ?? 0);
  for (let k = 0; k < cz; k++) for (let j = 0; j < cy; j++) for (let i = 0; i < cx; i++) {
    if (solid.outline && Math.abs(solid.outline(min[0] + i * span + half, min[1] + j * span + half, min[2] + k * span + half)) > corner) continue;
    active.push([i, j, k]);
    const x1 = Math.min(nx, (i + 1) * CHUNK), y1 = Math.min(ny, (j + 1) * CHUNK), z1 = Math.min(nz, (k + 1) * CHUNK);
    for (let z = k * CHUNK; z <= z1; z++) for (let y = j * CHUNK; y <= y1; y++) for (let x = i * CHUNK; x <= x1; x++) {
      const at = x + y * sx + z * layer;
      if (value[at] !== value[at]) value[at] = solid.distance(min[0] + x * cell, min[1] + y * cell, min[2] + z * cell);
    }
  }

  const points = new Pile(), vertexOf = new Map<number, number>();
  const eps = cell * 0.06, strides = [1, sx, layer];
  // Where the surface crosses an edge of the grid, and which way it faces there.
  const crossings = new Map<number, Float64Array>();
  const crossing = (x: number, y: number, z: number, axis: number) => {
    const from = x + y * sx + z * layer, key = from * 3 + axis;
    let hit = crossings.get(key);
    if (hit) return hit;
    const a = value[from], b = value[from + strides[axis]], t = a / (a - b);
    let px = min[0] + (x + (axis === 0 ? t : 0)) * cell, py = min[1] + (y + (axis === 1 ? t : 0)) * cell, pz = min[2] + (z + (axis === 2 ? t : 0)) * cell;
    const gx = solid.distance(px + eps, py, pz) - solid.distance(px - eps, py, pz), gy = solid.distance(px, py + eps, pz) - solid.distance(px, py - eps, pz), gz = solid.distance(px, py, pz + eps) - solid.distance(px, py, pz - eps);
    const l = Math.hypot(gx, gy, gz) || 1;
    hit = Float64Array.of(px, py, pz, gx / l, gy / l, gz / l);
    crossings.set(key, hit);
    return hit;
  };
  const v = new Float64Array(3), planes: Float64Array[] = [];
  for (const [i, j, k] of active) {
    const x1 = Math.min(nx, (i + 1) * CHUNK), y1 = Math.min(ny, (j + 1) * CHUNK), z1 = Math.min(nz, (k + 1) * CHUNK);
    for (let z = k * CHUNK; z < z1; z++) for (let y = j * CHUNK; y < y1; y++) for (let x = i * CHUNK; x < x1; x++) {
      const at = x + y * sx + z * layer;
      let inside = 0;
      for (let c = 0; c < 8; c++) if (value[at + (c & 1) + ((c >> 1) & 1) * sx + (c >> 2) * layer] <= 0) inside |= 1 << c;
      if (inside === 0 || inside === 255) continue;
      planes.length = 0;
      for (let axis = 0; axis < 3; axis++) for (let c = 0; c < 8; c++) {
        if ((c >> axis) & 1 || ((inside >> c) & 1) === ((inside >> (c | (1 << axis))) & 1)) continue;
        planes.push(crossing(x + (c & 1), y + ((c >> 1) & 1), z + (c >> 2), axis));
      }
      v.fill(0);
      for (const p of planes) for (let a = 0; a < 3; a++) v[a] += p[a] / planes.length;
      // All planes pull at once, so that the result does not depend on their order and a turned grid gives a turned mesh.
      for (let turn = 0; turn < 14; turn++) {
        let a = 0, b = 0, c = 0;
        for (const p of planes) {
          const off = ((v[0] - p[0]) * p[3] + (v[1] - p[1]) * p[4] + (v[2] - p[2]) * p[5]) * 1.25 / planes.length;
          a += off * p[3];
          b += off * p[4];
          c += off * p[5];
        }
        v[0] -= a;
        v[1] -= b;
        v[2] -= c;
      }
      // Stay in the cell, or neighbouring faces would cross each other.
      const low = [min[0] + x * cell, min[1] + y * cell, min[2] + z * cell];
      for (let a = 0; a < 3; a++) v[a] = Math.min(low[a] + cell * 0.98, Math.max(low[a] + cell * 0.02, v[a]));
      vertexOf.set(at, points.length / 3);
      points.push3(v[0], v[1], v[2]);
    }
  }

  const index: number[] = [], P = points.data;
  const far = (a: number, b: number) => (P[a * 3] - P[b * 3]) ** 2 + (P[a * 3 + 1] - P[b * 3 + 1]) ** 2 + (P[a * 3 + 2] - P[b * 3 + 2]) ** 2;
  for (const key of crossings.keys()) {
    const axis = key % 3, from = (key - axis) / 3, b = strides[(axis + 1) % 3], c = strides[(axis + 2) % 3];
    const q0 = vertexOf.get(from), q1 = vertexOf.get(from - b), q2 = vertexOf.get(from - b - c), q3 = vertexOf.get(from - c);
    if (q0 === undefined || q1 === undefined || q2 === undefined || q3 === undefined) continue;
    const [w, x, y, z] = value[from] <= 0 ? [q0, q1, q2, q3] : [q0, q3, q2, q1];
    if (far(w, y) <= far(x, z)) index.push(w, x, y, w, y, z);
    else index.push(w, x, z, x, y, z);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(P.slice(0, points.length), 3));
  geometry.setIndex(new THREE.BufferAttribute(Uint32Array.from(index), 1));
  return geometry;
}

/**
 * Drop what is not joined to a main body: crumbs that would float. `share` is the smallest part kept, by triangles.
 * With `stands`, a body stays only if at least one of its points passes, for example because it lies in the ground.
 */
export function keepBodies(geometry: THREE.BufferGeometry, share = 0.2, stands?: (x: number, y: number, z: number) => boolean): THREE.BufferGeometry {
  const index = geometry.index!.array, count = geometry.attributes.position.count, parent = Int32Array.from({ length: count }, (_, i) => i);
  const root = (i: number) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  for (let i = 0; i < index.length; i += 3) {
    const a = root(index[i]);
    parent[root(index[i + 1])] = a;
    parent[root(index[i + 2])] = a;
  }
  const size = new Map<number, number>();
  for (let i = 0; i < index.length; i += 3) size.set(root(index[i]), (size.get(root(index[i])) ?? 0) + 1);
  const most = Math.max(...size.values()), P = geometry.attributes.position.array, held = new Set<number>();
  if (stands) for (let i = 0; i < count; i++) if (!held.has(root(i)) && stands(P[i * 3], P[i * 3 + 1], P[i * 3 + 2])) held.add(root(i));
  return subset(geometry, (a) => size.get(root(a))! >= most * share && (!stands || held.has(root(a))));
}

/** Keep the triangles that pass, and the vertices they use. */
export function subset(geometry: THREE.BufferGeometry, keep: (a: number, b: number, c: number) => boolean): THREE.BufferGeometry {
  const index = geometry.index!.array, next: number[] = [], order = new Map<number, number>();
  const use = (i: number) => {
    let at = order.get(i);
    if (at === undefined) order.set(i, at = order.size);
    return at;
  };
  for (let i = 0; i < index.length; i += 3) if (keep(index[i], index[i + 1], index[i + 2])) next.push(use(index[i]), use(index[i + 1]), use(index[i + 2]));
  const result = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(geometry.attributes)) {
    const { itemSize } = attribute, array = new (attribute.array.constructor as new (n: number) => THREE.TypedArray)(order.size * itemSize);
    for (const [from, to] of order) for (let c = 0; c < itemSize; c++) array[to * itemSize + c] = attribute.array[from * itemSize + c];
    result.setAttribute(name, new THREE.BufferAttribute(array, itemSize, attribute.normalized));
  }
  result.setIndex(new THREE.BufferAttribute(Uint32Array.from(next), 1));
  return result;
}

/** Cut away everything where a·p > d. The new rim lies exactly in the plane. */
export function clip(geometry: THREE.BufferGeometry, a: [number, number, number], d: number): THREE.BufferGeometry {
  const P = geometry.attributes.position.array, index = geometry.index!.array, points: number[] = Array.from(P), next: number[] = [], made = new Map<string, number>();
  const side = (i: number) => points[i * 3] * a[0] + points[i * 3 + 1] * a[1] + points[i * 3 + 2] * a[2] - d;
  const between = (i: number, j: number) => {
    const key = i < j ? `${i},${j}` : `${j},${i}`;
    let at = made.get(key);
    if (at === undefined) {
      const [p, q] = i < j ? [i, j] : [j, i], s = side(p), t = s / (s - side(q));
      made.set(key, at = points.length / 3);
      points.push(...[0, 1, 2].map((c) => points[p * 3 + c] + (points[q * 3 + c] - points[p * 3 + c]) * t));
    }
    return at;
  };
  for (let i = 0; i < index.length; i += 3) {
    const loop: number[] = [];
    for (let k = 0; k < 3; k++) {
      const p = index[i + k], q = index[i + ((k + 1) % 3)], ps = side(p) <= 0, qs = side(q) <= 0;
      if (ps) loop.push(p);
      if (ps !== qs) loop.push(between(p, q));
    }
    for (let k = 2; k < loop.length; k++) next.push(loop[0], loop[k - 1], loop[k]);
  }
  const result = new THREE.BufferGeometry();
  result.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(points), 3));
  result.setIndex(new THREE.BufferAttribute(Uint32Array.from(next), 1));
  return subset(result, () => true);
}

/** Vertices on the open rim of a mesh. */
export function rim(geometry: THREE.BufferGeometry): Set<number> {
  const index = geometry.index!.array, edges = new Map<number, number>(), count = geometry.attributes.position.count;
  for (let i = 0; i < index.length; i += 3) for (let k = 0; k < 3; k++) {
    const a = index[i + k], b = index[i + ((k + 1) % 3)], key = Math.min(a, b) * count + Math.max(a, b);
    edges.set(key, (edges.get(key) ?? 0) + 1);
  }
  const open = new Set<number>();
  for (const [key, n] of edges) if (n === 1) {
    open.add(Math.floor(key / count));
    open.add(key % count);
  }
  return open;
}
