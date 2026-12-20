import { writeFileSync, renameSync } from "node:fs";
import {
  CATALOG_VERSION,
  TOTAL_LEVELS,
  replay,
  type Level,
} from "../shared/game.ts";
import { analyzeLevel } from "../server/level-analysis.ts";
import { generateCandidate } from "./lib/level-generator.ts";
import { shapes, shapeMask } from "./lib/shapes.ts";

const names = Object.keys(shapes);
const levels: Level[] = [];
for (let id = 1; id <= TOTAL_LEVELS; id++) {
  // Rotate the starting motif between sets so each shape visits different
  // positions in the twenty-level difficulty cycle.
  const set = Math.floor((id - 1) / names.length);
  const shape = names[(id - 1 + set * 7) % names.length];
  const difficulty = Math.floor(((id - 1) % 20) / 4);
  // Size by playable area so narrow motifs get enough crossing routes.
  // Bound the outer grid to keep small screens usable when zoomed.
  const target = 560 + set * 5 + difficulty * 55;
  let scale = 27;
  let board = shapeMask(shape, scale);
  while (scale < 48 && board.mask.reduce((sum, v) => sum + v, 0) < target)
    board = shapeMask(shape, ++scale);
  const { size, height, mask } = board;
  const area = mask.reduce((sum, value) => sum + value, 0);
  // Require interlocking parallel paths as well as dense coverage.
  // Vary path lengths to bridge narrow sections without adding easy exits.
  const densities = [9, 10, 11, 8, 12];
  let accepted = false;
  for (let attempt = 0; attempt < 16384 && !accepted; attempt++) {
    const seed = Math.imul(id * 16384 + attempt, 104729);
    const minimum = Math.floor(area / densities[attempt % densities.length]);
    const level = generateCandidate(
      size,
      difficulty,
      seed,
      minimum,
      height,
      mask,
    );
    const filled = level.arrows.reduce((sum, a) => sum + a.points.length, 0);
    if (filled >= area * 0.9) {
      // Hide the construction order before measuring route choices.
      level.arrows.sort(
        (a, b) => Math.sin(seed + a.id) - Math.sin(seed + b.id),
      );
      level.arrows.forEach((arrow, index) => (arrow.id = index));
      const m = analyzeLevel(level);
      if (
        m.openingMoves >= 3 &&
        m.openingMoves <= 10 &&
        m.productiveOpenings < m.openingMoves &&
        m.forks >= 8 &&
        m.parallelForks >= 3 &&
        m.dependencyDepth >= 20 + difficulty * 2 &&
        m.remoteStops >= 2 &&
        m.solvable &&
        replay(level, m.solution).done
      ) {
        levels[id - 1] = {
          ...level,
          height,
          id,
          shape,
          scale,
          version: CATALOG_VERSION,
        };
        accepted = true;
      }
    }
  }
  if (!accepted) throw Error(`第 ${id} 关 ${shape} 未达到难度或覆盖率要求`);
  if (id % 25 === 0) console.info("已校验关卡", id);
}
// Publish only after every board passes replay.
writeFileSync("data/.shapes.next.json", JSON.stringify(levels));
renameSync("data/.shapes.next.json", "data/levels-shapes.json");
