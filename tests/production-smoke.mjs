import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { once } from "node:events";
import { solveLevel } from "../dist-server/server/level-analysis.js";
import { CATALOG_VERSION } from "../dist-server/shared/game.js";
const dir = mkdtempSync(join(tmpdir(), "arrowna-production-"));
let processHandle;
const base = "http://127.0.0.1:3197";
let cookie = "";
async function boot() {
  processHandle = spawn(process.execPath, ["dist-server/server/index.js"], {
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: "3197",
      DATABASE_PATH: join(dir, "persistent.db"),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  processHandle.stdout.on("data", (c) => (output += c));
  processHandle.stderr.on("data", (c) => (output += c));
  for (let n = 0; n < 100; n++) {
    if (processHandle.exitCode !== null) throw Error(output);
    try {
      const r = await fetch(`${base}/api/health`);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw Error("Production boot timed out");
}
async function stop() {
  if (processHandle && processHandle.exitCode === null) {
    processHandle.kill("SIGTERM");
    await once(processHandle, "exit");
  }
}
async function call(route, body) {
  const r = await fetch(`${base}/api/${route}`, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: body
      ? JSON.stringify({ catalogVersion: CATALOG_VERSION, ...body })
      : undefined,
  });
  assert.equal(r.status, 200, `${route}: ${await r.clone().text()}`);
  const set = r.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0];
  return r.json();
}
try {
  await boot();
  const html = await (await fetch(base)).text();
  assert.match(html, /<title>Arrowna/);
  const js = html.match(/src="([^\"]+\.js)"/)[1],
    css = html.match(/href="([^\"]+\.css)"/)[1];
  assert.equal((await fetch(base + js)).status, 200);
  assert.equal((await fetch(base + css)).status, 200);
  assert.equal((await fetch(base + "/fonts/dm-sans-latin.woff2")).status, 200);
  await call("register", {
    username: "production_test",
    name: "生产验证",
    password: "temporary-test-password",
  });
  const level = await call("level?id=1"),
    run = await call("run", { level: 1 });
  await call("save", {
    id: run.id,
    trace: solveLevel(level).slice(0, 2),
    revision: 0,
  });
  // Persist the same level number in two independent slots before restart.
  const hard = await call("level?id=1&tier=3");
  assert.equal(hard.height,53);
  const hardRun = await call("run?tier=3",{level:1});
  await call("save?tier=3",{id:hardRun.id,trace:solveLevel(hard).slice(0,3),revision:0});
  await stop();
  await boot();
  assert.equal((await call("me?tier=3")).active.trace.length,3);
  assert.equal((await call("me")).active.trace.length, 2);
  const resumed = await call("run", { level: 1 });
  const won = await call("save", {
    id: resumed.id,
    trace: solveLevel(level),
    revision: resumed.revision,
  });
  assert.equal(won.profile.unlocked, 2);
  assert.equal((await call("leaderboard"))[0].name, "生产验证");
  await call("logout", {});
  await call("login", {
    username: "production_test",
    password: "temporary-test-password",
  });
  assert.equal((await call("me")).completed.length, 1);
  console.log(
    "Production verified: static assets, registration, restart persistence, resume, verified completion, leaderboard and re-login.",
  );
} finally {
  await stop();
  rmSync(dir, { recursive: true, force: true });
}
