import { createClient, type Client } from "@libsql/client";
import { mkdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { cloudConfig } from "./config.ts";
import { CATALOG_VERSION } from "../shared/game.ts";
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
CREATE TABLE IF NOT EXISTS rate_limits(key TEXT PRIMARY KEY,hits INTEGER NOT NULL,expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS catalog_state(id INTEGER PRIMARY KEY CHECK(id=1),version INTEGER NOT NULL);
`);
  const tx = await db.transaction("write");
  try {
    const stored = (
      await tx.execute("SELECT version FROM catalog_state WHERE id=1")
    ).rows[0];
    if (stored && Number(stored.version) > CATALOG_VERSION)
      throw Error("数据库关卡版本高于当前服务，请更新部署");
    if (!stored || Number(stored.version) < CATALOG_VERSION) {
      // Preserve completed levels, scores, accounts and certificates. Only abandon
      // in-progress traces whose arrow IDs now refer to different puzzles.
      await tx.execute("UPDATE runs SET finished=-1 WHERE finished=0");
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
