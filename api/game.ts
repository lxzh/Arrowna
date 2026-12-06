import type { IncomingMessage, ServerResponse } from "node:http";
import { createApi } from "../server/app.ts";
import { database } from "../server/db.ts";
let api: ReturnType<typeof createApi> | undefined;
export default async function handler(
  req: IncomingMessage & { query?: Record<string, string | string[]> },
  res: ServerResponse,
) {
  const url = new URL(req.url || "/", "https://localhost"),
    raw = url.searchParams.get("route") || req.query?.route;
  const route = Array.isArray(raw) ? raw[0] : raw;
  if (route) {
    url.searchParams.delete("route");
    req.url = `/api/${route}${url.search}`;
  }
  try {
    api ||= createApi(database());
    if (!(await api.handle(req, res))) {
      res.writeHead(404);
      res.end();
    }
  } catch {
    res.writeHead(503, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    res.end(
      JSON.stringify({ error: "云端数据库未就绪，请检查 Turso 环境变量" }),
    );
  }
}
