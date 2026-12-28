// Statics for rock. A noise field knows nothing of weight, so these find what gravity would have taken long ago.
import type { Outline } from "./fabric.ts";

type Region = { min: [number, number, number]; max: [number, number, number]; cell: number };

/** A field that is above 0 round the grid points that fall, and below 0 everywhere else. */
function removal(state: Uint8Array, { min, cell }: Region, [nx, ny, nz]: number[], falls: (n: number) => boolean): Outline {
  const at = (i: number, j: number, k: number) => i + nx * (k + nz * j), field = new Float32Array(state.length).fill(-cell);
  // Air beside what falls goes with it, so that no skin stays behind.
  for (let j = 0; j < ny; j++) for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
    if (!falls(at(i, j, k))) continue;
    for (let c = -1; c <= 1; c++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      const [p, q, r] = [i + a, j + b, k + c];
      if (p < 0 || q < 0 || r < 0 || p >= nx || q >= ny || r >= nz) continue;
      const n = at(p, q, r);
      if (!state[n] || falls(n)) field[n] = cell;
    }
  }
  return (x, y, z) => {
    const u = (x - min[0]) / cell, v = (y - min[1]) / cell, w = (z - min[2]) / cell;
    if (u < 0 || v < 0 || w < 0 || u >= nx - 1 || v >= ny - 1 || w >= nz - 1) return -cell;
    const i = Math.floor(u), j = Math.floor(v), k = Math.floor(w), a = u - i, b = v - j, c = w - k;
    const row = (jj: number, kk: number) => field[at(i, jj, kk)] * (1 - a) + field[at(i + 1, jj, kk)] * a;
    return (row(j, k) * (1 - b) + row(j + 1, k) * b) * (1 - c) + (row(j, k + 1) * (1 - b) + row(j + 1, k + 1) * b) * c;
  };
}

/**
 * Finds rock that is held only from above. Every layer rests on the one below it or reaches out sideways from rock
 * that does, as the roof of an arch. `reach` says how far out it may hold at a height. Below 0 the returned field leaves a place alone, above 0 it takes the rock away.
 */
export function hanging(distance: Outline, region: { min: [number, number, number]; max: [number, number, number]; cell: number }, floor: (x: number, z: number) => number, reach: (y: number) => number = () => Infinity, stub = 0.45): Outline {
  const { min, max, cell } = region, [nx, ny, nz] = [0, 1, 2].map((a) => Math.ceil((max[a] - min[a]) / cell) + 1), at = (i: number, j: number, k: number) => i + nx * (k + nz * j);
  // 0 is air, 1 is rock that nothing holds yet, 2 is rock that stands.
  const state = new Uint8Array(nx * ny * nz), out = new Float32Array(nx * ny * nz);
  for (let j = 0; j < ny; j++) for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
    const x = min[0] + i * cell, y = min[1] + j * cell, z = min[2] + k * cell;
    if (distance(x, y, z) > 0) continue;
    // What leaves the region goes on outside it.
    state[at(i, j, k)] = y < floor(x, z) + cell || i === 0 || k === 0 || i === nx - 1 || k === nz - 1 ? 2 : 1;
  }
  for (let j = 0; j < ny; j++) {
    const queue: number[] = [], far = reach(min[1] + j * cell);
    for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
      const n = at(i, j, k);
      if (state[n] === 1 && j && state[at(i, j - 1, k)] === 2) { state[n] = 2; out[n] = out[at(i, j - 1, k)]; }
      if (state[n] === 2) queue.push(n);
    }
    queue.sort((a, b) => out[a] - out[b]);
    for (const n of queue) {
      const i = n % nx, k = Math.floor(n / nx) % nz;
      if (out[n] + cell > far) continue;
      for (const [a, b] of [[i - 1, k], [i + 1, k], [i, k - 1], [i, k + 1]]) if (a >= 0 && b >= 0 && a < nx && b < nz && state[at(a, j, b)] === 1) { state[at(a, j, b)] = 2; out[at(a, j, b)] = out[n] + cell; queue.push(at(a, j, b)); }
    }
  }
  // A short stub stays under the rock that holds it.
  const keep = Math.round(stub / cell);
  for (let j = ny - 2; j >= 0; j--) for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
    if (state[at(i, j, k)] !== 1) continue;
    for (let up = 1; up <= keep && j + up < ny; up++) if (state[at(i, j + up, k)] === 2) { state[at(i, j, k)] = 3; break; }
  }
  return removal(state, region, [nx, ny, nz], (n) => state[n] === 1);
}

