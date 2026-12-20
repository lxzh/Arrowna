import { test } from "node:test";
import assert from "node:assert/strict";
import { getLevel } from "../server/catalog.ts";
import {
  replay,
  canRemove,
  available,
  scoreFor,
  CATALOG_VERSION,
  TOTAL_LEVELS,
  TIERS,
  isTier,
  type Level,
  type Point,
} from "../shared/game.ts";
import { analyzeLevel, solveLevel } from "../server/level-analysis.ts";
import { createArrowFlight } from "../src/game/arrow-flight.ts";
import { shapeMask } from "../scripts/lib/shapes.ts";
import { qualityTarget } from "../server/level-quality.ts";
test("all 1000 fixed rectangular levels are unique, non-overlapping and solvable", () => {
  const catalog = Array.from({ length: TOTAL_LEVELS }, (_, i) =>
    getLevel(i + 1),
  );
  assert.equal(catalog.length, 1000);
  const fingerprints = new Set<string>();
  for (const level of catalog) {
    assert.equal(level.id, catalog.indexOf(level) + 1);
    assert.ok(level.size >= 8 && level.size <= 18);
    const occupied = new Set<string>();
    for (const arrow of level.arrows) {
      assert.ok(arrow.points.length >= 2);
      for (const p of arrow.points) {
        assert.ok(
          p[0] >= -0.4 &&
            p[1] >= -0.4 &&
            p[0] < level.size + 0.4 &&
            p[1] < level.size + 0.4,
        );
        if (!p.every(Number.isInteger)) continue;
        assert.ok(!occupied.has(p.join(",")), `overlap at ${level.id}`);
        occupied.add(p.join(","));
      }
      for (let i = 1; i < arrow.points.length; i++) {
        const a = arrow.points[i - 1],
          b = arrow.points[i];
        assert.ok(a[0] === b[0] || a[1] === b[1]);
      }
    }
    const metrics = analyzeLevel(level),
      target = qualityTarget(
        level.difficulty,
        Math.floor((level.id - 1) / 200),
      );
    assert.equal(level.version, CATALOG_VERSION);
    assert.equal(metrics.solvable, true);
    assert.ok(
      metrics.coverage >= target.minCoverage,
      `coverage level ${level.id}`,
    );
    assert.ok(
      metrics.inwardRatio >= target.minInwardRatio,
      `inward level ${level.id}`,
    );
    assert.ok(
      metrics.initialFreeRatio <= target.maxInitialFreeRatio,
      `opening level ${level.id}`,
    );
    assert.ok(
      metrics.dependencyDepth >=
        Math.max(
          target.minDependencyDepth,
          Math.ceil(metrics.arrowCount * 0.5),
        ),
      `depth level ${level.id}`,
    );
    assert.ok(metrics.turningRatio >= 0.5, `turning level ${level.id}`);
    assert.ok(replay(level, solveLevel(level)).done);
    assert.ok(available(level, []).length);
    fingerprints.add(JSON.stringify(level.arrows));
  }
  assert.equal(fingerprints.size, 1000);
});
test("blocked arrows, life loss, hints, undo and terminal states", () => {
  const level = getLevel(17),
    blocked = level.arrows.find((a) => !canRemove(level, a.id, []))!.id,
    clear = available(level, [])[0];
  assert.equal(replay(level, [blocked]).mistakes, 1);
  assert.deepEqual(replay(level, [clear, "undo"]).removed, []);
  assert.equal(replay(level, ["hint"]).hints, 1);
  assert.throws(() => replay(level, [blocked, blocked, blocked, clear]));
  assert.throws(() => replay(level, [9999]));
  assert.throws(() => replay(level, ["undo"]));
  assert.throws(() => replay(level, [clear, clear]));
  const clean = replay(level, solveLevel(level));
  assert.ok(scoreFor(level, clean) > scoreFor(level, { ...clean, hints: 1 }));
  assert.throws(() => getLevel(1001));
  assert.throws(() => getLevel(0));
});

test("round expires exactly at 180 seconds", async () => {
  const { roundExpired, ROUND_DURATION_MS } = await import("../shared/game.ts");
  assert.equal(ROUND_DURATION_MS, 180000);
  assert.equal(roundExpired(1000, 180999), false);
  assert.equal(roundExpired(1000, 181000), true);
});

