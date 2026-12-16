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
  openings = 0,
  height = size,
  minArrows = 0,
): Level {
  const random = rng(seed),
    occupied = new Int16Array(size * height).fill(-1),
    arrows: Arrow[] = [],
    rays = new Uint16Array(size * height),
    inside = (x: number, y: number) =>
      x >= 0 && y >= 0 && x < size && y < height;
  // Build in reverse solution order. Each new path crossing the last
  // exit ray forces one more step before the previous arrow can fly.
  const lastRay = new Uint16Array(size * height);
  // Only a head on the last ray or one square beside it can link.
  // Restrict the scan to that strip on larger boards.
  let xMin = 0,
    xMax = size,
    yMin = 0,
    yMax = height;
  let chains = 0,
    fresh = true;
  // A long series of identical turns can make the route a predictable
  // spiral even when the individual headings are separated by many cells.
  let previousDirection: Point = [0, 0],
    spin = 0,
    repeats = 0;
  while (!openings || chains < openings) {
    const linked = (x: number, y: number) =>
      arrows.length > 0 && lastRay[y * size + x] === arrows.length;
    const linking = openings && !fresh;
    let best: { head: Point; dir: Point; score: number } | undefined;
    for (let x = linking ? xMin : 0; x < (linking ? xMax : size); x++)
      for (let y = linking ? yMin : 0; y < (linking ? yMax : height); y++)
        if (occupied[y * size + x] < 0)
          for (const [dx, dy] of dirs) {
            // The head and neck need two vacant cells. The chain may
            // cross the last ray with either of them.
            let free =
              inside(x - dx, y - dy) &&
              occupied[(y - dy) * size + x - dx] < 0 &&
              (!linking || linked(x, y) || linked(x - dx, y - dy));
            for (
              let xx = x + dx, yy = y + dy;
              free && inside(xx, yy);
              xx += dx, yy += dy
            )
              if (occupied[yy * size + xx] >= 0) {
                free = false;
                break;
              }
            if (!free) continue;
            const adjacent = (x: number, y: number) =>
              inside(x, y) && occupied[y * size + x] >= 0;
            const neighbors = openings
              ? dirs.filter(
                  ([a, b]) =>
                    adjacent(x + a, y + b) || adjacent(x - dx + a, y - dy + b),
                ).length
              : 0;
            const inward =
              (x - (size - 1) / 2) * dx + (y - (height - 1) / 2) * dy < 0;

            // A distant crossing makes the next unlocked head harder to spot.
            // Cap the bonus so the route need not bounce between board edges.
            const last = arrows.at(-1)?.points.at(-1);
            const distance = last
              ? Math.max(
                  Math.abs(last[0] - x) / size,
                  Math.abs(last[1] - y) / height,
                )
              : 0;
            // Retain the first highest score, including seeded ties.
            const score =
              (openings && !inside(x + dx, y + dy) ? -10 : 0) +
              (linking ? Math.min(0.55, distance) * 10 : 0) +
              (openings === 1 &&
              repeats >= 10 &&
              previousDirection[0] * dy - previousDirection[1] * dx === -spin
                ? 2.3
                : 0) +
              neighbors * 1.6 +
              Math.pow(random(), 0.4) +
              (inward ? 2.3 : 0) +
              Math.min(4, rays[y * size + x]) * 0.5;
            if (!best || score > best.score)
              best = { head: [x, y], dir: [dx, dy], score };
          }
    // When a chain ends, the next unlinked arrow consumes an opening.
    // The independent solver checks the exact count after tail growth.
    if (!best) {
      if (!linking) return finishBoard();
      chains++;
      fresh = true;
      continue;
    }
    fresh = false;
    const {
      head,
      dir: [dx, dy],
    } = best;
    // Straight extensions do not interrupt a winding sequence.
    const rotation = previousDirection[0] * dy - previousDirection[1] * dx;
    if (rotation) {
      repeats = rotation === spin ? repeats + 1 : 1;
      spin = rotation;
    }
    previousDirection = [dx, dy];
    const path: Point[] = [head, [head[0] - dx, head[1] - dy]];
    for (const [x, y] of path) occupied[y * size + x] = arrows.length;
    // Reserve room for later heads before growing the long folded tails.
    // Each seed reserves one length draw per arrow. Linked boards grow
    // their tails after all the crossings have been placed.
    const lengthRoll = random();
    const target = openings ? 2 : 3 + Math.floor(lengthRoll * (5 + difficulty));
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
    xMin = dx ? 0 : Math.max(0, head[0] - 1);
    xMax = dx ? size : Math.min(size, head[0] + 2);
    yMin = dy ? 0 : Math.max(0, head[1] - 1);
    yMax = dy ? height : Math.min(height, head[1] + 2);
    for (
      let x = head[0] + dx, y = head[1] + dy;
      inside(x, y);
      x += dx, y += dy
    ) {
      rays[y * size + x]++;
      lastRay[y * size + x] = arrows.length;
    }
  }
  return finishBoard();

  // A ray is a line of sight, so inserting a short arrow in the same
  // direction splits a dependency without reversing the solve order.
  function insertGroups() {
    const extended: Arrow[] = [];

    for (const a of arrows) {
      extended.push(a);
      const [dx, dy] = direction(a);
      const [x, y] = a.points.at(-1)!;
      const span = dx ? size : height;
      const next = arrows[a.id + 1]?.points.at(-1);
      const gap = next ? Math.abs(next[0] - x) + Math.abs(next[1] - y) : 0;
      let goal =
        openings === 1
          ? 2 + Number(random() < 0.65)
          : Math.floor(random() * 3) +
            Number(openings === 2 && random() < 0.26);
      // Limit same-area runs across group boundaries, including short links.
      if (openings === 1) {
        const limit = 4;
        for (let i = extended.length - 2; i >= 0; i--) {
          const [u, v] = extended[i].points.at(-1)!;
          if (Math.abs(u - x) > size * 0.25 || Math.abs(v - y) > height * 0.25)
            break;
          goal = Math.min(goal, limit - extended.length + i);
        }
        goal = Math.max(0, goal);
      }
      // Both cells must be free, and neither may obstruct a later ray.
      // Skip a cell after each pair so selected slots cannot overlap.
      const slots: number[] = [];
      for (let step = 2; inside(x + step * dx, y + step * dy); step++) {
        const u = x + step * dx,
          v = y + step * dy;
        const a1 = v * size + u,
          a2 = (v - dy) * size + u - dx;
        if (occupied[a1] >= 0 || occupied[a2] >= 0) break;
        if (lastRay[a1] <= a.id + 1 && lastRay[a2] <= a.id + 1) {
          slots.push(step);
          step++;
        }
      }
      // Cluster additional heads near either end. Keep the middle clear
      // so completing a group still requires searching across the board.
      const pivot = openings === 1 ? Math.min(0.99, random() + 0.42) : random();
      const left = Math.floor(pivot * (goal + 1));
      const selected: number[] = [];
      const space = span * (openings === 1 ? 0.3 : 0.22);
      let lo = 0;
      const choose = slots
        .map((step) => ({ step, key: step + random() * 5 }))
        .sort((a, b) => a.key - b.key);
      for (const { step } of choose) {
        if (selected.length < left && step <= gap - space) {
          selected.push(step);
          lo = Math.max(lo, step);
        }
      }
      for (const { step } of choose.reverse()) {
        if (selected.length < goal && step >= lo + space && step < gap) {
          selected.push(step);
        }
      }
      for (const step of selected.sort((a, b) => a - b)) {
        const u = x + step * dx,
          v = y + step * dy;
        extended.push({
          id: extended.length,
          color: Math.floor(random() * 7),
          points: [
            [u - dx, v - dy],
            [u, v],
          ],
        });
      }
    }
    // Rebuild ownership and ray order before attaching folded tails.
    // A tail is only safe where all crossing rays belong to earlier IDs.
    arrows.splice(0, arrows.length, ...extended);
    for (const [i, a] of arrows.entries()) {
      a.id = i;
      for (const [x, y] of a.points) occupied[y * size + x] = i;
    }
    lastRay.fill(0);
    for (const a of arrows) {
      const [dx, dy] = direction(a);
      const [x, y] = a.points.at(-1)!;
      for (let i = 1; inside(x + i * dx, y + i * dy); i++)
        lastRay[(y + i * dy) * size + x + i * dx] = a.id + 1;
    }
  }
  function finishBoard(): Level {
    if (openings) insertGroups();
    // Tail growth never adds heads. Avoid filling a rejected board.
    if (arrows.length < minArrows)
      return { id: seed, size, height, difficulty, arrows };
    // Extend tails only across cells outside all later exit rays.
    // This preserves the reverse solution even in densely packed pockets.

    if (openings)
      for (let pass = 0; pass < (height === size ? 10 : 30); pass++)
        for (const a of arrows) {
          const [x, y] = a.points[0];
          const options = dirs
            .map(([dx, dy]) => [x + dx, y + dy] as Point)
            .filter(
              ([u, v]) =>
                inside(u, v) &&
                occupied[v * size + u] < 0 &&
                lastRay[v * size + u] <= a.id,
            );
          if (options.length) {
            // Favor long runs on tall boards to keep paths readable at high density.
            const straight =
              height !== size &&
              options.find(
                ([u, v]) =>
                  u === 2 * x - a.points[1][0] && v === 2 * y - a.points[1][1],
              );
            const point =
              straight || options[Math.floor(random() * options.length)];
            a.points.unshift(point);
            occupied[point[1] * size + point[0]] = a.id;
          }
        }
    // Route an interior segment around an empty rectangle. The head and
    // direction stay fixed. Only earlier arrows may acquire new blockers.
    if (openings) {
      const clear = (x: number, y: number, id: number) =>
        inside(x, y) &&
        occupied[y * size + x] < 0 &&
        lastRay[y * size + x] <= id;
      for (let pass = 0; pass < 3; pass++)
        for (const a of arrows) {
          const path = a.points;
          for (let i = path.length - 3; i >= 0; i--) {
            const [x, y] = path[i],
              [u, v] = path[i + 1];
            for (const side of [-1, 1]) {
              const dx = (v - y) * side,
                dy = (u - x) * side;
              let depth = 0;
              while (
                depth < 10 &&
                clear(x + dx * (depth + 1), y + dy * (depth + 1), a.id) &&
                clear(u + dx * (depth + 1), v + dy * (depth + 1), a.id)
              )
                depth++;
              if (depth) {
                const detour: Point[] = [];
                for (let j = 1; j <= depth; j++)
                  detour.push([x + j * dx, y + j * dy]);
                for (let j = depth; j >= 1; j--)
                  detour.push([u + j * dx, v + j * dy]);
                for (const [px, py] of detour) occupied[py * size + px] = a.id;
                path.splice(i + 1, 0, ...detour);
                break;
              }
            }
          }
        }
    }
    return {
      id: seed,
      size,
      height: height === size ? undefined : height,
      difficulty,
      arrows,
    };
  }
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
