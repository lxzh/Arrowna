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
import { canRemove, CATALOG_VERSION } from "../shared/game.ts";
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
    // Public reads restore the device slot, whereas a signed-in player
    // always resumes the account's board without starting the round.
    const guest = await device.call("bootstrap?level=360&tier=4");
    assert.equal(guest.data.profile, null);
    assert.equal(guest.data.level.id, 360);
    assert.ok(guest.data.level.shape);
    const restored = await alice.call("bootstrap?level=360&tier=4");
    assert.equal(restored.data.profile.active, null);
    assert.equal(restored.data.level.id, 1);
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
    // A stale silhouette client must reload before starting a replacement board.
    assert.equal(
      (await alice.call("run?tier=4", { level: 1, catalogVersion: 6 })).status,
      409,
    );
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
    // A replay still has a per-attempt record without a second ranking entry.
    const repeated = (
      await db.execute({
        sql: "SELECT finished,best_combo_count FROM runs WHERE id=?",
        args: [replayRun.id],
      })
    ).rows[0];
    assert.equal(repeated.finished, 2);
    assert.equal(repeated.best_combo_count, 0);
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
    assert.equal((await alice.call("level?id=1&tier=5")).status, 400);
    for (const tier of [1, 2, 3, 4] as const) {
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
    // Daily rewards belong to the account, including across concurrent
    // devices playing different tiers. Only one claim can be credited.
    const claims = await Promise.all([
      alice.call("checkin", {}),
      device.call("checkin?tier=3", {}),
    ]);
    assert.equal(claims.filter((c) => c.data.claimed).length, 1);
    assert.equal((await device.call("me?tier=2")).data.wallet.tickets, 1);
    const attempt = (await alice.call("run", { level: 1 })).data;
    const save = (trace: unknown[], revision = 0, times?: number[]) =>
      alice.call("save", { id: attempt.id, trace, times, revision });
    const blocked = level.arrows.find((a) => !canRemove(level, a.id, []))!.id;
    const lost = ["hint", "hint", "hint", blocked, blocked, blocked];
    assert.equal((await save(Array(4).fill("hint"))).status, 400);
    assert.equal((await save(["revive"])).status, 400);
    assert.equal((await save([...lost, "revive"])).status, 400);
    const times = lost.map(() => attempt.started);
    assert.equal((await save(lost, 0, times)).status, 200);
    const revived = [...lost, "revive"];
    const spent = await save(revived, 1);
    assert.equal(spent.data.profile.wallet.tickets, 0);
    // A lost response can be retried without spending again.
    assert.equal((await save(revived, 1)).data.revision, 2);
    const again = [...revived, blocked];
    assert.equal((await save(again, 2)).status, 200);
    assert.equal((await save([...again, "revive"], 3)).status, 409);
    assert.equal((await device.call("checkin", {})).data.wallet.tickets, 0);
    // Simulate the next reward day without changing the system clock.
    await db.execute({
      sql: "UPDATE wallets SET claimed_at=claimed_at-86400000 WHERE user_id=?",
      args: [uid],
    });
    assert.equal((await alice.call("checkin", {})).data.wallet.tickets, 1);
    await db.execute({
      sql: "UPDATE runs SET started_at=started_at-200000 WHERE id=?",
      args: [attempt.id],
    });
    const lateRevive = await save([...again, "revive"], 3);
    assert.equal(lateRevive.data.expired, true);
    assert.equal(lateRevive.data.profile.wallet.tickets, 1);
    // Record the longest chain with the win, preserving saved times.
    const fresh = (await alice.call("run", { level: 1, reset: true })).data;
    await db.execute({
      sql: "UPDATE runs SET started_at=started_at-5000 WHERE id=?",
      args: [fresh.id],
    });
    const stamps = solution.map((_, i) =>
      i ? fresh.started : fresh.started - 3000,
    );
    const first = {
      id: fresh.id,
      revision: 0,
      trace: solution.slice(0, 1),
      times: stamps.slice(0, 1),
    };
    assert.equal((await alice.call("save", first)).status, 200);
    assert.equal(
      (
        await alice.call("save", {
          ...first,
          revision: 1,
          times: [fresh.started],
        })
      ).status,
      400,
    );
    const timed = await alice.call("save", {
      id: fresh.id,
      trace: solution,
      times: stamps,
      revision: 1,
    });
    assert.equal(timed.data.profile.completed[0].bestCombo, solution.length);
    // Drive the server clock past the unpaused deadline. The second
    // device must see the same pause and cannot append moves until resume.
    const realNow = Date.now;
    let now = realNow();
    Date.now = () => now;
    try {
      const round = (await alice.call("run", { level: 2 })).data;
      const order = solveLevel(getLevel(2));
      now += 1000;
      const stop = {
        id: round.id,
        revision: 0,
        trace: order.slice(0, 2),
        times: [now - 500, now],
        paused: true,
      };
      const freeze = await alice.call("save", stop);
      assert.equal(freeze.data.pause.at, now);
      now += 300000;
      assert.equal(
        (await device.call("run", { level: 2 })).data.pause.at,
        freeze.data.pause.at,
      );
      assert.equal((await alice.call("save", stop)).data.revision, 1);
      const resume = { ...stop, revision: 1, paused: false };
      assert.equal(
        (await device.call("save", { ...resume, trace: order })).status,
        409,
      );
      const continued = await device.call("save", resume);
      assert.deepEqual(continued.data.pause, { at: null, gaps: { 2: 300000 } });
      now += 2000;
      assert.equal((await device.call("save", resume)).data.revision, 2);
      // Only active time counts. Client-supplied pause durations are ignored.
      const result = await device.call("save", {
        id: round.id,
        revision: 2,
        trace: order,
        times: [...stop.times, ...order.slice(2).map(() => now)],
        pause: { at: now, gaps: { 2: 999999 } },
      });
      const record = result.data.profile.completed.find(
        (r: { level: number }) => r.level === 2,
      );
      assert.equal(record.elapsed, 3000);
      assert.equal(record.bestCombo, order.length);
      const expired = (await alice.call("run", { level: 3 })).data;
      now += 180000;
      const denied = await alice.call("save", {
        id: expired.id,
        trace: [],
        revision: 0,
        paused: true,
      });
      assert.equal(denied.data.expired, true);
      assert.equal(denied.data.pause.at, null);
    } finally {
      Date.now = realNow;
    }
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
