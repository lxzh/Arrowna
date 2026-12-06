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
