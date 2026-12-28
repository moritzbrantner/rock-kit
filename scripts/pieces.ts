// Makes the pieces that this kit publishes: fine rock, its weather, fewer triangles, coordinates and baked pictures.
// It takes some minutes, so the result is an archive that `kit.config.ts` pins. Run it when a system changes its look.
//   bun scripts/pieces.ts all <photographs folder> <out.tar>
//   bun scripts/pieces.ts limestone <photographs folder>     only one job
//   bun scripts/pieces.ts merge <photographs folder> <out.tar>     joins the jobs that are there
import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { cpus } from "node:os";
import { join, resolve } from "node:path";
import { defineKit, type KitManifest, type MadePiece } from "@moritzbrantner/asset-kit-core";
import { buildKit } from "@moritzbrantner/asset-kit-core/build";
import * as THREE from "three";
import { ConvexHull } from "three/addons/math/ConvexHull.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { bake, readPictures, simplify, unwrap } from "../src/bake.ts";
import { Cave, caveKinds, caveModule, column, stalactite, stalagmite } from "../src/cave.ts";
import { arch, scree, stack } from "../src/forms.ts";
import { usualWeather, type Weather } from "../src/material.ts";
import { subset } from "../src/mesh.ts";
import { cliffModule, DOOR_DEPTH, type Look, MODULE, moduleKinds, rimWeather, tiledLook } from "../src/modules.ts";
import { hash, mix, noise } from "../src/noise.ts";
import { outcrop, terrainHost } from "../src/outcrop.ts";
import { stone } from "../src/stone.ts";
import { Bedding, Column } from "../src/strata.ts";
import { dripstoneStyle, type Style, style, styles } from "../src/styles.ts";
import { type Pictures, surface } from "../src/surface.ts";
import { type Ground, Surroundings, weather } from "../src/weather.ts";

type V3 = [number, number, number];
const [job, from, out] = Bun.argv.slice(2);
if (!job || !from) throw new Error("Usage: bun scripts/pieces.ts <all | merge | job> <photographs folder> [out.tar]");
const jobs = [...styles.map((s) => s.id), ...["limestone", "sandstone", "basalt"].map((id) => `${id}-cliffs`), "caves-limestone", "dripstone"];
const CREDIT = "Made by this kit. Surface from CC0 photographs of ambientCG and Poly Haven";

if (job === "all") {
  // One process per job. Each needs one core and about 1 GB.
  const waiting = [...jobs], room = Math.max(1, Math.min(4, Math.floor(cpus().length / 2)));
  await Promise.all(Array.from({ length: room }, async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      const run = Bun.spawn(["bun", import.meta.path, next, from], { stdout: "inherit", stderr: "inherit" });
      if (await run.exited) throw new Error(`${next} failed`);
    }
  }));
}
if (job === "all" || job === "merge") {
  if (!out) throw new Error("Say where to write the archive");
  const whole = resolve(".kit/pieces"), shared = new Map<string, KitManifest["shared"][number]>(), pieces: KitManifest["pieces"] = [];
  await rm(whole, { recursive: true, force: true });
  await mkdir(whole, { recursive: true });
  let base: KitManifest | undefined;
  for (const one of jobs) {
    const folder = resolve(".kit/jobs", one, "dist/kit");
    if (job === "merge" && !(await Bun.file(join(folder, "kit.json")).exists())) continue;
    const part = await Bun.file(join(folder, "kit.json")).json() as KitManifest;
    await cp(folder, whole, { recursive: true, filter: (path) => !path.endsWith("kit.json") });
    base ??= part;
    pieces.push(...part.pieces);
    for (const file of part.shared) shared.set(file.path, file);
  }
  await writeFile(join(whole, "kit.json"), `${JSON.stringify({ ...base!, name: "rock-pieces", title: "Pieces of rock", revision: "baked", pieces, shared: [...shared.values()].sort((a, b) => (a.path < b.path ? -1 : 1)) }, null, 1)}\n`);
  await writeFile(resolve(out), Bun.spawnSync(["tar", "--sort=name", "--mtime=2026-01-01", "--owner=0", "--group=0", "--numeric-owner", "-cf", "-", "-C", whole, "."], { maxBuffer: 2 ** 30 }).stdout);
  const bytes = await Bun.file(resolve(out)).arrayBuffer();
  console.log(`${pieces.length} pieces, ${(bytes.byteLength / 1e6).toFixed(1)} MB`, new Bun.CryptoHasher("sha256").update(bytes).digest("hex"));
  process.exit(0);
}

