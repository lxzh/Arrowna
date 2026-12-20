import { test } from "node:test";
import assert from "node:assert/strict";
import { CATALOG_VERSION, canRemove, replay } from "../shared/game.ts";
import { solveLevel } from "../server/level-analysis.ts";
// Exercise the actual client synchronization queue against deterministic responses.
test("client batches rapid moves, retries offline data and detects revision conflicts", async () => {
  const memory = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    value: {
      getItem: (k: string) => memory.get(k) || null,
      setItem: (k: string, v: string) => memory.set(k, v),
      removeItem: (k: string) => memory.delete(k),
    },
    configurable: true,
  });
  Object.defineProperty(globalThis, "window", {
    value: { localStorage: globalThis.localStorage },
    configurable: true,
  });
  const { useGame } = await import("../src/store.ts");
  const { getLevel } = await import("../server/catalog.ts");
  const level = getLevel(1),
    profile = {
      id: "u1",
      name: "Test",
      username: "tester",
      cycle: 1,
      unlocked: 1,
      joined: Date.now(),
      completed: [],
      active: null,
      certificates: [],
    };
  let revision = 0,
    serverTrace: unknown[] = [],
    offline = false,
    conflict = false;
  const original = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, options?: RequestInit) => {
    if (offline) throw Error("offline");
    const body = JSON.parse(String(options?.body));
    if (conflict) return Response.json({ error: "conflict" }, { status: 409 });
    assert.equal(body.revision, revision);
    assert.deepEqual(body.trace.slice(0, serverTrace.length), serverTrace);
    serverTrace = body.trace;
    revision++;
    await new Promise((resolve) => setTimeout(resolve, 5));
    return Response.json({ revision, profile });
  }) as typeof fetch;
  try {
    useGame.setState({
      profile,
      level,
      trace: [],
      run: {
        id: "r1",
        owner: "u1",
        level: 1,
        trace: [],
        revision: 0,
        catalogVersion: CATALOG_VERSION,
      },
      sync: "saved",
      busy: false,
      paused: false,
      deadline: Date.now() + 180000,
      clockOffset: 0,
      timedOut: false,
    });
    for (const id of solveLevel(level).slice(0, 4)) useGame.getState().act(id);
    await useGame.getState().flush();
    assert.equal(serverTrace.length, 4);
    assert.equal(useGame.getState().sync, "saved");
    offline = true;
    useGame.getState().act(solveLevel(level)[4]);
    await useGame.getState().flush();
    assert.equal(useGame.getState().sync, "offline");
    assert.equal(useGame.getState().run?.trace.length, 5);
    assert.equal(
      JSON.parse(memory.get("arrowna-v1")!).state.run.trace.length,
      5,
    );
    offline = false;
    await useGame.getState().flush();
    assert.equal(useGame.getState().sync, "saved");
    assert.equal(serverTrace.length, 5);
    conflict = true;
    useGame.getState().act(solveLevel(level)[5]);
    await useGame.getState().flush();
    assert.equal(useGame.getState().sync, "conflict");
    assert.equal(useGame.getState().run?.trace.length, 6);
    useGame.getState().act(solveLevel(level)[6]);
    assert.equal(useGame.getState().run?.trace.length, 6);
  } finally {
    globalThis.fetch = original;
  }
});

test("expired sessions retain local moves and re-login uploads them before resuming", async () => {
  const { useGame } = await import("../src/store.ts");
  const { getLevel } = await import("../server/catalog.ts");
  const level = getLevel(1);
  const profile = {
    id: "u-expired",
    username: "tester",
    name: "Tester",
    unlocked: 1,
    cycle: 1,
    joined: Date.now(),
    completed: [],
    certificates: [],
    active: {
      id: "r-expired",
      level: 1,
      trace: [] as number[],
      revision: 0,
      started: Date.now(),
    },
  };
  const original = globalThis.fetch;
  let expired = true,
    saved: number[] = [];
  globalThis.fetch = (async (url: unknown, options?: RequestInit) => {
    const route = String(url).split("/api/")[1];
    if (route === "save") {
      if (expired)
        return Response.json({ error: "请重新登录" }, { status: 401 });
      const body = JSON.parse(String(options?.body));
      saved = body.trace;
      profile.active.trace = saved;
      profile.active.revision = 1;
      return Response.json({ revision: 1, profile });
    }
    if (route === "login") {
      expired = false;
      return Response.json(profile);
    }
    if (route.startsWith("level")) return Response.json(level);
    if (route === "run")
      return Response.json({
        id: "r-expired",
        trace: saved,
        revision: 1,
        started: profile.active.started,
        serverNow: Date.now(),
      });
    throw Error(`Unexpected route ${route}`);
  }) as typeof fetch;
  try {
    useGame.setState({
      profile,
      level,
      trace: [],
      run: {
        id: "r-expired",
        catalogVersion: CATALOG_VERSION,
        owner: profile.id,
        level: 1,
        trace: [],
        revision: 0,
      },
      sync: "saved",
      busy: false,
      paused: false,
      deadline: Date.now() + 180000,
      clockOffset: 0,
      timedOut: false,
    });
    useGame.getState().act(solveLevel(level)[0]);
    await useGame.getState().flush();
    assert.equal(useGame.getState().profile, null);
    assert.equal(useGame.getState().run?.trace.length, 1);
    await useGame
      .getState()
      .authenticate("login", { username: "tester", password: "test-password" });
    assert.deepEqual(saved, [solveLevel(level)[0]]);
    assert.equal(useGame.getState().sync, "saved");
    assert.equal(useGame.getState().trace.length, 1);
  } finally {
    globalThis.fetch = original;
  }
});

