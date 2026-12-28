# Rock kit

- `src/` holds the systems. `strata` says which bed a point belongs to, `fabric` how the rock breaks, `mesh` turns that into triangles. Everything else (`stone`, `outcrop`, `cliff`, `modules`, `forms`, `cave`, `coast`) is an outline that those three work on. No system may import from `site/` or `scripts/`.
- `material.ts` (shader) and `surface.ts` (the same sums without a GPU, for baked files) must change together, line by line.
- `distance` is only a sign near a joint: next to the wall of a block it is as small as the way to that wall, also in the open air. Never use its size for a step or a blend there.
- Everything is a pure function of its seed. Use `hash` and `noise` from `src/noise.ts`, never `Math.random`.
- A new kind of rock is one entry in `src/styles.ts`, with two photographs in `src/photographs.json`. It has to pass the tests of every system, which loop over all styles.
- Modules repeat after 6 m (cliffs) and 3 m (caves). The tests compare every rim with every other. If one fails, the field is not periodic or a second wall leaks in. Do not loosen the test.
- `scripts/photographs.py` and `scripts/materials.ts` make the archive of photographs, `scripts/pieces.ts` the archive of baked pieces. Publish a changed archive as a new release (`photographs-v<N>`, `pieces-v<N>`) and pin its SHA-256 in `kit.config.ts`. Never replace a published archive.
- `bun run check`, then `bunx asset-kit all`. Look at the pictures in `dist/shots`, in more than one kind of rock: `bunx asset-kit shots coast --query style=basalt`. Add `cam=x,y,z,tx,ty,tz` to an address to look from another place.
