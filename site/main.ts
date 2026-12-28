import { showcase } from "@moritzbrantner/asset-kit-core/stage";
import { coastScene } from "./coast.ts";
import { scenes } from "./scenes.ts";

// `cam=x,y,z,tx,ty,tz` in the address looks at a scene from another place, for pictures.
const look = new URLSearchParams(location.hash.split("?")[1]).get("cam")?.split(",").map(Number);
const all = [coastScene, ...scenes].map((s) => (look?.length === 6 ? { ...s, camera: { ...s.camera, position: look.slice(0, 3) as [number, number, number], target: look.slice(3) as [number, number, number] } } : s));
await showcase({
  title: "Rock",
  tagline: "Rocks, cliffs and caves that follow geology.",
  repository: "https://github.com/moritzbrantner/rock-kit",
  theme: { accent: "#d98a4b", paper: "#1b1c1d", ink: "#ece8e1" },
  scenes: all,
});