test("dependent arrows clear immediately while save and exit animation may still be pending", async () => {
  const { useGame } = await import("../src/store.ts");
  const level = {
    id: 1,
    size: 3,
    difficulty: 0,
    arrows: [
      {
        id: 0,
        color: 0,
        points: [
          [2, 1],
          [2, 0],
        ],
      },
      {
        id: 1,
        color: 1,
        points: [
          [0, 0],
          [1, 0],
        ],
      },
    ],
  } as import("../shared/game.ts").Level;
  const { canRemove, replay } = await import("../shared/game.ts");
  assert.equal(canRemove(level, 1, []), false);
  useGame.setState({
    profile: null,
    run: null,
    level,
    trace: [],
    busy: false,
    paused: false,
    timedOut: false,
    clockOffset: 0,
    deadline: Date.now() + 180000,
  });
  useGame.getState().act(0);
  assert.equal(
    canRemove(level, 1, replay(level, useGame.getState().trace).removed),
    true,
  );
  useGame.getState().act(1);
  assert.ok(replay(level, useGame.getState().trace).done);
});

test("guest pauses freeze the final millisecond across reload and switching tiers", async () => {
  const { useGame } = await import("../src/store.ts");
  const { getLevel } = await import("../server/catalog.ts");
  const original = Date.now,
    fetchOriginal = globalThis.fetch;
  let now = 1000000;
  Date.now = () => now;
  const level = getLevel(1);
  globalThis.fetch = (async () => Response.json(level)) as typeof fetch;
  try {
    useGame.setState({
      profile: null,
      run: null,
      level: null,
      trace: [],
      sync: "guest",
      guestLevel: 1,
      guestTrace: [],
      guestStarted: null,
      busy: false,
      deadline: null,
      clockOffset: 0,
      timedOut: false,
    });
    await useGame.getState().load(1);
    assert.equal(useGame.getState().deadline, 1180000);
    now += 179999;
    useGame.getState().tick();
    assert.equal(useGame.getState().timedOut, false);
    // A break longer than the entire level must not cost the last click.
    await useGame.getState().setPaused(true);
    now += 240000;
    useGame.getState().tick();
    assert.equal(useGame.getState().timedOut, false);
    assert.equal(useGame.getState().act(solveLevel(level)[0]), false);
    await useGame.getState().load(1);
    assert.equal(useGame.getState().paused, true);
    await useGame.getState().switchTier(1);
    assert.equal(useGame.getState().paused, false);
    await useGame.getState().switchTier(0);
    assert.equal(useGame.getState().paused, true);
    await useGame.getState().setPaused(false);
    assert.equal(useGame.getState().deadline, now + 1);
    now++;
    await useGame.getState().setPaused(true);
    assert.equal(useGame.getState().timedOut, true);
    assert.equal(useGame.getState().paused, false);
    useGame.getState().act(solveLevel(level)[0]);
    assert.deepEqual(useGame.getState().trace, []);
    await useGame.getState().load(1);
    assert.equal(useGame.getState().deadline, now);
    assert.equal(useGame.getState().timedOut, true);
    await useGame.getState().load(1, true);
    assert.equal(useGame.getState().deadline, now + 180000);
    assert.equal(useGame.getState().timedOut, false);
    // A delayed tick after a valid final click must not convert a win into a timeout.
    for (const id of solveLevel(level)) useGame.getState().act(id);
    now += 180001;
    useGame.getState().tick();
    assert.equal(useGame.getState().timedOut, false);
  } finally {
    Date.now = original;
    globalThis.fetch = fetchOriginal;
  }
});

