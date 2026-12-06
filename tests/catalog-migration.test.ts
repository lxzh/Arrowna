import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { database, initialize } from "../server/db.ts";
import { CATALOG_VERSION } from "../shared/game.ts";
test("catalog upgrade abandons only old unfinished traces and is safe to repeat", async () => {
  const dir = mkdtempSync(join(tmpdir(), "arrowna-migration-")),
    db = database(`file:${join(dir, "test.db")}`);
  try {
    await initialize(db);
    await db.batch(
      [
        {
          sql: "INSERT INTO users(id,username,display_name,password,unlocked,cycle,created_at) VALUES(?,?,?,?,4,1,?)",
          args: ["u", "test_user", "Test", "hash", Date.now()],
        },
        {
          sql: "INSERT INTO runs(id,user_id,level,cycle,trace,finished,started_at,score,updated_at) VALUES(?,?,?,1,?,?,?,?,?)",
          args: ["completed", "u", 1, "[0,1]", 1, Date.now(), 300, Date.now()],
        },
        {
          sql: "INSERT INTO runs(id,user_id,level,cycle,trace,finished,started_at,score,updated_at) VALUES(?,?,?,1,?,?,?,?,?)",
          args: ["pending", "u", 4, "[0]", 0, Date.now(), 0, Date.now()],
        },
        {
          sql: "INSERT INTO certificates(id,user_id,cycle,name,issued_at) VALUES(?,?,1,?,?)",
          args: ["certificate", "u", "Test", Date.now()],
        },
        { sql: "UPDATE catalog_state SET version=1 WHERE id=1", args: [] },
      ],
      "write",
    );
    await initialize(db);
    assert.equal(
      (await db.execute("SELECT finished FROM runs WHERE id='pending'")).rows[0]
        .finished,
      -1,
    );
    assert.equal(
      (await db.execute("SELECT score FROM runs WHERE id='completed'")).rows[0]
        .score,
      300,
    );
    assert.equal(
      (await db.execute("SELECT unlocked FROM users")).rows[0].unlocked,
      4,
    );
    assert.equal(
      (await db.execute("SELECT COUNT(*) AS n FROM certificates")).rows[0].n,
      1,
    );
    assert.equal(
      (await db.execute("SELECT version FROM catalog_state")).rows[0].version,
      CATALOG_VERSION,
    );
    await db.execute({
      sql: "INSERT INTO runs(id,user_id,level,cycle,trace,finished,started_at,score,updated_at) VALUES(?,?,?,1,?,?,?,?,?)",
      args: ["new", "u", 4, "[]", 0, Date.now(), 0, Date.now()],
    });
    await initialize(db);
    assert.equal(
      (await db.execute("SELECT finished FROM runs WHERE id='new'")).rows[0]
        .finished,
      0,
    );
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
