import {
  randomBytes,
  randomUUID,
  scrypt as scryptCb,
  timingSafeEqual,
  createHash,
} from "node:crypto";
import { promisify } from "node:util";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Client, Row, Transaction } from "@libsql/client";
import { dayStart, emptyWallet, type Wallet } from "../shared/rewards.ts";
import {
  changePause,
  pausedDuration,
  type PauseClock,
} from "../shared/pause.ts";
import { initialize } from "./db.ts";
import { getLevel } from "./catalog.ts";
import {
  replay,
  scoreFor,
  starsFor,
  roundExpired,
  CATALOG_VERSION,
  TIERS,
  TOTAL_LEVELS,
  isTier,
  type Tier,
  type Action,
} from "../shared/game.ts";
const scrypt = promisify(scryptCb);
const hashToken = (s: string) => createHash("sha256").update(s).digest("hex");
class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
function fail(status: number, message: string): never {
  throw new HttpError(status, message);
}
async function passwordHash(
  password: string,
  salt = randomBytes(16).toString("hex"),
) {
  return `${salt}:${((await scrypt(password, salt, 64)) as Buffer).toString("hex")}`;
}
async function passwordMatches(password: string, stored: string) {
  const [salt, hash] = stored.split(":");
  const actual = await passwordHash(password, salt);
  return timingSafeEqual(
    Buffer.from(actual.split(":")[1], "hex"),
    Buffer.from(hash, "hex"),
  );
}
// Allow a timestamp alongside each of the 10,000 permitted actions.
const MAX_BODY_SIZE = 240000;
async function readBody(req: IncomingMessage) {
  if (!req.headers["content-type"]?.startsWith("application/json"))
    fail(415, "请求必须使用 JSON");
  const parsed = (req as IncomingMessage & { body?: unknown }).body;
  if (parsed !== undefined) {
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed) &&
      JSON.stringify(parsed).length <= MAX_BODY_SIZE
    )
      return parsed as Record<string, unknown>;
    fail(400, "请求格式错误");
  }
  let text = "";
  for await (const chunk of req) {
    text += chunk;
    if (text.length > MAX_BODY_SIZE) fail(413, "请求过大");
  }
  try {
    const value = JSON.parse(text || "{}");
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw Error();
    return value as Record<string, unknown>;
  } catch {
    fail(400, "请求格式错误");
  }
}
// Rewards are shared across all tiers and journeys of one account.
const walletQuery =
  "SELECT tickets,claimed_at AS claimedAt,previous_claim AS previousClaim FROM wallets WHERE user_id=?";
async function walletFor(
  db: Client | Transaction,
  uid: string,
): Promise<Wallet> {
  const row = (
    await db.execute({
      sql: walletQuery,
      args: [uid],
    })
  ).rows[0];
  return walletFrom(row);
}

function walletFrom(row: Row | undefined): Wallet {
  return row
    ? {
        tickets: Number(row.tickets),
        claimedAt: Number(row.claimedAt),
        previousClaim: Number(row.previousClaim),
      }
    : emptyWallet;
}

// Timestamps are for personal records only. They never affect score or
// extend the server deadline. Preserve accepted timestamps across retries.
function moveTimes(
  input: unknown,
  saved: number[],
  trace: Action[],
  start: number,
  now: number,
) {
  if (
    input !== undefined &&
    (!Array.isArray(input) || input.length !== trace.length)
  )
    fail(400, "操作时间格式错误");
  let last = start;
  return trace.map((_, i) => {
    const at = Array.isArray(input) ? input[i] : (saved[i] ?? 0);
    if (i < saved.length && at !== saved[i])
      fail(400, "已保存的操作时间不能修改");
    if (at === 0) return 0;
    if (!Number.isSafeInteger(at) || at < last || at > now)
      fail(400, "操作时间无效");
    last = at;
    return at;
  });
}

