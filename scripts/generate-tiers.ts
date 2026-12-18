import { renameSync, writeFileSync } from "node:fs";
import {
  CATALOG_VERSION,
  TOTAL_LEVELS,
  TIERS,
  replay,
  type Level,
} from "../shared/game.ts";
import { analyzeLevel } from "../server/level-analysis.ts";
import { tierTarget } from "../server/level-quality.ts";
import { generateCandidate } from "./lib/level-generator.ts";

// Keep the published beginner catalog byte-for-byte intact, including
// arrow IDs referenced by saved traces. Generate only the extra tiers.
const catalogs: Level[][] = [];
const reports = [];
// Each ID gets an independent seed range, including rare combinations
// of dense boards, early forks and long-distance returns.
const attemptsPerLevel = 32768;
for (let tier = 1; tier < TIERS.length; tier++) {
  const levels: Level[] = [];
  const metrics: ReturnType<typeof analyzeLevel>[] = [];
  for (let id = 1; id <= TOTAL_LEVELS; id++) {
    const difficulty = Math.floor(((id - 1) % 20) / 4);
    const target = tierTarget(tier, difficulty);
    for (
      let attempt = 0;
      attempt < attemptsPerLevel && levels.length < id;
      attempt++
    ) {
      // Disjoint seed ranges allow deterministic regeneration by tier and ID.
      const seed = Math.imul(
        (tier * TOTAL_LEVELS + id) * attemptsPerLevel + attempt,
        104729,
      );
      const level = generateCandidate(
        target.size,
        difficulty,
        seed,
        target.minArrows,
        target.height,
      );
      // A chain cannot have more waves than arrows. Reject short boards
      // without paying for the full solver on tall grids.
      if (
        level.arrows.length < Math.max(target.minDepth, target.minArrows) ||
        level.arrows.length > target.maxArrows
      )
        continue;
      // Shuffle IDs so serialization order cannot reveal a forced sequence.
      level.arrows = level.arrows
        .map((a) => ({ a, key: Math.sin(seed + a.id) }))
        .sort((a, b) => a.key - b.key)
        .map(({ a }, id) => ({ ...a, id }));
      level.id = id;
      level.version = CATALOG_VERSION;
      const verified = analyzeLevel(level);
      // Tie-breaking depends on the final order. Measure the published
      // layout once, including which openings immediately unlock a route.
      if (
        verified.openingMoves >= target.minOpenings &&
        verified.openingMoves <= target.maxOpenings &&
        verified.productiveOpenings >= 1 &&
        verified.productiveOpenings < verified.openingMoves &&
        verified.dependencyDepth >= target.minDepth &&
        verified.dependencyDepth <= target.maxDepth &&
        verified.inwardRatio >= target.minInward &&
        verified.coverage >= target.minCoverage &&
        verified.turningRatio >= target.minTurning &&
        verified.solvable &&
        verified.forks >= target.minForks &&
        verified.inlineMoves > 0 &&
        verified.inlineMoves <= verified.arrowCount * target.maxInlineRatio &&
        verified.longestInline <= target.maxInline &&
        verified.noUnlockMoves >= verified.arrowCount * target.minStopRatio &&
        verified.remoteStops >= target.minRemoteStops &&
        verified.multiUnlocks >= target.minBursts &&
        verified.laneSwitches >= target.minParallelOptions &&
        verified.parallelForks >= target.minParallel &&
        verified.parallelMoves >= target.minParallel &&
        verified.forks > verified.parallelForks &&
        verified.delayedJumps >= target.minDelayed &&
        verified.offAxisReturns >= target.minReturns &&
        verified.localReturns >= target.minLocalReturns &&
        verified.singleRuns >= target.minSingleRuns &&
        verified.longRuns >= target.minLongRuns &&
        verified.longestWinding <= target.maxWinding &&
        verified.longestStraight <= target.maxStraight &&
        verified.longestCloseRun <= target.maxRun &&
        verified.longestLocalRun <= target.maxRun &&
        verified.farRatio >= target.minFar &&
        verified.remoteRatio >= target.minRemote
      ) {
        if (!replay(level, verified.solution).done)
          throw Error(`Replay failed: ${tier}/${id}`);
        metrics.push(verified);
        levels.push(level);
      }
    }
    if (levels.length !== id) throw Error(`Generation failed: ${tier}/${id}`);
    if (id % 100 === 0) console.log(TIERS[tier], id);
  }
  catalogs.push(levels);
  const summary = Object.fromEntries(
    (
      [
        "openingMoves",
        "productiveOpenings",
        "noUnlockMoves",
        "remoteStops",
        "multiUnlocks",
        "maxBurst",
        "meanChoices",
        "longestInline",
        "laneSwitches",
        "arrowCount",
        "dependencyDepth",
        "initialFreeRatio",
        "inwardRatio",
        "coverage",
        "turningRatio",
        "forks",
        "parallelForks",
        "parallelMoves",
        "inlineMoves",
        "peakChoices",
        "delayedJumps",
        "offAxisReturns",
        "localReturns",
        "singleRuns",
        "longRuns",
        "longestStraight",
        "longestWinding",
        "longestCloseRun",
        "longestLocalRun",
        "nearRatio",
        "farRatio",
        "remoteRatio",
      ] as const
    ).map((key) => {
      const values = metrics.map((m) => m[key]);
      return [
        key,
        {
          min: Math.min(...values),
          average: values.reduce((a, b) => a + b, 0) / values.length,
          max: Math.max(...values),
        },
      ];
    }),
  );
  reports.push({ tier, levels: levels.length, summary });
}
// Publish only when all three tiers pass the independent replay check.
writeFileSync("data/.tiers.next.json", JSON.stringify(catalogs));
renameSync("data/.tiers.next.json", "data/levels-extra.json");
writeFileSync(
  "data/tiers-quality.json",
  JSON.stringify(reports, null, 2) + "\n",
);
