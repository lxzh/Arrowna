import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { database } from "../server/db.ts";
import { createApi } from "../server/app.ts";
import { getLevel } from "../server/catalog.ts";
import { CATALOG_VERSION } from "../shared/game.ts";
import { solveLevel } from "../server/level-analysis.ts";
test("accounts, authoritative progress, cross-device resume, ranking, certificate and restart", async () => {
  const dir = mkdtempSync(join(tmpdir(), "arrowna-")),
    db = database(`file:${join(dir, "test.db")}`),
    api = createApi(db);
  const server = createServer((req, res) => {
    void api.handle(req, res);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address() as { port: number },
    url = `http://127.0.0.1:${address.port}`;
  function client() {
    let cookie = "";
    return {
      async call(route: string, body?: unknown) {
        const r = await fetch(`${url}/api/${route}`, {
          method: body ? "POST" : "GET",
          headers: { "Content-Type": "application/json", Cookie: cookie },
          body: body
            ? JSON.stringify({
                catalogVersion: CATALOG_VERSION,
                ...(body as object),
              })
            : undefined,
        });
        if (r.headers.get("set-cookie"))
          cookie = r.headers.get("set-cookie")!.split(";")[0];
        return { status: r.status, data: await r.json() };
      },
      get cookie() {
        return cookie;
      },
    };
  }
  try {
    const alice = client(),
      bob = client(),
      device = client();
    assert.equal(
      (await alice.call("save", { id: "fake", trace: [], revision: 0 })).status,
      401,
    );
    assert.equal(
      (await alice.call("register", { username: "a", password: "12345678" }))
        .status,
      400,
    );
    const auth = await alice.call("register", {
      username: "alice",
      name: "小叶",
      password: "test-password-1",
    });
    assert.equal(auth.status, 200);
    assert.ok(auth.data.id);
    assert.equal(auth.data.unlocked, 1);
    const stored = (await db.execute("SELECT password FROM users")).rows[0];
    assert.ok(!String(stored.password).includes("test-password"));
    assert.equal(
      (
        await bob.call("register", {
          username: "alice",
          password: "test-password-2",
        })
      ).status,
      409,
    );
    assert.equal(
      (await device.call("login", { username: "alice", password: "incorrect" }))
        .status,
      401,
    );
    assert.equal(
      (
        await device.call("login", {
          username: "alice",
          password: "test-password-1",
        })
      ).status,
      200,
    );
    assert.equal(
      (await alice.call("run", { level: 1, catalogVersion: 1 })).status,
      409,
    );
    assert.equal((await alice.call("run", { level: 2 })).status, 403);
    // A cached client must not bind an earlier puzzle to a fresh hard run.
    for (const catalogVersion of [2, 3, 4, 5]) {
      const staleCatalog = await alice.call("run?tier=3", {
        level: 1,
        catalogVersion,
      });
      assert.equal(staleCatalog.status, 409);
    }
    const level = getLevel(1),
      solution = solveLevel(level),
      run = (await alice.call("run", { level: 1 })).data;
    assert.equal(
      (await alice.call("save", { id: run.id, trace: [999], revision: 0 }))
        .status,
      400,
    );
    assert.equal(
      (
        await alice.call("save", {
          id: run.id,
          trace: solution,
          revision: 0,
          catalogVersion: 1,
        })
      ).status,
      409,
    );
    const half = solution.slice(0, 3);
    const partial = await alice.call("save", {
      id: run.id,
      trace: half,
      revision: 0,
    });
    assert.equal(partial.status, 200);
    assert.equal(partial.data.profile.unlocked, 1);
    const resume = (await device.call("run", { level: 1 })).data;
    assert.equal(resume.id, run.id);
    assert.deepEqual(resume.trace, half);
    assert.equal(resume.revision, 1);
    assert.equal(
      (await alice.call("save", { id: run.id, trace: solution, revision: 0 }))
        .status,
      409,
    );
    assert.equal(
      (await alice.call("save", { id: run.id, trace: [], revision: 1 })).status,
      400,
    );
    const win = await device.call("save", {
      id: run.id,
      trace: solution,
      revision: 1,
    });
    assert.equal(win.status, 200);
    assert.equal(win.data.profile.unlocked, 2);
    assert.equal(win.data.profile.completed.length, 1);
    const duplicate = await device.call("save", {
      id: run.id,
      trace: solution,
      revision: 1,
    });
    assert.equal(duplicate.status, 200);
    assert.equal(duplicate.data.profile.completed.length, 1);
    await bob.call("register", {
      username: "bob",
      name: "小雨",
      password: "test-password-2",
    });
    const br = (await bob.call("run", { level: 1 })).data;
    await bob.call("save", {
      id: br.id,
      trace: ["hint", ...solution],
      revision: 0,
    });
    const board = (await alice.call("leaderboard")).data;
    assert.equal(board.length, 2);
    assert.equal(board[0].name, "小叶");
    assert.ok(board[0].score > board[1].score);
    const replayRun = (await alice.call("run", { level: 1, reset: true })).data;
    await alice.call("save", {
      id: replayRun.id,
      trace: solution,
      revision: 0,
    });
    assert.equal((await alice.call("me")).data.completed.length, 1);
    // A reset invalidates the previous device's run, so it cannot overwrite the new one.
    const stale = (await alice.call("run", { level: 2 })).data;
    const reset = (await device.call("run", { level: 2, reset: true })).data;
    assert.notEqual(stale.id, reset.id);
    assert.equal(
      (
        await alice.call("save", {
          id: stale.id,
          trace: [solveLevel(getLevel(2))[0]],
          revision: 0,
        })
      ).status,
      409,
    );
    // Resuming on a different device never starts a new 180-second clock.
    assert.equal(
      (await alice.call("run", { level: 2 })).data.started,
      reset.started,
    );
    const oldStart = Date.now() - 180001;
    await db.execute({
      sql: "UPDATE runs SET started_at=? WHERE id=?",
      args: [oldStart, reset.id],
    });
    const late = await device.call("save", {
      id: reset.id,
      trace: solveLevel(getLevel(2)),
      revision: 0,
    });
    assert.equal(late.status, 200);
    assert.equal(late.data.expired, true);
    assert.equal(late.data.profile.unlocked, 2);
    assert.deepEqual(late.data.trace, []);
    const durable = (
      await db.execute({
        sql: "SELECT finished,score,trace FROM runs WHERE id=?",
        args: [reset.id],
      })
    ).rows[0];
    assert.equal(durable.finished, 0);
    assert.equal(durable.score, 0);
    assert.equal(durable.trace, "[]");
    assert.equal(
      (await alice.call("run", { level: 2 })).data.started,
      oldStart,
    );
    const retry = (await alice.call("run", { level: 2, reset: true })).data;
    assert.notEqual(retry.id, reset.id);
    assert.ok(retry.started > oldStart + 180000);
    const inTime = await alice.call("save", {
      id: retry.id,
      trace: solveLevel(getLevel(2)),
      revision: 0,
    });
    assert.equal(inTime.data.profile.unlocked, 3);
    await db.execute({
      sql: "UPDATE runs SET started_at=? WHERE id=?",
      args: [oldStart, retry.id],
    });
    // Retrying a previously accepted result after the deadline remains idempotent.
    assert.equal(
      (
        await alice.call("save", {
          id: retry.id,
          trace: solveLevel(getLevel(2)),
          revision: 0,
        })
      ).data.profile.completed.length,
      2,
    );
    assert.equal((await alice.call("restart", {})).status, 403);
    const csrf = await fetch(`${url}/api/logout`, {
      method: "POST",
      headers: {
        Origin: "https://evil.example",
        "Content-Type": "application/json",
        Cookie: alice.cookie,
      },
      body: "{}",
    });
    assert.equal(csrf.status, 403);
    // Seed prior verified completions to exercise the real final-level transaction.
    const uid = auth.data.id;
    await db.batch(
      Array.from({ length: 997 }, (_, i) => ({
        sql: "INSERT INTO runs(id,user_id,level,cycle,finished,started_at,updated_at,score) VALUES(?,?,?,1,1,?,?,100)",
        args: [randomUUID(), uid, i + 3, Date.now(), Date.now()],
      })),
      "write",
    );
    await db.execute({
      sql: "UPDATE users SET unlocked=1000 WHERE id=?",
      args: [uid],
    });
    const last = (await alice.call("run", { level: 1000 })).data;
    const finish = await alice.call("save", {
      id: last.id,
      trace: solveLevel(getLevel(1000)),
      revision: 0,
    });
    assert.equal(finish.status, 200);
    assert.equal(finish.data.profile.completed.length, 1000);
    assert.equal(finish.data.profile.certificates.length, 1);
    assert.equal(finish.data.profile.unlocked, 1001);
    const restarted = await alice.call("restart", {});
    assert.equal(restarted.status, 200);
    assert.equal(restarted.data.cycle, 2);
    assert.equal(restarted.data.unlocked, 1);
    assert.equal(restarted.data.completed.length, 0);
    assert.equal(restarted.data.certificates.length, 1);
    assert.equal((await alice.call("leaderboard")).data[0].completed, 1000);
    // The same account can play level one in each tier simultaneously.
    // A run ID from another slot must never be replayed against this board.
    assert.equal((await alice.call("level?id=1&tier=4")).status, 400);
    for (const tier of [1, 2, 3] as const) {
      const suffix = `?tier=${tier}`;
      const slot = (await alice.call("me" + suffix)).data;
      assert.equal(slot.unlocked, 1);
      assert.equal(slot.certificates.length, 0);
      assert.equal(
        (await alice.call("run" + suffix, { level: 2 })).status,
        403,
      );
      const run = (await alice.call("run" + suffix, { level: 1 })).data;
      const level = (await alice.call("level" + suffix + "&id=1")).data;
      const trace = solveLevel(level);
      const partial = { id: run.id, revision: 0, trace: trace.slice(0, tier) };
      assert.equal((await alice.call("save", partial)).status, 404);
      assert.equal((await alice.call("save" + suffix, partial)).status, 200);
      const resumed = (await device.call("me" + suffix)).data.active;
      assert.deepEqual(resumed.trace, partial.trace);
      assert.equal(resumed.started, run.started);
      // A new tier must still be playable beyond the beginner deadline.
      await db.execute({
        sql: "UPDATE runs SET started_at=? WHERE id=?",
        args: [Date.now() - 190000, run.id],
      });
      const result = await device.call("save" + suffix, {
        ...partial,
        revision: 1,
        trace,
      });
      assert.equal(result.data.profile.unlocked, 2);
      assert.equal(
        (await alice.call("leaderboard" + suffix)).data[0].completed,
        1,
      );
    }
    assert.equal((await alice.call("me")).data.unlocked, 1);
    assert.equal((await alice.call("me?tier=1")).data.unlocked, 2);
    // A second certificate for cycle one must coexist with the original
    // beginner award. Restarting that tier cannot reset a neighboring slot.
    await db.execute({
      sql: "INSERT INTO runs(id,user_id,tier,level,cycle,finished,started_at,updated_at,score) SELECT 'hard-'||id,user_id,3,level,cycle,finished,started_at,updated_at,score FROM runs WHERE user_id=? AND tier=0 AND finished=1 AND level BETWEEN 2 AND 999",
      args: [uid],
    });
    await db.execute({
      sql: "UPDATE tier_progress SET unlocked=1000 WHERE id=? AND tier=3",
      args: [uid],
    });
    const finalRun = (await alice.call("run?tier=3", { level: 1000 })).data;
    const award = await alice.call("save?tier=3", {
      id: finalRun.id,
      revision: 0,
      trace: solveLevel(getLevel(1000, 3)),
    });
    assert.equal(award.data.profile.certificates.length, 1);
    assert.notEqual(
      award.data.profile.certificates[0].id,
      finish.data.profile.certificates[0].id,
    );
    assert.equal((await alice.call("restart?tier=3", {})).data.cycle, 2);
    assert.equal((await alice.call("me?tier=2")).data.unlocked, 2);
    await alice.call("logout", {});
    assert.equal((await alice.call("me")).data, null);
    // A second connection sees committed durable records, independent of API memory.
    const db2 = database(`file:${join(dir, "test.db")}`);
    assert.equal(
      Number(
        (await db2.execute("SELECT COUNT(*) AS n FROM certificates")).rows[0].n,
      ),
      2,
    );
    db2.close();
  } finally {
    server.close();
    await once(server, "close");
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
