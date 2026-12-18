import {
  direction,
  type Level,
  type Point,
  type Arrow,
} from "../shared/game.ts";
/** Independent dependency analysis; solutions and quality metrics stay on the server. */
export function analyzeLevel(level: Level) {
  const height = level.height ?? level.size;
  const occupancy = new Map<string, number>();
  let inward = 0,
    turning = 0,
    turns = 0;
  for (const a of level.arrows) {
    for (const [x, y] of a.points)
      if (Number.isInteger(x) && Number.isInteger(y))
        occupancy.set(`${x},${y}`, a.id);
    const [dx, dy] = direction(a),
      [hx, hy] = a.points.at(-1)!;
    if ((hx - (level.size - 1) / 2) * dx + (hy - (height - 1) / 2) * dy < 0)
      inward++;
    let bends = 0;
    for (let i = 2; i < a.points.length; i++) {
      const p = a.points[i - 2],
        q = a.points[i - 1],
        r = a.points[i];
      if (
        Math.sign(q[0] - p[0]) !== Math.sign(r[0] - q[0]) ||
        Math.sign(q[1] - p[1]) !== Math.sign(r[1] - q[1])
      )
        bends++;
    }
    if (bends) turning++;
    turns += bends;
  }
  const dependencies = new Map<number, Set<number>>();
  for (const a of level.arrows) {
    const blockers = new Set<number>(),
      [dx, dy] = direction(a),
      [hx, hy] = a.points.at(-1)!;
    if (!dx && !dy) throw Error("Invalid arrow direction");
    for (
      let x = hx + dx, y = hy + dy;
      x >= 0 && y >= 0 && x < level.size && y < height;
      x += dx, y += dy
    ) {
      const owner = occupancy.get(`${x},${y}`);
      if (owner !== undefined) blockers.add(owner);
    }
    dependencies.set(a.id, blockers);
  }
  const removed = new Set<number>(),
    solution: number[] = [];
  let depth = 0;
  const openingMoves = [...dependencies.values()].filter(
    (d) => d.size === 0,
  ).length;
  while (removed.size < level.arrows.length) {
    const wave = level.arrows.filter(
      (a) =>
        !removed.has(a.id) &&
        [...dependencies.get(a.id)!].every((id) => removed.has(id)),
    );
    if (!wave.length) break;
    depth++;
    for (const a of wave) {
      removed.add(a.id);
      solution.push(a.id);
    }
  }
  return {
    ...analyzeSearch(level, dependencies),
    solvable: removed.size === level.arrows.length,
    solution,
    arrowCount: level.arrows.length,
    openingMoves,
    initialFreeRatio: openingMoves / level.arrows.length,
    inwardRatio: inward / level.arrows.length,
    dependencyDepth: depth,
    coverage: occupancy.size / (level.size * height),
    turningRatio: turning / level.arrows.length,
    averageTurns: turns / level.arrows.length,
  };
}
export function solveLevel(level: Level) {
  const analysis = analyzeLevel(level);
  if (!analysis.solvable) throw Error(`Unsolvable level ${level.id}`);
  return analysis.solution;
}

// A side-by-side choice requires neighboring lanes and nearby tips.
// Heads on the same ray can only be removed in sequence.
function parallelHeads(a: Arrow, b: Arrow) {
  const [dx, dy] = direction(a),
    [u, v] = direction(b);
  const [x, y] = a.points.at(-1)!,
    [p, q] = b.points.at(-1)!;
  return (
    dx === u &&
    dy === v &&
    Math.abs((p - x) * dy - (q - y) * dx) === 1 &&
    Math.abs((p - x) * dx + (q - y) * dy) <= 2
  );
}

