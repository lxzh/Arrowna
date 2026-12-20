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

test("tier migration preserves a live v2 board and a certificate from the old schema", async () => {
  const dir = mkdtempSync(join(tmpdir(), "arrowna-slots-"));
  const db = database(`file:${join(dir, "legacy.db")}`);
  try {
    // The old inline certificate key disallowed matching cycle numbers.
    // Populate the original tables before running any new initialization.
    await db.executeMultiple(`
      CREATE TABLE users(id TEXT PRIMARY KEY,username TEXT,display_name TEXT,password TEXT,unlocked INTEGER,cycle INTEGER,created_at INTEGER);
      INSERT INTO users VALUES('u','legacy','玩家','hash',42,2,10);
      CREATE TABLE runs(id TEXT PRIMARY KEY,user_id TEXT,level INTEGER,cycle INTEGER,trace TEXT,revision INTEGER,finished INTEGER,started_at INTEGER,elapsed INTEGER,score INTEGER,stars INTEGER,updated_at INTEGER);
      INSERT INTO runs VALUES('r','u',42,2,'[5]',1,0,1234,0,0,0,1240);
      CREATE TABLE certificates(id TEXT PRIMARY KEY,user_id TEXT,cycle INTEGER,name TEXT,issued_at INTEGER,UNIQUE(user_id,cycle));
      INSERT INTO certificates VALUES('c','u',1,'玩家',100);
      CREATE TABLE catalog_state(id INTEGER PRIMARY KEY,version INTEGER);
      INSERT INTO catalog_state VALUES(1,2);
    `);
    await initialize(db);
    await initialize(db);
    const run = (await db.execute("SELECT * FROM runs WHERE id='r'")).rows[0];
    assert.equal(run.tier, 0);
    assert.equal(run.started_at, 1234);
    assert.equal(run.trace, "[5]");
    assert.equal(run.finished, 0);
    // Simulate an existing four-tier installation with active runs sharing
    // a level number. Only traces on the rebuilt boards must be retired.
    await db.executeMultiple(`
      UPDATE catalog_state SET version=5;
      INSERT INTO runs(id,user_id,tier,level,cycle,trace,finished,started_at,updated_at)
        VALUES('h','u',3,42,2,'[5]',0,1234,1240),('m','u',1,41,2,'[6]',1,1234,1240);
    `);
    await initialize(db);
    const rows = (await db.execute("SELECT id,finished FROM runs ORDER BY id"))
      .rows;
    assert.deepEqual(
      rows.map((row) => [row.id, row.finished]),
      [
        ["h", -1],
        ["m", 1],
        ["r", 0],
      ],
    );
    // A v6 upgrade must preserve a live hard board, even when the player
    // also has an unfinished silhouette puzzle with the same level number.
    await db.executeMultiple(`
      UPDATE catalog_state SET version=6;
      UPDATE runs SET finished=0 WHERE id='h';
      INSERT INTO runs(id,user_id,tier,level,cycle,trace,finished,started_at,updated_at)
        VALUES('s','u',4,42,2,'[7]',0,1234,1240),('w','u',4,41,2,'[6]',1,1234,1240);
    `);
    await initialize(db);
    const migrated = await db.execute(
      "SELECT id,finished FROM runs ORDER BY id",
    );
    assert.deepEqual(
      migrated.rows.map((row) => [row.id, row.finished]),
      [
        ["h", 0],
        ["m", 1],
        ["r", 0],
        ["s", -1],
        ["w", 1],
      ],
    );
    await db.execute("INSERT INTO certificates VALUES('d','u',1,'玩家',200,3)");
    assert.equal(
      (await db.execute("SELECT id FROM certificates WHERE tier=0")).rows[0].id,
      "c",
    );
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
