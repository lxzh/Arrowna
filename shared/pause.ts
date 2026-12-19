// Each gap belongs to the position between two actions. A second pause at
// the same position adds to that gap without growing the action log.
export type PauseClock = {
  at: number | null;
  gaps: Record<number, number>;
};
export const runningClock: PauseClock = { at: null, gaps: {} };

export function pausedDuration(clock: PauseClock = runningClock) {
  return Object.values(clock.gaps).reduce((sum, gap) => sum + gap, 0);
}

// Pass wall time from the timing authority: the server for account runs,
// the browser for guests. Repeated requests never restart a running gap.
export function changePause(
  clock: PauseClock,
  paused: boolean,
  index: number,
  now: number,
): PauseClock {
  if (paused === (clock.at !== null)) return clock;
  if (clock.at === null) return { ...clock, at: now };
  const duration = Math.max(0, now - clock.at);
  return {
    at: null,
    gaps: { ...clock.gaps, [index]: (clock.gaps[index] ?? 0) + duration },
  };
}
