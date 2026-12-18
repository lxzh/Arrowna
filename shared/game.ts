export type Point = [number, number];
export type Arrow = { id: number; points: Point[]; color: number };
export type Level = {
  version?: number;
  id: number;
  // Square catalogs omit height. The original size is the row width.
  size: number;
  height?: number;
  difficulty: number;
  arrows: Arrow[];
};
export type Action = number | "undo" | "hint";
export type GameState = {
  removed: number[];
  mistakes: number;
  hints: number;
  history: number[];
  done: boolean;
};
export const CATALOG_VERSION = 6;
// Beginner boards retain the same arrow IDs across catalogs 2 through 6.
// An absent version belongs to the incompatible original catalog.
export function compatibleCatalog(version: unknown, tier: Tier) {
  return (
    version === CATALOG_VERSION ||
    (CATALOG_VERSION === 6 &&
      tier === 0 &&
      (version === 2 || version === 3 || version === 4 || version === 5))
  );
}
export const TOTAL_LEVELS = 1000;
export const ROUND_DURATION_MS = 3 * 60 * 1000;
// Both the client countdown and the server settlement use the original
// start time. Switching slots must never grant extra seconds.
export function roundDuration(tier: Tier) {
  return [ROUND_DURATION_MS, 270000, 330000, 420000][tier];
}
export function roundExpired(
  started: number,
  now = Date.now(),
  tier: Tier = 0,
) {
  return now >= started + roundDuration(tier);
}
export const DIFFICULTIES = [
  "轻松入门",
  "渐入佳境",
  "进阶挑战",
  "烧脑时刻",
  "大师挑战",
];
export const COLORS = [
  "#64a69b",
  "#b49ad8",
  "#e5a7ad",
  "#e5c968",
  "#8eb5d0",
  "#a5b788",
  "#e9af7c",
];
export const initialState = (): GameState => ({
  removed: [],
  mistakes: 0,
  hints: 0,
  history: [],
  done: false,
});
export function direction(a: Arrow): Point {
  const p = a.points;
  const h = p[p.length - 1],
    b = p[p.length - 2];
  return [Math.sign(h[0] - b[0]), Math.sign(h[1] - b[1])];
}
// Trace validation revisits the same board for each action. Build the
// occupancy map once per replay, including the arrow itself for self-blocks.
// Undo changes the removed set only, never the immutable board geometry.
function occupancyFor(level: Level) {
  const cells = new Map<number, number>();
  for (const arrow of level.arrows) {
    for (const [x, y] of arrow.points) cells.set(y * level.size + x, arrow.id);
  }
  return cells;
}

export function canRemove(
  level: Level,
  id: number,
  removed: number[],
  cells = occupancyFor(level),
) {
  const a = level.arrows.find((a) => a.id === id);
  if (!a || removed.includes(id)) return false;
  const [dx, dy] = direction(a),
    head = a.points.at(-1)!;
  for (
    let x = head[0] + dx, y = head[1] + dy;
    x >= 0 && y >= 0 && x < level.size && y < (level.height ?? level.size);
    x += dx, y += dy
  ) {
    const owner = cells.get(y * level.size + x);
    if (owner !== undefined && !removed.includes(owner)) return false;
  }
  return true;
}
export function available(level: Level, removed: number[]) {
  const cells = occupancyFor(level);
  return level.arrows
    .filter((a) => canRemove(level, a.id, removed, cells))
    .map((a) => a.id);
}
export function replay(level: Level, trace: Action[]): GameState {
  const s = initialState();
  const cells = occupancyFor(level);
  for (const action of trace) {
    if (s.done || s.mistakes >= 3) throw new Error("本局已经结束");
    if (action === "hint") {
      s.hints++;
      continue;
    }
    if (action === "undo") {
      const id = s.history.pop();
      if (id === undefined) throw new Error("没有可撤销的操作");
      s.removed = s.removed.filter((x) => x !== id);
      continue;
    }
    if (
      !Number.isInteger(action) ||
      !level.arrows.some((a) => a.id === action) ||
      s.removed.includes(action)
    )
      throw new Error("无效的箭头");
    if (canRemove(level, action, s.removed, cells)) {
      s.removed.push(action);
      s.history.push(action);
    } else s.mistakes++;
    s.done = s.removed.length === level.arrows.length;
  }
  return s;
}
export function scoreFor(level: Level, s: GameState) {
  return Math.max(
    10,
    level.arrows.length * 10 +
      level.difficulty * 50 -
      s.mistakes * 30 -
      s.hints * 20,
  );
}
export function starsFor(s: GameState) {
  return s.mistakes === 0 && s.hints === 0 ? 3 : s.mistakes < 2 ? 2 : 1;
}

// Stable keys identify separate saves. Difficulty within a tier still
// determines the challenge badge and scoring for each individual level.
export const TIERS = ["初级", "中级", "高级", "困难"] as const;
export type Tier = 0 | 1 | 2 | 3;
export function isTier(value: unknown): value is Tier {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value < TIERS.length
  );
}
