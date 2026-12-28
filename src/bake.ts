// From a fine mesh to a file for a game: fewer triangles, coordinates of its own, and pictures that keep what the
// triangles lost. Runs in Bun or Node.
import { MeshoptSimplifier } from "meshoptimizer";
import sharp from "sharp";
import * as THREE from "three";
import { MeshBVH } from "three-mesh-bvh";
import * as watlas from "watlas";
import { subset } from "./mesh.ts";
import type { Look } from "./modules.ts";
import { type Pictures, Picture, encode } from "./surface.ts";

/** Fewer triangles. The rim stays exactly where it is if `lock` is set, so that modules still meet. */
export async function simplify(geometry: THREE.BufferGeometry, triangles: number, lock = false, error = 0.05): Promise<THREE.BufferGeometry> {
  await MeshoptSimplifier.ready;
  const positions = new Float32Array(geometry.attributes.position.array), index = Uint32Array.from(geometry.index!.array);
  if (index.length / 3 <= triangles) return geometry;
  const [next] = MeshoptSimplifier.simplify(index, positions, 3, triangles * 3, error, lock ? ["LockBorder"] : ["Prune"]), copy = geometry.clone();
  copy.setIndex(new THREE.BufferAttribute(next, 1));
  const result = subset(copy, () => true);
  result.computeVertexNormals();
  return result;
}

/** Cut a mesh into charts and give it coordinates in 0..1 with a gap between the charts. */
export async function unwrap(geometry: THREE.BufferGeometry, size: number): Promise<THREE.BufferGeometry> {
  await watlas.Initialize();
  const atlas = new watlas.Atlas(), index = Uint32Array.from(geometry.index!.array), result = new THREE.BufferGeometry();
  atlas.addMesh({ vertexCount: geometry.attributes.position.count, vertexPositionData: new Float32Array(geometry.attributes.position.array), vertexPositionStride: 12, vertexNormalData: new Float32Array(geometry.attributes.normal.array), vertexNormalStride: 12, indexCount: index.length, indexData: index });
  atlas.generate({ maxIterations: 2, normalDeviationWeight: 1.6, maxCost: 3 }, { resolution: size, padding: 3, bilinear: true, rotateCharts: true });
  const mesh = atlas.getMesh(0), order = new Uint32Array(mesh.vertexCount), uv = new Float32Array(mesh.vertexCount * 2);
  for (let i = 0; i < mesh.vertexCount; i++) {
    const v = mesh.getVertex(i);
    order[i] = v.xref;
    uv.set([v.uv[0] / atlas.width, v.uv[1] / atlas.height], i * 2);
  }
  for (const name of ["position", "normal"]) {
    const from = geometry.attributes[name].array, array = new Float32Array(order.length * 3);
    order.forEach((v, i) => array.set([from[v * 3], from[v * 3 + 1], from[v * 3 + 2]], i * 3));
    result.setAttribute(name, new THREE.BufferAttribute(array, 3));
  }
  result.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  const indices = new Uint32Array(mesh.indexCount);
  mesh.getIndexArray(indices);
  if (!indices.length || atlas.atlasCount !== 1) throw new Error(`Cannot unwrap this mesh into one picture of ${size} (${atlas.atlasCount} needed)`);
  result.setIndex(new THREE.BufferAttribute(order.length > 65535 ? indices : Uint16Array.from(indices), 1));
  atlas.delete();
  tangents(result);
  return result;
}