test("every extra tier meets its opening, depth, area and arrow budgets", async () => {
  const { tierTarget } = await import("../server/level-quality.ts");
  const layouts = new Set<string>();
  for (const tier of TIERS.keys()) {
    assert.ok(isTier(tier));
    const openingCounts = new Set<number>();
    for (let id = 1; id <= TOTAL_LEVELS; id++) {
      const level = getLevel(id, tier);
      // Ignore color and serialization order when looking for repeated puzzles.
      const key = level.arrows
        .map((a) => JSON.stringify(a.points))
        .sort()
        .join("|");
      assert.ok(!layouts.has(key));
      layouts.add(key);
      if (!tier) continue;
      const m = analyzeLevel(level);
      openingCounts.add(m.openingMoves);
      if (tier === 4) {
        // Measure against the intended silhouette, excluding negative space.
        const { mask, size, height } = shapeMask(level.shape!, level.scale!);
        assert.equal(level.size, size);
        assert.equal(level.height, height);
        // Filled heads must remain closed on square and rectangular motifs alike.
        for (const arrow of level.arrows) {
          const flight = createArrowFlight(arrow, size, height);
          assert.ok(flight.frame(0).head.endsWith("Z"));
        }
        const points = level.arrows.flatMap((a) => a.points);
        assert.ok(points.every(([x, y]) => mask[y * size + x] === 1));
        assert.ok(points.length >= mask.reduce((sum, v) => sum + v, 0) * 0.9);
        // Limit free exits while retaining branches that force a lane change.
        assert.ok(m.openingMoves >= 3 && m.openingMoves <= 10);
        assert.ok(m.productiveOpenings < m.openingMoves);
        assert.ok(m.forks >= 8 && m.parallelForks >= 3);
        assert.ok(m.dependencyDepth >= 20 + level.difficulty * 2);
        assert.ok(m.remoteStops >= 2);
      } else {
        const target = tierTarget(tier, level.difficulty);
        assert.equal(level.size, target.size);
        assert.equal(level.height, target.height);
        assert.ok(
          m.openingMoves >= target.minOpenings &&
            m.openingMoves <= target.maxOpenings,
        );
        // Check each opening independently against the same untouched board.
        // Two partial blockers do not count as two productive first moves.
        const starts = available(level, []);
        const productive = starts.filter((first) =>
          available(level, [first]).some((id) => !starts.includes(id)),
        );
        assert.equal(starts.length, m.openingMoves);
        assert.equal(productive.length, m.productiveOpenings);
        assert.ok(productive.length > 0 && productive.length < starts.length);
        assert.ok(
          m.arrowCount >= target.minArrows && m.arrowCount <= target.maxArrows,
        );
        assert.ok(
          m.dependencyDepth >= target.minDepth &&
            m.dependencyDepth <= target.maxDepth,
        );
        assert.ok(
          m.inwardRatio >= target.minInward &&
            m.coverage >= target.minCoverage &&
            m.turningRatio >= target.minTurning,
        );
        // The nearest available choice is evaluated on final, shuffled IDs.
        assert.ok(
          m.longestLocalRun <= target.maxRun &&
            m.longestCloseRun <= target.maxRun,
        );
        assert.ok(
          m.farRatio >= target.minFar && m.remoteRatio >= target.minRemote,
        );
        // A fork must be caused by play. Extra opening choices and
        // continually following the last move do not satisfy these gates.
        assert.ok(m.forks >= target.minForks && m.peakChoices >= 3);
        assert.ok(m.multiUnlocks >= target.minBursts && m.maxBurst >= 3);
        assert.ok(m.noUnlockMoves >= m.arrowCount * target.minStopRatio);
        assert.ok(m.remoteStops >= target.minRemoteStops);
        assert.ok(
          m.longestWinding <= target.maxWinding &&
            m.longestStraight <= target.maxStraight,
        );
        // Verify a mix on the actual nearest route. Parallel choices must
        // be usable side by side while independent remote forks still exist.
        assert.ok(m.inlineMoves > 0 && m.forks > m.parallelForks);
        assert.ok(m.parallelForks >= target.minParallel);
        assert.ok(m.parallelMoves >= target.minParallel);
        assert.ok(m.laneSwitches >= target.minParallelOptions);
        assert.ok(m.longestInline <= target.maxInline);
        assert.ok(m.inlineMoves <= m.arrowCount * target.maxInlineRatio);
        assert.ok(m.delayedJumps >= target.minDelayed);
        assert.ok(m.offAxisReturns >= target.minReturns);
        assert.ok(m.localReturns >= target.minLocalReturns);
        assert.ok(m.singleRuns >= target.minSingleRuns);
        assert.ok(m.longRuns >= target.minLongRuns);
        if (tier === 3) {
          assert.ok(m.dependencyDepth < m.arrowCount);
          assert.ok(m.localReturns >= 1 && m.longestCloseRun >= 5);
        }
      }
      const cells = new Set<number>();
      for (const arrow of level.arrows) {
        for (const [i, [x, y]] of arrow.points.entries()) {
          assert.ok(
            Number.isInteger(x) &&
              Number.isInteger(y) &&
              x >= 0 &&
              y >= 0 &&
              x < level.size &&
              y < (level.height ?? level.size),
          );
          const cell = y * level.size + x;
          assert.ok(!cells.has(cell));
          cells.add(cell);
          if (i) {
            const [u, v] = arrow.points[i - 1];
            assert.equal(Math.abs(x - u) + Math.abs(y - v), 1);
          }
        }
      }
      assert.ok(replay(level, m.solution).done);
    }
    // Guard against all boards settling on the same entrance count.
    if (tier) assert.ok(openingCounts.size >= 4);
  }
  assert.equal(layouts.size, 5000);
});

