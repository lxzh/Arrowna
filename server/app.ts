import {
  randomBytes,
  randomUUID,
  scrypt as scryptCb,
  timingSafeEqual,
  createHash,
} from "node:crypto";
import { promisify } from "node:util";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Client } from "@libsql/client";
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
async function readBody(req: IncomingMessage) {
  if (!req.headers["content-type"]?.startsWith("application/json"))
    fail(415, "请求必须使用 JSON");
  const parsed = (req as IncomingMessage & { body?: unknown }).body;
  if (parsed !== undefined) {
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed) &&
      JSON.stringify(parsed).length <= 100000
    )
      return parsed as Record<string, unknown>;
    fail(400, "请求格式错误");
  }
  let text = "";
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 100000) fail(413, "请求过大");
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
    const user = (
      await db.execute({
        sql: "SELECT id,username,display_name AS name,unlocked,cycle,created_at AS joined FROM users WHERE id=?",
        args: [id],
      })
    ).rows[0];
    if (tier) {
      const progress = (
        await db.execute({
          sql: "SELECT unlocked,cycle FROM tier_progress WHERE id=? AND tier=?",
          args: [id, tier],
        })
      ).rows[0];
      user.unlocked = progress?.unlocked ?? 1;
      user.cycle = progress?.cycle ?? 1;
    }
    const completed = (
      await db.execute({
        sql: "SELECT level,score,stars,elapsed FROM runs WHERE user_id=? AND tier=? AND cycle=? AND finished=1 ORDER BY level",
        args: [id, tier, Number(user.cycle)],
      })
    ).rows;
    const active = (
      await db.execute({
        sql: "SELECT id,level,trace,revision,started_at AS started FROM runs WHERE user_id=? AND tier=? AND cycle=? AND finished=0 ORDER BY updated_at DESC LIMIT 1",
        args: [id, tier, Number(user.cycle)],
      })
    ).rows[0];
    const certificates = (
      await db.execute({
        sql: "SELECT id,name,cycle,issued_at AS issued FROM certificates WHERE user_id=? AND tier=? ORDER BY issued_at DESC",
        args: [id, tier],
      })
    ).rows;
    return {
      ...user,
      tier,
      catalogVersion: CATALOG_VERSION,
      completed,
      active: active
        ? { ...active, trace: JSON.parse(String(active.trace)) }
        : null,
      certificates,
    };
  }
  async function userFor(req: IncomingMessage) {
    const token = /\barrowna_session=([a-f0-9]{64})\b/.exec(
      req.headers.cookie || "",
    )?.[1];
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
        ready ||= initialize(db).catch((e) => {
          ready = undefined;
          throw e;
        });
        await ready;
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
        // Missing tier is the original catalog for older clients.
        const rawTier = url.searchParams.get("tier") ?? "0";
        const tier = Number(rawTier);
        if (!isTier(tier) || String(tier) !== rawTier) fail(400, "难度不存在");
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
        const user = await userFor(req);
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
        if (route === "level" && method === "GET") {
          const id = Number(url.searchParams.get("id") || 1);
          if (!Number.isInteger(id) || id < 1 || id > 1000)
            fail(404, "关卡不存在");
          send(getLevel(id, tier));
          return true;
        }
        if (!user) fail(401, "请先登录，保存你的云端进度");
        const uid = String(user.id);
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
                sql: "SELECT id,trace,revision,started_at AS started FROM runs WHERE user_id=? AND tier=? AND cycle=? AND level=? AND finished=0 ORDER BY updated_at DESC LIMIT 1",
                args: [uid, tier, Number(fresh.cycle), level],
              })
            ).rows[0];
            if (existing && body.reset !== true) {
              await tx.commit();
              send({
                id: existing.id,
                trace: JSON.parse(String(existing.trace)),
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
            if (Number(run.revision) !== body.revision)
              fail(409, "另一台设备已更新进度，请重新载入");
            if (
              previous.some((a, i) => trace[i] !== a) ||
              trace.length < previous.length
            )
              fail(400, "操作轨迹不连续");
            // Enforce the same immutable deadline on every device and server instance.
            // A late retry of an already completed run remains idempotent above.
            if (roundExpired(Number(run.started_at), receivedAt, tier)) {
              await tx.commit();
              send({
                revision: Number(run.revision),
                trace: previous,
                expired: true,
                profile: await profile(uid, tier),
              });
              return true;
            }
            const level = getLevel(Number(run.level), tier);
            let state;
            try {
              state = replay(level, trace);
            } catch {
              fail(400, "操作轨迹无效");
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
            if (already) {
              await tx.execute({
                sql: "DELETE FROM runs WHERE id=?",
                args: [String(run.id)],
              });
              await tx.commit();
              send({
                revision: Number(run.revision) + 1,
                profile: await profile(uid, tier),
              });
              return true;
            }
            await tx.execute({
              sql: "UPDATE runs SET trace=?,revision=revision+1,finished=?,elapsed=?,score=?,stars=?,updated_at=? WHERE id=?",
              args: [
                JSON.stringify(trace),
                state.done ? 1 : 0,
                now - Number(run.started_at),
                score,
                stars,
                now,
                String(run.id),
              ],
            });
            if (state.done) {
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
            send({
              revision: Number(run.revision) + 1,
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