test("rebuilt catalog never replays legacy guest or account arrow IDs on new puzzles", async () => {
  const { useGame } = await import("../src/store.ts");
  const { getLevel } = await import("../server/catalog.ts");
  const original = globalThis.fetch,
    now = Date.now();
  let calls: string[] = [];
  const profile = {
    catalogVersion: CATALOG_VERSION,
    id: "legacy-user",
    username: "legacy",
    name: "Test",
    unlocked: 4,
    cycle: 1,
    joined: now,
    completed: [{ level: 1, score: 100, stars: 3, elapsed: 2000 }],
    active: null,
    certificates: [],
  };
  globalThis.fetch = (async (url: unknown, options?: RequestInit) => {
    const route = String(url).split("/api/")[1];
    calls.push(route);
    if (route.startsWith("bootstrap?"))
      return Response.json({ profile, level: getLevel(profile.unlocked) });
    if (route.startsWith("level"))
      return Response.json(getLevel(Number(route.split("=")[1])));
    if (route === "run") {
      const body = JSON.parse(String(options?.body));
      assert.equal(body.catalogVersion, CATALOG_VERSION);
      return Response.json({
        id: "new-run",
        trace: [],
        revision: 0,
        started: now,
        serverNow: now,
      });
    }
    throw Error("Legacy progress must not be uploaded to the new catalog");
  }) as typeof fetch;
  try {
    useGame.setState({
      profile: null,
      run: null,
      level: null,
      trace: [],
      sync: "guest",
      guestLevel: 1,
      guestTrace: [99999],
      guestCatalogVersion: 1,
      guestStarted: now - 300000,
      timedOut: false,
      busy: false,
    });
    await useGame.getState().load(1);
    assert.deepEqual(useGame.getState().trace, []);
    assert.equal(useGame.getState().guestCatalogVersion, CATALOG_VERSION);
    assert.equal(useGame.getState().timedOut, false);
    calls = [];
    useGame.setState({
      profile: null,
      run: {
        id: "old-run",
        owner: "legacy-user",
        level: 4,
        trace: [99999],
        revision: 3,
      },
      trace: [],
      sync: "offline",
      busy: true,
    });
    await useGame.getState().hydrate();
    assert.equal(useGame.getState().run?.id, "new-run");
    assert.equal(useGame.getState().run?.catalogVersion, CATALOG_VERSION);
    assert.deepEqual(useGame.getState().trace, []);
    assert.equal(useGame.getState().profile?.unlocked, 4);
    assert.ok(!calls.includes("save"));
  } finally {
    globalThis.fetch = original;
  }
});

test("guest slots preserve moves, unlocks and deadlines on switching and failed loads", async () => {
  const { useGame } = await import("../src/store.ts");
  const { getLevel } = await import("../server/catalog.ts");
  const original = globalThis.fetch;
  let unavailable = false;
  globalThis.fetch = async (input) => {
    if (unavailable) throw Error("offline");
    const url = new URL(String(input), "http://localhost");
    return Response.json(
      getLevel(
        Number(url.searchParams.get("id")),
        Number(url.searchParams.get("tier")) as 0 | 1 | 2 | 3 | 4,
      ),
    );
  };
  try {
    useGame.setState({
      tier: 0,
      slots: {},
      guestLevel: 4,
      guestTrace: [],
      guestStarted: Date.now() - 10000,
      guestCatalogVersion: CATALOG_VERSION,
      guestCleared: 3,
      profile: null,
      run: null,
      sync: "guest",
    });
    await useGame.getState().load(4);
    const deadline = useGame.getState().deadline;
    useGame.getState().act("hint");
    // Appearance is local to the browser, independent of the active slot.
    // Saving it must preserve the in-progress round and its timer.
    const originalTheme = useGame.getState().dark;
    useGame.getState().toggleTheme();
    const persisted = JSON.parse(localStorage.getItem("arrowna-v1")!).state;
    assert.equal(persisted.dark, !originalTheme);
    assert.deepEqual(persisted.guestTrace, ["hint"]);
    const hintTimes = useGame.getState().guestTimes;
    assert.equal(hintTimes?.length, 1);
    assert.ok(await useGame.getState().checkIn());
    for (const tier of [1, 2, 3, 4] as const) {
      await useGame.getState().switchTier(tier);
      assert.equal(useGame.getState().guestLevel, 1);
      const active = useGame.getState();
      assert.equal(
        active.deadline! - active.guestStarted!,
        [180000, 270000, 330000, 420000, 420000][tier],
      );
      assert.deepEqual(useGame.getState().trace, []);
      useGame.getState().act(solveLevel(getLevel(1, tier))[0]);
    }
    // Failed loads leave the active tier and its persisted trace intact.
    unavailable = true;
    await assert.rejects(useGame.getState().load(99));
    assert.equal(useGame.getState().tier, 4);
    // Returning to a cached guest board needs no network or timer reset.
    await useGame.getState().switchTier(0);
    unavailable = false;
    assert.equal(useGame.getState().deadline, deadline);
    assert.deepEqual(useGame.getState().trace, ["hint"]);
    assert.deepEqual(useGame.getState().guestTimes, hintTimes);
    assert.equal(useGame.getState().dark, !originalTheme);
    useGame.getState().toggleTheme();
    assert.equal(useGame.getState().guestLevel, 4);
    // Progress is per tier, but switching slots never grants more rewards.
    const game = useGame.getState();
    assert.equal(await game.checkIn(), false);
    assert.equal(game.guestWallet.tickets, 1);
    assert.ok(game.act("hint"));
    assert.ok(game.act("hint"));
    assert.equal(game.act("hint"), false);
    const level = getLevel(4);
    const blocked = level.arrows.find((a) => !canRemove(level, a.id, []))!.id;
    for (let i = 0; i < 3; i++) game.act(blocked);
    await Promise.all([game.revive(), game.revive()]);
    const after = useGame.getState();
    assert.equal(replay(level, after.trace).lives, 1);
    assert.equal(after.guestWallet.tickets, 0);
    assert.equal(after.deadline, deadline);
    assert.equal(after.guestTimes?.length, after.trace.length);
    assert.equal(after.act("hint"), false);
    await useGame.getState().switchTier(1);
    assert.deepEqual(useGame.getState().trace, [solveLevel(getLevel(1, 1))[0]]);
  } finally {
    globalThis.fetch = original;
  }
});

