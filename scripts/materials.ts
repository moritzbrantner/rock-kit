// Pack the photographs that `photographs.py` wrote into an archive the kit can pin:
//   bun scripts/materials.ts .kit/photographs-out .kit/photographs.tar
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { defineKit, type MadePiece } from "@moritzbrantner/asset-kit-core";
import { buildKit } from "@moritzbrantner/asset-kit-core/build";
import * as THREE from "three";

const [from, out] = Bun.argv.slice(2);
const list = await Bun.file(join(from, "photographs.json")).json() as { name: string; span: number; page: string; mean: number[] }[];
const picture = async (path: string, colour: boolean) => {
  const texture = new THREE.Texture();
  texture.userData.image = { bytes: new Uint8Array(await Bun.file(path).arrayBuffer()), mimeType: "image/jpeg" };
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  if (colour) texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
};
const pieces: MadePiece[] = [];
for (const { name, span, page } of list) {
  const material = new THREE.MeshStandardMaterial({ name, roughness: 0.88, map: await picture(join(from, `${name}-color.jpg`), true), normalMap: await picture(join(from, `${name}-normal.jpg`), false) });
  // A two metre ball shows a rock better than a flat square, and the coordinates keep the true size.
  const ball = new THREE.SphereGeometry(1, 48, 24).translate(0, 1, 0), { uv } = ball.attributes;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * Math.round((2 * Math.PI) / span), uv.getY(i) * Math.max(1, Math.round(Math.PI / span)));
  pieces.push({ key: `photograph-${name}`, title: name.replaceAll("-", " ").replace(/^./, (c) => c.toUpperCase()), family: "Photographs", model: new THREE.Mesh(ball, material), collision: "none", license: "CC0-1.0", credit: page, data: { metresPerRepeat: span } });
}
const root = resolve(".kit/photograph-kit");
await rm(root, { recursive: true, force: true });
await mkdir(root, { recursive: true });
await buildKit(defineKit({ name: "rock-photographs", title: "Photographs of rock", budget: { triangles: 10_000, materials: 2, megabytes: 60 }, pieces: async () => pieces }), root);
await writeFile(resolve(out), Bun.spawnSync(["tar", "--sort=name", "--mtime=2026-01-01", "--owner=0", "--group=0", "--numeric-owner", "-cf", "-", "-C", join(root, "dist/kit"), "."]).stdout);
console.log(new Bun.CryptoHasher("sha256").update(await Bun.file(resolve(out)).arrayBuffer()).digest("hex"));
