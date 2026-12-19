import type { PauseClock } from "../shared/pause";
import type { Wallet } from "../shared/rewards";
import type { Action, Level, Tier } from "../shared/game";
export type Certificate = {
  id: string;
  name: string;
  cycle: number;
  issued: number;
};
export type Profile = {
  catalogVersion?: number;
  wallet?: Wallet;
  id: string;
  username: string;
  name: string;
  unlocked: number;
  cycle: number;
  joined: number;
  completed: {
    level: number;
    score: number;
    stars: number;
    elapsed: number;
    bestCombo?: number;
  }[];
  active: {
    id: string;
    level: number;
    trace: Action[];
    times?: number[];
    pause?: PauseClock;
    revision: number;
    started: number;
  } | null;
  certificates: Certificate[];
};
export type Rank = {
  id: string;
  name: string;
  completed: number;
  score: number;
  elapsed: number;
};
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function request<T>(route: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api/${route}`, {
    credentials: "same-origin",
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    // A tab can be suspended immediately after visibilitychange. Keep
    // small pause saves alive long enough for the server to accept them.
    keepalive:
      !!body &&
      typeof body === "object" &&
      "paused" in body &&
      body.paused === true,
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json();
  if (!response.ok)
    throw new ApiError(response.status, data.error || "连接服务失败");
  return data;
}
// Unqualified routes remain compatible with the original beginner save.
export function tierRoute(route: string, tier: Tier) {
  if (!tier) return route;
  return `${route}${route.includes("?") ? "&" : "?"}tier=${tier}`;
}
export const getLevel = (id: number, tier: Tier = 0) =>
  request<Level>(tierRoute(`level?id=${id}`, tier));