for (const version of [2, 3, 4, 5, 6]) {
  test(`v${version} guest slots retain beginner moves and reopen only changed puzzles`, () =>
    verifyGuestUpgrade(version));
}

async function verifyGuestUpgrade(guestCatalogVersion: number) {
  const { useGame } = await import("../src/store.ts");
  const { getLevel } = await import("../server/catalog.ts");
  const original = globalThis.fetch;
  const started = Date.now() - 6000;
  const changed = guestCatalogVersion === 6 ? 4 : 3;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input), "http://localhost");
    return Response.json(
      getLevel(7, url.searchParams.has("tier") ? changed : 0),
    );
  };
  try {
    // The same move ID can still exist on the new puzzle but mean something else.
    const slot = {
      guestLevel: 7,
      guestCleared: 6,
      guestStarted: started,
      guestTrace: [0],
      guestCatalogVersion,
    };
    useGame.setState({
      ...slot,
      slots: { [changed]: slot },
      tier: 0,
      run: null,
      profile: null,
      sync: "guest",
    });
    await useGame.getState().load(7);
    assert.deepEqual(useGame.getState().trace, [0]);
    assert.equal(useGame.getState().guestStarted, started);
    await useGame.getState().switchTier(changed);
    assert.deepEqual(useGame.getState().trace, []);
    assert.equal(useGame.getState().guestCleared, 6);
    assert.equal(useGame.getState().guestLevel, 7);
    assert.ok(useGame.getState().guestStarted! > started);
  } finally {
    globalThis.fetch = original;
  }
}

test("a stalled startup body releases the board and a retry restores the guest slot", async (t) => {
  const { useGame } = await import("../src/store.ts");
  const { getLevel } = await import("../server/catalog.ts");
  const original = globalThis.fetch;
  const before = useGame.getState();
  // Simulate headers arriving while the body never resolves, even on abort.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  try {
    useGame.setState({
      tier: 4,
      guestLevel: 360,
      guestTrace: [],
      guestStarted: null,
      run: null,
      profile: null,
      level: null,
      busy: false,
    });
    globalThis.fetch = async () => new Response(new ReadableStream());
    const pending = useGame.getState().hydrate();
    await Promise.resolve();
    t.mock.timers.tick(10000);
    await pending;
    assert.equal(useGame.getState().busy, false);
    assert.match(useGame.getState().error, /超时/);

    // A successful retry must need only one request, with no stale error.
    const calls: string[] = [];
    globalThis.fetch = async (input) => {
      calls.push(String(input));
      return Response.json({ profile: null, level: getLevel(360, 4) });
    };
    await useGame.getState().hydrate();
    assert.deepEqual(calls, ["/api/bootstrap?level=360&tier=4"]);
    assert.equal(useGame.getState().level?.id, 360);
    assert.equal(useGame.getState().error, "");
    assert.equal(useGame.getState().busy, false);
  } finally {
    globalThis.fetch = original;
    useGame.setState(before);
  }
});
