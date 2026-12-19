import { changePause, pausedDuration, runningClock } from "../shared/pause.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { replay, canRemove, type Action } from "../shared/game.ts";
import {
  claimDaily,
  checkedIn,
  comboDeadline,
  emptyWallet,
} from "../shared/rewards.ts";
import { getLevel } from "../server/catalog.ts";
import { solveLevel } from "../server/level-analysis.ts";

// Use the actual UTC instant of midnight in Beijing, independent of TZ.
const midnight = Date.parse("2026-12-19T16:00:00Z");
const level = getLevel(1);
const [a, b, c, d] = solveLevel(level);

test("daily tickets stack across midnight while energy expires", () => {
  const yesterday = claimDaily(emptyWallet, midnight - 60_000);
  assert.equal(claimDaily(yesterday, midnight - 1), yesterday);
  assert.equal(checkedIn(yesterday, midnight), false);
  assert.equal(comboDeadline(midnight, yesterday), midnight + 10_000);
  const today = claimDaily(yesterday, midnight);
  assert.equal(today.tickets, 2);
  assert.ok(checkedIn(today, midnight));
  assert.equal(comboDeadline(midnight, today), midnight + 11_000);
  // Replaying a round across the reset retains earlier valid bonus hits.
  assert.equal(comboDeadline(midnight - 30_000, today), midnight - 19_000);
  assert.equal(comboDeadline(midnight - 10_500, today), midnight);
  assert.equal(comboDeadline(midnight - 500, today), midnight + 9500);
  assert.equal(
    comboDeadline(midnight, claimDaily(emptyWallet, midnight + 10_000)),
    midnight + 10_000,
  );
});

test("the first pair has a three-second window, even on a bonus day", () => {
  const wallet = claimDaily(emptyWallet, midnight);
  const times = [0, 3001, 6001, 16001].map((n) => midnight + n);
  // A late second move can still become the first hit of a new pair.
  const single = replay(level, [a], { times }).combo;
  assert.deepEqual([single.count, single.best], [0, 0]);
  const slow = replay(level, [a, b], { times, wallet }).combo;
  assert.deepEqual([slow.count, slow.best], [0, 0]);
  const pair = replay(level, [a, b, c], { times }).combo;
  assert.deepEqual([pair.count, pair.best], [2, 2]);
  const expired = replay(level, [a, b, c, d], { times }).combo;
  assert.deepEqual([expired.count, expired.best], [0, 2]);
  const bonus = replay(level, [a, b, c, d], { times, wallet }).combo;
  assert.deepEqual([bonus.count, bonus.best], [3, 3]);
});

test("active chains refresh on successful hits only and retain the highest count", () => {
  const times = [0, 1000, 10999, 20998].map((n) => midnight + n);
  const active = replay(level, [a, b, c, d], { times }).combo;
  assert.deepEqual([active.count, active.best], [4, 4]);
  const expired = replay(level, [a, b, "hint", c], { times }).combo;
  assert.deepEqual([expired.count, expired.best], [0, 2]);
  // Undo cancels even the pending hit. Untimed traces cannot start a chain.
  const fast = [midnight, midnight + 1, midnight + 2];
  assert.equal(replay(level, [a, "undo", a], { times: fast }).combo.best, 0);
  assert.equal(replay(level, [a, b], { times: [0, midnight] }).combo.best, 0);
});

test("mistake marks accumulate by arrow until a fresh round", () => {
  const blocked = level.arrows.filter((x) => !canRemove(level, x.id, []));
  const [x, y] = blocked.map((arrow) => arrow.id);
  const trace: Action[] = [x, y, x, "revive", a, "undo"];
  assert.deepEqual(replay(level, trace).missed, new Set([x, y]));
  assert.equal(replay(level, []).missed.size, 0);
});

test("reviving restores one heart without clearing penalties or hint usage", () => {
  const blocked = level.arrows.find((x) => !canRemove(level, x.id, []))!.id;
  const lost: Action[] = ["hint", "hint", "hint", blocked, blocked, blocked];
  assert.equal(replay(level, lost).lives, 0);
  assert.throws(() => replay(level, ["revive"]));
  assert.throws(() => replay(level, [...lost, "revive", "hint"]));
  const revived = replay(level, [...lost, "revive"]);
  assert.deepEqual([revived.mistakes, revived.lives, revived.hints], [3, 1, 3]);
  assert.equal(replay(level, [...lost, "revive", blocked]).lives, 0);
  // Already accepted hints remain readable, but cannot grant more hints.
  const old: Action[] = ["hint", "hint", "hint", "hint"];
  assert.equal(replay(level, [...old, a], { accepted: 4 }).hints, 4);
  assert.throws(() => replay(level, [...old, "hint"], { accepted: 4 }));
});

test("pause gaps freeze both the first pair and an active chain", () => {
  const times = [0, 62000, 155000, 165000].map((ms) => midnight + ms);
  let pause = runningClock;
  // Multiple breaks between two arrows are combined at one trace index.
  for (const [index, start, end] of [
    [1, 500, 30500],
    [1, 31000, 61000],
    [2, 63000, 147000],
  ]) {
    pause = changePause(pause, true, index, midnight + start);
    pause = changePause(pause, false, index, midnight + end);
  }
  assert.equal(pausedDuration(pause), 144000);
  assert.equal(replay(level, [a, b, c], { times, pause }).combo.count, 3);
  // The first hit after the full post-resume window starts over.
  const final = replay(level, [a, b, c, d], { times, pause }).combo;
  assert.deepEqual([final.count, final.best], [0, 3]);
});
