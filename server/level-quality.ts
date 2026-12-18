/** Acceptance gates for the rebuilt catalog, independent of raw board size. */
export function qualityTarget(difficulty: number, chapter = 0) {
  return {
    maxInitialFreeRatio: [0.2, 0.18, 0.17, 0.16, 0.15][difficulty],
    minInwardRatio: [0.5, 0.52, 0.54, 0.56, 0.58][difficulty],
    minDependencyDepth: 9 + difficulty * 3 + Math.min(2, chapter),
    minCoverage: [0.82, 0.8, 0.77, 0.74, 0.72][difficulty],
  };
}

// Larger boards require longer dependency chains, even with parallel exits.
// Depth counts simultaneous removal waves, independent of any one play order.
export function tierTarget(tier: number, difficulty: number) {
  return {
    size: tier === 3 ? 36 : [0, 19, 26][tier] + Number(difficulty >= 3),
    height: tier === 3 ? 53 : undefined,
    // Limit total openings but keep both immediate and delayed routes.
    // The exact count depends on the intersections on each finished board.
    minOpenings: tier === 3 ? 3 : 2,
    maxOpenings: tier === 3 ? 11 : 9,
    minDepth: [0, 15, 26, 50][tier] + difficulty,
    maxDepth: [0, 29, 48, 95][tier],
    minInward: [0, 0.5, 0.52, 0.58][tier],
    minCoverage: tier === 3 ? 0.9 : 0.8,
    minTurning: tier === 3 ? 0.63 : 0.6,
    // Count arrows, including the first one in the local sequence.
    maxRun: tier === 3 ? 10 : 8,
    // Require real forks after the opening and a mix of short and long runs.
    // A remote option must survive at least two moves before it counts.
    minForks: [0, 6, 10, 22][tier],
    // Count occasions, not pairs within the same unlock.
    minParallel: [0, 3, 5, 11][tier],
    minParallelOptions: [0, 7, 10, 23][tier],
    // A stop forces another search if even the nearest waiting head
    // is distant. Multiple unlocks and stops must occur within one level.
    minRemoteStops: tier * 2,
    minBursts: tier,
    // A lane switch can keep the same direction. Limit actual serial
    // dependencies separately from the overall run of headings.
    maxInline: 4,
    maxInlineRatio: 0.25,
    minStopRatio: 0.24,
    minDelayed: tier,
    minReturns: tier,
    minLocalReturns: tier === 3 ? 1 : 0,
    minLongRuns: tier === 3 ? 1 : 0,
    minSingleRuns: 4,
    minFar: tier === 3 ? 0.21 : 0.23,
    minRemote: 0.19,
    // Bound predictable spirals along the nearest available route.
    maxWinding: tier === 3 ? 7 : 8,
    maxStraight: 8,
    minArrows: [0, 48, 70, 148][tier],
    maxArrows: [0, 62, 92, 170][tier],
  };
}
