import { test } from "node:test";
import assert from "node:assert/strict";
import { catalog, getLevel } from "../server/catalog.ts";
import {
  replay,
  canRemove,
  available,
  scoreFor,
  CATALOG_VERSION,
} from "../shared/game.ts";
import { analyzeLevel, solveLevel } from "../server/level-analysis.ts";
import { qualityTarget } from "../server/level-quality.ts";
test("all 1000 fixed rectangular levels are unique, non-overlapping and solvable", () => {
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
  const { catalogs } = await import("../server/catalog.ts");
  const { tierTarget } = await import("../server/level-quality.ts");
  const layouts = new Set<string>();
  for (const [tier, levels] of catalogs.entries()) {
    for (const level of levels) {
      // Ignore color and serialization order when looking for repeated puzzles.
      const key = level.arrows
        .map((a) => JSON.stringify(a.points))
        .sort()
        .join("|");
      assert.ok(!layouts.has(key));
      layouts.add(key);
      if (!tier) continue;
      const target = tierTarget(tier, level.difficulty);
      const m = analyzeLevel(level);
      assert.equal(level.size, target.size);
      assert.equal(level.height, target.height);
      assert.equal(m.openingMoves, target.openings);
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
      // A wave per arrow proves there are no branches even late in the puzzle.
      if (tier === 3) {
        assert.equal(m.dependencyDepth, m.arrowCount);
        assert.ok(m.longestWinding <= 14 && m.longestStraight <= 6);
        // Independently check each five-move window on the only legal path.
        // A change of quadrant alone would not guarantee a meaningful jump.
        const heads = m.solution.map((id) => level.arrows[id].points.at(-1)!);
        for (let i = 4; i < heads.length; i++) {
          const window = heads.slice(i - 4, i + 1);
          const xs = window.map(([x]) => x),
            ys = window.map(([, y]) => y);
          assert.ok(
            Math.max(...xs) - Math.min(...xs) > level.size / 4 ||
              Math.max(...ys) - Math.min(...ys) > level.height! / 4,
          );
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
  }
  assert.equal(layouts.size, 4000);
});

test("each tier expires at its exact deadline", async () => {
  const { roundExpired, roundDuration } = await import("../shared/game.ts");
  const seconds = [180, 270, 330, 420];
  for (const tier of [0, 1, 2, 3] as const) {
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
