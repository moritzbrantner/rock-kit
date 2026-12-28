import type { ShowScene } from "@moritzbrantner/asset-kit-core/stage";
import * as THREE from "three";
import { Cave, windingCave } from "../src/cave.ts";
import { cliff, faceAt } from "../src/cliff.ts";
import { groundMaterial, sheet, withGround } from "../src/ground.ts";
import { heap, quarry } from "../src/heap.ts";
import { type RockMaterial, rockMaterial, usualWeather, weatheredMaterial } from "../src/material.ts";
import { contour, subset } from "../src/mesh.ts";
import { MODULE } from "../src/modules.ts";
import { clamp, fbm, hash, mix, noise, step } from "../src/noise.ts";
import { type Host, litter, meshHost, outcrop, type Outcrop, sites, terrainHost } from "../src/outcrop.ts";
import { sea } from "../src/sea.ts";
import { stone } from "../src/stone.ts";
import { Bedding, Column } from "../src/strata.ts";
import { dripstoneStyle, style, styles } from "../src/styles.ts";
import { talus } from "../src/talus.ts";
import { Surroundings, weather } from "../src/weather.ts";
import { photographs, rockNames, styleChoice, tint } from "./photographs.ts";

const mesh = (geometry: THREE.BufferGeometry, material: THREE.Material, name: string) => {
  const m = new THREE.Mesh(geometry, material);
  m.name = name;
  return m;
};

/** Bare broken ground round a rock, frayed at its edge. */
const skirt = (bank: number, x: number, y: number, z: number, seed: number) => clamp(bank * 2.2 + (bank ? 1 : 0) * noise(x * 1.9, y * 1.9, z * 1.9, seed + 17) * 0.55 - 0.04);

/** One long ledge along the strike of the beds, broken here and there, and smaller rocks elsewhere. */
function ledges(host: Host, bedding: Bedding, points: [number, number, number][], height: number, seed: number) {
  const [first, ...rest] = points, r = (i: number, k: number) => hash(i, seed, k, 19), along = new THREE.Vector3(...bedding.axes[2] as [number, number, number]).setY(0).normalize();
  const down = (p: THREE.Vector3): [number, number, number] => { for (let k = 0; k < 6; k++) p.addScaledVector(new THREE.Vector3(...host.up(p.x, p.y, p.z)), -host.above(p.x, p.y, p.z)); return p.toArray(); };
  const list: { at: [number, number, number]; size: [number, number]; height: number }[] = [{ at: first, size: [10.5, 5.6], height: height * 1.15 }];
  for (const side of [1, -1]) list.push({ at: down(new THREE.Vector3(...first).addScaledVector(along, side * (6.6 + r(side + 2, 1) * 1.2))), size: [6.5 + r(side + 2, 2) * 2, 3.8], height: height * (0.45 + r(side + 2, 3) * 0.3) });
  const free = rest.filter((p) => list.every((l) => Math.hypot(p[0] - l.at[0], p[1] - l.at[1], p[2] - l.at[2]) > l.size[0] * 0.5 + 1.4));
  // The others get smaller fast, as rocks on a hill do.
  free.forEach((at, i) => { const k = 0.85 * 0.68 ** i + 0.12 * r(i, 4); list.push({ at, size: [2.2 + 5.5 * k, 1.7 + 3.2 * k], height: height * (0.2 + 0.8 * k) }); });
  return list;
}

