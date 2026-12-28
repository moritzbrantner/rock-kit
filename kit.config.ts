import { defineKit, type MadePiece, type Piece } from "@moritzbrantner/asset-kit-core";

export default defineKit({
  name: "rock-kit",
  title: "Rock",
  sources: [
    { name: "photographs", url: "https://github.com/moritzbrantner/rock-kit/releases/download/photographs-v1/rock-photographs.tar", sha256: "d1be5f71e5291b178344cc99dbd6e659dd3560ec87c6ee719ab3a193d6a25525", license: "CC0-1.0", credit: "Photographs from ambientCG and Poly Haven, graded for this kit", publish: "*", family: "Photographs" },
    { name: "scanned-blocks", url: "https://github.com/moritzbrantner/rock-kit/releases/download/sources-v1/limestone-rocks.kit.tar", sha256: "178294f9c820b36515a9e78b238acc3fc2541b583609819bfcec6518b2057765", license: "CC0-1.0", credit: "asset-tooling release limestone-rocks of 2026-11-08, from Poly Haven scans", publish: "*", family: "Sourced rock" },
    { name: "river-stones", url: "https://github.com/moritzbrantner/rock-kit/releases/download/sources-v1/river-stones.kit.tar", sha256: "e8477c385f03f5ec785e54e2d191a9097dd79af09e667fe28a0ce399b2800333", license: "CC0-1.0", credit: "asset-tooling release river-stones of 2026-11-08, from Poly Haven scans", publish: "*", family: "Sourced rock" },
    { name: "pieces", url: "https://github.com/moritzbrantner/rock-kit/releases/download/pieces-v1/rock-pieces.tar", sha256: "fa19d55040d5d0a8f5d6bd53a5972489375689355acec60eaf32abcf6edf1e65", license: "MIT AND CC0-1.0", credit: "Baked by scripts/pieces.ts of this repository" },
  ],
  // Baking takes minutes, so `scripts/pieces.ts` does it once and its archive is pinned above.
  async *pieces(context) {
    for (const key of context.keys("pieces")) {
      const { title, family, tags, collision, data, origin, files } = context.describe("pieces", key) as unknown as Piece, load = async (level: string) => (await context.load("pieces", key, level)).scene;
      const levels: MadePiece["levels"] = [];
      for (const { level, distance } of files.slice(1)) levels.push({ model: await load(level), distance: distance! });
      yield { key, title, family, tags, license: origin.license, credit: origin.credit, model: await load("lod0"), levels, collision, data };
    }
  },
  budget: { triangles: 20_000, materials: 1, megabytes: 120 },
});