/**
 * Finds rock that would tip over. At every height it cuts the rock in thought. Each body above the cut must have its
 * middle of mass well inside the places where it rests, and these must not be a mere neck. `buried` says which points
 * lie in the ground. Below 0 the returned field leaves a place alone, above 0 it takes the rock away.
 */
export function toppling(distance: Outline, region: Region, buried: Outline, options: { margin?: number; neck?: number } = {}): { field: Outline; /** share of the rock above the ground that stands */ stands: number } {
  const { min, max, cell } = region, { margin = 0.1, neck = 0.24 } = options, [nx, ny, nz] = [0, 1, 2].map((a) => Math.ceil((max[a] - min[a]) / cell) + 1), at = (i: number, j: number, k: number) => i + nx * (k + nz * j), layer = nx * nz;
  // 0 is air, 1 is rock above the ground, 2 is rock in it, 3 has fallen.
  const state = new Uint8Array(layer * ny), body = new Int32Array(layer * ny);
  for (let j = 0; j < ny; j++) for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
    const x = min[0] + i * cell, y = min[1] + j * cell, z = min[2] + k * cell;
    if (distance(x, y, z) <= 0) state[at(i, j, k)] = buried(x, y, z) < 0 ? 2 : 1;
  }
  const steps = Array.from({ length: 12 }, (_, i) => [Math.cos((i / 12) * Math.PI * 2), Math.sin((i / 12) * Math.PI * 2)]);
  let mark = 0;
  // From the top down, so that a stone goes alone before it takes along what holds it.
  for (let j = ny - 1; j > 0; j--) {
    const first = mark;
    for (let n = j * layer; n < state.length; n++) {
      if (state[n] !== 1 || body[n] > first) continue;
      // One body above the cut, and all the places that hold it: rock right below the cut, and the ground.
      const queue = [n], area = new Map<number, number>(), held: number[] = [];
      let sx = 0, sz = 0;
      body[n] = ++mark;
      for (const m of queue) {
        const i = m % nx, k = Math.floor(m / nx) % nz, h = Math.floor(m / layer);
        sx += i;
        sz += k;
        area.set(h, (area.get(h) ?? 0) + 1);
        const visit = (q: number, inside: boolean) => {
          if (!inside) return;
          if (q < j * layer) { if (state[q] === 1 || state[q] === 2) held.push(m); return; }
          if (state[q] === 2) held.push(m);
          else if (state[q] === 1 && body[q] !== mark) { body[q] = mark; queue.push(q); }
        };
        visit(m - 1, i > 0);
        visit(m + 1, i < nx - 1);
        visit(m - nx, k > 0);
        visit(m + nx, k < nz - 1);
        visit(m - layer, h > 0);
        visit(m + layer, h < ny - 1);
      }
      const x = sx / queue.length, z = sz / queue.length, wide = Math.sqrt(Math.max(...area.values()) / Math.PI), room = margin * wide;
      const stands = Math.sqrt(new Set(held.map((m) => m % layer)).size / Math.PI) >= neck * wide && steps.every(([a, b]) => held.some((m) => ((m % nx) + 0.5 * Math.sign(a) - x) * a + ((Math.floor(m / nx) % nz) + 0.5 * Math.sign(b) - z) * b >= room));
      if (!stands) for (const m of queue) state[m] = 3;
    }
  }
  let up = 0, down = 0;
  for (const v of state) if (v === 1) up++; else if (v === 3) down++;
  return { field: removal(state, region, [nx, ny, nz], (n) => state[n] === 3), stands: up / Math.max(1, up + down) };
}