const strata: ShowScene = {
  id: "strata", title: "One bed, everywhere", text: "Tilt, fold and break the ground. Every block below fell from this cliff and shows the bed it came from. Click a bed or a block to find it again.",
  mood: "day", ground: "none", camera: { position: [10, 7, 22.5], target: [0.2, 4.1, 0.5], fov: 42 },
  controls: [
    { ...styleChoice, value: "sandstone" },
    { key: "dip", label: "Tilt", type: "range", min: 0, max: 70, value: 12, unit: "°" },
    { key: "toward", label: "Towards", type: "range", min: 0, max: 360, step: 5, value: 180, unit: "°" },
    { key: "fold", label: "Fold", type: "range", min: 0, max: 3, step: 0.1, value: 1.4, unit: "m" },
    { key: "throw", label: "Fault slip", type: "range", min: -4, max: 4, step: 0.1, value: 2.2, unit: "m" },
    { key: "contrast", label: "Soft beds weather back", type: "range", min: 0, max: 2, step: 0.1, value: 1 },
    { key: "seed", label: "Seed", type: "seed", value: 3 },
  ],
  async build(stage, v) {
    const s = style(String(v.style)), photos = await photographs(stage, [...rockNames(s.id), "silt", "scree"]), root = new THREE.Group(), n = (k: string) => Number(v[k]);
    const made = cliff(s, {
      seed: n("seed"), cell: 0.17, width: 21, height: 10.5, depth: 7, sawn: true, wander: 0.9, contrast: n("contrast"),
      structure: { dip: n("dip"), toward: n("toward"), folds: [{ wavelength: 17, amplitude: n("fold"), azimuth: 0, phase: 40 }], faults: [{ at: [3.6, 5, 0], toward: 185, dip: 68, throw: n("throw") }] },
    });
    const face = rockMaterial(s, made.bedding, photos), loose = rockMaterial(s, made.bedding, photos, { loose: true, weathered: false }), front = weather(mesh(made.geometry, face, "cliff"), new Surroundings([mesh(made.geometry, face, "")], 0.35, () => 0));
    const plain = mesh(sheet((x, z) => fbm(x * 0.07, 0, z * 0.07, 8, 3) * 1.1 * step(9, 26, Math.hypot(x, z)), { x: [-90, 90], z: [-90, 90], cell: 1 }, (x, z) => clamp(0.3 + fbm(x * 0.21, 1, z * 0.21, 5, 4) * 1.5 + 0.7 * step(3, 0, Math.max(Math.abs(x) - 10, Math.abs(z + 3) - 4)))), groundMaterial(photos("silt"), { second: photos("scree"), secondTint: tint(s.id) }), "ground");
    plain.userData.guide = plain.receiveShadow = true;
    root.add(front, plain);
    // One block from every second or so kind of bed, laid out before the place it came from.
    const blocks: THREE.InstancedMesh[] = [];
    for (let i = 0; i < 8; i++) {
      const x = -9 + i * 2.55, y = 1.6 + hash(i, n("seed"), 3) * 7.4, z = faceAt(made.rock, made.outline, x, y, 4, -4) - 0.4, size = 1.05 + hash(i, n("seed"), 4) * 0.75, { geometry } = stone(s, { seed: i + n("seed") * 10, size, detail: 20, origin: { bedding: made.bedding, at: [x, y, z] } });
      geometry.computeBoundingBox();
      geometry.setAttribute("origin", new THREE.InstancedBufferAttribute(Float32Array.of(x, y, z), 3));
      const block = new THREE.InstancedMesh(geometry, loose, 1), turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, hash(i, 5) * 6, 0)), at = new THREE.Vector3(x + (hash(i, 6) - 0.5) * 0.8, -geometry.boundingBox!.min.y - 0.05, 3.7 + hash(i, 8) * 3.4);
      block.setMatrixAt(0, new THREE.Matrix4().compose(at, turn, new THREE.Vector3(1, 1, 1)));
      block.name = "block";
      blocks.push(block);
      root.add(block);
    }
    let chosen = made.bedding.bed(0, 6, 0), marked = false;
    return {
      object: root,
      pick(hit) {
        const block = blocks.find((b) => b === hit.object), m = new THREE.Matrix4(), p = hit.point.clone();
        if (block) {
          block.getMatrixAt(0, m);
          p.applyMatrix4(m.invert()).add(new THREE.Vector3().fromBufferAttribute(block.geometry.attributes.origin, 0));
        }
        const bed = made.bedding.bed(p.x, p.y, p.z);
        marked = !(marked && bed === chosen);
        chosen = bed;
        for (const q of [face, loose]) marked ? q.rock.mark(bed.bottom, bed.top) : q.rock.mark();
        return true;
      },
      facts: () => ({ Bed: chosen.kind.name, Thickness: `${(chosen.top - chosen.bottom).toFixed(2)} m`, Hardness: `${Math.round(chosen.hardness * 100)} %`, "Height in the pile": `${chosen.bottom.toFixed(1)} m` }),
    };
  },
};

