import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { contour } from "../src/mesh.ts";
import { Surroundings, weather } from "../src/weather.ts";

/** A wall with a ledge that sticks out half way up, on flat ground. */
const wall = (x: number, y: number, z: number) => Math.min(Math.max(z, y - 8), Math.max(Math.abs(z) - 1.6, Math.abs(y - 5) - 0.4, Math.abs(x) - 3));
const mesh = new THREE.Mesh(contour({ distance: wall }, { min: [-6, 0, -3], max: [6, 9, 3], cell: 0.2 }));
mesh.geometry.computeVertexNormals();
weather(mesh, new Surroundings([mesh], 0.35, () => 0));
const p = mesh.geometry.attributes.position, n = mesh.geometry.attributes.normal, w = mesh.geometry.attributes.weather;
const mean = (part: number, where: (x: number, y: number, z: number, ny: number) => boolean) => {
  let sum = 0, count = 0;
  for (let i = 0; i < p.count; i++) if (where(p.getX(i), p.getY(i), p.getZ(i), n.getY(i))) { sum += w.getComponent(i, part); count++; }
  expect(count).toBeGreaterThan(8);
  return sum / count;
};

describe("weather comes from the shape", () => {
  test("the sky reaches the open top, less of it the wall, and least the place under the ledge", () => {
    const top = mean(0, (_, y, z, ny) => y > 7.7 && ny > 0.9 && z < -0.8), face = mean(0, (x, y, z) => Math.abs(x) > 4.5 && y > 3 && y < 4.4 && z > -0.2), under = mean(0, (x, y, z, ny) => Math.abs(x) < 2 && ny < -0.9);
    expect(top).toBeGreaterThan(0.9);
    expect(face).toBeWithin(0.6, 0.88);
    expect(under).toBeLessThan(face * 0.75);
  });
  test("rain and snow fall on what is open above, not under the ledge", () => {
    expect(mean(3, (_, y, z, ny) => y > 7.7 && ny > 0.9 && z < -0.8)).toBeGreaterThan(0.9);
    expect(mean(3, (x, y, z) => Math.abs(x) < 2 && y > 3 && y < 4.4 && z > -0.2 && z < 0.3)).toBeLessThan(0.15);
  });
  test("water runs down the wall below the edge, and the ledge keeps the wall below it dry", () => {
    const open = mean(1, (x, y, z) => Math.abs(x) > 4 && y > 2.5 && y < 4.4 && z > -0.2), dry = mean(1, (x, y, z) => Math.abs(x) < 1.8 && y > 2.5 && y < 4.4 && z > -0.2 && z < 0.3);
    expect(open).toBeGreaterThan(dry * 1.4);
  });
  test("corners are hollow, edges are not", () => {
    const corner = mean(2, (x, y, z) => Math.abs(x) < 2 && Math.abs(y - 5.5) < 0.2 && z < 0.3 && z > -0.2), edge = mean(2, (x, y, z) => Math.abs(x) < 2 && Math.abs(y - 5.3) < 0.3 && z > 1.4);
    expect(corner).toBeGreaterThan(edge + 0.15);
  });
  test("water is not made on the way: what arrives is no more than what fell", () => {
    for (let i = 0; i < w.count; i++) for (let c = 0; c < 4; c++) expect(w.getComponent(i, c)).toBeWithin(0, 1.0001);
  });
});
