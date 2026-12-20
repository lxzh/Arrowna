import levels from "../data/levels.json" with { type: "json" };
import { readFileSync } from "node:fs";
import {
  CATALOG_VERSION,
  compatibleCatalog,
  isTier,
  TOTAL_LEVELS,
  TIERS,
  type Tier,
  type Level,
} from "../shared/game.ts";

// Preserve the original public catalog and 1-based IDs within each tier.
export const catalog = (levels as Level[]).map((level) =>
  compatibleCatalog(level.version, 0)
    ? { ...level, version: CATALOG_VERSION }
    : level,
);
// Parse the large portrait catalog as data, avoiding millions of TypeScript
// syntax nodes during compilation. The deployment includes all JSON files.
const extra = JSON.parse(
  readFileSync(new URL("../data/levels-extra.json", import.meta.url), "utf8"),
) as Level[][];
// Rectangular boards retain their serialized IDs. Serve a consistent
// client version without rewriting unchanged rectangular layouts.
for (const [index, levels] of extra.entries()) {
  const tier = index + 1;
  if (isTier(tier))
    for (const level of levels)
      if (compatibleCatalog(level.version, tier)) level.version = CATALOG_VERSION;
}
// Keep silhouette releases independent of the rectangular catalogs.
const shapes = JSON.parse(
  readFileSync(new URL("../data/levels-shapes.json", import.meta.url), "utf8"),
) as Level[];
export const catalogs: Level[][] = [catalog, ...extra, shapes];
if (
  catalogs.length !== TIERS.length ||
  catalogs.some(
    (items) =>
      items.length !== TOTAL_LEVELS ||
      items.some(
        (level, i) => level.id !== i + 1 || level.version !== CATALOG_VERSION,
      ),
  )
)
  throw Error("关卡库版本或数量不匹配，请重新生成并完整部署");
export function getLevel(id: number, tier: Tier = 0) {
  if (!Number.isInteger(id) || id < 1 || id > TOTAL_LEVELS || !catalogs[tier])
    throw Error("关卡不存在");
  return catalogs[tier][id - 1];
}