test("each tier expires at its exact deadline", async () => {
  const { roundExpired, roundDuration } = await import("../shared/game.ts");
  const seconds = [180, 270, 330, 420, 420];
  for (const tier of [0, 1, 2, 3, 4] as const) {
    const duration = seconds[tier] * 1000;
    assert.equal(roundDuration(tier), duration);
    assert.equal(roundExpired(1000, 999 + duration, tier), false);
    assert.equal(roundExpired(1000, 1000 + duration, tier), true);
  }
});

test("a local chain crossing a quadrant boundary still counts as a streak", () => {
  // All heads point right, with the rightmost one as the only initial exit.
  // A fixed quadrant partition would split this sequence in the middle.
  const board = {
    id: 1,
    size: 40,
    difficulty: 0,
    arrows: [16, 18, 20, 22, 24].map((x, id) => ({
      id,
      color: 0,
      points: [
        [x - 1, 10],
        [x, 10],
      ] as [number, number][],
    })),
  };
  const m = analyzeLevel(board);
  assert.equal(m.longestLocalRun, 5);
  assert.equal(m.inlineMoves, 4);
  assert.equal(m.parallelForks, 0);
  assert.equal(m.parallelMoves, 0);
  assert.equal(m.longestCloseRun, 5);
  assert.equal(m.farRatio, 0);
  assert.equal(m.remoteRatio, 0);
  // A distant head beside a disappearing tail is a weaker clue to search for.
  const remote = { ...board, arrows: board.arrows.slice(0, 2) };
  remote.arrows[1].points = [
    [15, 11],
    [16, 11],
    ...Array.from({ length: 16 }, (_, i) => [17 + i, 11] as [number, number]),
    [32, 10],
    [33, 10],
  ];
  const adjacent = analyzeLevel(remote);
  assert.equal(adjacent.farRatio, 1);
  assert.equal(adjacent.remoteRatio, 0);
});

