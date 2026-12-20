import { readFileSync } from "node:fs";
import {
  CATALOG_VERSION,
  compatibleCatalog,
  TOTAL_LEVELS,
  isTier,
  type Tier,
  type Level,
} from "../shared/game.ts";

const [beginner, extra, shapes] = [
  new URL("../data/levels.json", import.meta.url),
  new URL("../data/levels-extra.json", import.meta.url),
  new URL("../data/levels-shapes.json", import.meta.url),
];
type Index = { bytes: Buffer; offsets: number[] };
const indexes = new Map<URL, Index>();
// Bound decoded geometry independently of player count. Hot levels are
// reused for trace validation; evicted entries can be decoded again.
const recent = new Map<number, Level>();
const capacity = 64;

function indexFor(file: URL) {
  const cached = indexes.get(file);
  if (cached) return cached;
  const bytes = readFileSync(file);
  const offsets: number[] = [];
  // Generated catalogs serialize id then size on each board. Arrow records
  // have no size field. Byte offsets stay valid for multi-byte motif names.
  const marker = Buffer.from(',"size":');
  for (
    let pos = bytes.indexOf(marker);
    pos >= 0;
    pos = bytes.indexOf(marker, pos + marker.length)
  )
    offsets.push(bytes.lastIndexOf("{", pos));
  const expected = file === extra ? 3 * TOTAL_LEVELS : TOTAL_LEVELS;
  if (offsets.length !== expected) {
    console.error("Catalog index mismatch", file.pathname, offsets.length);
    throw Error("关卡库数量不匹配，请重新生成并完整部署");
  }
  // The sentinel gives the last board the same upper bound as its neighbors.
  offsets.push(bytes.length);
  const index = { bytes, offsets };
  indexes.set(file, index);
  return index;
}

export function getLevel(id: number, tier: Tier = 0): Level {
  if (!Number.isInteger(id) || id < 1 || id > TOTAL_LEVELS || !isTier(tier))
    throw Error("关卡不存在");
  const key = tier * TOTAL_LEVELS + id;
  const hit = recent.get(key);
  if (hit) {
    recent.delete(key);
    recent.set(key, hit);
    return hit;
  }
  // The three rectangular tiers share a file, separated by array brackets.
  // Stop at the final object brace to exclude those separators.
  const grouped = tier >= 1 && tier <= 3;
  let file = extra;
  if (tier === 0) file = beginner;
  if (tier === 4) file = shapes;
  const row = (grouped ? (tier - 1) * TOTAL_LEVELS : 0) + id - 1;
  const { bytes, offsets } = indexFor(file);
  const end = bytes.lastIndexOf("}", offsets[row + 1] - 1) + 1;
  const level: Level = JSON.parse(bytes.toString("utf8", offsets[row], end));
  if (level.id !== id || !compatibleCatalog(level.version, tier)) {
    console.error("Catalog record mismatch", tier, id, level.version);
    throw Error("关卡库版本不匹配，请重新生成并完整部署");
  }
  level.version = CATALOG_VERSION;
  if (recent.size >= capacity) recent.delete(recent.keys().next().value!);
  recent.set(key, level);
  return level;
}