function tangents(geometry: THREE.BufferGeometry) {
  const p = geometry.attributes.position.array, n = geometry.attributes.normal.array, uv = geometry.attributes.uv.array, index = geometry.index!.array, count = p.length / 3, t = new Float32Array(count * 3), b = new Float32Array(count * 3), out = new Float32Array(count * 4);
  for (let i = 0; i < index.length; i += 3) {
    const [i0, i1, i2] = [index[i], index[i + 1], index[i + 2]], du1 = uv[i1 * 2] - uv[i0 * 2], dv1 = uv[i1 * 2 + 1] - uv[i0 * 2 + 1], du2 = uv[i2 * 2] - uv[i0 * 2], dv2 = uv[i2 * 2 + 1] - uv[i0 * 2 + 1], r = du1 * dv2 - du2 * dv1;
    if (Math.abs(r) < 1e-14) continue;
    for (let c = 0; c < 3; c++) {
      const e1 = p[i1 * 3 + c] - p[i0 * 3 + c], e2 = p[i2 * 3 + c] - p[i0 * 3 + c], tt = (e1 * dv2 - e2 * dv1) * Math.sign(r), bb = (e2 * du1 - e1 * du2) * Math.sign(r);
      for (const v of [i0, i1, i2]) { t[v * 3 + c] += tt; b[v * 3 + c] += bb; }
    }
  }
  const N = new THREE.Vector3(), T = new THREE.Vector3(), B = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    N.fromArray(n, i * 3);
    T.fromArray(t, i * 3).addScaledVector(N, -N.dot(T.fromArray(t, i * 3)));
    // A triangle with no area on the picture gives no direction. Then any one across the normal will do.
    if (T.lengthSq() < 1e-18) T.set(Math.abs(N.x) < 0.8 ? 1 : 0, Math.abs(N.x) < 0.8 ? 0 : 1, 0).addScaledVector(N, -N.dot(T));
    T.normalize().toArray(out, i * 4);
    out[i * 4 + 3] = B.crossVectors(N, T).dot(new THREE.Vector3().fromArray(b, i * 3)) < 0 ? -1 : 1;
  }
  geometry.setAttribute("tangent", new THREE.BufferAttribute(out, 4));
}

/** Read the photographs once, as numbers. `bytes` gives the encoded pictures of one. */
export async function readPictures(names: string[], bytes: (name: string) => Promise<{ color: Uint8Array; normal: Uint8Array; span: number }>): Promise<Pictures> {
  const made = new Map<string, { color: Picture; normal: Picture; span: number }>();
  const read = async (data: Uint8Array, colour: boolean) => {
    const { data: pixels, info } = await sharp(data).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    return new Picture(info.width, pixels, colour);
  };
  for (const name of new Set(names)) {
    const { color, normal, span } = await bytes(name);
    made.set(name, { color: await read(color, true), normal: await read(normal, false), span });
  }
  return (name) => made.get(name)!;
}

export type Baked = { material: THREE.MeshStandardMaterial; filled: number };
/**
 * Draw the look of `fine` into pictures for `low`, which must have been unwrapped. `fine` carries `weather`.
 * `origin` is where the piece's own zero lay in the ground. If `fine` has the attribute `part`, the look is told which.
 */