const outcrops: ShowScene = {
  id: "outcrops", title: "Out of the ground", text: "Bedrock breaks through any surface you give it. Its ledges follow the dip of the beds, never the slope, and the ground banks up at its foot. Try the small planet: one set of beds runs right through it.",
  mood: "day", ground: "none", camera: { position: [3.5, 4.6, 16.5], target: [0.3, 2, -2], fov: 48 },
  controls: [
    { ...styleChoice, value: "limestone" },
    { key: "host", label: "Ground", type: "choice", options: [{ value: "hill", label: "Hillside" }, { value: "ridge", label: "Ridge" }, { value: "planet", label: "Small planet" }], value: "hill" },
    { key: "dip", label: "Dip of the beds", type: "range", min: 0, max: 75, value: 24, unit: "°" },
    { key: "toward", label: "Towards", type: "range", min: 0, max: 360, step: 5, value: 250, unit: "°" },
    { key: "count", label: "Outcrops", type: "range", min: 1, max: 9, value: 6 },
    { key: "height", label: "Height", type: "range", min: 0.8, max: 5, step: 0.1, value: 2.8, unit: "m" },
    { key: "seed", label: "Seed", type: "seed", value: 4 },
  ],
  async build(stage, v) {
    const s = style(String(v.style)), photos = await photographs(stage, [...rockNames(s.id), "turf", "scree"]), n = (k: string) => Number(v[k]), seed = n("seed"), root = new THREE.Group(), planet = v.host === "planet";
    const height = (x: number, z: number) => (v.host === "ridge" ? 5.4 * Math.exp(-(((z + 1.5 + Math.sin(x * 0.12) * 2) / 5.5) ** 2)) - 1 : 4.2 * step(9, -14, z + x * 0.25) - 1) + fbm(x * 0.09, 0, z * 0.09, seed, 3) * 2.6;
    const ball = planet ? contour({ distance: (x, y, z) => Math.hypot(x, y - 3, z) - 7.5 - fbm(x * 0.16, y * 0.16, z * 0.16, seed, 3) * 3.4 }, { min: [-11, -8, -11], max: [11, 14, 11], cell: 0.4 }) : undefined;
    ball?.computeVertexNormals();
    const host = ball ? meshHost(ball) : terrainHost(height), bedding = new Bedding({ ...s.structure, dip: n("dip"), toward: n("toward") }, new Column(s.beds, seed, { least: 0.17, scale: 0.7 }));
    const points: [number, number, number][] = [];
    if (ball) for (let i = 0; i < ball.attributes.position.count; i += 23) points.push(new THREE.Vector3().fromBufferAttribute(ball.attributes.position, i).toArray());
    else for (let i = 0; i < 700; i++) { const x = hash(i, seed, 1) * 26 - 13, z = hash(i, seed, 2) * 18 - 11; points.push([x, height(x, z), z]); }
    const rock = rockMaterial(s, bedding, photos), spots = ledges(host, bedding, sites(host, points, { seed, count: n("count"), apart: 6.4 }), n("height"), seed), places = spots.map((p) => p.at), made: Outcrop[] = spots.map((p, i) => outcrop(s, bedding, host, { seed: seed * 7 + i, cell: p.height < 1.2 ? 0.11 : 0.16, ...p }));
    const ground = ball ? withGround(ball) : sheet(height, { x: [-60, 60], z: [-60, 60], cell: 0.5 }), p = ground.attributes.position, mixed = ground.attributes.mixed;
    for (let i = 0; i < p.count; i++) {
      const q: [number, number, number] = [p.getX(i), p.getY(i), p.getZ(i)], bank = made.reduce((most, o) => Math.max(most, o.bank(...q)), 0);
      if (!bank) continue;
      const up = host.up(...q);
      p.setXYZ(i, q[0] + up[0] * bank, q[1] + up[1] * bank, q[2] + up[2] * bank);
      mixed.setX(i, skirt(bank, ...q, seed));
    }
    ground.computeVertexNormals();
    const land = mesh(ground, groundMaterial(photos("turf"), { second: photos("scree") }), "ground"), stand = made.map((o) => mesh(o.geometry, rock, "outcrop"));
    land.receiveShadow = land.castShadow = true;
    if (!planet) land.userData.guide = true;
    const around = new Surroundings([...stand, ...(planet ? [land] : [])], 0.4, planet ? undefined : height);
    for (const o of stand) root.add(weather(o, around));
    const stones = quarry(s, bedding.column, { count: 6, seed: 5, worn: 0.35, detail: 12 }), crumbs = made.flatMap((o, i) => litter(o, host, places[i], stones.shapes, { seed: seed + i, count: 34, sizes: [0.13, 0.95] }));
    root.add(heap(crumbs, stones, rockMaterial(s, bedding, photos, { loose: true, weathered: false })).object);
    root.add(land);
    return { object: root, facts: () => ({ Outcrops: made.length, Beds: `${n("dip")}° towards ${n("toward")}°` }) };
  },
};

