import type { ShowScene } from "@moritzbrantner/asset-kit-core/stage";
import * as THREE from "three";
import { coast } from "../src/coast.ts";
import { groundMaterial } from "../src/ground.ts";
import { heap } from "../src/heap.ts";
import { rockMaterial, usualWeather } from "../src/material.ts";
import { sea } from "../src/sea.ts";
import { style } from "../src/styles.ts";
import { Surroundings, weather } from "../src/weather.ts";
import { photographs, rockNames, styleChoice, tint } from "./photographs.ts";

export const coastScene: ShowScene = {
  id: "coast", title: "Coast", text: "One outline, five kinds of rock. Change the rock, and the same headland breaks into ledges, cushions, columns or blades. Tilt the beds or raise the tide.",
  mood: "dusk", ground: "none", start: 3, camera: { position: [0.5, 3.6, 33], target: [-2.2, 6.2, -3], fov: 46 }, groundSize: 300,
  controls: [
    styleChoice,
    { key: "dip", label: "Tilt of the beds", type: "range", min: -1, max: 60, value: -1, unit: "°", hint: "-1 is usual for this rock" },
    { key: "tide", label: "Tide", type: "range", min: -0.8, max: 2.2, step: 0.1, value: 0, unit: "m", live: true },
    { key: "seed", label: "Seed", type: "seed", value: 5 },
  ],
  async build(stage, v) {
    const s = style(String(v.style)), photos = await photographs(stage, [...rockNames(s.id), "sand", "scree", "turf"]);
    const made = coast(s, { seed: Number(v.seed), structure: Number(v.dip) >= 0 ? { dip: Number(v.dip) } : {} }), root = new THREE.Group();
    const rock = rockMaterial(s, made.bedding, photos, { weather: { ...usualWeather(s), water: 0, tide: 1.1 } });
    const cliff = new THREE.Mesh(made.cliff, rock), beach = new THREE.Mesh(made.beach, groundMaterial(photos("sand"), { second: photos("scree"), tint: "#d9c7a4", secondTint: tint(s.id), water: 0, reach: 0.5 })), turf = new THREE.Mesh(made.turf, groundMaterial(photos("turf")));
    beach.userData.guide = true;
    beach.receiveShadow = true;
    weather(cliff, new Surroundings([cliff], 0.45, made.bed));
    const water = sea(made.bed, (x, z) => made.outline(x, 0.2, z), { x: [-32, 28], z: [-20, 34] });
    const loose = rockMaterial(s, made.bedding, photos, { loose: true, weathered: false, weather: { ...usualWeather(s), lichen: usualWeather(s).lichen * 0.55, water: 0, tide: 0.8 } }), blocks = heap(made.fallen, made.stones, loose);
    root.add(cliff, turf, beach, blocks.object, water.object);
    const level = (h: number) => { water.level(h); rock.rock.set({ water: h }); loose.rock.set({ water: h }); (beach.material as ReturnType<typeof groundMaterial>).ground.water(h); };
    level(Number(v.tide));
    return { object: root, sample: (t) => water.at(t), set: (next) => level(Number(next.tide)) };
  },
};
