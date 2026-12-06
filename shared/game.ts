export type Point = [number, number];
export type Arrow = { id: number; points: Point[]; color: number };
export type Level = {
  version?: number;
  id: number;
  size: number;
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
export const CATALOG_VERSION = 2;
export const TOTAL_LEVELS = 1000;
export const ROUND_DURATION_MS = 3 * 60 * 1000;
export function roundExpired(started: number, now = Date.now()) {
  return now >= started + ROUND_DURATION_MS;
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
export function canRemove(level: Level, id: number, removed: number[]) {
  const a = level.arrows.find((a) => a.id === id);
  if (!a || removed.includes(id)) return false;
  const [dx, dy] = direction(a),
    head = a.points.at(-1)!;
  const occupied = new Set(
    level.arrows
      .filter((a) => !removed.includes(a.id))
      .flatMap((a) => a.points.map((p) => p.join(","))),
  );
  for (
    let x = head[0] + dx, y = head[1] + dy;
    x >= 0 && y >= 0 && x < level.size && y < level.size;
    x += dx, y += dy
  )
    if (occupied.has(`${x},${y}`)) return false;
  return true;
}
export function available(level: Level, removed: number[]) {
  return level.arrows
    .filter((a) => canRemove(level, a.id, removed))
    .map((a) => a.id);
}
export function replay(level: Level, trace: Action[]): GameState {
  const s = initialState();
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
    if (canRemove(level, action, s.removed)) {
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
