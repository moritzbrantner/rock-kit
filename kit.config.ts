import { defineKit } from "@moritzbrantner/asset-kit-core";

export default defineKit({
  name: "rock-kit",
  title: "Rock",
  sources: [
    { name: "photographs", url: "https://github.com/moritzbrantner/rock-kit/releases/download/photographs-v1/rock-photographs.tar", sha256: "d1be5f71e5291b178344cc99dbd6e659dd3560ec87c6ee719ab3a193d6a25525", license: "CC0-1.0", credit: "Photographs from ambientCG and Poly Haven, graded for this kit", publish: "*", family: "Photographs" },
    { name: "scanned-blocks", url: "https://github.com/moritzbrantner/rock-kit/releases/download/sources-v1/limestone-rocks.kit.tar", sha256: "178294f9c820b36515a9e78b238acc3fc2541b583609819bfcec6518b2057765", license: "CC0-1.0", credit: "asset-tooling release limestone-rocks of 2026-11-08, from Poly Haven scans", publish: "*", family: "Sourced rock" },
    { name: "river-stones", url: "https://github.com/moritzbrantner/rock-kit/releases/download/sources-v1/river-stones.kit.tar", sha256: "e8477c385f03f5ec785e54e2d191a9097dd79af09e667fe28a0ce399b2800333", license: "CC0-1.0", credit: "asset-tooling release river-stones of 2026-11-08, from Poly Haven scans", publish: "*", family: "Sourced rock" },
  ],
  budget: { triangles: 60_000, materials: 3, megabytes: 110 },
});