export async function bake(low: THREE.BufferGeometry, fine: THREE.BufferGeometry, look: Look, options: { size: number; origin?: [number, number, number]; name: string; reach?: number; quality?: number }): Promise<Baked> {
  const { size, origin = [0, 0, 0], name, quality = 80 } = options, bvh = new MeshBVH(fine, { targetLeafSize: 6 });
  low.computeBoundingSphere();
  const reach = options.reach ?? low.boundingSphere!.radius * 0.12;
  const color = new Uint8Array(size * size * 3), normal = new Uint8Array(size * size * 3), orm = new Uint8Array(size * size * 3), filled = new Uint8Array(size * size);
  const P = low.attributes.position.array, N = low.attributes.normal.array, U = low.attributes.uv.array, T = low.attributes.tangent.array, I = low.index!.array;
  const fp = fine.attributes.position.array, fn = fine.attributes.normal.array, fw = fine.attributes.weather.array, fi = fine.index!.array, parts = fine.attributes.part?.array;
  const ray = new THREE.Ray(), p = new THREE.Vector3(), n = new THREE.Vector3(), t = new THREE.Vector3(), b = new THREE.Vector3(), hit = { point: new THREE.Vector3(), distance: 0, faceIndex: 0 }, a0 = new THREE.Vector3(), a1 = new THREE.Vector3(), a2 = new THREE.Vector3(), bary = new THREE.Vector3(), world = new THREE.Vector3(), frame = new THREE.Matrix3();
  const mixIn = (array: ArrayLike<number>, width: number, i: number, j: number, k: number, x: number, y: number, z: number, c: number) => array[i * width + c] * x + array[j * width + c] * y + array[k * width + c] * z;
  for (let f = 0; f < I.length; f += 3) {
    const [i, j, k] = [I[f], I[f + 1], I[f + 2]], x0 = U[i * 2] * size - 0.5, y0 = U[i * 2 + 1] * size - 0.5, x1 = U[j * 2] * size - 0.5, y1 = U[j * 2 + 1] * size - 0.5, x2 = U[k * 2] * size - 0.5, y2 = U[k * 2 + 1] * size - 0.5, area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (Math.abs(area) < 1e-9) continue;
    const slack = 1.2 / Math.sqrt(Math.abs(area));
    for (let y = Math.max(0, Math.floor(Math.min(y0, y1, y2) - 1)); y <= Math.min(size - 1, Math.ceil(Math.max(y0, y1, y2) + 1)); y++) for (let x = Math.max(0, Math.floor(Math.min(x0, x1, x2) - 1)); x <= Math.min(size - 1, Math.ceil(Math.max(x0, x1, x2) + 1)); x++) {
      let v = ((x - x0) * (y2 - y0) - (x2 - x0) * (y - y0)) / area, w = ((x1 - x0) * (y - y0) - (x - x0) * (y1 - y0)) / area, u = 1 - v - w;
      const inside = u >= 0 && v >= 0 && w >= 0, at = y * size + x;
      if (!inside && (filled[at] || Math.min(u, v, w) < -slack)) continue;
      if (inside && filled[at] === 2) continue;
      if (!inside) {
        u = Math.max(0, u); v = Math.max(0, v); w = Math.max(0, w);
        const s = u + v + w;
        u /= s; v /= s; w /= s;
      }
      p.set(mixIn(P, 3, i, j, k, u, v, w, 0), mixIn(P, 3, i, j, k, u, v, w, 1), mixIn(P, 3, i, j, k, u, v, w, 2));
      n.set(mixIn(N, 3, i, j, k, u, v, w, 0), mixIn(N, 3, i, j, k, u, v, w, 1), mixIn(N, 3, i, j, k, u, v, w, 2)).normalize();
      t.set(mixIn(T, 4, i, j, k, u, v, w, 0), mixIn(T, 4, i, j, k, u, v, w, 1), mixIn(T, 4, i, j, k, u, v, w, 2)).normalize();
      // The fine surface straight above or below this point. If the ray slips past, the nearest place will do.
      let face = -1, best = reach;
      for (const way of [-1, 1]) {
        ray.origin.copy(p);
        ray.direction.copy(n).multiplyScalar(way);
        const found = bvh.raycastFirst(ray, THREE.DoubleSide, 0, best);
        if (found && found.distance < best && facing(found.faceIndex!, n)) { best = found.distance; face = found.faceIndex!; world.copy(found.point); }
      }
      if (face < 0) {
        bvh.closestPointToPoint(p, hit);
        face = hit.faceIndex;
        world.copy(hit.point);
      }
      const [fa, fb, fc] = [fi[face * 3], fi[face * 3 + 1], fi[face * 3 + 2]];
      THREE.Triangle.getBarycoord(world, a0.fromArray(fp, fa * 3), a1.fromArray(fp, fb * 3), a2.fromArray(fp, fc * 3), bary);
      const get = (array: ArrayLike<number>, width: number, c: number) => mixIn(array, width, fa, fb, fc, bary.x, bary.y, bary.z, c);
      const m: [number, number, number] = [get(fn, 3, 0), get(fn, 3, 1), get(fn, 3, 2)], l = Math.hypot(...m) || 1;
      m[0] /= l; m[1] /= l; m[2] /= l;
      const s = look([world.x + origin[0], world.y + origin[1], world.z + origin[2]], [world.x, world.y, world.z], m, get(fw, 4, 0), get(fw, 4, 1), get(fw, 4, 2), get(fw, 4, 3), parts?.[fa] ?? 0);
      const sign = T[i * 4 + 3];
      b.crossVectors(n, t).multiplyScalar(sign).normalize();
      frame.set(t.x, b.x, n.x, t.y, b.y, n.y, t.z, b.z, n.z).invert();
      a0.fromArray(s.normal).applyMatrix3(frame);
      a0.z = Math.max(a0.z, 0.08);
      a0.normalize();
      for (let c = 0; c < 3; c++) color[at * 3 + c] = encode(Math.min(1, s.color[c])) * 255 + 0.5;
      normal[at * 3] = a0.x * 127.5 + 128;
      normal[at * 3 + 1] = a0.y * 127.5 + 128;
      normal[at * 3 + 2] = a0.z * 127.5 + 127.5;
      orm[at * 3] = s.open * 255;
      orm[at * 3 + 1] = s.rough * 255;
      filled[at] = inside ? 2 : 1;
    }
  }
  function facing(face: number, way: THREE.Vector3) {
    const [a, c, d] = [fi[face * 3], fi[face * 3 + 1], fi[face * 3 + 2]];
    return way.x * (fn[a * 3] + fn[c * 3] + fn[d * 3]) + way.y * (fn[a * 3 + 1] + fn[c * 3 + 1] + fn[d * 3 + 1]) + way.z * (fn[a * 3 + 2] + fn[c * 3 + 2] + fn[d * 3 + 2]) > 0;
  }
  const covered = filled.reduce((sum, v) => sum + (v === 2 ? 1 : 0), 0) / filled.length;
  for (const map of [color, normal, orm]) spread(map, filled, size, 10);
  const picture = async (pixels: Uint8Array, q: number, full: boolean, small = size) => {
    const texture = new THREE.Texture();
    texture.flipY = false;
    let image = sharp(pixels, { raw: { width: size, height: size, channels: 3 } });
    if (small < size) image = image.resize(small, small);
    texture.userData.image = { bytes: new Uint8Array(await image.jpeg({ quality: q, chromaSubsampling: full ? "4:4:4" : "4:2:0", mozjpeg: true }).toBuffer()), mimeType: "image/jpeg" };
    return texture;
  };
  const material = new THREE.MeshStandardMaterial({ name, roughness: 1, metalness: 1 });
  material.map = await picture(color, quality, false);
  material.map.colorSpace = THREE.SRGBColorSpace;
  material.normalMap = await picture(normal, quality, true);
  material.roughnessMap = material.metalnessMap = material.aoMap = await picture(orm, quality - 8, false, size / 2);
  return { material, filled: covered };
}

/** Let the colour at the edge of each chart run into the gap, so that small copies of the picture stay clean. */
function spread(pixels: Uint8Array, filled: Uint8Array, size: number, steps: number) {
  let known: Uint8Array = Uint8Array.from(filled, (v) => (v ? 1 : 0));
  for (let turn = 0; turn < steps; turn++) {
    const next = known.slice();
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const at = y * size + x;
      if (known[at]) continue;
      let n = 0, r = 0, g = 0, b = 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const u = x + dx, v = y + dy, o = v * size + u;
        if (u < 0 || v < 0 || u >= size || v >= size || !known[o]) continue;
        n++; r += pixels[o * 3]; g += pixels[o * 3 + 1]; b += pixels[o * 3 + 2];
      }
      if (!n) continue;
      pixels[at * 3] = r / n; pixels[at * 3 + 1] = g / n; pixels[at * 3 + 2] = b / n;
      next[at] = 1;
    }
    known = next;
  }
}
