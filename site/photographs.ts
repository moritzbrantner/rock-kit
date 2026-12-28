import type { Stage } from "@moritzbrantner/asset-kit-core/stage";
import * as THREE from "three";
import type { Photograph, Photographs } from "../src/material.ts";
import list from "../src/photographs.json";
import { styles } from "../src/styles.ts";

const known = new Map<string, Promise<Photograph>>();
async function one(stage: Stage, name: string): Promise<Photograph> {
  const entry = list.find((p) => p.name === name)!, { scene } = await stage.load(`photograph-${name}`);
  let material: THREE.MeshStandardMaterial | undefined;
  scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) material ??= (o as THREE.Mesh).material as THREE.MeshStandardMaterial; });
  const color = material!.map!, normal = material!.normalMap!;
  for (const t of [color, normal]) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
  }
  color.userData.mean = entry.mean;
  return { color, normal, span: entry.span };
}
/** Load the named photographs once. The systems then take them by name. */
export async function photographs(stage: Stage, names: string[]): Promise<Photographs> {
  const wanted = [...new Set(names)], loaded = await Promise.all(wanted.map((n) => {
    let found = known.get(n);
    if (!found) known.set(n, found = one(stage, n));
    return found;
  }));
  const map = new Map(wanted.map((n, i) => [n, loaded[i]]));
  return (name) => {
    const found = map.get(name);
    if (!found) throw new Error(`The photograph ${name} was not loaded`);
    return found;
  };
}
export const rockNames = (id: string) => [`${id}-face`, `${id}-plane`, "moss", "lichen"];
export const styleChoice = { key: "style", label: "Rock", type: "choice" as const, options: styles.map((s) => ({ value: s.id, label: s.title.replace("Columnar basalt", "Basalt").replace("Limestone karst", "Limestone").replace("Red sandstone", "Sandstone").replace("Granite tors", "Granite") })), value: styles[0].id };
/** Broken rock has the colour of its cliff. */
export const tint = (id: string) => ({ limestone: "#fff8ea", sandstone: "#e2875a", granite: "#f2e9e0", basalt: "#77777d", slate: "#8c98a8" })[id] ?? "#ffffff";
