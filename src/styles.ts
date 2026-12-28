// Five kinds of rock. A style says how the beds were laid, how they break, how blocks look once they are loose, and
// which photographs and which growth cover them. The systems know nothing else about a kind of rock.
import type { Fabric } from "./fabric.ts";
import type { Lithology, Structure } from "./strata.ts";

export type Loose = {
  /** Usual proportions of a loose block: along, up, across. */
  shape: [number, number, number];
  /** Cuts that make its faces, and how round its corners are as a share of its size. */
  faces: number;
  round: number;
  /** Six-sided drums instead of split blocks. */
  drum?: boolean;
  /** Degrees at which a pile of these comes to rest. */
  repose: number;
};
export type Look = {
  /** Names of photographs in the `ground` archive: the broken face, the bedding plane and soft bed. */
  face: string;
  plane: string;
  /** Colour multipliers for the two, linear. */
  faceTone: [number, number, number];
  planeTone: [number, number, number];
  /** Strength of the relief in the photographs. */
  relief: number;
  /** How strongly thin layers inside a bed show, and how thick they are in metres. */
  lamina: [number, number];
  roughness: number;
};
export type Growth = {
  /** Streaks that rain leaves below ledges: colour multiplier. */
  streak: [number, number, number];
  lichen: [number, number, number];
  moss: [number, number, number];
  /** The kit's usual amounts, 0..1. */
  usual: { rain: number; lichen: number; moss: number };
};
export type Style = {
  id: string;
  title: string;
  about: string;
  beds: Lithology[];
  fabric: Fabric;
  structure: Structure;
  loose: Loose;
  look: Look;
  growth: Growth;
};

