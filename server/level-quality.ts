/** Acceptance gates for the rebuilt catalog, independent of raw board size. */
export function qualityTarget(difficulty: number, chapter = 0) {
  return {
    maxInitialFreeRatio: [0.2, 0.18, 0.17, 0.16, 0.15][difficulty],
    minInwardRatio: [0.5, 0.52, 0.54, 0.56, 0.58][difficulty],
    minDependencyDepth: 9 + difficulty * 3 + Math.min(2, chapter),
    minCoverage: [0.82, 0.8, 0.77, 0.74, 0.72][difficulty],
  };
}