test("a fork stays playable while the nearby chain ends without unlocking anything", () => {
  // Removing 0 opens both 1 and 3. After 1 and 2 the distant arrow
  // remains available, away from the last head's row and column.
  const level: Level = {
    id: 1,
    size: 30,
    difficulty: 0,
    arrows: [
      ...[13, 11, 9].map((x, id) => ({
        id,
        color: 0,
        points: [
          [x - 1, 8],
          [x, 8],
        ] as [number, number][],
      })),
      {
        id: 3,
        color: 0,
        points: [
          [12, 25],
          [12, 24],
        ],
      },
    ],
  };
  assert.deepEqual(available(level, []), [0]);
  assert.deepEqual(available(level, [0]), [1, 3]);
  assert.deepEqual(available(level, [0, 1]), [2, 3]);
  assert.deepEqual(available(level, [0, 1, 2]), [3]);
  assert.ok(replay(level, [0, 3, 1, 2]).done);
  assert.ok(replay(level, [0, 1, 2, 3]).done);
  const m = analyzeLevel(level);
  assert.equal(m.forks, 1);
  assert.equal(m.peakChoices, 2);
  assert.equal(m.delayedJumps, 1);
  assert.equal(m.offAxisReturns, 1);
  assert.equal(m.localReturns, 1);
  assert.equal(m.singleRuns, 1);
  // A distant opening may also wait, but it was never a second route
  // released by the local chain.
  level.arrows[3].points = [
    [20, 25],
    [20, 24],
  ];
  const open = analyzeLevel(level);
  assert.equal(open.openingMoves, 2);
  assert.equal(open.forks, 0);
  assert.equal(open.delayedJumps, 0);
  assert.equal(open.localReturns, 0);
});

test("neighboring lanes can be played in either order or combined with a chain", () => {
  // Arrow 0 spans two rows. Only the upper row has a continuation,
  // so choosing 1 first lets the player switch lanes or stay in line.
  const arrow = (id: number, tail: Point, head: Point) => ({
    id,
    color: 0,
    points: [tail, head],
  });
  const board: Level = {
    id: 1,
    size: 16,
    difficulty: 0,
    arrows: [
      arrow(0, [10, 7], [10, 8]),
      arrow(1, [7, 7], [8, 7]),
      arrow(2, [7, 8], [8, 8]),
      arrow(3, [5, 7], [6, 7]),
    ],
  };
  assert.deepEqual(available(board, []), [0]);
  assert.deepEqual(available(board, [0]), [1, 2]);
  assert.deepEqual(available(board, [0, 1]), [2, 3]);
  assert.deepEqual(available(board, [0, 2]), [1]);
  for (const order of [
    [0, 1, 2, 3],
    [0, 2, 1, 3],
    [0, 1, 3, 2],
  ]) {
    assert.ok(replay(board, order).done);
  }
  const m = analyzeLevel(board);
  assert.equal(m.parallelForks, 1);
  assert.equal(m.parallelMoves, 1);

  // A neighboring arrow already free at the opening is not a shared unlock.
  const shifted: Level = {
    ...board,
    arrows: [arrow(0, [10, 6], [10, 7]), ...board.arrows.slice(1)],
  };
  const independent = analyzeLevel(shifted);
  assert.equal(independent.openingMoves, 2);
  assert.equal(independent.parallelForks, 0);
  assert.equal(independent.parallelMoves, 0);
});

test("an empty branch leads back to a different entrance which opens three lanes", () => {
  // The first tip is far from the vertical path across the other three
  // exits. Clearing it leaves exactly one choice until that path is gone.
  const board: Level = {
    id: 1,
    size: 20,
    difficulty: 0,
    arrows: [
      {
        id: 0,
        color: 0,
        points: [
          [1, 1],
          [0, 1],
        ],
      },
      {
        id: 1,
        color: 0,
        points: [
          [14, 10],
          [14, 11],
          [14, 12],
        ],
      },
      ...[10, 11, 12].map((y, index) => ({
        id: index + 2,
        color: 0,
        points: [
          [11, y],
          [12, y],
        ] as Point[],
      })),
    ],
  };
  assert.deepEqual(available(board, []), [0, 1]);
  assert.deepEqual(available(board, [0]), [1]);
  assert.deepEqual(available(board, [0, 1]), [2, 3, 4]);
  assert.ok(replay(board, [1, 4, 2, 3, 0]).done);
  const m = analyzeLevel(board);
  assert.equal(m.productiveOpenings, 1);
  assert.equal(m.maxBurst, 3);
  assert.equal(m.multiUnlocks, 1);
  assert.equal(m.noUnlockMoves, 3);
  assert.equal(m.remoteStops, 1);
  assert.equal(m.parallelForks, 1);
});
