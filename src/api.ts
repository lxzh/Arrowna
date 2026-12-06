import type { Action, Level } from "../shared/game";
export type Certificate = {
  id: string;
  name: string;
  cycle: number;
  issued: number;
};
export type Profile = {
  catalogVersion?: number;
  id: string;
  username: string;
  name: string;
  unlocked: number;
  cycle: number;
  joined: number;
  completed: { level: number; score: number; stars: number; elapsed: number }[];
  active: {
    id: string;
    level: number;
    trace: Action[];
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
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json();
  if (!response.ok)
    throw new ApiError(response.status, data.error || "连接服务失败");
  return data;
}
export const getLevel = (id: number) => request<Level>(`level?id=${id}`);
