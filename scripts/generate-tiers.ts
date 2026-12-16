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
for (let tier = 1; tier < TIERS.length; tier++) {
  const levels: Level[] = [];
  const metrics: ReturnType<typeof analyzeLevel>[] = [];
  for (let id = 1; id <= TOTAL_LEVELS; id++) {
    const difficulty = Math.floor(((id - 1) % 20) / 4);
    const target = tierTarget(tier, difficulty);
    for (let attempt = 0; attempt < 4096 && levels.length < id; attempt++) {
      // Disjoint seed ranges allow deterministic regeneration by tier and ID.
      const seed = Math.imul(
        (tier * TOTAL_LEVELS + id) * 4096 + attempt,
        104729,
      );
      const level = generateCandidate(
        target.size,
        difficulty,
        seed,
        target.openings,
        target.height,
        target.minArrows,
      );
      // A chain cannot have more waves than arrows. Reject short boards
      // without paying for the full solver on tall grids.
      if (
        level.arrows.length < Math.max(target.minDepth, target.minArrows) ||
        level.arrows.length > target.maxArrows
      )
        continue;
      const m = analyzeLevel(level);
      if (
        m.openingMoves === target.openings &&
        m.dependencyDepth >= target.minDepth &&
        m.dependencyDepth <= target.maxDepth &&
        m.inwardRatio >= target.minInward &&
        m.coverage >= target.minCoverage &&
        m.turningRatio >= target.minTurning &&
        m.solvable
      ) {
        // Shuffle IDs so serialization order cannot reveal a forced sequence.
        level.arrows = level.arrows
          .map((a) => ({ a, key: Math.sin(seed + a.id) }))
          .sort((a, b) => a.key - b.key)
          .map(({ a }, id) => ({ ...a, id }));
        level.id = id;
        level.version = CATALOG_VERSION;
        const verified = analyzeLevel(level);
        // Tie-breaking depends on the final order, so test the published IDs.
        if (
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
    }
    if (levels.length !== id) throw Error(`Generation failed: ${tier}/${id}`);
    if (id % 100 === 0) console.log(TIERS[tier], id);
  }
  catalogs.push(levels);
  const summary = Object.fromEntries(
    (
      [
        "openingMoves",
        "arrowCount",
        "dependencyDepth",
        "initialFreeRatio",
        "inwardRatio",
        "coverage",
        "turningRatio",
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
