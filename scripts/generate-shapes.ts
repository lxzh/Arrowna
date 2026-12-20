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
  const scale = 19 + Math.floor(set / 4) + difficulty * 2;
  const { size, height, mask } = shapeMask(shape, scale);
  const area = mask.reduce((sum, value) => sum + value, 0);
  // Pick the densest playable layout. Thin tips and isolated pockets
  // are especially sensitive to the first few paths.
  let best = 0;
  for (let attempt = 0; attempt < 40 && best < area * 0.98; attempt++) {
    const seed = Math.imul(id * 100 + attempt, 104729);
    const level = generateCandidate(size, difficulty, seed, 0, height, mask);
    const filled = level.arrows.reduce((sum, a) => sum + a.points.length, 0);
    if (filled > best) {
      // Hide the construction order before measuring route choices.
      level.arrows.sort(
        (a, b) => Math.sin(seed + a.id) - Math.sin(seed + b.id),
      );
      level.arrows.forEach((arrow, index) => (arrow.id = index));
      const m = analyzeLevel(level);
      if (
        m.openingMoves >= 2 &&
        m.forks &&
        m.dependencyDepth >= 4 &&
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
        best = filled;
      }
    }
  }
  if (best < area * 0.9)
    throw Error(`第 ${id} 关 ${shape} 填充不足 ${best}/${area}`);
  if (id % 100 === 0) console.info("已校验关卡", id);
}
// Publish only after every board passes replay.
writeFileSync("data/.shapes.next.json", JSON.stringify(levels));
renameSync("data/.shapes.next.json", "data/levels-shapes.json");