const list = await Bun.file(join(from, "photographs.json")).json() as { name: string; span: number }[];
const pictures = (names: string[]): Promise<Pictures> => readPictures(names, async (name) => ({ span: list.find((p) => p.name === name)!.span, color: await Bun.file(join(from, `${name}-color.jpg`)).bytes(), normal: await Bun.file(join(from, `${name}-normal.jpg`)).bytes() }));
const level: Ground = () => 0;

/** Convex hull as points. */
function hull(geometry: THREE.BufferGeometry): { hull: number[][] } {
  const p = geometry.attributes.position, points = Array.from({ length: p.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(p, i)), seen = new Set<THREE.Vector3>();
  for (const face of new ConvexHull().setFromPoints(points).faces) {
    let edge = face.edge;
    do {
      seen.add(edge.head().point);
      edge = edge.next;
    } while (edge !== face.edge);
  }
  return { hull: [...seen].map((v) => v.toArray().map((n) => Math.round(n * 1000) / 1000)) };
}
/** A coarse skin to walk on and bump into. */
async function skin(geometry: THREE.BufferGeometry, triangles: number, lock = false) {
  const g = await simplify(geometry, triangles, lock, 0.2), p = g.attributes.position, index = g.index!.array;
  return { mesh: { vertices: Array.from({ length: p.count }, (_, i) => [p.getX(i), p.getY(i), p.getZ(i)].map((n) => Math.round(n * 1000) / 1000)), triangles: Array.from({ length: index.length / 3 }, (_, i) => [index[i * 3], index[i * 3 + 1], index[i * 3 + 2]]) } };
}
/** Fewer triangles of a mesh that already has its coordinates. It keeps its pictures. The seams of the pictures hold, so it stops at about four tenths. */
async function coarser(low: THREE.BufferGeometry, share: number, lock: boolean): Promise<THREE.BufferGeometry> {
  const { MeshoptSimplifier } = await import("meshoptimizer");
  await MeshoptSimplifier.ready;
  const index = Uint32Array.from(low.index!.array), uv = low.attributes.uv.array as Float32Array, normal = low.attributes.normal.array as Float32Array, count = low.attributes.position.count, extra = new Float32Array(count * 5);
  for (let i = 0; i < count; i++) extra.set([uv[i * 2], uv[i * 2 + 1], normal[i * 3], normal[i * 3 + 1], normal[i * 3 + 2]], i * 5);
  const [next] = MeshoptSimplifier.simplifyWithAttributes(index, low.attributes.position.array as Float32Array, 3, extra, 5, [0.6, 0.6, 0.25, 0.25, 0.25], null, Math.round((index.length / 3) * share) * 3, 0.4, ["Prune", ...(lock ? ["LockBorder" as const] : [])]), g = low.clone();
  g.setIndex(new THREE.BufferAttribute(next, 1));
  return subset(g, () => true);
}

type Recipe = { key: string; title: string; family: string; tags: string[]; fine: THREE.BufferGeometry; look: Look; size: number; triangles: number; collision: MadePiece["collision"]; lock?: boolean; data?: Record<string, unknown>; distances: [number, number]; shares?: [number, number]; error?: number };
/** A module keeps its rims whole, and these alone need many triangles. So there the error decides, a few centimetres at first. */
async function farShape(r: Recipe, share: number, below: number) {
  if (!r.lock) return simplify(r.fine, Math.round(r.triangles * share), false, 0.3);
  for (let error = 0.015; ; error *= 1.4) {
    const g = await simplify(r.fine, Math.round(r.triangles * share), true, error);
    if (g.index!.count / 3 < below * 0.92 || error > 0.06) return g;
  }
}
async function finish(r: Recipe): Promise<MadePiece> {
  const start = performance.now(), low = await unwrap(await simplify(r.fine, r.triangles, r.lock, r.error ?? 0.03), r.size), { material, filled } = await bake(low, r.fine, r.look, { size: r.size, name: r.key, quality: 68 });
  const mesh = (g: THREE.BufferGeometry, skin = material) => { const m = new THREE.Mesh(g, skin); m.name = r.key; return m; }, [near, far] = r.shares ?? [0.3, 0.08];
  // From far away a piece needs no seams of old. It gets a shape and small pictures of its own.
  const small = r.size > 1024 ? 256 : 128, middle = await coarser(low, near, !!r.lock), distant = await unwrap(await farShape(r, far, middle.index!.count / 3), small), pictures = await bake(distant, r.fine, r.look, { size: small, name: `${r.key}-far`, quality: 74 });
  console.log(`${r.key}: ${r.fine.index!.count / 3} to ${low.index!.count / 3} triangles, ${(filled * 100).toFixed(0)} % of ${r.size}, ${((performance.now() - start) / 1000).toFixed(0)} s`);
  return {
    key: r.key, title: r.title, family: r.family, tags: r.tags, license: "MIT AND CC0-1.0", credit: CREDIT, model: mesh(low),
    levels: [{ model: mesh(middle), distance: r.distances[0] }, { model: mesh(distant, pictures.material), distance: r.distances[1] }], collision: r.collision, ...(r.data ? { data: r.data } : {}),
  };
}
const dressed = (geometry: THREE.BufferGeometry, size: number, ground?: Ground) => { const m = new THREE.Mesh(geometry); weather(m, new Surroundings([m], size, ground)); return geometry; };
const rockPictures = (s: Style) => pictures([s.look.face, s.look.plane, "moss", "lichen"]);

async function* loose(s: Style): AsyncGenerator<MadePiece> {
  const photos = await rockPictures(s), usual = usualWeather(s), tags = [s.id], name = s.title;
  for (const [i, [size, worn, seed]] of ([[0.7, 0, 21], [1.2, 0.15, 22], [2, 0.3, 23], [3.4, 0.1, 24]] as const).entries()) {
    const column = new Column(s.beds, 5 + i, { least: size * 0.05, scale: Math.min(1, 0.35 + size * 0.2) }), bedding = new Bedding(s.structure, column), at: V3 = [i * 5, 2 + i * 3.1, 0], { geometry } = stone(s, { seed, size, worn, detail: 30, origin: { bedding, at } });
    // Broken stones lie on their flattest side. It sinks in a little, so that it needs no exact ground.
    geometry.computeBoundingBox();
    const lift = -geometry.boundingBox!.min.y - size * 0.1;
    geometry.translate(0, lift, 0);
    const look = surface(s, bedding, photos, usual, size / 400);
    yield finish({ key: `${s.id}-boulder-${i + 1}`, title: `${name}, boulder ${size} m`, family: "Boulders", tags, fine: dressed(geometry, size / 9, level), look: (p, q, n, ...w) => look([p[0] + at[0], p[1] - lift + at[1], p[2] + at[2]], q, n, w[0], w[1], w[2], w[3]), size: size < 1 ? 512 : 1024, triangles: size < 1 ? 700 : 1600, collision: hull(await simplify(geometry, 60, false, 0.3)), distances: [size * 9, size * 28], data: { sizeMetres: size, buried: size * 0.1 } });
  }
  {
    const size = 2.2, column = new Column(s.beds, 11, { least: 0.1, scale: 0.4 }), bedding = new Bedding({ ...s.structure, dip: 0 }, column), { geometry } = stone(s, { seed: 31, size, detail: 34, shape: [1.5, 0.3, 1.1], origin: { bedding, at: [0, 3, 0] } });
    geometry.computeBoundingBox();
    const lift = -geometry.boundingBox!.min.y - 0.05;
    geometry.translate(0, lift, 0);
    const look = surface(s, bedding, photos, usual, size / 500);
    yield finish({ key: `${s.id}-slab`, title: `${name}, slab`, family: "Boulders", tags, fine: dressed(geometry, 0.2, level), look: (p, q, n, ...w) => look([p[0], p[1] - lift + 3, p[2]], q, n, w[0], w[1], w[2], w[3]), size: 1024, triangles: 1500, collision: hull(await simplify(geometry, 60, false, 0.3)), distances: [20, 60], data: { buried: 0.05 } });
  }
  {
    const made = scree(s, { seed: 5, size: 4.4, count: 110, sizes: [0.16, 0.8] }), inverse = made.stones.map((t) => t.turn.clone().invert()), bedding = new Bedding({ ...s.structure, folds: [], faults: [] }, made.column), look = surface(s, bedding, photos, { ...usual, lichen: usual.lichen * 0.5 }, 0.004), v = new THREE.Vector3(), m = new THREE.Vector3(), w = new THREE.Vector3();
    yield finish({
      key: `${s.id}-scree`, title: `${name}, scree patch`, family: "Scree", tags, fine: dressed(made.geometry, 0.12, level), size: 1280, triangles: 7000, error: 0.01, collision: "none", distances: [18, 50], data: { stones: made.stones.length, sizes: made.stones.map((t) => Math.round(t.size * 100) / 100), reposeDegrees: s.loose.repose },
      // Every stone shows its own bed, turned with it. Rain and light still come from above.
      look: (p, q, n, sky, flow, hollow, open, part = 0) => {
        const t = made.stones[Math.round(part)], back = inverse[Math.round(part)];
        v.set(...p).sub(t.position).applyQuaternion(back);
        m.set(...n).applyQuaternion(back);
        const base = look([v.x + t.from[0], v.y + t.from[1], v.z + t.from[2]], q, m.toArray(), sky, flow, hollow, open);
        return { ...base, normal: w.set(...base.normal).applyQuaternion(t.turn).toArray() };
      },
    });
  }
  const host = terrainHost(level);
  for (const [i, [long, wide, height, seed]] of ([[8, 5.4, 3.2, 41], [4.6, 3.4, 1.7, 42]] as const).entries()) {
    const bedding = new Bedding({ ...s.structure, toward: 90 }, new Column(s.beds, seed, { least: 0.13, scale: 0.65 })), { geometry } = outcrop(s, bedding, host, { seed, cell: 0.1, at: [0, 0, 0], size: [long, wide], height }), look = surface(s, bedding, photos, usual, 0.008);
    yield finish({ key: `${s.id}-outcrop-${i + 1}`, title: `${name}, outcrop ${long} m`, family: "Outcrops", tags, fine: dressed(geometry, 0.28, level), look: (p, q, n, ...w) => look(p, q, n, w[0], w[1], w[2], w[3]), size: i ? 1024 : 1536, triangles: i ? 4200 : 6500, collision: await skin(geometry, i ? 240 : 420), distances: [35, 110], data: { dipDegrees: s.structure.dip, dipsTowards: "+Z", buried: Math.max(0.6, height * 0.22) } });
  }
  const pillar = stack(s, { seed: 7 }), pillarLook = surface(s, pillar.bedding, photos, usual, 0.01);
  yield finish({ key: `${s.id}-stack`, title: `${name}, stack`, family: "Landforms", tags, fine: dressed(pillar.geometry, 0.3, level), look: (p, q, n, ...w) => pillarLook(p, q, n, w[0], w[1], w[2], w[3]), size: 1536, triangles: 7000, collision: await skin(pillar.geometry, 320), distances: [45, 140], data: { buried: 0.7 } });
  // Lava columns and slate do not carry an arch.
  if (["basalt", "slate"].includes(s.id)) return;
  const gate = arch(s, { seed: 9 }), gateLook = surface(s, gate.bedding, photos, usual, 0.01);
  yield finish({ key: `${s.id}-arch`, title: `${name}, arch`, family: "Landforms", tags, fine: dressed(gate.geometry, 0.3, level), look: (p, q, n, ...w) => gateLook(p, q, n, w[0], w[1], w[2], w[3]), size: 1536, triangles: 7500, collision: await skin(gate.geometry, 480), distances: [45, 140], data: { buried: 0.7, gate: gate.gate } });
}

async function* cliffs(s: Style): AsyncGenerator<MadePiece> {
  const photos = await rockPictures(s), titles: Record<(typeof moduleKinds)[number], string> = { wall: "wall", "wall-b": "wall, second", top: "wall with an edge", outer: "outer corner", inner: "inner corner", "outer-top": "outer corner with an edge", "inner-top": "inner corner with an edge", door: "wall with a cave door" };
  const cell = 0.12, made = moduleKinds.map((kind) => ({ kind, ...cliffModule(s, kind, { cell }) }));
  // For its light and rain, a wall stands in a row of others.
  const beside = (g: THREE.BufferGeometry, shifts: V3[]) => shifts.map((t) => { const m = new THREE.Mesh(g); m.position.set(...t); return m; });
  const plain = made[0], dress = (m: (typeof made)[number]) => {
    const mesh = new THREE.Mesh(m.geometry), top = m.kind.endsWith("top"), rows = top ? [-MODULE] : [-MODULE, 0, MODULE];
    const around = new Surroundings([mesh, ...beside(plain.geometry, rows.flatMap((y) => [[-MODULE, y, 0], ...(y ? [[0, y, 0]] : [])] as V3[])), ...(m.next.yaw ? [] : beside(plain.geometry, rows.map((y) => [MODULE, y, 0])))], 0.3);
    weather(mesh, around);
  };
  made.forEach(dress);
  const rim = rimWeather(plain), order = made.map(({ kind }) => kind);
  for (const kind of order) {
    const m = made.find((x) => x.kind === kind)!, look = surface(s, m.bedding, photos, { ...usualWeather(s), lichen: usualWeather(s).lichen * 0.8 }, 0.008), base: Look = (p, q, n, ...w) => look(p, q, n, w[0], w[1], w[2], w[3]), corner = m.next.yaw !== 0;
    yield finish({ key: `${s.id}-cliff-${kind}`, title: `${s.title}, cliff ${titles[kind]}`, family: "Cliff modules", tags: [s.id, "module"], fine: m.geometry, look: tiledLook(m, base, rim, kind.endsWith("top")), size: corner ? 1536 : 1024, triangles: corner ? 9000 : 5500, lock: true, collision: await skin(m.geometry, corner ? 900 : 500, true), distances: [40, 130], shares: [0.4, 0.16], data: { module: MODULE, row: kind.endsWith("top") ? "top" : kind === "door" ? "bottom" : "any", ...(kind === "door" ? { door: { position: [MODULE / 2, 0, -DOOR_DEPTH], out: [0, -1] } } : {}), next: m.next, above: [0, MODULE, 0], faces: "+Z" } });
  }
}

async function* caves(s: Style): AsyncGenerator<MadePiece> {
  const usual: Weather = { ...usualWeather(s), rain: 0.35, lichen: 0, moss: 0.08, wet: 0.3 }, names = { straight: "passage", bend: "bend", junction: "junction", chamber: "chamber", end: "dead end", ramp: "ramp" };
  const photos = await pictures([s.look.face, s.look.plane, "moss", "lichen", "flowstone", "silt"]), drip = surface(dripstoneStyle, new Bedding(dripstoneStyle.structure, new Column(dripstoneStyle.beds, 1)), photos, { ...usualWeather(dripstoneStyle), wet: 0.4 }, 0.01), silt = photos("silt");
  for (const kind of caveKinds) {
    const cave = new Cave(s, caveModule(kind)), { rock, floor } = cave.walls(), stones = cave.dripstone(), look = surface(s, cave.bedding, photos, usual, 0.01), c: V3 = [0, 0, 0], t: V3 = [0, 0, 0];
    const parts = [rock, floor, ...(stones ? [stones] : [])].map((g, i) => {
      const plain = new THREE.BufferGeometry().setAttribute("position", g.attributes.position).setIndex(g.index);
      plain.computeVertexNormals();
      return plain.setAttribute("part", new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(i), 1));
    });
    // Rock and floor share their normals where they meet.
    const fine = dressed(mergeGeometries(parts), 0.25), doors = cave.spec.openings!;
    const one: Look = (p, q, n, sky, flow, hollow, open, part = 0) => {
      if (part > 1.5) return drip(p, q, n, sky, flow, hollow, open);
      if (part < 0.5) return look(p, q, n, sky, flow, hollow, open);
      silt.color.at(p[0] / silt.span, p[2] / silt.span, 0.01 / silt.span, c);
      silt.normal.at(p[0] / silt.span, p[2] / silt.span, 0.01 / silt.span, t);
      const damp = 0.75 + 0.3 * noise(p[0] * 0.7, 0, p[2] * 0.7, 5), l = Math.hypot(n[0] + t[0], n[1], n[2] + t[1]);
      return { color: [c[0] * damp, c[1] * damp, c[2] * damp], normal: [(n[0] + t[0]) / l, n[1] / l, (n[2] + t[1]) / l], rough: 0.8, open: 0.4 + 0.6 * sky };
    };
    // At a door the pictures are laid from the door's middle, the same on both sides of it.
    const joined: Look = (p, q, n, ...w) => {
      for (const { at, out } of doors) {
        const x = p[0] - at[0], z = p[2] - at[2], along = -(x * out[0] + z * out[1]), across = x * out[1] - z * out[0], near = along < 1 && Math.abs(across) < 2.7 ? 1 - along : 0;
        if (near <= 0) continue;
        const share = near * near * (3 - 2 * near), sign = across < 0 ? -1 : 1, na = n[0] * out[1] - n[2] * out[0], no = -(n[0] * out[0] + n[2] * out[1]);
        const common = one([Math.abs(across), p[1] - at[1], along], [Math.abs(across), p[1] - at[1], along], [na * sign, n[1], no], mix(0.5, w[0], 1 - share), w[1] * (1 - share), w[2], w[3], w[4]), own = one(p, q, n, ...w), m = common.normal, turned: V3 = [m[0] * sign * out[1] - m[2] * out[0], m[1], -m[0] * sign * out[0] - m[2] * out[1]];
        const blend = (a: V3, b: V3): V3 => [mix(a[0], b[0], share), mix(a[1], b[1], share), mix(a[2], b[2], share)];
        return { color: blend(own.color, common.color), normal: blend(own.normal, turned), rough: mix(own.rough, common.rough, share), open: mix(own.open, common.open, share) };
      }
      return one(p, q, n, ...w);
    };
    yield finish({ key: `${s.id}-cave-${kind}`, title: `${s.title}, cave ${names[kind]}`, family: "Cave modules", tags: [s.id, "module"], fine, look: joined, size: kind === "chamber" ? 2048 : 1536, triangles: kind === "chamber" ? 16_000 : 8000, lock: true, collision: await skin(mergeGeometries(parts.slice(0, 2).map((g) => g.clone())), kind === "chamber" ? 1200 : 700, true), distances: [18, 45], shares: [0.4, 0.18], data: { doors: doors.map(({ at, out }) => ({ position: at, out })), door: { width: 3, height: 3.1 }, clear: { width: cave.width, headroom: cave.headroom }, walk: cave.grid(0.5) } });
  }
}

