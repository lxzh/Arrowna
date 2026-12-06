import type { Arrow, Level, Point } from "../../shared/game.ts";
import { direction } from "../../shared/game.ts";
function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const dirs: Point[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];
export function generateCandidate(
  size: number,
  difficulty: number,
  seed: number,
): Level {
  const random = rng(seed),
    occupied = new Int16Array(size * size).fill(-1),
    arrows: Arrow[] = [],
    rays = new Uint16Array(size * size),
    inside = (x: number, y: number) => x >= 0 && y >= 0 && x < size && y < size;
  while (true) {
    const candidates: { head: Point; dir: Point; score: number }[] = [];
    for (let x = 0; x < size; x++)
      for (let y = 0; y < size; y++)
        if (occupied[y * size + x] < 0)
          for (const [dx, dy] of dirs) {
            if (
              !inside(x - dx, y - dy) ||
              occupied[(y - dy) * size + x - dx] >= 0
            )
              continue;
            let free = true;
            for (
              let xx = x + dx, yy = y + dy;
              inside(xx, yy);
              xx += dx, yy += dy
            )
              if (occupied[yy * size + xx] >= 0) {
                free = false;
                break;
              }
            if (!free) continue;
            const inward =
              (x - (size - 1) / 2) * dx + (y - (size - 1) / 2) * dy < 0;
            candidates.push({
              head: [x, y],
              dir: [dx, dy],
              score:
                Math.pow(random(), 0.4) +
                (inward ? 2.3 : 0) +
                Math.min(4, rays[y * size + x]) * 0.5,
            });
          }
    if (!candidates.length) break;
    candidates.sort((a, b) => b.score - a.score);
    const {
      head,
      dir: [dx, dy],
    } = candidates[0];
    const path: Point[] = [head, [head[0] - dx, head[1] - dy]];
    for (const [x, y] of path) occupied[y * size + x] = arrows.length;
    const target = 3 + Math.floor(random() * (5 + difficulty));
    let prev: Point = [-dx, -dy];
    while (path.length < target) {
      const last = path.at(-1)!;
      const options = dirs
        .map(([xx, yy]) => ({
          p: [last[0] + xx, last[1] + yy] as Point,
          d: [xx, yy] as Point,
          score: random() + (xx !== prev[0] || yy !== prev[1] ? 0.35 : 0),
        }))
        .filter(
          ({ p: [x, y] }) =>
            inside(x, y) &&
            occupied[y * size + x] < 0 &&
            !(dx !== 0 && y === head[1] && (x - head[0]) * dx > 0) &&
            !(dy !== 0 && x === head[0] && (y - head[1]) * dy > 0),
        );
      if (!options.length) break;
      for (const o of options) o.score += rays[o.p[1] * size + o.p[0]] * 0.3;
      options.sort((a, b) => b.score - a.score);
      const { p, d } = options[0];
      path.push(p);
      occupied[p[1] * size + p[0]] = arrows.length;
      prev = d;
    }
    arrows.push({
      id: arrows.length,
      points: path.reverse(),
      color: Math.floor(random() * 7),
    });
    for (let x = head[0] + dx, y = head[1] + dy; inside(x, y); x += dx, y += dy)
      rays[y * size + x]++;
  }
  return { id: seed, size, difficulty, arrows };
}
export function optimizeDirections(l: Level, seed: number) {
  const random = rng(seed),
    original = l.arrows.map((a) => a.points),
    occ = new Int16Array(l.size * l.size).fill(-1),
    n = l.arrows.length;
  for (const a of l.arrows)
    for (const [x, y] of a.points) occ[y * l.size + x] = a.id;
  const options = l.arrows.map((a) =>
    [a.points, [...a.points].reverse()].map((points) => {
      const [dx, dy] = direction({ ...a, points }),
        [hx, hy] = points.at(-1)!;
      const deps = new Set<number>();
      for (
        let x = hx + dx, y = hy + dy;
        x >= 0 && y >= 0 && x < l.size && y < l.size;
        x += dx, y += dy
      )
        if (occ[y * l.size + x] >= 0) deps.add(occ[y * l.size + x]);
      return {
        deps: [...deps],
        valid: Number.isInteger(hx) && Number.isInteger(hy) && !deps.has(a.id),
        inward: (hx - (l.size - 1) / 2) * dx + (hy - (l.size - 1) / 2) * dy < 0,
      };
    }),
  );
  let choices = new Uint8Array(n);
  function measure() {
    const solved = new Uint8Array(n);
    let count = 0,
      opening = 0,
      depth = 0,
      inward = 0,
      totalDeps = 0;
    for (let i = 0; i < n; i++) {
      const o = options[i][choices[i]];
      if (!o.valid) return -Infinity;
      if (!o.deps.length) opening++;
      if (o.inward) inward++;
      totalDeps += o.deps.length;
    }
    while (count < n) {
      const wave: number[] = [];
      for (let i = 0; i < n; i++)
        if (!solved[i] && options[i][choices[i]].deps.every((id) => solved[id]))
          wave.push(i);
      if (!wave.length) return -Infinity;
      for (const id of wave) {
        solved[id] = 1;
        count++;
      }
      depth++;
    }
    return -opening * 12 + depth * 1.2 + inward * 0.8 + totalDeps * 0.08;
  }
  let current = measure(),
    best = current,
    bestChoices = choices.slice();
  for (let step = 0; step < n * 45; step++) {
    const i = Math.floor(random() * n);
    choices[i] ^= 1;
    let j = -1;
    if (random() < 0.2) {
      j = Math.floor(random() * n);
      choices[j] ^= 1;
    }
    const score = measure(),
      temperature = 0.3 * (1 - step / (n * 45));
    if (
      score >= current ||
      random() < Math.exp((score - current) / temperature)
    ) {
      current = score;
      if (score > best) {
        best = score;
        bestChoices = choices.slice();
      }
    } else {
      choices[i] ^= 1;
      if (j >= 0) choices[j] ^= 1;
    }
  }
  for (let i = 0; i < n; i++)
    l.arrows[i].points = bestChoices[i]
      ? [...original[i]].reverse()
      : original[i];
  return l;
}
