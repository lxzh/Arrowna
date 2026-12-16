/** Acceptance gates for the rebuilt catalog, independent of raw board size. */
export function qualityTarget(difficulty: number, chapter = 0) {
  return {
    maxInitialFreeRatio: [0.2, 0.18, 0.17, 0.16, 0.15][difficulty],
    minInwardRatio: [0.5, 0.52, 0.54, 0.56, 0.58][difficulty],
    minDependencyDepth: 9 + difficulty * 3 + Math.min(2, chapter),
    minCoverage: [0.82, 0.8, 0.77, 0.74, 0.72][difficulty],
  };
}

// Separate depth bands keep a tier change meaningful even at chapter boundaries.
// Depth counts simultaneous removal waves, independent of any one play order.
export function tierTarget(tier: number, difficulty: number) {
  return {
    size: tier === 3 ? 36 : [0, 19, 26][tier] + Number(difficulty >= 3),
    height: tier === 3 ? 53 : undefined,
    openings: 4 - tier,
    minDepth: [0, 32, 52, 148][tier] + difficulty,
    maxDepth: [0, 45, 77, 170][tier],
    minInward: [0, 0.56, 0.58, 0.62][tier],
    minCoverage: tier === 3 ? 0.9 : 0.8,
    minTurning: tier === 3 ? 0.7 : 0.75,
    // Count arrows, including the first one in the local sequence.
    maxRun: 7 - tier,
    minFar: 0.28,
    minRemote: 0.21,
    // Only a forced solution has a single winding direction to constrain.
    maxWinding: tier === 3 ? 14 : Infinity,
    maxStraight: tier === 3 ? 6 : Infinity,
    minArrows: [0, 48, 70, 148][tier],
    maxArrows: [0, 62, 92, 170][tier],
  };
}