const fall: ShowScene = {
  id: "talus", title: "Rockfall", text: "Blocks come down one by one and settle on what already lies there, each on three points or more. Big ones roll farther. Sizes follow the power law that real rockfalls do. Scrub the time.",
  mood: "day", ground: "none", duration: 16, start: 16, camera: { position: [-7, 7.5, 24], target: [0.5, 3.4, 1.5], fov: 42 },
  controls: [
    { ...styleChoice, value: "limestone" },
    { key: "blocks", label: "Blocks", type: "range", min: 20, max: 900, step: 10, value: 520 },
    { key: "largest", label: "Largest block", type: "range", min: 0.8, max: 3.6, step: 0.1, value: 2.4, unit: "m" },
    { key: "power", label: "Small for every big one", type: "range", min: 0.8, max: 3.4, step: 0.1, value: 2, hint: "Exponent of the size law" },
    { key: "debris", label: "Fine debris", type: "range", min: 0, max: 12, step: 0.5, value: 6, unit: "m³/m" },
    { key: "sorting", label: "Sorting by size", type: "range", min: 0, max: 1, step: 0.05, value: 0.75 },
    { key: "seed", label: "Seed", type: "seed", value: 2 },
  ],
  async build(stage, v) {
    const s = style(String(v.style)), photos = await photographs(stage, [...rockNames(s.id), "scree", "silt"]), n = (k: string) => Number(v[k]), seed = n("seed"), root = new THREE.Group();
    const wall = cliff(s, { seed: 6, cell: 0.21, width: 30, height: 11, depth: 6 }), face = mesh(wall.geometry, rockMaterial(s, wall.bedding, photos), "cliff");
    const floor = (x: number, z: number) => -0.05 * Math.max(0, z) + fbm(x * 0.12, 0, z * 0.12, 4, 3) * 0.7, edge = new Map<number, number>();
    const front = (x: number) => { const k = Math.round(x * 3); let z = edge.get(k); if (z === undefined) edge.set(k, z = faceAt(wall.rock, wall.outline, k / 3, floor(k / 3, 0) + 0.5)); return z; };
    const stones = quarry(s, wall.bedding.column), pile = talus({
      seed, floor, area: { x: [-15, 15], z: [-3, 17] }, cell: 0.2, foot: { from: [-14, 0.4], to: [14, 0.4], away: [0, 1] }, wall: (x, z) => z < front(x) - 0.1, debris: n("debris"), repose: s.loose.repose, shapes: stones.shapes,
      blocks: n("blocks"), sizes: [0.24, n("largest")], power: n("power"), sorting: n("sorting"), source: (x, _, r) => { const y = 5 + r * 5.5; return [x * 0.96, y, faceAt(wall.rock, wall.outline, x * 0.96, y)]; },
    });
    const lying = heap(pile.blocks, stones, rockMaterial(s, wall.bedding, photos, { loose: true, weathered: false }), { drop: 12, ground: (x, z) => pile.ground.at(x, z) });
    const land = mesh(sheet((x, z) => (pile.ground.inside(x, z) ? pile.ground.at(x, z) : floor(x, z)), { x: [-50, 50], z: [-6, 60], cell: 0.35 }, (x, z) => (pile.ground.inside(x, z) ? clamp((pile.ground.at(x, z) - floor(x, z)) * 5 + step(9, 2, z) * 0.45) : 0)), groundMaterial(photos("silt"), { second: photos("scree"), secondTint: tint(s.id) }), "ground");
    land.userData.guide = land.receiveShadow = true;
    weather(face, new Surroundings([face], 0.4, (x, z) => (pile.ground.inside(x, z) ? pile.ground.at(x, z) : floor(x, z))));
    root.add(face, lying.object, land);
    return { object: root, sample: (t) => lying.at(t >= 15.9 ? Infinity : t), facts: () => ({ "Blocks at rest": pile.blocks.length, "Rolled away": pile.lost, "Angle of repose": `${s.loose.repose}°` }) };
  },
};

