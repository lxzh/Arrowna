// The daily rollover follows Beijing time, independent of the device or
// deployment timezone. Daily rewards follow wall time even during pauses.
const DAY_MS = 86400000;
const OFFSET = 8 * 3600000;
export const HINT_LIMIT = 3;
export const BASE_ENERGY = 10;
export type Wallet = {
  tickets: number;
  claimedAt: number;
  previousClaim: number;
};
export const emptyWallet: Wallet = {
  tickets: 0,
  claimedAt: 0,
  previousClaim: 0,
};

export function rewardDay(now: number) {
  return Math.floor((now + OFFSET) / DAY_MS);
}
export function dayStart(now: number) {
  return rewardDay(now) * DAY_MS - OFFSET;
}
export function checkedIn(wallet: Wallet, now: number) {
  return (
    wallet.claimedAt > 0 &&
    wallet.claimedAt >= dayStart(now) &&
    wallet.claimedAt <= now
  );
}

// Guest practice uses the same calendar and limits as registered play.
export function claimDaily(wallet: Wallet, now: number): Wallet {
  if (wallet.claimedAt >= dayStart(now)) return wallet;
  return {
    tickets: wallet.tickets + 1,
    claimedAt: now,
    previousClaim: wallet.claimedAt,
  };
}

// A single hit is only a candidate. It has a timestamp but no combo count.
const START_WINDOW_MS = 3000;
export type Combo = {
  last: number;
  count: number;
  best: number;
};
export function comboDeadline(last: number, wallet: Wallet) {
  const base = last + BASE_ENERGY * 1000;
  const midnight = dayStart(last) + DAY_MS;
  // A bonus claimed during an active window may extend it. A late claim
  // never restarts an expired streak, nor does yesterday's bonus carry over.
  const bonus = [wallet.claimedAt, wallet.previousClaim].some(
    (claim) =>
      claim > 0 && claim >= dayStart(last) && claim < midnight && claim < base,
  );
  return bonus ? Math.max(base, Math.min(midnight, base + 1000)) : base;
}

// Undo, loss of the final heart and untimed moves invalidate both an
// active chain and a pending first hit, without losing the round record.
export function resetCombo(best = 0): Combo {
  return { last: 0, count: 0, best };
}

export function extendCombo(combo: Combo, at: number, wallet: Wallet): Combo {
  if (!at) return resetCombo(combo.best);
  const gap = at - combo.last;
  let count = 0;
  if (combo.last && gap >= 0) {
    // The short window only gates the first pair. After expiry this
    // hit becomes a fresh candidate, even if the prior chain was long.
    if (combo.count >= 2) {
      if (at < comboDeadline(combo.last, wallet)) count = combo.count + 1;
    } else if (gap <= START_WINDOW_MS) count = 2;
  }
  return { last: at, count, best: Math.max(combo.best, count) };
}