export const styles: Style[] = [
  {
    id: "limestone", title: "Limestone karst", about: "Thick pale beds with thin shale between them. Rain dissolves rills down the faces and opens the joints.",
    beds: [
      { name: "massive limestone", weight: 5, thickness: [1.1, 3.2], hardness: 0.92, tone: [1, 0.98, 0.94], joints: 1.5 },
      { name: "bedded limestone", weight: 4, thickness: [0.45, 0.9], hardness: 0.7, tone: [0.92, 0.89, 0.83], joints: 1.8, hollows: 0.35 },
      { name: "shale parting", weight: 2.2, thickness: [0.18, 0.36], hardness: 0.18, tone: [0.66, 0.62, 0.55], soft: true, joints: 4 },
    ],
    fabric: { pattern: "joints", spacing: [1.1, 3.4], setback: 0.5, fallen: [0.13, 0.9], whole: 0.3, recess: 0.75, round: 0.22, crack: [0.4, 0.16], master: [9, 2.4, 0.75], flutes: [0.16, 0.42], rough: 0.1 },
    structure: { dip: 7, toward: 20, folds: [], faults: [] },
    loose: { shape: [1.2, 0.8, 1], faces: 9, round: 0.1, repose: 35 },
    look: { face: "limestone-face", plane: "limestone-plane", faceTone: [1, 0.985, 0.95], planeTone: [1, 0.98, 0.94], relief: 1, lamina: [0.25, 0.22], roughness: 0.88 },
    growth: { streak: [0.42, 0.41, 0.4], lichen: [0.62, 0.33, 0.06], moss: [0.95, 1, 0.8], usual: { rain: 0.6, lichen: 0.35, moss: 0.35 } },
  },
  {
    id: "sandstone", title: "Red sandstone", about: "Hard red sandstone over crumbling shale. The shale weathers back and leaves overhangs, and wind hollows the softest beds.",
    beds: [
      { name: "massive sandstone", weight: 3.4, thickness: [1.3, 3.6], hardness: 0.95, tone: [1.05, 0.96, 0.9], joints: 1.3 },
      { name: "flaggy sandstone", weight: 4, thickness: [0.35, 0.8], hardness: 0.66, tone: [0.95, 0.82, 0.76], joints: 2.6, hollows: 0.25 },
      { name: "pale sandstone", weight: 1.4, thickness: [0.5, 1.6], hardness: 0.78, tone: [1.32, 1.42, 1.5], joints: 1.7, hollows: 0.8 },
      { name: "red shale", weight: 3, thickness: [0.4, 1.3], hardness: 0.08, tone: [0.98, 0.72, 0.64], soft: true, joints: 1 },
    ],
    fabric: { pattern: "joints", spacing: [0.8, 4.2], setback: 0.4, fallen: [0.16, 1], whole: 0.45, recess: 1.05, round: 0.14, crack: [0.3, 0.1], master: [11, 2, 0.5], rough: 0.07 },
    structure: { dip: 3, toward: 200, folds: [], faults: [] },
    loose: { shape: [1.4, 0.62, 1.05], faces: 7, round: 0.05, repose: 34 },
    look: { face: "sandstone-face", plane: "sandstone-plane", faceTone: [1, 1, 1], planeTone: [1, 1, 1], relief: 1, lamina: [0.6, 0.13], roughness: 0.9 },
    growth: { streak: [0.24, 0.2, 0.2], lichen: [0.5, 0.52, 0.34], moss: [1.1, 0.95, 0.7], usual: { rain: 0.65, lichen: 0.12, moss: 0.06 } },
  },
  {
    id: "granite", title: "Granite tors", about: "No beds, only three sets of joints. Water rounds the blocks between them until they stand as piles of great cushions.",
    beds: [
      { name: "sheet", weight: 3, thickness: [1.3, 2.7], hardness: 0.94, tone: [1, 0.97, 0.94], joints: 1.5 },
      { name: "thin sheet", weight: 1.4, thickness: [0.7, 1.1], hardness: 0.84, tone: [0.93, 0.9, 0.88], joints: 2.6 },
    ],
    fabric: { pattern: "joints", spacing: [1.9, 4], setback: 0.7, fallen: [0.1, 1.3], whole: 0.85, recess: 0.5, round: 0.62, crack: [0.6, 0.22], master: [12, 2.2, 1], rough: 0.07 },
    structure: { dip: 6, toward: 300, folds: [], faults: [] },
    loose: { shape: [1.15, 0.85, 1], faces: 8, round: 0.3, repose: 32 },
    look: { face: "granite-face", plane: "granite-plane", faceTone: [1, 0.96, 0.92], planeTone: [1, 0.97, 0.94], relief: 0.8, lamina: [0, 1], roughness: 0.82 },
    growth: { streak: [0.36, 0.36, 0.37], lichen: [0.6, 0.63, 0.44], moss: [1, 1, 0.8], usual: { rain: 0.5, lichen: 0.5, moss: 0.3 } },
  },
  {
    id: "basalt", title: "Columnar basalt", about: "A lava flow that cooled and cracked into columns. They break across, so a cliff ends in steps with six sides.",
    beds: [
      { name: "colonnade", weight: 4, thickness: [9, 16], hardness: 0.95, tone: [1, 1, 1], joints: 0.1 },
      { name: "red ash", weight: 1, thickness: [0.7, 1.4], hardness: 0.15, tone: [1.6, 0.95, 0.74], soft: true, joints: 1.2 },
    ],
    fabric: { pattern: "columns", spacing: [1.05, 1.25], setback: 0.5, fallen: [0.1, 0.8], whole: 1, recess: 0.9, round: 0.06, crack: [0.05, 0.05], master: [13, 1.6, 1.1], rough: 0.025, sections: [0.8, 1.9] },
    structure: { dip: 4, toward: 90, folds: [], faults: [] },
    loose: { shape: [0.95, 1.15, 0.95], faces: 6, round: 0.05, drum: true, repose: 36 },
    look: { face: "basalt-face", plane: "basalt-plane", faceTone: [1, 1, 1], planeTone: [1, 1, 1], relief: 0.9, lamina: [0, 1], roughness: 0.8 },
    growth: { streak: [0.5, 0.48, 0.44], lichen: [0.66, 0.38, 0.07], moss: [0.95, 1, 0.75], usual: { rain: 0.4, lichen: 0.22, moss: 0.35 } },
  },
  {
    id: "slate", title: "Slate", about: "Mud pressed into thin steep leaves. It splits along them, so everything it makes is a blade or a plate.",
    beds: [
      { name: "slate", weight: 5, thickness: [0.32, 0.75], hardness: 0.85, tone: [0.95, 0.98, 1.05], joints: 5 },
      { name: "silty slate", weight: 3, thickness: [0.2, 0.5], hardness: 0.52, tone: [0.8, 0.84, 0.86], joints: 4 },
      { name: "green slate", weight: 1.2, thickness: [0.3, 0.7], hardness: 0.7, tone: [0.86, 1.04, 0.92], joints: 5 },
      { name: "quartzite", weight: 0.8, thickness: [0.25, 0.55], hardness: 1, tone: [1.75, 1.68, 1.55], joints: 3 },
    ],
    fabric: { pattern: "joints", spacing: [0.9, 3], setback: 0.62, fallen: [0.22, 0.9], whole: 0.25, recess: 0.95, round: 0.04, crack: [0.2, 0.07], master: [10, 1.8, 0.7], rough: 0.05 },
    structure: { dip: 58, toward: 205, folds: [], faults: [] },
    loose: { shape: [1.5, 0.3, 1.05], faces: 7, round: 0.03, repose: 38 },
    look: { face: "slate-face", plane: "slate-plane", faceTone: [1, 1, 1], planeTone: [1, 1, 1], relief: 1, lamina: [0.7, 0.05], roughness: 0.72 },
    growth: { streak: [0.5, 0.46, 0.42], lichen: [0.7, 0.55, 0.12], moss: [0.95, 1, 0.75], usual: { rain: 0.45, lichen: 0.28, moss: 0.3 } },
  },
];
export const style = (id: string): Style => styles.find((s) => s.id === id) ?? styles[0];

/** What dripping water leaves in caves. Not a rock to build cliffs from, so it is not in the list. */
export const dripstoneStyle: Style = {
  id: "dripstone", title: "Dripstone", about: "Lime that water carried through the roof and left behind, drop by drop.",
  beds: [{ name: "flowstone", weight: 1, thickness: [40, 60], hardness: 1, tone: [1.3, 1.28, 1.22] }],
  fabric: { pattern: "joints", spacing: [4, 4], setback: 0, fallen: [0, 0], whole: 0, recess: 0, round: 0, crack: [0, 0.1], rough: 0 },
  structure: { dip: 0, toward: 0, folds: [], faults: [] },
  loose: { shape: [1, 1, 1], faces: 8, round: 0.3, repose: 30 },
  look: { face: "flowstone", plane: "flowstone", faceTone: [1, 0.96, 0.9], planeTone: [1, 0.96, 0.9], relief: 0.55, lamina: [0.45, 0.09], roughness: 0.55 },
  growth: { streak: [0.7, 0.55, 0.4], lichen: [0.6, 0.6, 0.45], moss: [1, 1, 0.8], usual: { rain: 0.35, lichen: 0, moss: 0 } },
};
