import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  replay,
  ROUND_DURATION_MS,
  CATALOG_VERSION,
  type Level,
  type Action,
} from "../shared/game";
import { request, type Profile, ApiError } from "./api";
export type SyncStatus = "guest" | "saved" | "saving" | "offline" | "conflict";
type Run = {
  catalogVersion?: number;
  id: string;
  owner: string;
  level: number;
  trace: Action[];
  revision: number;
  started?: number;
};
type Store = {
  sound: boolean;
  setSound: () => void;
  guestLevel: number;
  guestTrace: Action[];
  guestStarted: number | null;
  guestCatalogVersion: number;
  profile: Profile | null;
  run: Run | null;
  level: Level | null;
  trace: Action[];
  sync: SyncStatus;
  busy: boolean;
  paused: boolean;
  deadline: number | null;
  clockOffset: number;
  timedOut: boolean;
  completedAt: number | null;
  tick: () => void;
  error: string;
  hydrate: () => Promise<void>;
  authenticate: (route: string, body: unknown) => Promise<void>;
  logout: () => Promise<void>;
  load: (id: number, reset?: boolean) => Promise<void>;
  act: (a: Action) => void;
  flush: () => Promise<void>;
  refresh: () => Promise<void>;
  restart: () => Promise<void>;
};
let chain: Promise<void> = Promise.resolve();
export const useGame = create<Store>()(
  persist(
    (set, get) => ({
      sound: true,
      setSound: () => set((s) => ({ sound: !s.sound })),
      guestLevel: 1,
      guestTrace: [],
      guestStarted: null,
      guestCatalogVersion: 1,
      profile: null,
      run: null,
      level: null,
      trace: [],
      sync: "guest",
      busy: true,
      paused: false,
      deadline: null,
      clockOffset: 0,
      timedOut: false,
      completedAt: null,
      tick: () => {
        const { deadline, clockOffset, level, trace, timedOut } = get();
        if (
          !level ||
          deadline === null ||
          timedOut ||
          Date.now() + clockOffset < deadline
        )
          return;
        const state = replay(level, trace);
        if (!state.done && state.mistakes < 3)
          set({ timedOut: true, paused: false });
      },
      error: "",
      hydrate: async () => {
        try {
          const profile = await request<Profile | null>("me");
          set({ profile });
          let local = get().run;
          const catalogUpdated =
            !!local && (local.catalogVersion ?? 1) !== CATALOG_VERSION;
          if (catalogUpdated) {
            set({ run: null, trace: [], sync: profile ? "saved" : "guest" });
            local = null;
          }
          if (!profile && local) {
            const level = await request<Level>(`level?id=${local.level}`);
            set({
              level,
              trace: local.trace,
              sync: "offline",
              deadline: local.started
                ? local.started + ROUND_DURATION_MS
                : Date.now(),
              error: "登录已过期，请重新登录以同步本机进度",
            });
            return;
          }
          if (profile && local?.owner === profile.id && local.trace.length) {
            const server = profile.active;
            if (server?.id === local.id && server.revision === local.revision) {
              set({ trace: local.trace, sync: "offline" });
              await get().flush();
            } else if (
              server?.id === local.id &&
              JSON.stringify(server.trace) === JSON.stringify(local.trace)
            ) {
              set({ run: { ...local, revision: server.revision } });
            } else set({ run: null, error: "已载入云端最新进度。" });
          }
          const fresh = get().profile;
          await get().load(
            fresh
              ? Math.min(fresh.active?.level || fresh.unlocked, 1000)
              : get().guestLevel,
          );
          if (catalogUpdated)
            set({
              error: "关卡已升级，当前未完成局已重开；已通关进度和证书保留。",
            });
        } catch (e) {
          set({
            error: e instanceof Error ? e.message : "连接失败",
            sync: "offline",
          });
        } finally {
          set({ busy: false });
        }
      },
      authenticate: async (route, body) => {
        await get().flush();
        const pending = get().run;
        const profile = await request<Profile>(route, body);
        const active = profile.active;
        set({ profile, run: null, sync: "saved", error: "", paused: false });
        if (
          (pending?.catalogVersion ?? 1) === CATALOG_VERSION &&
          pending?.owner === profile.id &&
          active?.id === pending.id &&
          active.revision === pending.revision
        ) {
          set({ run: pending, trace: pending.trace, sync: "offline" });
          await get().flush();
        }
        const fresh = get().profile!;
        await get().load(Math.min(fresh.active?.level || fresh.unlocked, 1000));
      },
      logout: async () => {
        await get().flush();
        if (get().sync === "offline" || get().sync === "conflict")
          throw Error("进度尚未同步，请先重试云端保存");
        await request("logout", {});
        set({ profile: null, run: null, sync: "guest" });
        await get().load(get().guestLevel);
      },
      load: async (id, reset = false) => {
        set({ busy: true });
        try {
          if (get().run && (get().run!.catalogVersion ?? 1) !== CATALOG_VERSION)
            set({
              run: null,
              trace: [],
              sync: get().profile ? "saved" : "guest",
            });
          await get().flush();
          if (
            get().run &&
            (get().sync === "offline" || get().sync === "conflict")
          )
            throw Error("请先同步当前进度，再切换关卡");
          set({ error: "", paused: false });
          const level = await request<Level>(`level?id=${id}`),
            profile = get().profile;
          const guestUpdated =
            !profile &&
            get().guestCatalogVersion !== CATALOG_VERSION &&
            get().guestTrace.length > 0;
          if ((level.version ?? 1) !== CATALOG_VERSION)
            throw Error("服务端关卡尚未更新，请刷新后重试");
          if (profile) {
            const r = await request<{
              id: string;
              trace: Action[];
              revision: number;
              started: number;
              serverNow: number;
            }>("run", { level: id, reset, catalogVersion: CATALOG_VERSION });
            set({
              level,
              trace: r.trace,
              run: {
                ...r,
                owner: profile.id,
                level: id,
                catalogVersion: CATALOG_VERSION,
              },
              sync: "saved",
              deadline: r.started + ROUND_DURATION_MS,
              clockOffset: r.serverNow - Date.now(),
              timedOut: false,
              completedAt: null,
            });
          } else {
            const trace =
              !reset &&
              id === get().guestLevel &&
              get().guestCatalogVersion === CATALOG_VERSION
                ? get().guestTrace
                : [];
            const started =
              !reset &&
              id === get().guestLevel &&
              get().guestCatalogVersion === CATALOG_VERSION
                ? (get().guestStarted ?? Date.now())
                : Date.now();
            set({
              level,
              trace,
              run: null,
              guestStarted: started,
              guestCatalogVersion: CATALOG_VERSION,
              deadline: started + ROUND_DURATION_MS,
              clockOffset: 0,
              timedOut: false,
              completedAt: null,
              guestLevel: id,
              guestTrace: trace,
              sync: "guest",
            });
          }
          get().tick();
          if (guestUpdated) set({ error: "关卡已升级，已为你重开当前关卡。" });
        } catch (e) {
          set({ error: e instanceof Error ? e.message : "载入失败" });
          throw e;
        } finally {
          set({ busy: false });
        }
      },
      act: (a) => {
        get().tick();
        const { level, trace, run, paused, busy, sync, timedOut } = get();
        if (!level || paused || busy || timedOut || sync === "conflict") return;
        const next = [...trace, a];
        let state;
        try {
          state = replay(level, next);
        } catch {
          return;
        }
        set({
          trace: next,
          completedAt: state.done ? Date.now() + get().clockOffset : null,
          run: run ? { ...run, trace: next } : null,
          guestTrace: run ? get().guestTrace : next,
          sync: run ? "saving" : "guest",
        });
        if (run) void get().flush();
      },
      flush: async () => {
        chain = chain
          .catch(() => {})
          .then(async () => {
            const run = get().run;
            if (
              !run ||
              !get().profile ||
              run.owner !== get().profile?.id ||
              get().sync === "conflict"
            )
              return;
            if (get().sync === "saved") return;
            set({ sync: "saving" });
            try {
              const result = await request<{
                revision: number;
                profile: Profile;
                expired?: boolean;
                trace?: Action[];
              }>("save", {
                id: run.id,
                trace: run.trace,
                revision: run.revision,
                catalogVersion: run.catalogVersion ?? 1,
              });
              const current = get().run;
              if (current?.id !== run.id) return;
              if (result.expired) {
                const trace = result.trace || [];
                set({
                  run: { ...current, trace, revision: result.revision },
                  trace,
                  profile: result.profile,
                  sync: "saved",
                  timedOut: true,
                  paused: false,
                  completedAt: null,
                  error: "",
                });
                return;
              }
              const changed = current.trace.length !== run.trace.length;
              set({
                run: { ...current, revision: result.revision },
                profile: result.profile,
                sync: changed ? "saving" : "saved",
                error: "",
              });
            } catch (e) {
              if (e instanceof ApiError && e.status === 401)
                set({ profile: null });
              set({
                sync:
                  e instanceof ApiError && e.status === 409
                    ? "conflict"
                    : "offline",
                error: e instanceof Error ? e.message : "网络连接中断",
              });
            }
          });
        await chain;
      },
      refresh: async () => {
        const profile = await request<Profile | null>("me");
        set({
          profile,
          run: null,
          sync: profile ? "saved" : "guest",
          error: "",
        });
        await get().load(
          profile
            ? Math.min(profile.active?.level || profile.unlocked, 1000)
            : get().guestLevel,
        );
      },
      restart: async () => {
        await get().flush();
        const profile = await request<Profile>("restart", {});
        set({ profile, run: null, sync: "saved" });
        await get().load(1);
      },
    }),
    {
      name: "arrowna-v1",
      partialize: (s) => ({
        sound: s.sound,
        guestLevel: s.guestLevel,
        guestTrace: s.guestTrace,
        guestStarted: s.guestStarted,
        guestCatalogVersion: s.guestCatalogVersion,
        run: s.run,
      }),
    },
  ),
);