export function createApi(db: Client) {
  let ready: Promise<void> | undefined;
  // Beginner progress remains in users so existing accounts need no backfill.
  // Only validated tier numbers enter the fixed SQL fragments below.
  function progressSource(tier: Tier) {
    return tier
      ? { table: "tier_progress", where: `id=? AND tier=${tier}` }
      : { table: "users", where: "id=?" };
  }
  async function profile(id: string, tier: Tier) {
    // Resolve progress in the same query as the account. A missing slot
    // starts at one and must never inherit another tier's unlocked level.
    const user = (
      await db.execute({
        sql: `SELECT u.id,u.username,u.display_name AS name,u.created_at AS joined,
          CASE WHEN ?=0 THEN u.unlocked ELSE COALESCE(p.unlocked,1) END AS unlocked,
          CASE WHEN ?=0 THEN u.cycle ELSE COALESCE(p.cycle,1) END AS cycle
          FROM users u LEFT JOIN tier_progress p ON p.id=u.id AND p.tier=?
          WHERE u.id=?`,
        args: [tier, tier, tier, id],
      })
    ).rows[0];
    // One remote round trip for the current journey. Use a read transaction
    // so completed levels and the active run come from the same snapshot.
    const args = [id, tier, Number(user.cycle)];
    const [history, current, awards, balance] = await db.batch(
      [
        {
          sql: "SELECT level,score,stars,elapsed,best_combo_count AS bestCombo FROM runs WHERE user_id=? AND tier=? AND cycle=? AND finished=1 ORDER BY level",
          args,
        },
        {
          sql: "SELECT id,level,trace,times,pause,revision,started_at AS started FROM runs WHERE user_id=? AND tier=? AND cycle=? AND finished=0 ORDER BY updated_at DESC LIMIT 1",
          args,
        },
        {
          sql: "SELECT id,name,cycle,issued_at AS issued FROM certificates WHERE user_id=? AND tier=? ORDER BY issued_at DESC",
          args: [id, tier],
        },
        { sql: walletQuery, args: [id] },
      ],
      "read",
    );
    const active = current.rows[0];
    return {
      ...user,
      unlocked: Number(user.unlocked),
      tier,
      catalogVersion: CATALOG_VERSION,
      completed: history.rows,
      wallet: walletFrom(balance.rows[0]),
      active: active
        ? {
            ...active,
            level: Number(active.level),
            trace: JSON.parse(String(active.trace)),
            times: JSON.parse(String(active.times)),
            pause: JSON.parse(String(active.pause)),
          }
        : null,
      certificates: awards.rows,
    };
  }
  function sessionToken(req: IncomingMessage) {
    return /\barrowna_session=([a-f0-9]{64})\b/.exec(
      req.headers.cookie || "",
    )?.[1];
  }
  async function userFor(req: IncomingMessage) {
    const token = sessionToken(req);
    if (!token) return null;
    return (
      (
        await db.execute({
          sql: "SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?",
          args: [hashToken(token), Date.now()],
        })
      ).rows[0] || null
    );
  }
  async function limit(key: string, max: number) {
    const now = Date.now();
    const result = await db.execute({
      sql: "INSERT INTO rate_limits(key,hits,expires) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET hits=CASE WHEN expires<? THEN 1 ELSE hits+1 END, expires=CASE WHEN expires<? THEN excluded.expires ELSE expires END RETURNING hits",
      args: [key, now + 15 * 60000, now, now],
    });
    if (Number(result.rows[0].hits) > max) fail(429, "操作频繁，请稍后再试");
  }
  return {
    db,
    async handle(req: IncomingMessage, res: ServerResponse) {
      const url = new URL(req.url || "/", "http://localhost");
      if (!url.pathname.startsWith("/api/")) return false;
      const send = (data: unknown, status = 200) => {
        res.writeHead(status, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        });
        res.end(JSON.stringify(data));
      };
      try {
        const method = req.method || "GET",
          route = url.pathname.slice(5),
          mutating = method === "POST";
        if (!["GET", "POST"].includes(method)) fail(405, "不支持的请求方式");
        if (
          mutating &&
          req.headers.origin &&
          new URL(req.headers.origin).host !== req.headers.host
        )
          fail(403, "请求来源不匹配");
        // Missing tier is the original catalog for older clients.
        const rawTier = url.searchParams.get("tier") ?? "0";
        const tier = Number(rawTier);
        if (!isTier(tier) || String(tier) !== rawTier) fail(400, "难度不存在");
        // Static boards are public. No session or migration is required
        // for a guest's first paint. Account reads still wait for migration.
        const guestStart = route === "bootstrap" && !sessionToken(req);
        if (method === "GET" && (route === "level" || guestStart)) {
          const id = Number(
            url.searchParams.get(guestStart ? "level" : "id") ?? 1,
          );
          if (!Number.isInteger(id) || id < 1 || id > TOTAL_LEVELS)
            fail(404, "关卡不存在");
          const level = getLevel(id, tier);
          send(guestStart ? { profile: null, level } : level);
          return true;
        }
        ready ||= initialize(db).catch((e) => {
          ready = undefined;
          throw e;
        });
        await ready;
        if (route === "health" && method === "GET") {
          send({
            ok: true,
            levels: TOTAL_LEVELS,
            tiers: TIERS.length,
            totalLevels: TOTAL_LEVELS * TIERS.length,
            catalogVersion: CATALOG_VERSION,
          });
          return true;
        }
        const progress = progressSource(tier);
        const ip = String(
          req.headers["x-forwarded-for"] ||
            req.socket.remoteAddress ||
            "unknown",
        ).split(",")[0];
        if ((route === "register" || route === "login") && mutating) {
          await limit(`auth:${ip}`, 40);
          const body = await readBody(req),
            username =
              typeof body.username === "string"
                ? body.username.trim().toLowerCase()
                : "",
            password = typeof body.password === "string" ? body.password : "";
          if (!/^[a-z0-9_]{3,24}$/.test(username))
            fail(400, "账号需为 3–24 位字母、数字或下划线");
          if (password.length < 8 || password.length > 128)
            fail(400, "密码需为 8–128 位");
          let id: string;
          if (route === "register") {
            const name =
              typeof body.name === "string" ? body.name.trim() : username;
            if (name.length < 1 || name.length > 16)
              fail(400, "昵称需为 1–16 个字符");
            id = randomUUID();
            const hash = await passwordHash(password);
            try {
              await db.execute({
                sql: "INSERT INTO users(id,username,display_name,password,created_at) VALUES(?,?,?,?,?)",
                args: [id, username, name, hash, Date.now()],
              });
            } catch (e) {
              if (String(e).includes("UNIQUE")) fail(409, "这个账号已被使用");
              throw e;
            }
          } else {
            const user = (
              await db.execute({
                sql: "SELECT id,password FROM users WHERE username=?",
                args: [username],
              })
            ).rows[0];
            const dummy = "0123456789abcdef0123456789abcdef:" + "00".repeat(64);
            const valid = await passwordMatches(
              password,
              user ? String(user.password) : dummy,
            );
            if (!user || !valid) fail(401, "账号或密码错误");
            id = String(user.id);
          }
          const token = randomBytes(32).toString("hex");
          await db.batch(
            [
              {
                sql: "DELETE FROM sessions WHERE expires<?",
                args: [Date.now()],
              },
              {
                sql: "INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)",
                args: [hashToken(token), id, Date.now() + 30 * 86400000],
              },
            ],
            "write",
          );
          res.setHeader(
            "Set-Cookie",
            `arrowna_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${process.env.VERCEL || req.headers["x-forwarded-proto"] === "https" ? "; Secure" : ""}`,
          );
          send(await profile(id, tier));
          return true;
        }
        const user = route === "leaderboard" ? null : await userFor(req);
        // Resolve the board with the profile in one read. Only /run may
        // create a timed round, after pending local saves have been reconciled.
        if (route === "bootstrap" && method === "GET") {
          const account = user ? await profile(String(user.id), tier) : null;
          const id = account
            ? Math.min(
                Number(account.active?.level ?? account.unlocked),
                TOTAL_LEVELS,
              )
            : Number(url.searchParams.get("level") ?? 1);
          if (!Number.isInteger(id) || id < 1 || id > TOTAL_LEVELS)
            fail(404, "关卡不存在");
          send({ profile: account, level: getLevel(id, tier) });
          return true;
        }
        if (route === "me" && method === "GET") {
          send(user ? await profile(String(user.id), tier) : null);
          return true;
        }
        if (route === "leaderboard" && method === "GET") {
          const rows = (
            await db.execute(
              `WITH totals AS (SELECT user_id,cycle,COUNT(*) AS completed,SUM(score) AS score,SUM(elapsed) AS elapsed,MAX(updated_at) AS achieved FROM runs WHERE finished=1 AND tier=${tier} GROUP BY user_id,cycle), ranked AS (SELECT *,ROW_NUMBER() OVER(PARTITION BY user_id ORDER BY completed DESC,score DESC,elapsed ASC,achieved ASC) AS rn FROM totals) SELECT u.id,u.display_name AS name,t.completed,t.score,t.elapsed FROM ranked t JOIN users u ON u.id=t.user_id WHERE rn=1 ORDER BY completed DESC,score DESC,elapsed ASC,achieved ASC,u.id ASC LIMIT 100`,
            )
          ).rows;
          send(rows);
          return true;
        }
        if (!user) fail(401, "请先登录，保存你的云端进度");
        const uid = String(user.id);
        if (route === "checkin" && mutating) {
          await readBody(req);
          // The conditional upsert serializes simultaneous clicks and
          // devices. Repeating a request returns the current balance.
          const now = Date.now();
          const result = await db.execute({
            sql: `INSERT INTO wallets(user_id,tickets,claimed_at) VALUES(?,1,?)
              ON CONFLICT(user_id) DO UPDATE SET tickets=tickets+1,
              previous_claim=claimed_at,claimed_at=excluded.claimed_at WHERE claimed_at<?`,
            args: [uid, now, dayStart(now)],
          });
          if (result.rowsAffected) console.info("Daily rewards claimed");
          send({
            wallet: await walletFor(db, uid),
            claimed: !!result.rowsAffected,
          });
          return true;
        }
        if (route === "logout" && mutating) {
          const token = /\barrowna_session=([a-f0-9]{64})\b/.exec(
            req.headers.cookie || "",
          )?.[1];
          if (token)
            await db.execute({
              sql: "DELETE FROM sessions WHERE token=?",
              args: [hashToken(token)],
            });
          res.setHeader(
            "Set-Cookie",
            "arrowna_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0",
          );
          send({ ok: true });
          return true;
        }
        if (route === "run" && mutating) {
          await limit(`run:${uid}`, 600);
          const body = await readBody(req),
            level = Number(body.level);
          if (body.catalogVersion !== CATALOG_VERSION)
            fail(409, "关卡已更新，请刷新游戏后重新挑战");
          if (!Number.isInteger(level) || level < 1 || level > 1000)
            fail(400, "关卡不存在");
          const tx = await db.transaction("write");
          try {
            // Lazily create the selected slot inside the same write transaction.
            if (tier)
              await tx.execute({
                sql: "INSERT OR IGNORE INTO tier_progress(id,tier) VALUES(?,?)",
                args: [uid, tier],
              });
            const fresh = (
              await tx.execute({
                sql: `SELECT unlocked,cycle FROM ${progress.table} WHERE ${progress.where}`,
                args: [uid],
              })
            ).rows[0];
            if (level > Number(fresh.unlocked)) fail(403, "关卡尚未解锁");
            const existing = (
              await tx.execute({
                sql: "SELECT id,trace,times,pause,revision,started_at AS started FROM runs WHERE user_id=? AND tier=? AND cycle=? AND level=? AND finished=0 ORDER BY updated_at DESC LIMIT 1",
                args: [uid, tier, Number(fresh.cycle), level],
              })
            ).rows[0];
            if (existing && body.reset !== true) {
              await tx.commit();
              send({
                id: existing.id,
                trace: JSON.parse(String(existing.trace)),
                times: JSON.parse(String(existing.times)),
                pause: JSON.parse(String(existing.pause)),
                revision: Number(existing.revision),
                started: Number(existing.started),
                serverNow: Date.now(),
              });
              return true;
            }
            if (body.reset === true)
              await tx.execute({
                sql: "UPDATE runs SET finished=-1 WHERE user_id=? AND tier=? AND cycle=? AND level=? AND finished=0",
                args: [uid, tier, Number(fresh.cycle), level],
              });
            const id = randomUUID(),
              now = Date.now();
            await tx.execute({
              sql: "INSERT INTO runs(id,user_id,tier,level,cycle,started_at,updated_at) VALUES(?,?,?,?,?,?,?)",
              args: [id, uid, tier, level, Number(fresh.cycle), now, now],
            });
            await tx.commit();
            send({
              id,
              trace: [],
              revision: 0,
              started: now,
              serverNow: Date.now(),
            });
            return true;
          } finally {
            tx.close();
          }
        }
        if (route === "save" && mutating) {
          const body = await readBody(req),
            trace = body.trace as Action[];
          const receivedAt = Date.now();
          if (body.catalogVersion !== CATALOG_VERSION)
            fail(409, "关卡已更新，请刷新游戏后重新挑战");
          if (
            typeof body.id !== "string" ||
            !Array.isArray(trace) ||
            trace.length > 10000 ||
            (body.paused !== undefined && typeof body.paused !== "boolean") ||
            !Number.isInteger(body.revision)
          )
            fail(400, "进度格式错误");
          const tx = await db.transaction("write");
          try {
            const run = (
              await tx.execute({
                sql: `SELECT *, (SELECT cycle FROM ${progress.table} WHERE ${progress.where}) AS current_cycle FROM runs WHERE id=? AND user_id=? AND tier=?`,
                args: [uid, String(body.id), uid, tier],
              })
            ).rows[0];
            if (!run) fail(404, "本局记录不存在");
            if (Number(run.cycle) !== Number(run.current_cycle))
              fail(409, "当前旅程已变化，请刷新进度");
            if (Number(run.finished) === -1)
              fail(409, "本关已重新开始，请载入最新进度");
            const previous = JSON.parse(String(run.trace)) as Action[];
            if (Number(run.finished)) {
              if (JSON.stringify(trace) !== JSON.stringify(previous))
                fail(409, "本局已结算");
              await tx.commit();
              send({
                revision: Number(run.revision),
                profile: await profile(uid, tier),
              });
              return true;
            }
            const clock = JSON.parse(String(run.pause)) as PauseClock;
            const isPaused = clock.at !== null;
            // Backgrounding can lose a response after commit. An exact
            // retry must neither double-charge a ticket nor restart a pause.
            const retryable =
              body.paused === isPaused ||
              (body.paused === undefined && trace.at(-1) === "revive");
            if (
              retryable &&
              Number(run.revision) === Number(body.revision) + 1 &&
              JSON.stringify(trace) === String(run.trace)
            ) {
              await tx.commit();
              send({
                revision: Number(run.revision),
                pause: clock,
                serverNow: Date.now(),
                profile: await profile(uid, tier),
              });
              return true;
            }
            if (Number(run.revision) !== body.revision)
              fail(409, "另一台设备已更新进度，请重新载入");
            if (
              previous.some((a, i) => trace[i] !== a) ||
              trace.length < previous.length
            )
              fail(400, "操作轨迹不连续");
            // A pause can include moves already queued on the device. Resume
            // can only reopen that exact saved board, never play while frozen.
            if (
              (isPaused || body.paused === false) &&
              trace.length !== previous.length
            )
              fail(409, "本局已暂停，请载入最新进度后继续");
            // A revive must be a single operation after the saved loss.
            // Reject embedded revivals even if submitted by an older client.
            const revive = trace.includes("revive", previous.length);
            if (revive && trace.length !== previous.length + 1)
              fail(400, "请单独提交复活操作");
            const savedTimes = JSON.parse(String(run.times)) as number[];
            // Keep the original start immutable. Only server-measured breaks
            // affect the deadline, elapsed time and leaderboard settlement.
            const adjustedStart =
              Number(run.started_at) + pausedDuration(clock);
            const playedUntil = clock.at ?? receivedAt;
            if (roundExpired(adjustedStart, playedUntil, tier)) {
              await tx.commit();
              send({
                revision: Number(run.revision),
                trace: previous,
                times: savedTimes,
                pause: clock,
                expired: true,
                profile: await profile(uid, tier),
              });
              return true;
            }
            const pause =
              typeof body.paused === "boolean"
                ? changePause(clock, body.paused, trace.length, receivedAt)
                : clock;
            const level = getLevel(Number(run.level), tier);
            const times = moveTimes(
              body.times,
              savedTimes,
              trace,
              Number(run.started_at),
              receivedAt,
            );
            const wallet = await walletFor(tx, uid);
            let state;
            try {
              state = replay(level, trace, {
                times,
                pause,
                wallet,
                accepted: previous.length,
              });
            } catch {
              fail(400, "操作轨迹无效");
            }
            if (pause.at !== null && (state.done || !state.lives || revive))
              fail(400, "本局当前无法暂停");
            if (revive) {
              // Commit the one-heart recovery and the ticket debit in
              // the same transaction, including across different tiers.
              const spent = await tx.execute({
                sql: "UPDATE wallets SET tickets=tickets-1 WHERE user_id=? AND tickets>0",
                args: [uid],
              });
              if (!spent.rowsAffected) {
                // A second device may already have spent the shared balance.
                fail(409, "复活券余额已变化，请重新载入");
              }
            }
            const now = receivedAt,
              score = state.done ? scoreFor(level, state) : 0,
              stars = state.done ? starsFor(state) : 0;
            const already = state.done
              ? (
                  await tx.execute({
                    sql: "SELECT id FROM runs WHERE user_id=? AND tier=? AND cycle=? AND level=? AND finished=1",
                    args: [uid, tier, Number(run.cycle), level.id],
                  })
                ).rows[0]
              : null;
            // Keep a separate personal record for each replay. Only the
            // first win (finished=1) contributes to rankings and unlocks.
            const finished = already ? 2 : Number(state.done);
            await tx.execute({
              sql: "UPDATE runs SET trace=?,times=?,pause=?,best_combo_count=?,revision=revision+1,finished=?,elapsed=?,score=?,stars=?,updated_at=? WHERE id=?",
              args: [
                JSON.stringify(trace),
                JSON.stringify(times),
                JSON.stringify(pause),
                state.combo.best,
                finished,
                playedUntil - adjustedStart,
                score,
                stars,
                now,
                String(run.id),
              ],
            });
            if (finished === 1) {
              await tx.execute({
                sql: `UPDATE ${progress.table} SET unlocked=MAX(unlocked,?) WHERE ${progress.where} AND cycle=?`,
                args: [level.id + 1, uid, Number(run.cycle)],
              });
              if (level.id === 1000) {
                const count = (
                  await tx.execute({
                    sql: "SELECT COUNT(*) AS n FROM runs WHERE user_id=? AND tier=? AND cycle=? AND finished=1",
                    args: [uid, tier, Number(run.cycle)],
                  })
                ).rows[0];
                if (Number(count.n) === 1000)
                  await tx.execute({
                    sql: "INSERT OR IGNORE INTO certificates(id,user_id,tier,cycle,name,issued_at) VALUES(?,?,?,?,?,?)",
                    args: [
                      randomUUID(),
                      uid,
                      tier,
                      Number(run.cycle),
                      String(user.display_name),
                      now,
                    ],
                  });
              }
            }
            await tx.commit();
            if (revive) console.info("Revive ticket redeemed");
            if (pause !== clock)
              console.debug("Round pause changed", {
                tier,
                paused: pause.at !== null,
              });
            send({
              revision: Number(run.revision) + 1,
              pause,
              serverNow: Date.now(),
              profile: await profile(uid, tier),
            });
            return true;
          } finally {
            tx.close();
          }
        }
        if (route === "restart" && mutating) {
          const result = await db.execute({
            sql: `UPDATE ${progress.table} SET cycle=cycle+1,unlocked=1 WHERE ${progress.where} AND unlocked=1001 AND EXISTS(SELECT 1 FROM certificates WHERE user_id=${progress.table}.id AND tier=${tier} AND cycle=${progress.table}.cycle) RETURNING id`,
            args: [uid],
          });
          if (!result.rows.length)
            fail(403, "完成全部 1000 关并领取证书后可开启新旅程");
          send(await profile(uid, tier));
          return true;
        }
        fail(404, "接口不存在");
      } catch (error) {
        if (error instanceof HttpError)
          send({ error: error.message }, error.status);
        else {
          console.error(
            "API request failed:",
            error instanceof Error ? error.name : "UnknownError",
          );
          send({ error: "服务暂时不可用，请稍后重试" }, 503);
        }
      }
      return true;
    },
  };
}