// A wave solution may alternate distant arrows even when a player could
// stay in one corner. Replay the nearest available head after every move.
// Normalize each axis separately so portrait boards use the same thresholds.
function analyzeSearch(level: Level, dependencies: Map<number, Set<number>>) {
  const distance = ([x, y]: Point, [u, v]: Point) =>
    Math.max(
      Math.abs(x - u) / level.size,
      Math.abs(y - v) / (level.height ?? level.size),
    );
  const removed = new Set<number>();
  const recent: Point[] = [];
  // Track turns independently of distance. Straight groups must not
  // hide a recurring clockwise or counterclockwise pattern.
  let winding = 0,
    turnRun = 0,
    longestWinding = 0;
  let straightRun = 1,
    longestStraight = 1;
  let previous: Arrow | undefined;
  let closeRun = 0,
    longestCloseRun = 0,
    longestLocalRun = 0;
  let near = 0,
    far = 0,
    remote = 0;
  // Record the first legal step, even when a nearer choice wins.
  // The initial exits are not a fork caused by a player's move.
  const released = new Map<number, number>();
  let parallelForks = 0,
    parallelMoves = 0,
    inlineMoves = 0;
  let noUnlockMoves = 0,
    remoteStops = 0,
    multiUnlocks = 0,
    totalChoices = 0,
    maxBurst = 0,
    inline = 1,
    longestInline = 1,
    laneSwitches = 0;
  // An opening is productive only if it is the sole blocker of at
  // least one arrow on the untouched board. Count the entrance once
  // even if it opens several lanes. This is independent of play order.
  const productive = new Set<number>();
  for (const blockers of dependencies.values()) {
    if (blockers.size === 1) {
      const [id] = blockers;
      if (dependencies.get(id)?.size === 0) productive.add(id);
    }
  }
  let localReturns = 0,
    forks = 0,
    offAxisReturns = 0,
    delayedJumps = 0,
    peakChoices = 0,
    singleRuns = 0,
    longRuns = 0;
  // Count complete stretches only, including a final stretch at the edge.
  function finishRun() {
    if (closeRun === 1) singleRuns++;
    if (closeRun >= 5) longRuns++;
  }
  for (let i = 0; i < level.arrows.length; i++) {
    let next: Arrow | undefined;
    let best = Infinity;
    let choices = 0;
    const fresh: Arrow[] = [];
    for (const candidate of level.arrows) {
      // Removal is monotone, so an unlocked arrow stays available.
      const locked = !released.has(candidate.id);
      if (
        removed.has(candidate.id) ||
        (locked &&
          ![...dependencies.get(candidate.id)!].every((id) => removed.has(id)))
      )
        continue;
      if (locked) {
        released.set(candidate.id, i);
        fresh.push(candidate);
      }
      choices++;
      const gap = previous
        ? distance(previous.points.at(-1)!, candidate.points.at(-1)!)
        : 0;
      if (gap < best) {
        next = candidate;
        best = gap;
      }
    }
    if (!next) break;
    // Observe the previous move only when the next move exists. This
    // excludes both the opening choices and the inevitable final stop.
    totalChoices += choices;
    if (i) {
      if (fresh.length === 0) {
        noUnlockMoves++;
        if (best >= 0.3) remoteStops++;
      }
      if (fresh.length >= 3) multiUnlocks++;
      maxBurst = Math.max(maxBurst, fresh.length);
    }
    // Count the unlock once, independently of which lane the player picks.
    // Already waiting arrows cannot inflate the number of parallel forks.
    if (i && fresh.length >= 2) {
      forks++;
      if (
        fresh.some((a, index) =>
          fresh.some((b, j) => j > index && parallelHeads(a, b)),
        )
      )
        parallelForks++;
    }
    peakChoices = Math.max(peakChoices, choices);
    if (previous) {
      // Exclude options waiting since the opening. The last move must
      // unlock nothing for an off-axis return: following it gives no clue.
      const unlockedAt = released.get(next.id)!;
      const wait = i - unlockedAt;
      if (unlockedAt > 0 && wait >= 2 && best >= 0.3) {
        delayedJumps++;
        const [x, y] = previous.points.at(-1)!,
          [a, b] = next.points.at(-1)!;
        if (fresh.length === 0 && Math.abs(a - x) > 1 && Math.abs(b - y) > 1) {
          offAxisReturns++;
          // The trigger itself must belong to the uninterrupted nearby run.
          if (closeRun > wait) localReturns++;
        }
      }
      // Both lanes must have been playable before the previous click.
      // Track simultaneous unlocks separately from older waiting options.
      if (unlockedAt < i && parallelHeads(previous, next)) {
        laneSwitches++;
        if (unlockedAt > 0 && unlockedAt === released.get(previous.id))
          parallelMoves++;
      }
      const [dx, dy] = direction(previous),
        [u, v] = direction(next);
      // Following a tip on its own line is different from switching
      // to a neighboring lane, even if both arrows point the same way.
      const [x, y] = previous.points.at(-1)!,
        [a, b] = next.points.at(-1)!;
      if (
        dx === u &&
        dy === v &&
        unlockedAt === i &&
        (a - x) * dy === (b - y) * dx
      ) {
        inlineMoves++;
        inline++;
        longestInline = Math.max(longestInline, inline);
      } else inline = 1;
      const sign = dx * v - dy * u;
      if (sign) {
        turnRun = sign === winding ? turnRun + 1 : 1;
        winding = sign;
        longestWinding = Math.max(longestWinding, turnRun);
      }
      straightRun = dx === u && dy === v ? straightRun + 1 : 1;
      longestStraight = Math.max(longestStraight, straightRun);
    }
    const head = next.points.at(-1)!;
    if (best < 0.15 && previous) {
      near++;
      closeRun++;
    } else {
      finishRun();
      closeRun = 1;
    }
    longestCloseRun = Math.max(longestCloseRun, closeRun);
    // A long disappearing tail can lead directly to the next head.
    // Count a search away from that path only if the entire path is distant.
    if (previous && best >= 0.3) {
      far++;
      if (previous.points.every((p) => distance(head, p) >= 0.12)) remote++;
    }
    // A sliding box catches clusters straddling a fixed quadrant boundary.
    let outside = recent.length - 1;
    while (outside >= 0 && distance(recent[outside], head) <= 0.25) outside--;
    recent.splice(0, outside + 1);
    recent.push(head);
    longestLocalRun = Math.max(longestLocalRun, recent.length);
    removed.add(next.id);
    previous = next;
  }
  finishRun();
  const transitions = Math.max(1, removed.size - 1);
  return {
    productiveOpenings: productive.size,
    noUnlockMoves,
    remoteStops,
    multiUnlocks,
    maxBurst,
    longestInline,
    laneSwitches,
    meanChoices: totalChoices / Math.max(1, removed.size),
    parallelForks,
    parallelMoves,
    inlineMoves,
    localReturns,
    forks,
    offAxisReturns,
    delayedJumps,
    peakChoices,
    singleRuns,
    longRuns,
    longestWinding,
    longestStraight,
    longestCloseRun,
    longestLocalRun,
    nearRatio: near / transitions,
    farRatio: far / transitions,
    remoteRatio: remote / transitions,
  };
}
