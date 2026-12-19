import { claimDaily, emptyWallet, type Wallet } from "../shared/rewards";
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
  times?: number[];
  revision: number;
  started?: number;
};
// The active guest slot keeps the original persistence fields so older
// browsers resume tier zero without a destructive storage migration.
type GuestSlot = {
  guestLevel: number;
  guestTrace: Action[];
  guestTimes?: number[];
  guestStarted: number | null;
  guestCatalogVersion: number;
  guestCleared: number;
};
type Store = GuestSlot & {
  tier: Tier;
  slots: Partial<Record<Tier, GuestSlot>>;
  switchTier: (tier: Tier) => Promise<void>;
  dark: boolean;
  toggleTheme: () => void;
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
  guestWallet: Wallet;
  checkIn: () => Promise<boolean>;
  revive: () => Promise<void>;
  act: (a: Exclude<Action, "revive">) => boolean;
  flush: () => Promise<void>;
  refresh: () => Promise<void>;
  restart: () => Promise<void>;
};
// An expired login can still have a pending cloud run. Never mix its
// inventory with the guest balance stored on this device.
export function currentWallet(game: Store) {
  return game.profile?.wallet ?? (game.run ? emptyWallet : game.guestWallet);
}

// Keep action indices stable for saved rounds without timing information.
// A clock correction after reconnecting must not reorder accepted moves.
function appendTime(game: Store) {
  const saved = game.run ? game.run.times : game.guestTimes;
  const times = game.trace.map((_, i) => saved?.[i] ?? 0);
  times.push(
    Math.max(
      times.at(-1) ?? 0,
      game.run?.started ?? 0,
      Date.now() + game.clockOffset,
    ),
  );
  return times;
}

let chain: Promise<void> = Promise.resolve();
export const useGame = create<Store>()(
  persist(
    (set, get) => ({
      tier: 0,
      slots: {},
      guestWallet: emptyWallet,
      guestCleared: 0,
      switchTier: async (tier) => {
        if (get().busy || tier === get().tier) return;
        await get().load(1, false, tier);
      },
      // Default to the device appearance until a local preference exists.
      // Display settings are independent of accounts and difficulty slots.
      dark:
        typeof window !== "undefined" &&
        !!window.matchMedia?.("(prefers-color-scheme: dark)").matches,
      toggleTheme: () => set((s) => ({ dark: !s.dark })),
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
        const state = replay(level, trace, { accepted: trace.length });
        if (!state.done) set({ timedOut: true, paused: false });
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
          const active: GuestSlot = {
            guestTimes: current.guestTimes,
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
              times?: number[];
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
              guestTimes: trace.length ? slot.guestTimes : [],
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
      checkIn: async () => {
        if (get().busy) return false;
        if (!get().run && !get().profile) {
          const current = get().guestWallet;
          const guestWallet = claimDaily(current, Date.now());
          set({ guestWallet });
          return guestWallet !== current;
        }
        // Wait for pending saves so an older profile cannot overwrite
        // the credited balance when it returns from the server.
        set({ busy: true });
        try {
          await get().flush();
          const profile = get().profile;
          if (!profile) throw Error("请重新登录后签到");
          const { wallet, claimed } = await request<{
            wallet: Wallet;
            claimed: boolean;
          }>("checkin", {});
          const current = get().profile;
          if (current?.id !== profile.id) return false;
          set({ profile: { ...current, wallet } });
          return claimed;
        } finally {
          set({ busy: false });
        }
      },
      revive: async () => {
        get().tick();
        const game = get(),
          wallet = currentWallet(game);
        if (game.busy || game.timedOut || !game.level || !wallet.tickets)
          return;
        if (
          replay(game.level, game.trace, { accepted: game.trace.length }).lives
        )
          return;
        set({ busy: true });
        try {
          // Save the last mistake first. A revive is a separate, retryable
          // action and never extends the round or restores hint credits.
          await get().flush();
          get().tick();
          const { run, tier, sync, timedOut } = get();
          if (timedOut) return;
          const trace: Action[] = [...game.trace, "revive"],
            times = appendTime(game);
          if (!run) {
            set({
              guestWallet: { ...wallet, tickets: wallet.tickets - 1 },
              trace,
              guestTrace: trace,
              guestTimes: times,
              paused: false,
            });
            return;
          }
          if (sync !== "saved") throw Error("请先同步本局进度");
          // Only show the recovered heart after the server commits both
          // changes. A retry may return a different accepted timestamp.
          const result = await request<{
            profile: Profile;
            revision: number;
            expired?: boolean;
          }>(tierRoute("save", tier), {
            id: run.id,
            trace,
            times,
            revision: run.revision,
            catalogVersion: CATALOG_VERSION,
          });
          if (get().run?.id !== run.id) return;
          if (result.expired) {
            set({ timedOut: true, paused: false, profile: result.profile });
            return;
          }
          const active = result.profile.active;
          set({
            profile: result.profile,
            run: {
              ...run,
              trace,
              times: active?.id === run.id ? active.times : times,
              revision: result.revision,
            },
            trace,
            paused: false,
          });
          get().tick();
        } catch (e) {
          if (e instanceof ApiError && e.status === 409)
            set({ sync: "conflict", error: e.message });
          if (e instanceof ApiError && e.status === 401)
            set({ profile: null, sync: "offline", error: e.message });
          throw e;
        } finally {
          set({ busy: false });
        }
      },
      act: (a) => {
        get().tick();
        const { level, trace, run, paused, busy, sync, timedOut } = get();
        if (!level || paused || busy || timedOut || sync === "conflict")
          return false;
        const times = appendTime(get());
        const next = [...trace, a];
        let state;
        try {
          state = replay(level, next, {
            times,
            wallet: currentWallet(get()),
            accepted: trace.length,
          });
        } catch {
          return false;
        }
        set({
          trace: next,
          completedAt: state.done ? Date.now() + get().clockOffset : null,
          run: run ? { ...run, trace: next, times } : null,
          guestTimes: run ? get().guestTimes : times,
          // Replaying an earlier puzzle must not relock later levels.
          guestCleared:
            !run && state.done
              ? Math.max(get().guestCleared, level.id)
              : get().guestCleared,
          guestTrace: run ? get().guestTrace : next,
          sync: run ? "saving" : "guest",
        });
        if (run) void get().flush();
        return true;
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
                times?: number[];
              }>(tierRoute("save", get().tier), {
                id: run.id,
                trace: run.trace,
                times: run.times,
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
                  run: {
                    ...current,
                    trace,
                    times: result.times,
                    revision: result.revision,
                  },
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
        dark: s.dark,
        sound: s.sound,
        guestLevel: s.guestLevel,
        guestTrace: s.guestTrace,
        guestTimes: s.guestTimes,
        guestWallet: s.guestWallet,
        guestStarted: s.guestStarted,
        guestCatalogVersion: s.guestCatalogVersion,
        run: s.run,
      }),
    },
  ),
);