// The scene opens where its camera says, and a change of view moves the camera there.
const caveViews = { inside: { position: [-1.3, 0.1, -8.2], target: [-0.4, -0.85, -17], fov: 64 }, plan: { position: [15, 25, 4], target: [0, -3, -17], fov: 44 } } satisfies Record<string, ShowScene["camera"]>;
let caveView = "inside";
const cave: ShowScene = {
  id: "cave", title: "Cave", text: "Water made the rooms, and a route through them always stays clear. Stalactites hang where joints cross the ceiling, and a stalagmite stands under each drip. Look from inside or cut the roof away.",
  mood: "night", ground: "none", duration: 40, start: 6, camera: caveViews.inside,
  controls: [
    styleChoice,
    { key: "view", label: "View", type: "choice", options: [{ value: "inside", label: "Inside" }, { value: "plan", label: "Roof off" }], value: "inside" },
    { key: "width", label: "Route stays clear", type: "range", min: 1, max: 4, step: 0.1, value: 1.8, unit: "m" },
    { key: "drip", label: "Dripstone", type: "range", min: 0, max: 1.5, step: 0.05, value: 0.9 },
    { key: "rooms", label: "Rooms", type: "range", min: 1, max: 5, value: 2 },
    { key: "seed", label: "Seed", type: "seed", value: 3 },
  ],
  async build(stage, v) {
    const s = style(String(v.style)), photos = await photographs(stage, [...rockNames(s.id), "silt", "flowstone"]), n = (k: string) => Number(v[k]), root = new THREE.Group();
    const made = new Cave(s, windingCave(n("seed"), { rooms: n("rooms"), width: n("width"), dripstone: n("drip"), cell: 0.2 })), { rock, floor } = made.walls(), drip = made.dripstone();
    const walls = mesh(rock, rockMaterial(s, made.bedding, photos, { weather: { ...usualWeather(s), rain: 0.35, lichen: 0, moss: 0.12, wet: 0.35 } }), "walls"), land = mesh(withGround(floor), groundMaterial(photos("silt"), {}), "floor"), around = new Surroundings([walls, land], 0.4);
    // Behind a thin edge of rock lies more rock, never the sky.
    (walls.material as THREE.Material).side = THREE.DoubleSide;
    weather(walls, around);
    root.add(walls, land);
    if (drip) {
      const d = dripstoneStyle, stones = mesh(drip, rockMaterial(d, new Bedding(d.structure, new Column(d.beds, 1)), photos, { weather: { ...usualWeather(d), wet: 0.75 } }), "dripstone");
      root.add(weather(stones, around));
    }
    const pools = made.spec.rooms.filter((r) => r.pool).map((r) => {
      const { x, z, radius } = r.pool!, level = made.water(r)!, water = sea((a, b) => (Math.hypot(a - x, b - z) < radius * 1.45 ? made.floor(a, b) : 9), () => 20, { x: [x - radius * 1.7, x + radius * 1.7], z: [z - radius * 1.7, z + radius * 1.7], cell: 0.18, far: 0, swell: 0.06, foam: 0, shallow: "#3d6a62", deep: "#0a1f24" });
      water.level(level);
      root.add(water.object);
      return water;
    });
    // A lantern by the way in, and daylight that falls through a hole in the last roof.
    const lights: THREE.Object3D[] = [], warm = (x: number, y: number, z: number, power: number) => {
      const l = new THREE.PointLight("#ffb066", power, 30, 1.3);
      l.position.set(x, y, z);
      l.castShadow = true;
      l.shadow.mapSize.set(1024, 1024);
      l.shadow.bias = -0.003;
      l.shadow.normalBias = 0.07;
      lights.push(l);
    };
    made.spec.rooms.forEach((r, i) => {
      // The lantern stands where the stone around it is farthest away.
      const free = (x: number, z: number) => Math.min(made.stands(x, z, 0.3) ? 9 : 0, ...made.drips.filter((d) => d.joined || d.up > 0.5).map((d) => Math.hypot(d.x - x, d.z - z) - d.radius));
      const [x, z] = Array.from({ length: 40 }, (_, k) => { const a = k * 2.4, d = Math.sqrt(k / 40) * 0.6; return [r.at[0] + Math.cos(a) * d * r.radius[0], r.at[2] + Math.sin(a) * d * r.radius[1]]; }).reduce((best, p) => (free(p[0], p[1]) > free(best[0], best[1]) ? p : best));
      if (i % 2 === 0) warm(x, made.floor(x, z) + 1.7, z, 20);
      else {
        const top = (made.ceiling(r.at[0], r.at[2]) ?? r.at[1] + r.height) - 0.5, beam = new THREE.SpotLight("#9cc4ff", 420, 40, 0.75, 0.7, 1.7);
        beam.position.set(r.at[0], top, r.at[2]);
        beam.target.position.set(r.at[0] - 0.6, r.at[1], r.at[2] + 0.8);
        beam.castShadow = true;
        beam.shadow.mapSize.set(1024, 1024);
        beam.shadow.bias = -0.002;
        const fill = new THREE.PointLight("#86b0f0", 60, 26, 1.7);
        fill.position.set(r.at[0], r.at[1] + 2.4, r.at[2]);
        lights.push(beam, beam.target, fill);
      }
    });
    const third = made.route[Math.floor(made.route.length * 0.16)].at;
    warm(third[0] - 0.4, third[1] + 1.9, third[2], 7);
    root.add(...lights);
    if (v.view === "plan") {
      // The roof comes off: everything higher than a head above the floor.
      for (const m of [walls, ...root.children.filter((o) => o.name === "dripstone")] as THREE.Mesh[]) {
        const p = m.geometry.attributes.position, high = Float32Array.from({ length: p.count }, (_, i) => p.getY(i) - made.floor(p.getX(i), p.getZ(i)));
        m.geometry = subset(m.geometry, (a, b, c) => Math.min(high[a], high[b], high[c]) < 2.1);
      }
    }
    const view = v.view === "plan" ? "plan" : "inside", from = view === caveView ? undefined : caveViews[view];
    caveView = view;
    if (from && this.camera) this.camera = from;
    let placed = !from;
    const sample = (t: number, camera: THREE.Camera) => {
      for (const p of pools) p.at(t);
      if (placed) return;
      placed = true;
      camera.position.fromArray(from!.position);
    };
    return { object: root, sample, facts: () => ({ Route: `${(made.route.length * 0.4).toFixed(0)} m long, ${n("width")} m clear`, Stalactites: made.drips.length, Columns: made.drips.filter((d) => d.joined).length, "Frozen falls": made.flows.length }) };
  },
};

