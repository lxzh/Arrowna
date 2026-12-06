import { writeFileSync, readFileSync, renameSync } from "node:fs";
import {
  CATALOG_VERSION,
  TOTAL_LEVELS,
  replay,
  type Level,
} from "../shared/game.ts";
import { analyzeLevel } from "../server/level-analysis.ts";
import {
  generateCandidate,
  optimizeDirections,
} from "./lib/level-generator.ts";
import { qualityTarget } from "../server/level-quality.ts";
const levels: Level[] = [],
  reports: ReturnType<typeof analyzeLevel>[] = [],
  attempts: number[] = [];
const previous = JSON.parse(
  readFileSync("data/levels.json", "utf8"),
) as Level[];
for (let id = 1; id <= TOTAL_LEVELS; id++) {
  const difficulty = Math.floor(((id - 1) % 20) / 4),
    chapter = Math.floor((id - 1) / 200),
    size = Math.min(18, 10 + difficulty * 2 + Math.min(2, chapter)),
    target = qualityTarget(difficulty, chapter);
  let accepted = false;
  for (let attempt = 0; attempt < 2048; attempt++) {
    const seed =
      Math.imul(id, 104729) + Math.imul(attempt + 1, 7919) + 20261024;
    const level = optimizeDirections(
      generateCandidate(size, difficulty, seed),
      seed ^ 0x7f4a7c15,
    );
    const metrics = analyzeLevel(level);
    if (
      !metrics.solvable ||
      metrics.initialFreeRatio > target.maxInitialFreeRatio ||
      metrics.inwardRatio < target.minInwardRatio ||
      metrics.dependencyDepth <
        Math.max(
          target.minDependencyDepth,
          Math.ceil(metrics.arrowCount * 0.5),
        ) ||
      metrics.coverage < target.minCoverage ||
      metrics.turningRatio < 0.5
    )
      continue;
    // Randomize IDs and serialization order so neither colors nor IDs reveal a solution.
    const order = level.arrows
      .map((a, i) => ({
        a,
        key: (Math.sin((seed + i) * 12.9898) * 43758.5453) % 1,
      }))
      .sort((a, b) => a.key - b.key);
    level.arrows = order.map(({ a }, i) => ({ ...a, id: i }));
    level.id = id;
    level.version = CATALOG_VERSION;
    const verified = analyzeLevel(level);
    if (!replay(level, verified.solution).done)
      throw Error(`Replay failed at ${id}`);
    levels.push(level);
    reports.push(verified);
    attempts.push(attempt + 1);
    accepted = true;
    break;
  }
  if (!accepted)
    throw Error(
      `Could not meet quality thresholds for level ${id}; existing catalog kept unchanged.`,
    );
  if (id % 50 === 0)
    console.log(`Verified ${id}/${TOTAL_LEVELS} harder levels`);
}
function summarize(items: ReturnType<typeof analyzeLevel>[]) {
  return Object.fromEntries(
    [
      "arrowCount",
      "initialFreeRatio",
      "inwardRatio",
      "dependencyDepth",
      "coverage",
      "turningRatio",
    ].map((key) => {
      const values = items.map((m) => m[key as keyof typeof m] as number);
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
}
const report = {
  catalogVersion: CATALOG_VERSION,
  levels: levels.length,
  previous: summarize(previous.map(analyzeLevel)),
  current: summarize(reports),
  difficulty: Array.from({ length: 5 }, (_, d) => ({
    difficulty: d,
    target: qualityTarget(d),
    metrics: summarize(reports.filter((_, i) => levels[i].difficulty === d)),
  })),
  generationAttempts: attempts.reduce((a, b) => a + b, 0),
};
// Do not replace the live catalog until every level and its replay have passed.
writeFileSync("data/.levels.next.json", JSON.stringify(levels));
renameSync("data/.levels.next.json", "data/levels.json");
writeFileSync(
  "data/levels-quality.json",
  JSON.stringify(report, null, 2) + "\n",
);
console.log(JSON.stringify(report.current, null, 2));
