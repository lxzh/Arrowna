import { createClient, type Client } from "@libsql/client";
import { mkdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { cloudConfig } from "./config.ts";
import {
  CATALOG_VERSION,
  compatibleCatalog,
  TIERS,
  isTier,
} from "../shared/game.ts";
export function database(url?: string) {
  const cloud = url ? null : cloudConfig();
  if (!url && !cloud) {
    const path = resolve(process.env.DATABASE_PATH || "data/arrowna.db");
    mkdirSync(dirname(path), { recursive: true });
    url = `file:${path}`;
  }
  return createClient(url ? { url } : cloud!);
}
export async function initialize(db: Client) {
  await db.executeMultiple(`
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,username TEXT UNIQUE NOT NULL,display_name TEXT NOT NULL,password TEXT NOT NULL,unlocked INTEGER NOT NULL DEFAULT 1,cycle INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id TEXT NOT NULL,expires INTEGER NOT NULL,FOREIGN KEY(user_id) REFERENCES users(id));
CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,level INTEGER NOT NULL,cycle INTEGER NOT NULL,trace TEXT NOT NULL DEFAULT '[]',revision INTEGER NOT NULL DEFAULT 0,finished INTEGER NOT NULL DEFAULT 0,started_at INTEGER NOT NULL,elapsed INTEGER NOT NULL DEFAULT 0,score INTEGER NOT NULL DEFAULT 0,stars INTEGER NOT NULL DEFAULT 0,updated_at INTEGER NOT NULL,FOREIGN KEY(user_id) REFERENCES users(id));
CREATE UNIQUE INDEX IF NOT EXISTS completed_once ON runs(user_id,cycle,level) WHERE finished=1;
CREATE INDEX IF NOT EXISTS runs_user ON runs(user_id,cycle,level,updated_at);
CREATE TABLE IF NOT EXISTS certificates(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,cycle INTEGER NOT NULL,name TEXT NOT NULL,issued_at INTEGER NOT NULL,UNIQUE(user_id,cycle),FOREIGN KEY(user_id) REFERENCES users(id));
CREATE TABLE IF NOT EXISTS tier_progress(id TEXT NOT NULL,tier INTEGER NOT NULL,unlocked INTEGER NOT NULL DEFAULT 1,cycle INTEGER NOT NULL DEFAULT 1,PRIMARY KEY(id,tier),FOREIGN KEY(id) REFERENCES users(id));
CREATE TABLE IF NOT EXISTS wallets(user_id TEXT PRIMARY KEY REFERENCES users(id),tickets INTEGER NOT NULL DEFAULT 0 CHECK(tickets>=0),claimed_at INTEGER NOT NULL DEFAULT 0,previous_claim INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS rate_limits(key TEXT PRIMARY KEY,hits INTEGER NOT NULL,expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS catalog_state(id INTEGER PRIMARY KEY CHECK(id=1),version INTEGER NOT NULL);
`);
  const tx = await db.transaction("write");
  try {
    // Existing saves belong to tier zero. Keep their version and live timer.
    // The old certificate uniqueness constraint is inline, so copy its rows
    // transactionally before replacing it with a per-tier constraint.
    const columns = (await tx.execute("PRAGMA table_info(runs)")).rows;
    // Keep all active traces. Empty timing data marks moves made before
    // combo recording was available, so they do not receive invented times.
    if (!columns.some((c) => c.name === "times")) {
      await tx.execute(
        "ALTER TABLE runs ADD COLUMN times TEXT NOT NULL DEFAULT '[]'",
      );
      console.info("Initialized run timing");
    }
    // An uninterrupted round needs no gaps. Keep its start and revision
    // intact when adding the clock to an existing database.
    if (!columns.some((c) => c.name === "pause")) {
      await tx.execute(
        `ALTER TABLE runs ADD COLUMN pause TEXT NOT NULL DEFAULT '{"at":null,"gaps":{}}'`,
      );
      console.info("Initialized round pause clocks");
    }
    if (!columns.some((c) => c.name === "best_combo_count")) {
      await tx.execute(
        "ALTER TABLE runs ADD COLUMN best_combo_count INTEGER NOT NULL DEFAULT 0",
      );
    }
    if (!columns.some((column) => column.name === "tier")) {
      await tx.execute(
        "ALTER TABLE runs ADD COLUMN tier INTEGER NOT NULL DEFAULT 0",
      );
      await tx.execute("DROP INDEX completed_once");
      await tx.execute("DROP INDEX runs_user");
      await tx.execute(
        "CREATE UNIQUE INDEX completed_once ON runs(user_id,tier,cycle,level) WHERE finished=1",
      );
      await tx.execute(
        "CREATE INDEX runs_user ON runs(user_id,tier,cycle,level,updated_at)",
      );
      await tx.execute(
        "ALTER TABLE certificates RENAME TO legacy_certificates",
      );
      await tx.execute(
        "CREATE TABLE certificates(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,cycle INTEGER NOT NULL,name TEXT NOT NULL,issued_at INTEGER NOT NULL,tier INTEGER NOT NULL DEFAULT 0,UNIQUE(user_id,tier,cycle),FOREIGN KEY(user_id) REFERENCES users(id))",
      );
      await tx.execute(
        "INSERT INTO certificates(id,user_id,cycle,name,issued_at) SELECT id,user_id,cycle,name,issued_at FROM legacy_certificates",
      );
      await tx.execute("DROP TABLE legacy_certificates");
      console.info("Initialized independent difficulty saves");
    }
    const stored = (
      await tx.execute("SELECT version FROM catalog_state WHERE id=1")
    ).rows[0];
    if (stored && Number(stored.version) > CATALOG_VERSION)
      throw Error("数据库关卡版本高于当前服务，请更新部署");
    if (!stored || Number(stored.version) < CATALOG_VERSION) {
      // Preserve completed levels, scores, accounts and certificates. Only abandon
      // in-progress traces whose arrow IDs now refer to different puzzles.
      // Apply the same per-tier compatibility rules as guest saves. A direct
      // upgrade from an older catalog may invalidate several tiers at once.
      const changed = TIERS.map((_, tier) => tier).filter(
        (tier) =>
          isTier(tier) && !compatibleCatalog(Number(stored?.version), tier),
      );
      const retired = await tx.execute({
        sql: `UPDATE runs SET finished=-1 WHERE finished=0 AND tier IN (${changed.map(() => "?").join(",")})`,
        args: changed,
      });
      console.info("Catalog migration", {
        version: CATALOG_VERSION,
        retired: retired.rowsAffected,
      });
      await tx.execute({
        sql: "INSERT INTO catalog_state(id,version) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET version=excluded.version",
        args: [CATALOG_VERSION],
      });
    }
    await tx.commit();
  } finally {
    tx.close();
  }
}