const weathering: ShowScene = {
  id: "weather", title: "Weather", text: "One rule for every rock: the shape says where rain runs, where water stays and what the sky reaches. The rock on the left was made here, the one on the right is from another library.",
  mood: "day", ground: "none", camera: { position: [0.6, 2.9, 12.4], target: [0.3, 1.45, 0], fov: 42 },
  controls: [
    { ...styleChoice, value: "limestone" },
    { key: "rain", label: "Rain streaks", type: "range", min: 0, max: 1, step: 0.02, value: 0.7, live: true },
    { key: "lichen", label: "Lichen", type: "range", min: 0, max: 1, step: 0.02, value: 0.55, live: true },
    { key: "moss", label: "Moss", type: "range", min: 0, max: 1, step: 0.02, value: 0.7, live: true },
    { key: "snow", label: "Snow", type: "range", min: 0, max: 1, step: 0.02, value: 0, live: true },
    { key: "wet", label: "Just rained", type: "range", min: 0, max: 1, step: 0.02, value: 0, live: true },
    { key: "water", label: "Water line", type: "range", min: -1, max: 2.5, step: 0.05, value: -1, unit: "m", live: true },
    { key: "light", label: "Sunny side", type: "range", min: 0, max: 360, step: 5, value: 60, unit: "°", live: true },
    { key: "seed", label: "Seed", type: "seed", value: 2 },
  ],
  async build(stage, v) {
    const s = style(String(v.style)), photos = await photographs(stage, [...rockNames(s.id), "turf", "silt", "scree"]), root = new THREE.Group(), materials: RockMaterial[] = [];
    const height = 3.4, bedding = new Bedding(s.structure, new Column(s.beds, Number(v.seed), { least: 0.12, scale: 0.6 })), host = terrainHost(() => 0), out = outcrop(s, bedding, host, { seed: Number(v.seed), cell: 0.09, at: [-2.6, 0, 0], size: [5.6, 3.6], height });
    const rock = rockMaterial(s, bedding, photos), here = mesh(out.geometry, rock, "made");
    materials.push(rock);
    // A scan of a real boulder, from another library. It keeps its own pictures and gets the same weather.
    const { scene } = await stage.load("limestone-rocks.kit.block-1"), there = new THREE.Group();
    scene.updateMatrixWorld(true);
    scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const geometry = m.geometry.clone().applyMatrix4(m.matrixWorld), skin = weatheredMaterial(m.material as THREE.MeshStandardMaterial, s, photos);
      if (!geometry.index) geometry.setIndex([...Array(geometry.attributes.position.count).keys()]);
      materials.push(skin);
      there.add(mesh(geometry, skin, "scan"));
    });
    there.position.set(3.3, 0, 0.3);
    there.updateMatrixWorld(true);
    const around = new Surroundings([here, there], 0.25, () => 0);
    root.add(weather(here, around), there);
    for (const m of there.children) weather(m as THREE.Mesh, around);
    const roll = (x: number, z: number) => fbm(x * 0.14, 0, z * 0.14, 9, 3) * 0.25 * step(3, 9, Math.hypot(x, z)), land = mesh(sheet((x, z) => roll(x, z) + out.bank(x, 0, z) - 0.02, { x: [-60, 60], z: [-60, 60], cell: 0.4 }, (x, z) => clamp(fbm(x * 0.21, 2, z * 0.21, 12, 4) * 1.6 - 0.12 + skirt(out.bank(x, 0, z), x, 0, z, 3))), groundMaterial(photos("turf"), { second: photos("scree"), secondTint: "#b9b2a4" }), "ground");
    land.receiveShadow = land.userData.guide = true;
    root.add(land);
    const set = (next: Record<string, unknown>) => { for (const m of materials) m.rock.set({ rain: Number(next.rain), lichen: Number(next.lichen), moss: Number(next.moss), snow: Number(next.snow), wet: Number(next.wet), water: Number(next.water) <= -0.99 ? -1e4 : Number(next.water), tide: 0.5, light: Number(next.light) }); };
    set(v);
    return { object: root, set };
  },
};

