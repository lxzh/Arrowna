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
  minArrows = 0,
  height = size,
  mask?: Uint8Array,
): Level {
  // During placement cells can only be added. The occupied extremes
  // tell us whether an entire exit is clear in constant time, even on
  // tall boards where testing many parallel layouts is expensive.
  const random = rng(seed),
    firstInRow = new Int16Array(height).fill(size),
    lastInRow = new Int16Array(height).fill(-1),
    firstInColumn = new Int16Array(size).fill(height),
    lastInColumn = new Int16Array(size).fill(-1),
    occupied = new Int16Array(size * height).fill(-1),
    arrows: Arrow[] = [],
    rays = new Uint16Array(size * height),
    inside = (x: number, y: number) =>
      x >= 0 && y >= 0 && x < size && y < height;
  // Each new head needs a clear exit in reverse solution order.
  // Occupied extremes include every cell, even bends away from the tip.
  function canPlace(x: number, y: number, dx: number, dy: number) {
    return (
      inside(x, y) &&
      inside(x - dx, y - dy) &&
      occupied[y * size + x] < 0 &&
      occupied[(y - dy) * size + x - dx] < 0 &&
      (dx !== 1 || x > lastInRow[y]) &&
      (dx !== -1 || x < firstInRow[y]) &&
      (dy !== 1 || y > lastInColumn[x]) &&
      (dy !== -1 || y < firstInColumn[x])
    );
  }
  function recordBounds(path: Point[]) {
    for (const [px, py] of path) {
      firstInRow[py] = Math.min(firstInRow[py], px);
      lastInRow[py] = Math.max(lastInRow[py], px);
      firstInColumn[px] = Math.min(firstInColumn[px], py);
      lastInColumn[px] = Math.max(lastInColumn[px], py);
    }
  }
  // A one-based ray ID limits which tails can grow across each exit.
  const lastRay = new Uint16Array(size * height);
  // Outside cells forbid placement but never block a ray crossing a hollow.
  // Only real arrows contribute to row and column extremes.
  if (mask)
    mask.forEach((cell, i) => {
      if (!cell) occupied[i] = 32767;
    });
  if (minArrows) {
    placeGroups();
    return finishBoard();
  }
  // Beginner boards grow each path immediately. Keep their random
  // draws independent of all decisions about parallel groups.
  while (true) {
    let best: { head: Point; dir: Point; score: number } | undefined;
    for (let x = 0; x < size; x++)
      for (let y = 0; y < height; y++)
        if (occupied[y * size + x] < 0)
          for (const [dx, dy] of dirs) {
            if (!canPlace(x, y, dx, dy)) continue;
            const inward =
              (x - (size - 1) / 2) * dx + (y - (height - 1) / 2) * dy < 0;

            // Retain the first highest score, including seeded ties.
            const score =
              Math.pow(random(), 0.4) +
              (inward ? 2.3 : 0) +
              Math.min(4, rays[y * size + x]) * 0.5;
            if (!best || score > best.score)
              best = { head: [x, y], dir: [dx, dy], score };
          }
    if (!best) return finishBoard();
    const {
      head,
      dir: [dx, dy],
    } = best;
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
    recordBounds(path);
    arrows.push({
      id: arrows.length,
      points: path.reverse(),
      color: Math.floor(random() * 7),
    });
    for (
      let x = head[0] + dx, y = head[1] + dy;
      inside(x, y);
      x += dx, y += dy
    ) {
      rays[y * size + x]++;
      // Protect the full exit, including cells beyond gaps in the silhouette.
      if (mask) lastRay[y * size + x] = arrows.length;
    }
  }

  // Reserve about thirty percent of the budget for short serial links.
  // The rest is placed in rows or columns of one to three parallel heads.
  function placeGroups() {
    const target =
      minArrows + Math.floor(random() * (height === size ? 8 : 15));
    let prior: Arrow[] = [];
    let spin = 0,
      repeats = 0;
    while (arrows.length < target * 0.7) {
      const want = Math.min(
        target - arrows.length,
        1 + Number(random() < 0.46) + Number(random() < 0.14),
      );
      const straight = prior.length === 1 && random() < 0.09;
      let bestScore = -Infinity,
        choice: Point[][] = [];
      const [dx, dy] = prior.length ? direction(prior[0]) : [0, 0];
      const [px, py] = prior.length ? prior[0].points.at(-1)! : [0, 0];
      // The first path spans the previous exits. Its neighbors are
      // independent: they may expose other routes or simply disappear.
      // All lanes are parallel, so testing against the existing board
      // is sufficient even before the group is committed.
      function offer(
        x: number,
        y: number,
        u: number,
        v: number,
        length: number,
      ) {
        if (!canPlace(x, y, u, v)) return;
        if (
          length > 2 &&
          (!inside(x - 2 * u, y - 2 * v) ||
            occupied[(y - 2 * v) * size + x - 2 * u] >= 0)
        )
          return;
        const group: Point[][] = [
          [
            [x - u, y - v],
            [x, y],
          ],
        ];
        if (length === 3) group[0].unshift([x - 2 * u, y - 2 * v]);
        // Try either side first so aligned tips can end up on both
        // sides of the path responsible for releasing the previous group.
        const step = random() < 0.5 ? -1 : 1;
        for (const side of [step, -step]) {
          for (let k = 1; group.length < want; k++) {
            const a = x + k * side * v,
              b = y + k * side * u;
            if (!canPlace(a, b, u, v)) break;
            group.push([
              [a - u, b - v],
              [a, b],
            ]);
          }
        }
        const inward =
          (x - (size - 1) / 2) * u + (y - (height - 1) / 2) * v < 0;
        const far = Math.max(
          Math.abs(x - px) / size,
          Math.abs(y - py) / height,
        );
        const turn = dx * v - dy * u;
        const near = dirs.filter(
          ([a, b]) =>
            (inside(x + a, y + b) && occupied[(y + b) * size + x + a] >= 0) ||
            (inside(x - u + a, y - v + b) &&
              occupied[(y - v + b) * size + x - u + a] >= 0),
        ).length;
        // Prefer distant crossings, penalize repeated rotation, and
        // occasionally favor a short continuation along a single lane.
        const score =
          random() * 3.3 +
          1.6 * group.length +
          Number(inward) * 4.8 +
          (prior.length ? Math.min(0.43, far) * 11 : 0) +
          near * 0.45 +
          Number(dx === u && dy === v) * (straight ? 8 : 0) -
          Number(!inside(x + 4 * u, y + 4 * v)) * 1.5 -
          Number(repeats >= 2 && turn === spin) * 2.7 -
          Number(!inside(x + 2 * u, y + 2 * v)) * 4;
        if (score > bestScore) {
          bestScore = score;
          choice = group;
        }
      }
      // For a horizontal group the next blocker runs vertically
      // through every exit. Transpose coordinates for vertical groups.
      // Either its head or its neck can cross a single exit.
      if (prior.length) {
        const line = prior.map((a) => a.points.at(-1)!);
        const low = Math.min(...line.map(([x, y]) => (dx ? y : x))),
          high = low + prior.length - 1;
        for (let s = 1; inside(px + s * dx, py + s * dy); s++) {
          if (prior.length === 1 && s > 1 && s <= 7)
            offer(px + s * dx, py + s * dy, dx, dy, 2);
          for (const d of [-1, 1]) {
            const across = d > 0 ? high : low;
            offer(
              dx ? px + s * dx : across,
              dy ? py + s * dy : across,
              dy * d,
              dx * d,
              prior.length,
            );
            if (prior.length === 1)
              offer(
                dx ? px + s * dx : across + d,
                dy ? py + s * dy : across + d,
                dy * d,
                dx * d,
                2,
              );
          }
        }
      }
      // When an extension cannot fit, sample a fresh route elsewhere.
      // The solver measures which entrances survive subsequent crossings.
      if (!choice.length) {
        prior = [];
        for (let k = 0; k < 120; k++) {
          const [u, v] = dirs[Math.floor(random() * 4)];
          const x = Math.floor(random() * size),
            y = Math.floor(random() * height);
          offer(x, y, u, v, 2);
        }
      }
      if (!choice.length) break;
      prior = [];
      for (const points of choice) {
        const a = {
          id: arrows.length,
          color: Math.floor(random() * 7),
          points,
        };
        arrows.push(a);
        prior.push(a);
        const [u, v] = direction(a),
          [x, y] = a.points.at(-1)!;
        if (prior.length === 1) {
          const turn = dx * v - dy * u;
          repeats = spin === turn ? repeats + 1 : 1;
          spin = turn;
        }
        recordBounds(points);
        for (const [p, q] of points) occupied[q * size + p] = a.id;
        for (let p = x + u, q = y + v; inside(p, q); p += u, q += v)
          lastRay[q * size + p] = a.id + 1;
      }
    }
    insertLinks(target);
    branchRoutes();
  }

  // Only split blocked exits. Inserting between a tip and the edge
  // on an open lane would give away the location of a new entrance.
  function insertLinks(target: number) {
    const viable: { a: Arrow; candidates: number[]; r: number }[] = [];
    for (const a of arrows) {
      const [x, y] = a.points.at(-1)!,
        [u, v] = direction(a);
      const candidates: number[] = [];
      let blocked = false;
      // Reject both cells if they would obstruct any later exit.
      // On intersecting rays only the last one can claim the slot.
      for (let n = 1; inside(x + n * u, y + n * v); n++) {
        const cell = (y + n * v) * size + x + n * u;
        // Gaps transmit the ray but cannot hold either end of a link.
        if (occupied[cell] >= 0 && (!mask || mask[cell])) {
          blocked = true;
          break;
        }
        if (
          n > 1 &&
          (!mask || (mask[cell] && mask[cell - v * size - u])) &&
          lastRay[cell] <= a.id + 1 &&
          lastRay[cell - v * size - u] <= a.id + 1
        )
          candidates.push(n);
      }
      // Prioritize long gaps and avoid extending an existing straight run.
      if (blocked && candidates.length) {
        const ahead = arrows[a.id + 1];
        const inline =
          !!ahead && direction(ahead)[0] === u && direction(ahead)[1] === v;
        viable.push({
          a,
          candidates,
          r:
            random() +
            Math.min(0.5, candidates.length / 15) -
            Number(inline) * 0.75,
        });
      }
    }
    let count = arrows.length;
    const next = new Map<Arrow, Arrow>();
    for (const { a, candidates } of viable.sort((a, b) => b.r - a.r)) {
      if (count >= target) break;
      const [x, y] = a.points.at(-1)!,
        [u, v] = direction(a);
      // Keep the middle of a long gap open for a cross-board jump.
      const n = random() < 0.5 ? candidates[0] : candidates.at(-1)!;
      const p = x + n * u,
        q = y + n * v;
      next.set(a, {
        id: 0,
        color: Math.floor(random() * 7),
        points: [
          [p - u, q - v],
          [p, q],
        ],
      });
      count++;
    }
    // Rebuild occupancy and ray limits before any tail can grow.
    const merged = arrows.flatMap((a) =>
      next.has(a) ? [a, next.get(a)!] : [a],
    );
    arrows.splice(0, arrows.length, ...merged);
    lastRay.fill(0);
    for (const [i, a] of arrows.entries()) {
      a.id = i;
      const [x, y] = a.points.at(-1)!,
        [u, v] = direction(a);
      for (const [p, q] of a.points) occupied[q * size + p] = i;
      for (let p = x + u, q = y + v; inside(p, q); p += u, q += v)
        lastRay[q * size + p] = i + 1;
    }
  }

  // Relocate a subset of crossings so another route can open several
  // moves before the local group is exhausted.
  function branchRoutes() {
    const head = (i: number) => arrows[i].points.at(-1)!;
    const localBonus = 12;
    const distance = (a: Point, b: Point) =>
      Math.max(Math.abs(a[0] - b[0]) / size, Math.abs(a[1] - b[1]) / height);

    // Prefer a remote option while nearby moves are still available. The
    // local sequence includes the move that releases the remote option.
    // A gap on both axes keeps the last head's row and column clear of it.
    function scoreBranch(i: number, h: Point, trigger: number) {
      const [x, y] = head(i + 1);
      const offAxis = Math.abs(x - h[0]) > 1 && Math.abs(y - h[1]) > 1;
      const far = distance(head(i + 1), h) >= 0.3;
      const shortWait = trigger >= i + 3 && trigger <= i + 6;
      let local = shortWait;
      for (let k = i + 1; local && k < trigger; k++) {
        local =
          distance(head(k), head(k + 1)) < 0.15 &&
          distance(head(k + 1), h) >= 0.25;
      }
      // A local detour takes precedence over all distance bonuses combined.
      // Weaker alternatives compete with seeded noise to vary the rhythm.
      return (
        random() +
        localBonus * Number(local && offAxis && far) +
        3 * Number(distance(h, head(i - 1)) >= 0.3) +
        Number(shortWait) +
        Number(far) +
        Number(distance(head(trigger), h) >= 0.3) +
        4 * Number(offAxis && trigger >= i + 3 && far) +
        Number(distance(head(trigger - 1), head(trigger)) < 0.15)
      );
    }

    // The lowest builder ID anywhere along the ray is its last blocker
    // in reverse play order. Ignore the old pair that will be removed.
    function lastBlocker(i: number, [x, y]: Point, [dx, dy]: Point) {
      let trigger = Infinity;
      for (let a = x + dx, b = y + dy; inside(a, b); a += dx, b += dy) {
        const owner = occupied[b * size + a];
        if (owner >= 0 && owner !== i && owner < arrows.length)
          trigger = Math.min(trigger, owner);
      }
      return trigger;
    }

    function findBranch(i: number) {
      // Sometimes skip weaker forks entirely, leaving space for a
      // distant option that can open during the following local stretch.
      const minScore = random() < 0.48 ? localBonus : 2.25;
      const [x, y] = head(i - 1),
        [dx, dy] = direction(arrows[i - 1]);
      let best: { points: Point[]; trigger: number; score: number } | undefined;
      const free = (x: number, y: number) => {
        const cell = y * size + x;
        return (
          inside(x, y) &&
          (occupied[cell] === i || (occupied[cell] < 0 && lastRay[cell] <= i))
        );
      };
      // Either the head or neck can maintain the crossing with i-1.
      // Require a blocker at least one move beyond i+1. Limit the gap
      // so the second route cannot stay open across most of the board.
      for (let x0 = x + dx, y0 = y + dy; inside(x0, y0); x0 += dx, y0 += dy) {
        if (!free(x0, y0)) continue;
        for (const dir of dirs) {
          const [u, v] = dir;
          for (const offset of [0, 1]) {
            const hx = x0 + offset * u,
              hy = y0 + offset * v;
            if (!free(hx, hy) || !free(hx - u, hy - v)) continue;
            const h: Point = [hx, hy];
            const trigger = lastBlocker(i, h, dir);
            if (trigger >= i + 2 && trigger <= i + 10) {
              const score = scoreBranch(i, h, trigger);
              if (score >= minScore && (!best || best.score < score))
                best = { points: [[hx - u, hy - v], h], trigger, score };
            }
          }
        }
      }
      return best;
    }

    for (let i = 1; i < arrows.length - 2; i++) {
      const branch = findBranch(i);
      if (!branch) continue;
      for (const [u, v] of arrows[i].points) occupied[v * size + u] = -1;
      arrows[i].points = branch.points;
      for (const [u, v] of branch.points) occupied[v * size + u] = i;
      // Reserve the exit through the last blocker. A tail from an
      // intervening move would otherwise close the fork during filling.
      const [hx, hy] = head(i),
        [u, v] = direction(arrows[i]);
      for (let a = hx + u, b = hy + v; inside(a, b); a += u, b += v) {
        const cell = b * size + a;
        lastRay[cell] = Math.max(lastRay[cell], branch.trigger);
      }
      // Keep this section intact while placing the next fork.
      i = branch.trigger;
    }
  }

  function finishBoard(): Level {
    if (arrows.length < minArrows)
      return { id: seed, size, height, difficulty, arrows };
    // Extend tails only across cells outside all later exit rays.
    // This preserves the reverse solution even in densely packed pockets.

    if (minArrows || mask)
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
    if (minArrows || mask) {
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
