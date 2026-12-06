import levels from "../data/levels.json" with { type: "json" };
import { CATALOG_VERSION, TOTAL_LEVELS, type Level } from "../shared/game.ts";
export const catalog = levels as Level[];
if (
  catalog.length !== TOTAL_LEVELS ||
  catalog.some(
    (level, i) => level.id !== i + 1 || level.version !== CATALOG_VERSION,
  )
)
  throw Error("关卡库版本或数量不匹配，请重新生成并完整部署");
export function getLevel(id: number) {
  if (!Number.isInteger(id) || id < 1 || id > 1000) throw Error("关卡不存在");
  return catalog[id - 1];
}