async function* drips(): AsyncGenerator<MadePiece> {
  const s = dripstoneStyle, photos = await pictures(["flowstone", "moss", "lichen"]), bedding = new Bedding(s.structure, new Column(s.beds, 1)), look = surface(s, bedding, photos, { ...usualWeather(s), wet: 0.35 }, 0.004), one: Look = (p, q, n, ...w) => look(p, q, n, w[0], w[1], w[2], w[3]), r = (i: number, k: number) => hash(i, k, 7, 131);
  const cluster = (count: number, wide: number, make: (i: number, k: number) => THREE.BufferGeometry) => mergeGeometries(Array.from({ length: count }, (_, i) => { const a = i * 2.4, d = Math.sqrt(i / count) * wide; return make(i, 1 - 0.8 * Math.sqrt(i / count)).translate(Math.cos(a) * d + (r(i, 1) - 0.5) * 0.1, 0, Math.sin(a) * d + (r(i, 2) - 0.5) * 0.1); }));
  const pieces: [string, string, THREE.BufferGeometry, number, Record<string, unknown>][] = [
    ["stalactites", "Stalactites", cluster(13, 0.75, (i, k) => stalactite(0.03 + 0.1 * k, 0.16 + 1.25 * k * (0.5 + r(i, 3)), i, true)), 2600, { hangsFrom: [0, 0, 0] }],
    ["stalactite", "Single stalactite", stalactite(0.11, 1.1, 3, true), 700, { hangsFrom: [0, 0, 0] }],
    ["stalagmites", "Stalagmites", cluster(9, 0.8, (i, k) => stalagmite(0.06 + 0.15 * k, 0.12 + 0.95 * k * (0.5 + r(i, 4)), i)), 2400, {}],
    ["column", "Dripstone column", column(0.24, 3.2, 5), 1500, { height: 3.2 }],
  ];
  for (const [key, title, geometry, triangles, data] of pieces) yield finish({ key: `dripstone-${key}`, title, family: "Dripstone", tags: ["dripstone"], fine: dressed(geometry, 0.08), look: one, size: 1024, triangles, collision: hull(await simplify(geometry, 80, false, 0.3)), distances: [8, 22], data });
}

const root = resolve(".kit/jobs", job), run = job === "dripstone" ? drips() : job.startsWith("caves-") ? caves(style(job.slice(6))) : job.endsWith("-cliffs") ? cliffs(style(job.slice(0, -7))) : loose(style(job));
await rm(root, { recursive: true, force: true });
await mkdir(root, { recursive: true });
await buildKit(defineKit({ name: "rock-pieces", title: job, budget: { triangles: 20_000, materials: 1, megabytes: 100 }, pieces: async () => { const all: MadePiece[] = []; for await (const p of run) all.push(p); return all; } }), root);
