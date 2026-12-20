import type { PauseClock } from "../shared/pause";
import type { Wallet } from "../shared/rewards";
import {
  CATALOG_VERSION,
  type Action,
  type Level,
  type Tier,
} from "../shared/game";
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
  // Bound the entire response, including a stalled JSON body. Some embedded
  // browsers keep a pending read alive even after the transport is aborted.
  const controller = new AbortController();
  const limit = route.startsWith("bootstrap?") ? 10000 : 15000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      console.warn("API timeout", route.split("?")[0]);
      reject(new ApiError(408, "连接超时，请重试"));
      controller.abort();
    }, limit);
  });
  try {
    return await Promise.race([
      readResponse<T>(route, body, controller.signal),
      deadline,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function readResponse<T>(
  route: string,
  body: unknown,
  signal: AbortSignal,
): Promise<T> {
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
    signal,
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
// Only cache immutable geometry in this tab. Never cache a player's
// progress, remaining time, or authorization to start a cloud round.
const boards = new Map<string, Promise<Level>>();
const boardKey = (id: number, tier: Tier) => tierRoute(`level?id=${id}`, tier);
function remember(key: string, value: Promise<Level>) {
  // Two boards per mode on average, including the next puzzle.
  if (!boards.has(key) && boards.size >= 10)
    boards.delete(boards.keys().next().value!);
  boards.set(key, value);
}
export function rememberLevel(level: Level, tier: Tier) {
  if (level.version === CATALOG_VERSION)
    remember(boardKey(level.id, tier), Promise.resolve(level));
}
export function getLevel(id: number, tier: Tier = 0) {
  const key = boardKey(id, tier);
  const cached = boards.get(key);
  if (cached) return cached;
  // Share in-flight preloads with fast taps. A failed or outdated response
  // must never prevent a retry, or evict a newer bootstrap result.
  const pending = request<Level>(key);
  remember(key, pending);
  const invalidate = () => {
    if (boards.get(key) === pending) boards.delete(key);
  };
  void pending.then((level) => {
    if (level?.version !== CATALOG_VERSION || level.id !== id) invalidate();
  }, invalidate);
  return pending;
}
