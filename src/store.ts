import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  replay,
  roundDuration,
  CATALOG_VERSION,
  compatibleCatalog,
  type Tier,
  type Level,
  type Action,
} from "../shared/game";
import { getLevel, tierRoute, request, type Profile, ApiError } from "./api";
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
// The active guest slot keeps the original persistence fields so older
// browsers resume tier zero without a destructive storage migration.
type GuestSlot = {
  guestLevel: number;
  guestTrace: Action[];
  guestStarted: number | null;
  guestCatalogVersion: number;
  guestCleared: number;
};
type Store = GuestSlot & {
  tier: Tier;
  slots: Partial<Record<Tier, GuestSlot>>;
  switchTier: (tier: Tier) => Promise<void>;
  sound: boolean;
  setSound: () => void;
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
  load: (id: number, reset?: boolean, tier?: Tier) => Promise<void>;
  act: (a: Action) => void;
  flush: () => Promise<void>;
  refresh: () => Promise<void>;
  restart: () => Promise<void>;
};
let chain: Promise<void> = Promise.resolve();
export const useGame = create<Store>()(
  persist(
    (set, get) => ({
      tier: 0,
      slots: {},
      guestCleared: 0,
      switchTier: async (tier) => {
        if (get().busy || tier === get().tier) return;
        await get().load(1, false, tier);
      },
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
          const profile = await request<Profile | null>(
            tierRoute("me", get().tier),
          );
          set({ profile });
          let local = get().run;
          const catalogUpdated =
            !!local && !compatibleCatalog(local.catalogVersion, get().tier);
          if (catalogUpdated) {
            set({ run: null, trace: [], sync: profile ? "saved" : "guest" });
            local = null;
          }
          if (!profile && local) {
            const level = await getLevel(local.level, get().tier);
            set({
              level,
              trace: local.trace,
              sync: "offline",
              deadline: local.started
                ? local.started + roundDuration(get().tier)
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
        const profile = await request<Profile>(
          tierRoute(route, get().tier),
          body,
        );
        const active = profile.active;
        set({ profile, run: null, sync: "saved", error: "", paused: false });
        if (
          compatibleCatalog(pending?.catalogVersion, get().tier) &&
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
      load: async (id, reset = false, tier = get().tier) => {
        set({ busy: true });
        try {
          if (
            get().run &&
            !compatibleCatalog(get().run?.catalogVersion, get().tier)
          )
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
          // Stage the target slot without touching the live board. If either
          // request fails, the previous tier, trace and deadline stay together.
          const current = get();
          const switching = tier !== current.tier;
          const {
            guestLevel,
            guestTrace,
            guestStarted,
            guestCatalogVersion,
            guestCleared,
          } = current;
          const active = {
            guestLevel,
            guestTrace,
            guestStarted,
            guestCatalogVersion,
            guestCleared: Math.max(guestCleared, guestLevel - 1),
          };
          const slots = switching
            ? { ...current.slots, [current.tier]: active }
            : current.slots;
          const slot = switching
            ? (slots[tier] ?? {
                guestLevel: 1,
                guestTrace: [],
                guestStarted: null,
                guestCatalogVersion: CATALOG_VERSION,
                guestCleared: 0,
              })
            : active;
          let profile = current.profile;
          if (switching) {
            if (profile) {
              profile = await request<Profile | null>(tierRoute("me", tier));
              if (!profile || profile.id !== current.profile?.id)
                throw Error("请重新登录后切换难度");
              id = Math.min(profile.active?.level || profile.unlocked, 1000);
            } else id = slot.guestLevel;
          }
          const selection = { ...slot, slots, tier, profile };
          const level = await getLevel(id, tier);
          const guestUpdated =
            !profile &&
            !compatibleCatalog(slot.guestCatalogVersion, tier) &&
            slot.guestTrace.length > 0;
          if ((level.version ?? 1) !== CATALOG_VERSION)
            throw Error("服务端关卡尚未更新，请刷新后重试");
          if (profile) {
            const r = await request<{
              id: string;
              trace: Action[];
              revision: number;
              started: number;
              serverNow: number;
            }>(tierRoute("run", tier), {
              level: id,
              reset,
              catalogVersion: CATALOG_VERSION,
            });
            set({
              ...selection,
              level,
              trace: r.trace,
              run: {
                ...r,
                owner: profile.id,
                level: id,
                catalogVersion: CATALOG_VERSION,
              },
              sync: "saved",
              deadline: r.started + roundDuration(tier),
              clockOffset: r.serverNow - Date.now(),
              timedOut: false,
              completedAt: null,
            });
          } else {
            const trace =
              !reset &&
              id === slot.guestLevel &&
              compatibleCatalog(slot.guestCatalogVersion, tier)
                ? slot.guestTrace
                : [];
            const started =
              !reset &&
              id === slot.guestLevel &&
              compatibleCatalog(slot.guestCatalogVersion, tier)
                ? (slot.guestStarted ?? Date.now())
                : Date.now();
            set({
              ...selection,
              level,
              trace,
              run: null,
              guestStarted: started,
              guestCatalogVersion: CATALOG_VERSION,
              deadline: started + roundDuration(tier),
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
          // Replaying an earlier puzzle must not relock later levels.
          guestCleared:
            !run && state.done
              ? Math.max(get().guestCleared, level.id)
              : get().guestCleared,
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
              }>(tierRoute("save", get().tier), {
                id: run.id,
                trace: run.trace,
                revision: run.revision,
                // The server still rejects stale clients. Upgrade only a known
                // compatible local trace before submitting it to this catalog.
                catalogVersion: compatibleCatalog(
                  run.catalogVersion,
                  get().tier,
                )
                  ? CATALOG_VERSION
                  : run.catalogVersion,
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
        const profile = await request<Profile | null>(
          tierRoute("me", get().tier),
        );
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
        const profile = await request<Profile>(
          tierRoute("restart", get().tier),
          {},
        );
        set({ profile, run: null, sync: "saved" });
        await get().load(1);
      },
    }),
    {
      name: "arrowna-v1",
      partialize: (s) => ({
        tier: s.tier,
        slots: s.slots,
        guestCleared: s.guestCleared,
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