const middles = [[-9.5, -5], [-5.2, 4.5], [0.2, -7], [5.4, 4.5], [9.8, -5]];
const kinds: ShowScene = {
  id: "kinds", title: "Five kinds of rock", text: "The same outcrop in the same ground, five times. Only the kind of rock differs: how it was laid down, where it cracks and how it wears.",
  mood: "day", ground: "none", camera: { position: [0.5, 6.2, 22], target: [0.2, 1.3, -1], fov: 46 },
  controls: [{ key: "seed", label: "Seed", type: "seed", value: 2 }, { key: "height", label: "Height", type: "range", min: 2, max: 7, step: 0.2, value: 4, unit: "m" }],
  async build(stage, v) {
    const photos = await photographs(stage, [...styles.flatMap((s) => rockNames(s.id)), "turf", "scree"]), root = new THREE.Group(), seed = Number(v.seed), height = (x: number, z: number) => fbm(x * 0.1, 0, z * 0.1, 3, 2) * 1.2 - 0.02 * z, host = terrainHost(height), made: Outcrop[] = [];
    styles.forEach((s, i) => {
      const [x, z0] = middles[i], bedding = new Bedding(s.structure, new Column(s.beds, seed, { least: 0.17, scale: 0.75 })), out = outcrop(s, bedding, host, { seed, cell: 0.15, at: [x, height(x, z0), z0], size: [8, 6], height: Number(v.height) }), stand = mesh(out.geometry, rockMaterial(s, bedding, photos), s.id);
      made.push(out);
      root.add(weather(stand, new Surroundings([stand], 0.35, height)));
    });
    styles.forEach((s, i) => {
      const bedding = made[i].rock.bedding, stones = quarry(s, bedding.column, { count: 5, seed: 5, worn: 0.2, detail: 12 }), [x, z0] = middles[i];
      root.add(heap(litter(made[i], host, [x, height(x, z0), z0], stones.shapes, { seed: seed + i, count: 30, sizes: [0.15, 1.1] }), stones, rockMaterial(s, bedding, photos, { loose: true, weathered: false })).object);
    });
    const land = mesh(sheet((x, z) => height(x, z) + made.reduce((m, o) => Math.max(m, o.bank(x, height(x, z), z)), 0), { x: [-60, 60], z: [-60, 60], cell: 0.5 }, (x, z) => skirt(made.reduce((m, o) => Math.max(m, o.bank(x, height(x, z), z)), 0), x, 0, z, seed)), groundMaterial(photos("turf"), { second: photos("scree") }), "ground");
    land.userData.guide = land.receiveShadow = true;
    root.add(land);
    return { object: root };
  },
};
/** Bottom and top of each column, from left to right. */
const plan = [["wall-b", "top"], ["door", "top"], ["wall", "top"], ["inner", "inner-top"], ["outer", "outer-top"], ["wall", "top"]];
const modules: ShowScene = {
  id: "modules", title: "Modules", text: "These are the finished files a game loads, with their own pictures and no shader of this kit. Any rim fits any other. Pull them apart to see how they are cut.",
  mood: "day", ground: "none", camera: { position: [21.1, 6.5, 21.9], target: [13, 5, -6], fov: 46 },
  controls: [
    { key: "style", label: "Rock", type: "choice", options: ["limestone", "sandstone", "basalt"].map((id) => ({ value: id, label: style(id).title })), value: "limestone" },
    { key: "level", label: "Level of detail", type: "choice", options: [{ value: "lod0", label: "Near" }, { value: "lod1", label: "Middle" }, { value: "lod2", label: "Far" }], value: "lod0" },
    { key: "apart", label: "Pull apart", type: "range", min: 0, max: 3, step: 0.05, value: 0, unit: "m", live: true },
  ],
  async build(stage, v) {
    const root = new THREE.Group(), photos = await photographs(stage, ["turf", "scree"]), level = String(v.level), placed: { object: THREE.Object3D; at(gap: number): THREE.Matrix4 }[] = [];
    const load = async (key: string) => { const { scene } = await stage.load(key, level); scene.matrixAutoUpdate = false; root.add(scene); return scene; };
    const steps: { position: [number, number, number]; yaw: number }[] = [], columnAt = (column: number, gap: number) => steps.slice(0, column).reduce((m, { position: [x, y, z], yaw }) => m.multiply(new THREE.Matrix4().makeTranslation(x + gap, y, z)).multiply(new THREE.Matrix4().makeRotationY(THREE.MathUtils.degToRad(yaw))), new THREE.Matrix4());
    for (const [column, kinds] of plan.entries()) {
      for (const [row, kind] of kinds.entries()) placed.push({ object: await load(`${v.style}-cliff-${kind}`), at: (gap) => columnAt(column, gap).multiply(new THREE.Matrix4().makeTranslation(0, row * (MODULE + gap), 0)) });
      steps.push((stage.piece(`${v.style}-cliff-${kinds[0]}`).data as { next: (typeof steps)[number] }).next);
    }
    // Two parts of a cave go on behind the door.
    const door = (stage.piece(`${v.style}-cliff-door`).data as { door: { position: number[] } }).door.position, inside = await load("limestone-cave-straight"), end = await load("limestone-cave-end"), quarter = new THREE.Matrix4().makeRotationY(Math.PI / 2);
    placed.push({ object: inside, at: (gap) => columnAt(1, gap).multiply(new THREE.Matrix4().makeTranslation(door[0], 0, door[2] - 3 - gap)).multiply(quarter) }, { object: end, at: (gap) => columnAt(1, gap).multiply(new THREE.Matrix4().makeTranslation(door[0], 0, door[2] - 9 - 2 * gap)).multiply(quarter) });
    // The long side looks towards the sun.
    root.rotation.y = 0.6;
    const lamp = new THREE.PointLight("#ffb066", 30, 14, 1.4);
    root.add(lamp);
    const land = mesh(sheet((x, z) => 0.02 + fbm(x * 0.12, 0, z * 0.12, 6, 3) * 0.4 * step(2, 12, z), { x: [-60, 70], z: [-4.6, 60], cell: 0.5 }, (x, z) => step(3.5, 0.5, z + noise(x * 0.4, 0, z * 0.4, 3) * 2)), groundMaterial(photos("turf"), { second: photos("scree") }), "ground");
    land.receiveShadow = land.userData.guide = true;
    root.add(land);
    const set = (next: Record<string, unknown>) => {
      const gap = Number(next.apart);
      for (const { object, at } of placed) { object.matrix.copy(at(gap)); object.matrixWorldNeedsUpdate = true; }
      lamp.position.set(door[0], 2, door[2] - 3).applyMatrix4(columnAt(1, gap));
    };
    set(v);
    return { object: root, set };
  },
};
export const scenes = [strata, outcrops, fall, cave, modules, weathering, kinds];
