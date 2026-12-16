import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { cloudConfig } from "../server/config.ts";
test("cloud credentials are paired and Vercel never falls back to ephemeral files", () => {
  assert.equal(cloudConfig({}), null);
  assert.throws(() => cloudConfig({ VERCEL: "1" }));
  assert.throws(() =>
    cloudConfig({
      ARROWNA_TURSO_DATABASE_URL: "libsql://app.example",
      TURSO_AUTH_TOKEN: "other-database",
    }),
  );
  assert.throws(() =>
    cloudConfig({
      ARROWNA_TURSO_DATABASE_URL: "file:tmp.db",
      ARROWNA_TURSO_AUTH_TOKEN: "token",
    }),
  );
  assert.deepEqual(
    cloudConfig({
      TURSO_DATABASE_URL: "libsql://test.example",
      TURSO_AUTH_TOKEN: "token",
    }),
    { url: "libsql://test.example", authToken: "token" },
  );
});
test("deployment config packages the server catalog and generates real repository links", () => {
  const config = JSON.parse(readFileSync("vercel.json", "utf8"));
  assert.equal(
    config.functions["api/game.ts"].includeFiles,
    "data/levels*.json",
  );
  assert.ok(
    config.rewrites.some(
      (r: { source: string }) => r.source === "/api/:endpoint",
    ),
  );
  const link = execFileSync(
      process.execPath,
      ["scripts/deploy-link.mjs", "https://github.com/example/arrowna"],
      { encoding: "utf8" },
    ).trim(),
    url = new URL(link);
  assert.equal(url.hostname, "vercel.com");
  assert.equal(
    url.searchParams.get("repository-url"),
    "https://github.com/example/arrowna",
  );
  assert.equal(
    url.searchParams.get("env"),
    "ARROWNA_TURSO_DATABASE_URL,ARROWNA_TURSO_AUTH_TOKEN",
  );
});
