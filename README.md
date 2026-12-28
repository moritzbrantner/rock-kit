# Rock kit

Rocks, cliffs, scree and caves that follow geology. The ground is a pile of beds that were tilted, folded and broken. Every rock here is cut from such a pile, so a layer runs on from one rock to the next, hard beds stand out and soft ones weather back.

![A limestone coast at dusk](docs/coast.jpg)

**[Open the showcase](https://moritzbrantner.github.io/rock-kit/)**. Turn, tilt and break everything below in the browser, and download any piece as GLB.

## What it does

| System | What you can rely on |
| --- | --- |
| **Beds** (`strata`, `fabric`) | Tilt, folds and faults are one field that every rock samples. Joints split each bed into blocks, or a lava flow into columns. A block that broke from a cliff shows the bed it came from. |
| **Outcrops** (`outcrop`) | Bedrock breaks through a height function or any closed mesh. Its ledges follow the beds and not the slope. It reaches into the ground, the ground banks up against it, and no part of it floats or would tip over. |
| **Rockfall** (`talus`, `heap`) | Fine debris slides out to its angle of repose. Blocks settle on what lies there, each held on all sides of its middle. Sizes follow a power law, and large blocks lie farther out. The same seed gives the same heap. |
| **Caves** (`cave`) | Rooms and passages with a route of a width you choose that stays clear. Stalactites hang where joints cross the roof, stalagmites stand under them, and frozen falls run down wet walls. `floor`, `ceiling`, `stands` and `grid` answer the questions of a game. |
| **Weather** (`weather`, `material`) | Rain, lichen, moss, snow and the tide line come from the shape: what the sky reaches, where water runs and where it stays. It works on any mesh, also on a scan that keeps its own pictures. |
| **Modules** (`modules`, `cave`) | Cliff modules of 6 m and cave modules on a 3 m plan. Any rim fits any other, and a wall with a door leads from one set to the other. |
| **Baking** (`bake`, `surface`) | The shader's look, worked out without a GPU and written into plain glTF pictures. |

## Five kinds of rock

![The five kinds of rock](docs/kinds.jpg)

**Limestone** has thick pale beds, rills and open joints. **Sandstone** has hard red ledges over crumbling shale. **Granite** has no beds, and water rounds its blocks into cushions. **Basalt** cooled into six-sided columns. **Slate** splits into steep blades.

## In a cave

![A cave with dripstone, lit by a lantern, and daylight in the room behind](docs/cave.jpg)

The route stays clear at the width you ask for, so a game can send anybody through it.

## Use the pieces

Download the archive of the [latest release](https://github.com/moritzbrantner/rock-kit/releases/latest). `kit.json` lists every piece with its levels of detail, cost, bounds, collision, licence and origin. Files are glTF 2.0 in metres, Y up, without compression. Each made piece has one material with colour, normal and occlusion-roughness pictures, so it needs no shader of this kit.

- **Boulders, slabs, outcrops, stacks and arches** have their origin on the ground. `data.buried` says how deep they reach below it.
- **Cliff modules** start at x = 0, face +Z and are 6 m wide and high. `data.next` gives the place and turn of the module to the right. Put the next row 6 m higher, and finish with a module whose `data.row` is `top`.
- **Cave modules** have `data.doors` with a place and a direction, and `data.walk` with the floor height and the room above it on a grid. A ramp climbs 3 m.
- **Collision** is a convex hull for loose rocks and a coarse mesh for everything else. Scree has none, because one walks over it.

## Use the code

```sh
bun add "git+https://github.com/moritzbrantner/rock-kit.git#<commit>" three
```

```ts
import { outcrop, terrainHost } from "rock-kit/outcrop";
import { Bedding, Column } from "rock-kit/strata";
import { style } from "rock-kit/styles";

const sandstone = style("sandstone");
const bedding = new Bedding({ ...sandstone.structure, dip: 25, toward: 90 }, new Column(sandstone.beds, 7, { least: 0.17 }));
const rock = outcrop(sandstone, bedding, terrainHost((x, z) => heightAt(x, z)), { at: [12, heightAt(12, 4), 4], size: [8, 5], height: 3 });
// rock.geometry is the mesh, rock.bank(x, y, z) says how far to raise the ground beside it.
```

`rockMaterial(style, bedding, photographs)` gives the full look. It needs a function that returns a photograph by name. [`site/photographs.ts`](site/photographs.ts) shows how to read them from the `photograph-…` pieces. To weather a rock of your own, call `weather(mesh, new Surroundings([mesh]))` and give it a `weatheredMaterial`.

```ts
import { Cave, windingCave } from "rock-kit/cave";

const cave = new Cave(style("limestone"), windingCave(3, { rooms: 3, width: 1.8 }));
const { rock, floor } = cave.walls();
if (cave.stands(x, z)) player.y = cave.floor(x, z);
```

## Add a kind of rock

Add one entry to `src/styles.ts`: its beds, how it breaks, how loose blocks look, and two photographs. Every test loops over all styles, so `bun run check` tells whether the new one holds. For a new landform, write an outline as in `src/forms.ts`. The beds and joints do the rest.

## Limits

- Rock is meshed when it is built and does not change after that. An outcrop takes one to two seconds, and a cave or a stretch of coast takes a few seconds more.
- The seam of two modules is exact at full detail and at every level, but only between modules of the same level.
- Inside a cliff the beds of two outer corner faces meet as they would in rock that lies flat. Slate modules therefore lean 45° on both sides of a corner.
- Rockfall is settled block by block and not simulated. Blocks do not push each other.
- Baked files are sharp from a few metres away. Blend in a `photograph-…` close up.
- The archive holds cliff modules of limestone, sandstone and basalt, and cave modules of limestone. `scripts/pieces.ts` bakes the others.
- Baked weather does not change. Use the material for snow or tides that move.

## Build it

```sh
bun install
bun run check          # types and rock
bunx asset-kit all     # kit, page, pictures and archive in dist/
bunx asset-kit serve
```

The baked pieces take some minutes, so they come from a pinned archive. `scripts/pieces.ts` makes it.

## Credits

Code is MIT. Surfaces are made from [ambientCG](https://ambientcg.com) and [Poly Haven](https://polyhaven.com) photographs (CC0). Each `photograph-…` piece names its page. The pieces under "Sourced rock" come from the `limestone-rocks` and `river-stones` releases of [asset-tooling](https://github.com/moritzbrantner/asset-tooling), built from CC0 scans of Poly Haven. The shape of the stalactites follows Short, Baygents and Goldstein, "Stalactite growth as a free-boundary problem" (2005). The page, export and checks come from [asset-kit-core](https://github.com/moritzbrantner/asset-kit-core).
