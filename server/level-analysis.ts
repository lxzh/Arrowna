import { direction, type Level } from "../shared/game.ts";
/** Independent dependency analysis; solutions and quality metrics stay on the server. */
export function analyzeLevel(level: Level) {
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
    if ((hx - (level.size - 1) / 2) * dx + (hy - (level.size - 1) / 2) * dy < 0)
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
      x >= 0 && y >= 0 && x < level.size && y < level.size;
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
    solvable: removed.size === level.arrows.length,
    solution,
    arrowCount: level.arrows.length,
    openingMoves,
    initialFreeRatio: openingMoves / level.arrows.length,
    inwardRatio: inward / level.arrows.length,
    dependencyDepth: depth,
    coverage: occupancy.size / level.size ** 2,
    turningRatio: turning / level.arrows.length,
    averageTurns: turns / level.arrows.length,
  };
}
export function solveLevel(level: Level) {
  const analysis = analyzeLevel(level);
  if (!analysis.solvable) throw Error(`Unsolvable level ${level.id}`);
  return analysis.solution;
}
