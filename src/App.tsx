import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  ArrowUpRight,
  ArrowRight,
  ArrowLeft,
  ChevronRight,
  ChevronLeft,
  Play,
  Pause,
  RotateCw,
  Undo2,
  Lightbulb,
  Heart,
  Trophy,
  Grid2X2,
  Gamepad2,
  Award,
  Check,
  Cloud as CloudCheck,
  CloudOff,
  CloudUpload,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
  Moon,
  Sun,
  Scan,
  Maximize2,
  Minimize2,
  HelpCircle,
  Settings2,
  LogOut,
  Download,
  Copy,
  Lock,
  Star,
  Sparkles,
  Leaf,
  Timer,
  Flag,
  Flame,
  Target,
  UserRound,
  LoaderCircle,
  Camera,
  RefreshCw,
  X,
  CheckCircle2,
  MapPin,
  CalendarCheck,
  Ticket,
  Zap,
} from "lucide-react";
import { useGame, currentWallet, currentPause } from "./store";
import { checkedIn, comboDeadline, HINT_LIMIT } from "../shared/rewards";
import {
  ComboMeter,
  comboLabel,
  HintPointer,
} from "./components/RoundFeedback";
import { useArrowGuide, ArrowGuide } from "./components/ArrowGuide";
import { Confetti, VictoryStars } from "./components/Victory";
import { ArrowPath, MISSED_COLOR } from "./components/ArrowPath";
import {
  available,
  canRemove,
  COLORS,
  TIERS,
  roundDuration,
  isTier,
  direction,
  replay,
  scoreFor,
  starsFor,
  type Level,
  type Arrow,
} from "../shared/game";
import { getLevel, tierRoute, request, type Rank } from "./api";
import { Dialog } from "./components/ui/Dialog";
import { Button } from "./components/ui/Button";
import { downloadCertificate } from "./certificate";
import { sound } from "./audio";
import { CELL_SIZE } from "./game/arrow-flight";

// Phones, touch tablets and embedded browsers may expose a fullscreen
// method without allowing a normal HTML element to use it.
const compactScreen = "(max-width: 800px), (pointer: coarse)";
function prefersFocus() {
  return (
    typeof document === "undefined" ||
    !document.fullscreenEnabled ||
    window.matchMedia(compactScreen).matches
  );
}
type Page = "play" | "levels" | "ranking" | "awards";
type Modal =
  | null
  | "auth"
  | "help"
  | "settings"
  | "profile"
  | "reset"
  | "daily"
  | "journey";
const modalCopy = {
  auth: ["为你的旅程，留一个位置。", "一个账号，随时随地继续解谜。"],
  help: ["每个方向，都有答案。", "规则很简单，给自己一点观察的时间。"],
  settings: ["调整你的快乐节奏", "找到最适合你的游戏方式。"],
  profile: ["我的解谜档案", "在这里，看看一路走来的小小突破。"],
  reset: [
    "重新开始本关？",
    "本局进度将重置，已通关记录保留。",
  ],
  journey: [
    "新的旅程，新的方向。",
    "保留证书和历史最佳排名，从第一关重新出发。",
  ],
  daily: ["每日签到", "每天可领取一次，北京时间零点刷新。"],
};
const time = (n: number) =>
  `${Math.floor(n / 60)
    .toString()
    .padStart(2, "0")}:${Math.floor(n % 60)
    .toString()
    .padStart(2, "0")}`;
let initialized = false;
function Logo({ small = false }: { small?: boolean }) {
  return (
    <a
      href="#"
      onClick={(e) => e.preventDefault()}
      className={`brand ${small ? "brand-small" : ""}`}
      aria-label="Arrowna 首页"
    >
      <span className="brand-icon">
        <ArrowUpRight strokeWidth={2.7} />
      </span>
      <span>
        arrowna<span className="brand-dot">.</span>
      </span>
    </a>
  );
}
// Icon-only actions share one name for hover text and screen readers.
function iconLabel(label: string) {
  return { title: label, "aria-label": label };
}
function IconButton({
  label,
  children,
  onClick,
  disabled = false,
}: {
  label: string;
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      className="icon-button"
      {...iconLabel(label)}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </button>
  );
}
function Auth({ onClose }: { onClose: () => void }) {
  const [mode, setMode] = useState<"login" | "register">("register"),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    try {
      await useGame.getState().authenticate(mode, Object.fromEntries(f));
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "登录失败");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="auth-mark">
        <ArrowUpRight size={30} />
      </div>
      <div className="segmented">
        <button
          onClick={() => {
            setMode("register");
            setError("");
          }}
          className={mode === "register" ? "selected" : ""}
        >
          创建账号
        </button>
        <button
          onClick={() => {
            setMode("login");
            setError("");
          }}
          className={mode === "login" ? "selected" : ""}
        >
          已有账号
        </button>
      </div>
      <form className="auth-form" onSubmit={submit}>
        {mode === "register" && (
          <label>
            你的昵称
            <input
              name="name"
              required
              maxLength={16}
              placeholder="我们该怎么称呼你？"
              autoComplete="nickname"
            />
          </label>
        )}
        <label>
          账号
          <input
            name="username"
            required
            minLength={3}
            maxLength={24}
            pattern="[a-zA-Z0-9_]+"
            placeholder="3–24 位字母、数字或下划线"
            autoComplete="username"
          />
        </label>
        <label>
          密码
          <input
            name="password"
            type="password"
            required
            minLength={8}
            maxLength={128}
            placeholder="至少 8 位，记得好好保管"
            autoComplete={
              mode === "register" ? "new-password" : "current-password"
            }
          />
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <Button type="submit" disabled={busy}>
          {busy ? (
            <LoaderCircle className="spin" size={18} />
          ) : (
            <CloudCheck size={18} />
          )}{" "}
          {mode === "register" ? "开启云端旅程" : "登录并继续"}
        </Button>
        <p className="fine-print">
          登录后自动保存进度，在任何设备继续。
          <br />
          账号无需邮箱，请妥善保管密码。
        </p>
      </form>
    </>
  );
}
function MiniBoard() {
  return (
    <svg viewBox="0 0 130 90" aria-hidden="true">
      <g
        fill="none"
        strokeWidth="5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path stroke="#9ebd8e" d="M18 63V40H43V18m-7 8 7-8 7 8" />
        <path stroke="#b49ad8" d="M65 18v27H47v27H25m8-7-8 7 8 7" />
        <path stroke="#dda3aa" d="M89 68V50h23V26m-7 7 7-7 7 7" />
      </g>
    </svg>
  );
}
export default function App() {
  const game = useGame(),
    [page, setPage] = useState<Page>("play"),
    [modal, setModal] = useState<Modal>(null),
    [rankings, setRankings] = useState<Rank[]>([]),
    [rankError, setRankError] = useState(false),
    [rankTime, setRankTime] = useState<Date | null>(null),
    [chapter, setChapter] = useState(0),
    [hint, setHint] = useState<number | null>(null),
    [shaking, setShaking] = useState<number | null>(null),
    [toast, setToast] = useState(""),
    [now, setNow] = useState(Date.now()),
    [zoomed, setZoomed] = useState(false),
    [fullscreen, setFullscreen] = useState(false),
    [compact, setCompact] = useState(prefersFocus),
    [focused, setFocused] = useState(false),
    [flying, setFlying] = useState<Set<number>>(() => new Set()),
    [resultDismissed, setResultDismissed] = useState(false);
  // Track simultaneous departures separately so the result waits for the
  // last tail. Undo cancels only the corresponding flight.
  const finishFlight = useCallback((id: number) => {
    setFlying((active) => {
      if (!active.has(id)) return active;
      const next = new Set(active);
      next.delete(id);
      return next;
    });
  }, []);
  const scrollBeforeFocus = useRef<number | null>(null);
  const focusControl = !fullscreen && (compact || focused);
  const themeLabel = game.dark ? "切换到白天模式" : "切换到暗夜模式";
  const themeButton = (
    <button
      type="button"
      className="icon-button theme-button"
      onClick={game.toggleTheme}
      {...iconLabel(themeLabel)}
    >
      {game.dark ? <Sun size={19} /> : <Moon size={18} />}
    </button>
  );
  // Apply the palette above the app shell so portal dialogs and the
  // browser toolbar change together, including on a saved-game reload.
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = game.dark ? "dark" : "light";
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", game.dark ? "#111b1a" : "#f5f5ef");
  }, [game.dark]);
  useLayoutEffect(() => {
    // Removing navigation changes the page height. Restore scroll after
    // the original layout is back, without remounting the active board.
    if (focused) window.scrollTo(0, 0);
    else if (scrollBeforeFocus.current !== null) {
      window.scrollTo(0, scrollBeforeFocus.current);
      scrollBeforeFocus.current = null;
    }
  }, [focused]);
  function toggleFocus() {
    if (!focused) scrollBeforeFocus.current = window.scrollY;
    setFocused(!focused);
  }
  async function toggleFullscreen() {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return;
    }
    try {
      await document.querySelector(".game-card")?.requestFullscreen();
    } catch (error) {
      // Webviews may reject a fullscreen request even when it is enabled.
      console.warn("Fullscreen unavailable, using focus mode", error);
      setCompact(true);
      toggleFocus();
    }
  }
  const wallet = currentWallet(game);
  const pause = currentPause(game);
  // The browser may suspend interval ticks in a hidden tab. Sample a
  // fresh wall clock before the first frame of a resumed round.
  useLayoutEffect(() => {
    setNow(Date.now());
  }, [game.paused, game.deadline]);
  // Loading a slot can finish between timer ticks. The first frame must
  // not show more time than the round allows, including after a reset.
  const clock =
    pause.at ??
    Math.max(
      now + game.clockOffset,
      (game.deadline ?? 0) - roundDuration(game.tier),
    );
  // Daily claims use the real date even when the board is frozen.
  const signed = checkedIn(wallet, now + game.clockOffset);
  const times = game.run ? game.run.times : game.guestTimes;
  const state = useMemo(() => {
    try {
      return game.level
        ? replay(game.level, game.trace, {
            times,
            pause,
            wallet,
            accepted: game.trace.length,
          })
        : null;
    } catch {
      return null;
    }
  }, [game.level, game.trace, times, wallet, pause]);
  // The combo and round clocks may cross second boundaries at different times.
  const activeCombo = useRef(false);
  useLayoutEffect(() => {
    activeCombo.current = !!state && state.combo.count >= 2 &&
      !game.paused && !state.done && !game.timedOut &&
      clock < comboDeadline(state.combo.last, wallet);
  }, [state, game.paused, game.timedOut, clock, wallet]);
  const lives = state?.lives ?? 3;
  const hintsLeft = Math.max(0, HINT_LIMIT - (state?.hints ?? 0));
  const earned = state ? starsFor(state) : 0;
  // Previewing a direction is independent of the hint budget and scoring.
  const preview = useArrowGuide(
    game.level,
    page === "play" &&
      modal === null &&
      !game.busy &&
      !game.paused &&
      !game.timedOut &&
      !!lives &&
      !state?.done,
  );
  const bestLabel = comboLabel(state?.combo.best ?? 0);
  const secondsLeft =
    game.deadline === null
      ? roundDuration(game.tier) / 1000
      : Math.max(
          0,
          Math.ceil((game.deadline - (game.completedAt ?? clock)) / 1000),
        );
  // Scale the dot with the board density, keeping it narrower than the
  // arrow stroke. A tile offset of half a cell centers the whole circle
  // on each arrow coordinate instead of clipping it at a tile boundary.
  const dotRadius = game.level?.height
    ? 3.4
    : Math.min(2.5, (game.level?.size ?? 10) * 0.13);
  const remaining = game.level
    ? game.level.arrows.length - (state?.removed.length || 0)
    : 0;
  const cleared =
    game.profile?.completed.length ??
    Math.max(
      game.guestCleared,
      game.guestLevel - 1,
      state?.done ? game.guestLevel : 0,
    );
  const unlocked = game.profile?.unlocked || Math.min(1000, cleared + 1);
  const totalScore =
    game.profile?.completed.reduce((a, b) => a + b.score, 0) || 0;
  const myRank = rankings.findIndex((r) => r.id === game.profile?.id) + 1;
  // Keep switching available even after a timeout or the third mistake.
  const tierPicker = (
    <div className="tier-picker" role="group" aria-label="选择模式">
      {TIERS.map((label, index) => (
        <button
          key={label}
          aria-pressed={game.tier === index}
          disabled={game.busy}
          onClick={() => {
            if (isTier(index)) safe(() => game.switchTier(index));
          }}
        >
          {label}
          {isTier(index) && <small>{time(roundDuration(index) / 1000)}</small>}
        </button>
      ))}
    </div>
  );
  const safe = (operation: () => Promise<unknown>) =>
    void operation().catch((e) =>
      setToast(e instanceof Error ? e.message : "操作失败，请重试"),
    );
  async function refreshRanks() {
    // A slow response from the previous tier must not replace this ranking.
    const tier = useGame.getState().tier;
    try {
      const rows = await request<Rank[]>(tierRoute("leaderboard", tier));
      if (useGame.getState().tier !== tier) return;
      setRankings(rows);
      setRankError(false);
      setRankTime(new Date());
    } catch {
      if (useGame.getState().tier === tier) setRankError(true);
    }
  }
  useEffect(() => {
    if (!initialized) {
      initialized = true;
      void useGame.getState().hydrate();
    }
    const interval = setInterval(() => {
      if (!document.hidden) {
        void refreshRanks();
        const g = useGame.getState();
        if (g.sync === "offline") void g.flush();
      }
    }, 15000);
    const online = () => {
      void useGame.getState().flush();
      void refreshRanks();
    };
    window.addEventListener("online", online);
    const visibility = () => {
      useGame.getState().tick();
      if (document.hidden) void useGame.getState().setPaused(true);
    };
    document.addEventListener("visibilitychange", visibility);
    const screenQuery = window.matchMedia(compactScreen);
    const updateMode = () => setCompact(prefersFocus());
    screenQuery.addEventListener("change", updateMode);
    const fs = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", fs);
    const timer = setInterval(() => {
      const live = useGame.getState();
      live.tick();
      // Preserve timeout precision while updating React only when a visible
      // second changes. A running combo has its own independent deadline.
      if (document.hidden) return;
      const sample = Date.now();
      const end = (live.deadline ?? 0) - live.clockOffset;
      setNow((last) => {
        const changed = Math.ceil((end - last) / 1000) !== Math.ceil((end - sample) / 1000);
        return changed || activeCombo.current ? sample : last;
      });
    }, 200);
    return () => {
      clearInterval(interval);
      clearInterval(timer);
      window.removeEventListener("online", online);
      document.removeEventListener("visibilitychange", visibility);
      screenQuery.removeEventListener("change", updateMode);
      document.removeEventListener("fullscreenchange", fs);
    };
  }, []);
  useEffect(() => {
    setRankings([]);
    setRankTime(null);
    setRankError(false);
    void refreshRanks();
    setChapter(Math.floor((Math.min(unlocked, 1000) - 1) / 100));
  }, [game.tier]);
  useEffect(() => {
    setZoomed(false);
    setShaking(null);
    setResultDismissed(false);
    setFlying((active) => active.size ? new Set<number>() : active);
    setHint(null);
  }, [game.tier, game.level?.id, game.run?.id, game.guestStarted]);
  useEffect(() => {
    // Navigating away unmounts the paths and cancels their frame callbacks.
    if (page !== "play") setFlying((active) => active.size ? new Set<number>() : active);
  }, [page]);
  useEffect(() => {
    if (state?.done && !game.timedOut) {
      if (game.sound) sound("win");
      // Fetch only the next layout during the victory animation. No clock
      // starts until the player actually enters the next round.
      if (game.level && game.level.id < 1000)
        void getLevel(game.level.id + 1, game.tier).catch(() =>
          console.debug("Next board preload unavailable"),
        );
      void refreshRanks();
    }
  }, [state?.done, game.timedOut]);
  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => setToast(""), 4200);
      return () => clearTimeout(timer);
    }
  }, [toast]);
  useEffect(() => {
    if (hint !== null) {
      const t = setTimeout(() => setHint(null), 9000);
      return () => clearTimeout(t);
    }
  }, [hint]);
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.matches("input,textarea") || modal) return;
      if (e.key === "Escape") setFocused(false);
      if (
        e.key.toLowerCase() === "p" &&
        !e.repeat &&
        page === "play" &&
        !useGame.getState().timedOut
      )
        void useGame.getState().setPaused(!useGame.getState().paused);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [modal, page]);
  const remove = useCallback((id: number) => {
    useGame.getState().tick();
    const live = useGame.getState();
    if (
      !live.level ||
      live.paused ||
      live.timedOut ||
      live.busy ||
      live.sync === "conflict"
    )
      return;
    const current = replay(live.level, live.trace, {
      accepted: live.trace.length,
    });
    if (current.done || !current.lives || current.removed.includes(id)) return;
    const ok = canRemove(live.level, id, current.removed);
    if (!live.act(id)) return;
    if (ok && !window.matchMedia("(prefers-reduced-motion: reduce)").matches)
      setFlying((active) => new Set(active).add(id));
    if (ok || current.lives === 1) setHint(null);
    if (live.sound) sound(ok ? "remove" : "error");
    if (!ok) {
      setShaking(id);
      setTimeout(() => setShaking(null), 450);
    }
  }, []);
  // Timer ticks, rank refreshes and dialogs do not change board geometry.
  // Keep the SVG children stable until a move or visual cue changes.
  const arrows = useMemo(() => {
    const level = game.level;
    if (!level) return null;
    const removed = new Set(state?.removed);
    return level.arrows.map((arrow) => {
      const present = !removed.has(arrow.id);
      if (!present && !flying.has(arrow.id)) return null;
      return (
        <ArrowPath
          key={arrow.id}
          arrow={arrow}
          level={level}
          remove={remove}
          highlight={hint === arrow.id}
          missed={state?.missed.has(arrow.id) ?? false}
          shaking={shaking === arrow.id}
          present={present}
          onExit={finishFlight}
        />
      );
    });
  }, [game.level, state, flying, remove, hint, shaking, finishFlight]);
  // Silhouette dots describe the original board, including cleared cells.
  const guides = useMemo(() => {
    const level = game.level;
    if (!level?.shape) return "";
    return level.arrows.flatMap(a => a.points.map(([x, y]) =>
      `M${(x + 1) * CELL_SIZE} ${(y + 1) * CELL_SIZE}h0`,
    )).join("");
  }, [game.level]);
  function getHint() {
    if (!game.level || !state || !hintsLeft || hint !== null) return;
    const possible = available(game.level, state.removed);
    if (possible.length && game.act("hint")) {
      setHint(possible[0]);
    }
  }
  async function next() {
    if (game.level && game.level.id < 1000) {
      await game.load(game.level.id + 1);
      setPage("play");
    } else {
      setResultDismissed(true);
      setFocused(false);
      setPage("awards");
    }
  }
  async function share() {
    await navigator.clipboard.writeText(location.origin);
    setToast("游戏链接已复制，邀请朋友来挑战吧。");
  }
  async function capture() {
    if (!game.level || !state) return;
    const canvas = document.createElement("canvas");
    canvas.width = 1000;
    // Keep the same cell pitch on both axes in exported portraits.
    const unit = 800 / (game.level.size - 1);
    const extraHeight = Math.round(
      ((game.level.height ?? game.level.size) - game.level.size) * unit,
    );
    canvas.height = 1160 + extraHeight;
    const c = canvas.getContext("2d")!;
    const palette = getComputedStyle(document.documentElement);
    c.fillStyle = palette.getPropertyValue("--cream");
    c.fillRect(0, 0, 1000, canvas.height);
    c.fillStyle = palette.getPropertyValue("--green");
    c.font = "bold 42px sans-serif";
    c.fillText("↗ arrowna.", 65, 85);
    c.fillStyle = palette.getPropertyValue("--caption");
    c.font = "24px sans-serif";
    c.fillText(`第 ${game.level.id} / 1000 关 · ${TIERS[game.tier]}`, 65, 140);
    c.fillStyle = palette.getPropertyValue("--board");
    c.fillRect(50, 180, 900, 900 + extraHeight);
    // Draw guides first so they never interrupt the exported arrow lines.
    c.fillStyle = palette.getPropertyValue("--grid-dot");
    // Keep exported guides within the original silhouette after moves.
    const guides = game.level.shape
      ? new Set(game.level.arrows.flatMap(a => a.points.map(p => p.join(","))))
      : null;
    for (let row = 0; row < (game.level.height ?? game.level.size); row++) {
      for (let col = 0; col < game.level.size; col++) {
        if (guides && !guides.has([col, row].join(","))) continue;
        c.beginPath();
        c.arc(
          100 + col * unit,
          230 + row * unit,
          (unit * dotRadius) / CELL_SIZE,
          0,
          2 * Math.PI,
        );
        c.fill();
      }
    }
    for (const a of game.level.arrows.filter(
      (a) => !state.removed.includes(a.id),
    )) {
      const ps = a.points.map(([x, y]) => [100 + x * unit, 230 + y * unit]);
      c.beginPath();
      ps.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
      c.strokeStyle = state.missed.has(a.id) ? MISSED_COLOR : COLORS[a.color];
      c.lineWidth = Math.min(9, unit * 0.22);
      c.lineCap = "round";
      c.lineJoin = "round";
      c.stroke();
      const [dx, dy] = direction(a),
        h = ps.at(-1)!;
      c.beginPath();
      // Match the filled portrait markers in the shared board screenshot.
      if (game.level.height) {
        const u = h[0] - dx * unit * 0.42,
          v = h[1] - dy * unit * 0.42;
        c.moveTo(u - (dy * unit) / 3, v + (dx * unit) / 3);
        c.lineTo(h[0] + dx * unit * 0.22, h[1] + dy * unit * 0.22);
        c.lineTo(u + (dy * unit) / 3, v - (dx * unit) / 3);
        c.fillStyle = c.strokeStyle;
        c.fill();
        continue;
      }
      const tip = Math.min(14, unit * 0.32);
      c.moveTo(
        h[0] - dx * tip - dy * tip * 0.7,
        h[1] - dy * tip + dx * tip * 0.7,
      );
      c.lineTo(h[0] + dx * 2, h[1] + dy * 2);
      c.lineTo(
        h[0] - dx * tip + dy * tip * 0.7,
        h[1] - dy * tip - dx * tip * 0.7,
      );
      c.stroke();
    }
    c.fillStyle = palette.getPropertyValue("--caption");
    c.font = "21px sans-serif";
    c.fillText(
      `已消除 ${state.removed.length}/${game.level.arrows.length} · 给思绪一点留白`,
      65,
      1125 + extraHeight,
    );
    const a = document.createElement("a");
    a.download = `Arrowna-${TIERS[game.tier]}-第${game.level.id}关.png`;
    a.href = canvas.toDataURL("image/png");
    a.click();
    setToast("游戏截图已保存");
  }
  const nav = [
    { id: "play" as Page, label: "开始游戏", icon: Gamepad2 },
    { id: "levels" as Page, label: "关卡地图", icon: Grid2X2 },
    { id: "ranking" as Page, label: "全球排行", icon: Trophy },
    { id: "awards" as Page, label: "我的成就", icon: Award },
  ];
  return (
    <div className={focused ? "app-shell is-focused" : "app-shell"}>
      <aside className="sidebar">
        <Logo />
        <div className="sidebar-label">一点专注，一点快乐</div>
        <nav>
          {nav.map((n) => (
            <button
              key={n.id}
              onClick={() => {
                setPage(n.id);
                if (n.id === "levels")
                  setChapter(Math.floor((Math.min(unlocked, 1000) - 1) / 100));
              }}
              className={page === n.id ? "nav-item active" : "nav-item"}
            >
              <n.icon size={20} />
              <span>{n.label}</span>
              {n.id === "play" && <span className="nav-dot" />}
              {n.id === "levels" && <span className="nav-count">1000</span>}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="little-note">
            <span className="note-spark">✳</span>
            <p>
              慢慢来，
              <br />
              每个方向都有答案。
            </p>
            <span>TAKE A LITTLE BREAK</span>
            <MiniBoard />
          </div>
          <button className="sidebar-help" onClick={() => setModal("help")}>
            <HelpCircle size={18} />
            玩法与帮助
            <ArrowUpRight size={15} />
          </button>
          <div className="sidebar-copyright">
            © {new Date().getFullYear()} Arrowna<span>为专注留一点空间</span>
          </div>
        </div>
      </aside>
      <div className="workspace">
        <header className="topbar">
          <div className="breadcrumb">
            你的快乐小角落 <ChevronRight size={14} />
            <span>{nav.find((n) => n.id === page)?.label}</span>
          </div>
          <Logo small />
          <div className="top-actions">
            <span
              className={`connection ${game.sync === "offline" || game.sync === "conflict" ? "connection-offline" : ""}`}
            >
              <i />
              {game.sync === "offline"
                ? "等待同步"
                : game.sync === "conflict"
                  ? "进度冲突"
                  : "云端已连接"}
            </span>
            <button
              className="daily-entry"
              onClick={() => setModal("daily")}
              disabled={game.busy}
            >
              <CalendarCheck size={16} />
              {signed ? "已签到" : "签到"}
              <span aria-label={`复活券 ${wallet.tickets} 张`}>
                <Ticket size={15} />
                {wallet.tickets}
              </span>
            </button>
            {!focused && !fullscreen && themeButton}
            <IconButton label="游戏设置" onClick={() => setModal("settings")}>
              <Settings2 size={19} />
            </IconButton>
            <button
              className="profile-button"
              aria-label={game.profile?.name || "登录 / 注册"}
              onClick={() => setModal(game.profile ? "profile" : "auth")}
            >
              <span className="avatar">
                {game.profile ? (
                  game.profile.name.slice(0, 1)
                ) : (
                  <UserRound size={17} />
                )}
              </span>
              <span>{game.profile ? game.profile.name : "登录 / 注册"}</span>
              <ChevronRight size={15} />
            </button>
          </div>
        </header>
        <main>
          {page !== "play" && (
            <div className="page-heading">
              <div>
                <div className="eyebrow">
                  <span /> A LITTLE FOCUS, A LITTLE JOY
                </div>
                <h1>
                  {page === "levels"
                    ? "每一步，都有新方向。"
                    : page === "ranking"
                      ? "与同好，一起向前。"
                      : "把坚持，变成闪光。"}
                </h1>
                <p>
                  {page === "levels"
                    ? "每种模式各有 1000 关，进度独立保存。"
                    : page === "ranking"
                      ? "每一次突破都值得被看见。各自挑战，共享精彩。"
                      : "记录每一个小小的突破，收集属于你的成就。"}
                </p>
              </div>
              {tierPicker}
            </div>
          )}
          {game.error && (
            <div className="notice" role="status">
              <CloudOff size={17} />
              <span>{game.error}</span>
              <button
                disabled={game.busy}
                onClick={() =>
                  safe(
                    game.sync === "conflict"
                      ? game.refresh
                      : game.level
                        ? game.flush
                        : game.hydrate,
                  )
                }
              >
                {game.sync === "conflict" ? "载入云端进度" : "重试"}
              </button>
            </div>
          )}
          {page === "play" && (
            <div className="play-layout">
              <section className="game-card">
                {tierPicker}
                <div className="game-header">
                  <div className="game-top">
                    <h1 className="level-title">
                      第 {String(game.level?.id || 1).padStart(3, "0")} 关
                      {/* The tier picker is hidden while the board fills the screen. */}
                      {(focused || fullscreen || game.level?.shape) && (
                        <span
                          className={`difficulty diff-${game.level?.difficulty || 0} ${game.level?.shape ? "motif" : ""}`}
                        >
                          {!game.level?.shape && <i />}
                          {game.level?.shape ?? TIERS[game.tier]}
                        </span>
                      )}
                    </h1>
                    <div className="lives" aria-label={`剩余 ${lives} 次机会`}>
                      {[0, 1, 2].map((i) => (
                        <Heart
                          key={i}
                          size={23}
                          fill={i < lives ? "currentColor" : "none"}
                          className={i >= lives ? "empty" : ""}
                        />
                      ))}
                    </div>
                  </div>
                  <div className="game-subline">
                    {game.tier >= 1 && (
                      <IconButton
                        label={zoomed ? "还原棋盘" : "放大棋盘"}
                        onClick={() => setZoomed(!zoomed)}
                      >
                        {zoomed ? <ZoomOut size={17} /> : <ZoomIn size={17} />}
                      </IconButton>
                    )}
                    {(focused || fullscreen) && themeButton}
                    {!focused && (
                      <IconButton
                        label={game.sound ? "关闭音效" : "开启音效"}
                        onClick={game.setSound}
                      >
                        {game.sound ? (
                          <Volume2 size={17} />
                        ) : (
                          <VolumeX size={17} />
                        )}
                      </IconButton>
                    )}
                    {!focused && (
                      <IconButton
                        label="保存游戏截图"
                        onClick={() => safe(capture)}
                      >
                        <Camera size={17} />
                      </IconButton>
                    )}
                    {focusControl ? (
                      <button
                        type="button"
                        className="focus-button"
                        {...iconLabel(focused ? "退出清屏" : "清屏")}
                        aria-pressed={focused}
                        onClick={toggleFocus}
                      >
                        {focused ? <Minimize2 size={18} /> : <Scan size={18} />}
                      </button>
                    ) : (
                      <IconButton
                        label={fullscreen ? "退出全屏" : "全屏游戏"}
                        onClick={() => safe(toggleFullscreen)}
                      >
                        {fullscreen ? (
                          <Minimize2 size={17} />
                        ) : (
                          <Maximize2 size={17} />
                        )}
                      </IconButton>
                    )}
                  </div>
                </div>
                <div
                  className={`board-wrap ${game.level?.shape ? "silhouette" : ""} ${game.level?.height && !game.level.shape ? "portrait" : ""} ${game.paused ? "is-paused" : ""}`}
                >
                  <div className="board-corner corner-tl" />
                  <div className="board-corner corner-tr" />
                  <div className="board-corner corner-bl" />
                  <div className="board-corner corner-br" />
                  {game.level && (
                    <div
                      className={
                        zoomed ? "board-viewport enlarged" : "board-viewport"
                      }
                      key={`${game.tier}-${game.level.id}`}
                    >
                      <svg
                        className={
                          hint === null ? "game-board" : "game-board show-hint"
                        }
                        viewBox={`0 0 ${(game.level.size + 1) * CELL_SIZE} ${((game.level.height ?? game.level.size) + 1) * CELL_SIZE}`}
                        aria-label={`第 ${game.level.id} 关箭头棋盘`}
                        onPointerDownCapture={preview.begin}
                        onClickCapture={preview.preventMove}
                        onContextMenu={(event) => {
                          if ((event.target as Element).closest("[data-arrow-id]"))
                            event.preventDefault();
                        }}
                        style={{
                          pointerEvents:
                            game.busy || game.paused || game.timedOut || !lives
                              ? "none"
                              : "auto",
                        }}
                      >
                        <defs>
                          <pattern
                            id="dots"
                            x={CELL_SIZE / 2}
                            y={CELL_SIZE / 2}
                            width={CELL_SIZE}
                            height={CELL_SIZE}
                            patternUnits="userSpaceOnUse"
                          >
                            <circle
                              cx={CELL_SIZE / 2}
                              cy={CELL_SIZE / 2}
                              r={dotRadius}
                              fill="var(--grid-dot)"
                            />
                          </pattern>
                        </defs>
                        {/* A single path preserves the silhouette without one DOM node per cell. */}
                        {game.level.shape ? (
                          <path
                            pointerEvents="none"
                            stroke="var(--grid-dot)"
                            strokeLinecap="round"
                            strokeWidth={2 * dotRadius}
                            d={guides}
                          />
                        ) : <rect
                          x={CELL_SIZE / 2}
                          y={CELL_SIZE / 2}
                          pointerEvents="none"
                          width={game.level.size * CELL_SIZE}
                          height={
                            (game.level.height ?? game.level.size) * CELL_SIZE
                          }
                          fill="url(#dots)"
                        />}
                        {arrows}
                        {preview.guide && (
                          <ArrowGuide arrow={preview.guide} level={game.level} />
                        )}
                        {hint !== null && (
                          <HintPointer id={hint} level={game.level} />
                        )}
                      </svg>
                    </div>
                  )}
                  {game.busy && (
                    <div className="board-overlay">
                      <LoaderCircle className="spin" size={28} />
                      <p>加载中…</p>
                    </div>
                  )}
                  {!game.busy && !game.level && (
                    <div className="board-overlay">
                      <CloudOff size={30} />
                      <p>暂时无法加载关卡</p>
                      <Button onClick={() => safe(game.hydrate)}>
                        重新连接
                      </Button>
                    </div>
                  )}
                  {game.paused && !game.busy && !game.timedOut && (
                    <div className="board-overlay pause-overlay">
                      <span className="pause-circle">
                        <Pause size={28} />
                      </span>
                      <h3>游戏已暂停</h3>
                      {game.run?.pendingPause !== undefined && (
                        <p>
                          {game.sync === "saving"
                            ? "正在同步…"
                            : "暂停尚未同步，请联网重试。"}
                        </p>
                      )}
                      <Button onClick={() => safe(() => game.setPaused(false))}>
                        <Play size={17} />
                        继续游戏
                      </Button>
                    </div>
                  )}
                  {state?.done && !game.timedOut && resultDismissed && (
                    <div className="board-overlay">
                      <CheckCircle2 size={40} />
                      <h3>这关，漂亮地解开了！</h3>
                      <Button onClick={() => safe(next)}>
                        继续旅程
                        <ArrowRight size={17} />
                      </Button>
                    </div>
                  )}
                </div>
                <div className="game-status">
                  <span
                    role="img"
                    aria-label={`剩余箭头 ${remaining}，共 ${game.level?.arrows.length ?? 0} 支`}
                  >
                    <Target size={16} />
                    <b>{String(remaining).padStart(2, "0")}</b>
                    <span className="status-divider">
                      / {game.level?.arrows.length || "—"}
                    </span>
                  </span>
                  {state && (
                    <ComboMeter
                      combo={state.combo}
                      wallet={wallet}
                      now={clock}
                      ended={state.done || game.timedOut || !lives}
                    />
                  )}
                  <span
                    className={secondsLeft <= 30 ? "timer-urgent" : ""}
                    role="timer"
                    aria-label={`剩余时间 ${secondsLeft} 秒`}
                  >
                    <Timer size={16} />
                    {time(secondsLeft)}
                  </span>
                </div>
                <div className="game-controls">
                  <button
                    {...iconLabel("重新开始")}
                    onClick={() => setModal("reset")}
                    disabled={game.busy || !game.level}
                  >
                    <span className="control-icon">
                      <RotateCw size={21} />
                    </span>
                  </button>
                  <button
                    className="hint-control"
                    onClick={getHint}
                    {...iconLabel(`提示，剩余 ${hintsLeft} 次`)}
                    disabled={
                      !hintsLeft ||
                      hint !== null ||
                      game.sync === "conflict" ||
                      !state ||
                      state.done ||
                      !lives ||
                      game.timedOut ||
                      game.paused ||
                      game.busy
                    }
                  >
                    <span className="control-icon">
                      <Lightbulb size={23} />
                    </span>
                    <span className="control-badge">{hintsLeft}</span>
                  </button>
                  <button
                    {...iconLabel("撤销一步")}
                    onClick={() => {
                      const last = state?.history.at(-1);
                      if (game.act("undo")) {
                        setHint(null);
                        if (last !== undefined) finishFlight(last);
                      }
                    }}
                    disabled={
                      !state?.history.length ||
                      state.done ||
                      !lives ||
                      game.timedOut ||
                      game.paused ||
                      game.busy
                    }
                  >
                    <span className="control-icon">
                      <Undo2 size={21} />
                    </span>
                  </button>
                  <span className="controls-separator" />
                  <button
                    {...iconLabel(game.paused ? "继续游戏" : "暂停游戏")}
                    onClick={() => safe(() => game.setPaused(!game.paused))}
                    disabled={
                      game.busy || game.timedOut || state?.done || !lives
                    }
                  >
                    <span className="control-icon">
                      {game.paused ? <Play size={20} /> : <Pause size={20} />}
                    </span>
                  </button>
                </div>
                <div className="game-footnote">
                  <span>
                    {game.profile ? (
                      game.sync === "saving" ? (
                        <CloudUpload size={14} />
                      ) : game.sync === "saved" ? (
                        <CloudCheck size={14} />
                      ) : (
                        <CloudOff size={14} />
                      )
                    ) : (
                      <CloudOff size={14} />
                    )}{" "}
                    {game.profile
                      ? {
                          saving: "保存中…",
                          saved: "已同步",
                          offline: "进度保存在本机，恢复连接后自动同步",
                          conflict: "另一台设备已更新，请载入最新进度",
                          guest: "本机练习模式",
                        }[game.sync]
                      : "进度保存在本机"}
                  </span>
                  {!game.profile && (
                    <button onClick={() => setModal("auth")}>
                      登录 <ArrowUpRight size={13} />
                    </button>
                  )}
                </div>
              </section>
              <aside className="right-column">
                <section className="progress-card">
                  <div className="card-heading">
                    <h3>通关进度</h3>
                    <span className="round-icon">
                      <MapPin size={17} />
                    </span>
                  </div>
                  <div className="journey-count">
                    {cleared}
                    <span>
                      / 1000 <small>关</small>
                    </span>
                  </div>
                  <div className="progress-track">
                    <span
                      style={{ width: `${Math.max(0.7, cleared / 10)}%` }}
                    />
                  </div>
                  <div className="progress-caption">
                    <span>已完成 {(cleared / 10).toFixed(1)}%</span>
                  </div>
                  <div className="journey-stats">
                    <div>
                      <Star size={17} />
                      <strong>{totalScore.toLocaleString()}</strong>
                      <span>累计积分</span>
                    </div>
                    <div>
                      <Trophy size={17} />
                      <strong>{myRank ? `#${myRank}` : "—"}</strong>
                      <span>全球排名</span>
                    </div>
                  </div>
                  <button
                    className="text-link"
                    onClick={() => {
                      setChapter(
                        Math.floor((Math.min(unlocked, 1000) - 1) / 100),
                      );
                      setPage("levels");
                    }}
                  >
                    查看关卡地图 <ArrowRight size={16} />
                  </button>
                </section>
                <section className="ranking-card">
                  <div className="card-heading">
                    <h3>
                      <Trophy size={18} />
                      解谜高手榜
                    </h3>
                    <span className="live-label">
                      <i />
                      LIVE
                    </span>
                  </div>
                  {rankError ? (
                    <div className="rank-empty">
                      <CloudOff size={25} />
                      <p>排行榜暂时离线</p>
                      <button onClick={() => void refreshRanks()}>
                        重新连接
                      </button>
                    </div>
                  ) : rankings.length ? (
                    <div className="rank-list">
                      {rankings.slice(0, 5).map((r, i) => (
                        <div
                          className={`rank-row ${r.id === game.profile?.id ? "is-me" : ""}`}
                          key={r.id}
                        >
                          <span className={`rank-number rank-${i}`}>
                            {i + 1}
                          </span>
                          <span className={`rank-avatar avatar-${i % 4}`}>
                            {r.name.slice(0, 1)}
                          </span>
                          <div>
                            <strong>
                              {r.name}
                              {r.id === game.profile?.id && <small>你</small>}
                            </strong>
                            <span>{r.completed} 关已完成</span>
                          </div>
                          <b>
                            {r.score.toLocaleString()}
                            <small>分</small>
                          </b>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="rank-empty">
                      <Trophy size={30} />
                      <p>第一个名字，会是你吗？</p>
                      <span>登录并通关，即可加入排行榜</span>
                    </div>
                  )}
                  <button
                    className="text-link"
                    onClick={() => setPage("ranking")}
                  >
                    查看完整排行榜 <ArrowRight size={16} />
                  </button>
                </section>
                <section className="tip-card">
                  <span className="tip-icon">
                    <Lightbulb size={22} />
                  </span>
                  <div>
                    <h3>解谜提示</h3>
                    <p>
                      长按箭头查看引导线。
                      <br />
                      先解开关键箭头，再逐层打开局面。
                    </p>
                  </div>
                  <span className="tip-decoration">✧</span>
                </section>
              </aside>
            </div>
          )}
          {page === "levels" && (
            <section className="content-card map-card">
              <div className="section-top">
                <div>
                  <h2>千关漫游</h2>
                  <p>难度每 20 关循环，新的旅程里，挑战也会慢慢成长。</p>
                </div>
                <span className="soft-badge">
                  <Flag size={16} /> 已解锁 {Math.min(unlocked, 1000)} 关
                </span>
              </div>
              <div className="chapter-tabs">
                {Array.from({ length: 10 }, (_, i) => (
                  <button
                    key={i}
                    onClick={() => setChapter(i)}
                    className={chapter === i ? "selected" : ""}
                  >
                    {String(i * 100 + 1).padStart(3, "0")}–{(i + 1) * 100}
                  </button>
                ))}
              </div>
              <div className="level-legend">
                <span>
                  <i className="legend-done" />
                  已完成
                </span>
                <span>
                  <i className="legend-current" />
                  进行中
                </span>
                <span>
                  <Lock size={12} />
                  待解锁
                </span>
              </div>
              <div className="level-grid">
                {Array.from({ length: 100 }, (_, i) => {
                  const id = chapter * 100 + i + 1,
                    completed = game.profile?.completed.find(
                      (c) => c.level === id,
                    ),
                    done = !!completed || (!game.profile && id <= cleared),
                    locked = id > unlocked;
                  return (
                    <button
                      key={id}
                      className={`level-tile ${done ? "tile-done" : ""} ${id === game.level?.id ? "tile-current" : ""}`}
                      disabled={locked || game.busy}
                      title={
                        completed?.bestCombo !== undefined
                          ? comboLabel(completed.bestCombo)
                          : undefined
                      }
                      onClick={() =>
                        safe(async () => {
                          await game.load(id);
                          setPage("play");
                        })
                      }
                      aria-label={`第 ${id} 关${locked ? "，未解锁" : done ? "，已通关" : ""}`}
                    >
                      <span>{locked ? <Lock size={16} /> : id}</span>
                      {done ? (
                        <div className="tile-stars">
                          {[1, 2, 3].map((n) => (
                            <Star
                              key={n}
                              size={9}
                              fill={
                                n <= (completed?.stars || 3)
                                  ? "currentColor"
                                  : "none"
                              }
                            />
                          ))}
                        </div>
                      ) : (
                        !locked && (
                          <small>
                            {id === game.level?.id ? "继续" : "挑战"}
                          </small>
                        )
                      )}
                    </button>
                  );
                })}
              </div>
              <div className="map-footer">
                <span>每一关都有答案，享受寻找的过程。</span>
                <div>
                  <IconButton
                    label="上一章节"
                    disabled={chapter === 0}
                    onClick={() => setChapter((c) => c - 1)}
                  >
                    <ChevronLeft size={19} />
                  </IconButton>
                  <span>第 {chapter + 1} / 10 章</span>
                  <IconButton
                    label="下一章节"
                    disabled={chapter === 9}
                    onClick={() => setChapter((c) => c + 1)}
                  >
                    <ChevronRight size={19} />
                  </IconButton>
                </div>
              </div>
            </section>
          )}
          {page === "ranking" && (
            <section className="content-card full-ranking">
              <div className="section-top">
                <div>
                  <h2>
                    <Trophy size={24} />
                    全球高手榜
                  </h2>
                  <p>
                    按最佳单次旅程的通关数、积分、总用时排序，每 15 秒刷新。
                  </p>
                </div>
                <Button variant="secondary" onClick={() => safe(share)}>
                  <Copy size={16} />
                  邀请好友
                </Button>
              </div>
              <div className="rank-table">
                <div className="rank-table-head">
                  <span>排名</span>
                  <span>玩家</span>
                  <span>完成关卡</span>
                  <span>积分</span>
                </div>
                {rankings.map((r, i) => (
                  <div
                    key={r.id}
                    className={`rank-table-row ${r.id === game.profile?.id ? "is-me" : ""}`}
                  >
                    <span className={`rank-number rank-${i}`}>{i + 1}</span>
                    <span>
                      <i className={`rank-avatar avatar-${i % 4}`}>
                        {r.name.slice(0, 1)}
                      </i>
                      <b>{r.name}</b>
                      {r.id === game.profile?.id && <small>你</small>}
                    </span>
                    <span>
                      {r.completed}
                      <small> / 1000</small>
                    </span>
                    <strong>{r.score.toLocaleString()}</strong>
                  </div>
                ))}
                {!rankings.length && (
                  <div className="large-empty">
                    <Trophy size={45} />
                    <h3>
                      {rankError
                        ? "暂时无法连接排行榜"
                        : "榜单正在等待第一位解谜者"}
                    </h3>
                    <p>
                      {rankError
                        ? "你的本机进度仍会保留，稍后再试。"
                        : "完成任意关卡，让你的名字出现在这里。"}
                    </p>
                    <Button
                      onClick={() =>
                        rankError
                          ? void refreshRanks()
                          : game.profile
                            ? setPage("play")
                            : setModal("auth")
                      }
                    >
                      {rankError
                        ? "重新连接"
                        : game.profile
                          ? "开始挑战"
                          : "登录并挑战"}
                      <ArrowRight size={16} />
                    </Button>
                  </div>
                )}
              </div>
              <div className="ranking-foot">
                <span className="live-label">
                  <i /> LIVE
                </span>
                {rankTime
                  ? `上次更新 ${rankTime.toLocaleTimeString("zh-CN", { hour12: false })}`
                  : "连接中…"}
                <button onClick={() => void refreshRanks()}>
                  <RefreshCw size={13} />
                  立即刷新
                </button>
              </div>
            </section>
          )}
          {page === "awards" && (
            <div className="awards-layout">
              <section className="content-card">
                <div className="section-top">
                  <div>
                    <h2>一点一滴，都是成就</h2>
                    <p>每个里程碑，都记录了你认真寻找方向的时刻。</p>
                  </div>
                  <Sparkles size={24} />
                </div>
                <div className="achievement-grid">
                  {[
                    {
                      n: 1,
                      title: "第一缕灵感",
                      desc: "完成你的第一个关卡",
                      icon: Leaf,
                    },
                    {
                      n: 20,
                      title: "渐入佳境",
                      desc: "完成 20 个关卡",
                      icon: Flame,
                    },
                    {
                      n: 100,
                      title: "百关漫游者",
                      desc: "完成 100 个关卡",
                      icon: Flag,
                    },
                    {
                      n: 500,
                      title: "专注的力量",
                      desc: "完成 500 个关卡",
                      icon: Target,
                    },
                    {
                      n: 1000,
                      title: "箭头大师",
                      desc: "完成全部 1000 个关卡",
                      icon: Trophy,
                    },
                  ].map((a) => (
                    <div
                      key={a.n}
                      className={`achievement ${cleared >= a.n ? "earned" : ""}`}
                    >
                      <span className="achievement-icon">
                        <a.icon size={27} />
                      </span>
                      <h3>{a.title}</h3>
                      <p>{a.desc}</p>
                      <span className="achievement-state">
                        {cleared >= a.n ? (
                          <>
                            <Check size={13} />
                            已达成
                          </>
                        ) : (
                          <>
                            <Lock size={12} />
                            {Math.min(cleared, a.n)} / {a.n}
                          </>
                        )}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
              <section className="certificate-panel">
                <div className="certificate-preview">
                  <span className="certificate-kicker">
                    ARROWNA · CERTIFICATE
                  </span>
                  <Award size={50} />
                  <h2>千关通关 · 箭头大师</h2>
                  <div className="certificate-rule" />
                  <strong>
                    {game.profile?.certificates[0]?.name || "未来的箭头大师"}
                  </strong>
                  <p>
                    以耐心与智慧，让每一支箭头自由。
                    <br />
                    完成{TIERS[game.tier]}全部 1000 关，领取你的专属证书。
                  </p>
                  <span className="certificate-seal">
                    1000<small>LEVELS</small>
                  </span>
                  {!game.profile?.certificates.length && (
                    <span className="preview-tag">
                      <Lock size={12} />
                      证书预览
                    </span>
                  )}
                </div>
                {game.profile?.certificates.length ? (
                  <>
                    <div className="certificate-history">
                      {game.profile.certificates.map((c) => (
                        <button
                          key={c.id}
                          onClick={() =>
                            safe(() => downloadCertificate(c, game.tier))
                          }
                        >
                          <Award size={17} />
                          <span>
                            第 {c.cycle} 次旅程 ·{" "}
                            {new Date(c.issued).toLocaleDateString("zh-CN")}
                          </span>
                          <Download size={16} />
                        </button>
                      ))}
                    </div>
                    {game.profile.unlocked === 1001 && (
                      <Button onClick={() => setModal("journey")}>
                        <RotateCw size={16} />
                        开启全新旅程
                      </Button>
                    )}
                  </>
                ) : (
                  <div className="certificate-locked">
                    <p>
                      <Lock size={15} />
                      完成全部关卡后解锁 · 支持保存 PNG 图片
                    </p>
                    <Button
                      variant="secondary"
                      onClick={() =>
                        game.profile ? setPage("play") : setModal("auth")
                      }
                    >
                      {game.profile ? "继续我的旅程" : "登录，开启旅程"}
                      <ArrowRight size={16} />
                    </Button>
                  </div>
                )}
              </section>
            </div>
          )}
          <footer className="page-footer">
            <span>
              <span className="footer-star">✳</span> 简单的规则，刚刚好的挑战。
            </span>
            <div>
              <span>1000 个小小突破</span>
              <i />{" "}
              <button onClick={() => setModal("help")}>
                玩法说明 <ArrowUpRight size={13} />
              </button>
            </div>
          </footer>
        </main>
      </div>
      <nav className="mobile-nav">
        {nav.map((n) => (
          <button
            key={n.id}
            onClick={() => setPage(n.id)}
            className={page === n.id ? "active" : ""}
          >
            <n.icon size={20} />
            <span>{n.label}</span>
          </button>
        ))}
      </nav>
      <Dialog
        open={modal !== null}
        onOpenChange={(open) => {
          if (!open) setModal(null);
        }}
        title={modal ? modalCopy[modal][0] : ""}
        description={modal ? modalCopy[modal][1] : ""}
      >
        {modal === "daily" && (
          <div className="daily-content">
            <div>
              <Ticket size={23} />
              <span>
                复活券 +1<small>用完爱心后，可恢复 1 颗心</small>
              </span>
              <b>持有 {wallet.tickets} 张</b>
            </div>
            <div>
              <Zap size={23} />
              <span>
                今日体力 +1<small>连击期间，每次成功消除刷新至 11 秒</small>
              </span>
            </div>
            <p>
              复活券可累积，额外体力仅当天有效。
              {!game.profile && "访客奖励仅保存在本机。"}
            </p>
            <Button
              disabled={game.busy || signed}
              onClick={() =>
                safe(async () => {
                  const claimed = await game.checkIn();
                  setNow(Date.now());
                  setModal(null);
                  setToast(
                    claimed ? "签到成功，复活券 +1，今日体力 +1" : "今日已签到",
                  );
                })
              }
            >
              {signed ? "今日已签到" : "签到领取"}
            </Button>
          </div>
        )}
        {modal === "auth" && <Auth onClose={() => setModal(null)} />}
        {modal === "help" && (
          <div className="help-content">
            <MiniBoard />
            {[
              {
                n: "01",
                title: "找到出口",
                desc: "长按箭头可查看通向边界的引导线，松手收起。前方没有阻挡时，轻点即可消除。",
              },
              {
                n: "02",
                title: "让道路畅通",
                desc: "彩色折线都是箭头的一部分。先消除挡路的箭头，为其他箭头留出空间。",
              },
              {
                n: "03",
                title: "爱心与提示",
                desc: "每局有 3 颗心和 3 次提示。点错扣 1 颗心，用完可消耗复活券恢复 1 颗。提示会影响星级和积分。暂停时，关卡和连击倒计时都会停止。",
              },
              {
                n: "04",
                title: "保持连击",
                desc: "3 秒内消除两支箭头即可开启连击。之后每次成功消除刷新 10 秒倒计时，签到当天延长至 11 秒。倒计时结束、撤销或爱心耗尽会中断连击。",
              },
            ].map((x) => (
              <div className="help-step" key={x.n}>
                <span>{x.n}</span>
                <div>
                  <h3>{x.title}</h3>
                  <p>{x.desc}</p>
                </div>
              </div>
            ))}
            <Button onClick={() => setModal(null)}>
              找到方向，开始吧
              <ArrowRight size={17} />
            </Button>
            <p className="fine-print">
              键盘 Tab 选择箭头，Enter / 空格消除，P 暂停。
            </p>
          </div>
        )}
        {modal === "settings" && (
          <div className="settings-content">
            <div className="setting-row">
              <div>
                <strong>游戏音效</strong>
                <p>轻轻的反馈，一点点成就感。</p>
              </div>
              <button
                className={`toggle ${game.sound ? "on" : ""}`}
                role="switch"
                aria-checked={game.sound}
                aria-label="游戏音效"
                onClick={game.setSound}
              >
                <span />
              </button>
            </div>
            <div className="setting-row">
              <div>
                <strong>云端进度</strong>
                <p>
                  {game.profile
                    ? `已登录 ${game.profile.username} · 每一步自动保存`
                    : "登录后在不同设备继续同一旅程"}
                </p>
              </div>
              <CloudCheck size={22} />
            </div>
            <Button
              variant="secondary"
              onClick={() => {
                setModal(game.profile ? "profile" : "auth");
              }}
            >
              {game.profile ? "查看我的账号" : "登录 / 创建账号"}
              <ArrowRight size={16} />
            </Button>
            <p className="fine-print">
              动效自动遵循系统的「减少动态效果」设置。
            </p>
          </div>
        )}
        {modal === "profile" && game.profile && (
          <div className="profile-content">
            <span className="large-avatar">
              {game.profile.name.slice(0, 1)}
            </span>
            <h3>{game.profile.name}</h3>
            <p>
              @{game.profile.username} · 第 {game.profile.cycle} 次旅程
            </p>
            <div className="profile-stats">
              <div>
                <strong>{cleared}</strong>
                <span>通关</span>
              </div>
              <div>
                <strong>{totalScore.toLocaleString()}</strong>
                <span>积分</span>
              </div>
              <div>
                <strong>{game.profile.certificates.length}</strong>
                <span>证书</span>
              </div>
            </div>
            <p className="fine-print">
              在其他设备使用相同账号和密码登录，
              <br />
              就能继续这里的进度。请避免同时操作同一关卡。
            </p>
            <Button
              variant="secondary"
              onClick={() =>
                safe(async () => {
                  await game.logout();
                  setModal(null);
                  setToast("已退出登录，云端进度为你保留。");
                })
              }
            >
              <LogOut size={16} />
              退出登录
            </Button>
          </div>
        )}
        {(modal === "reset" || modal === "journey") && (
          <div className="confirm-actions">
            <Button variant="secondary" onClick={() => setModal(null)}>
              取消
            </Button>
            <Button
              onClick={() =>
                safe(async () => {
                  if (modal === "reset")
                    await game.load(game.level?.id || 1, true);
                  else await game.restart();
                  setResultDismissed(false);
                  setModal(null);
                  setPage("play");
                })
              }
            >
              <RotateCw size={16} />
              {modal === "reset" ? "重新开始本关" : "开启新旅程"}
            </Button>
          </div>
        )}
      </Dialog>
      <Dialog
        open={
          !!state?.done &&
          flying.size === 0 &&
          !game.timedOut &&
          !resultDismissed &&
          modal === null
        }
        onOpenChange={(open) => {
          if (!open) setResultDismissed(true);
        }}
        title={game.level?.id === 1000 ? "千关达成" : "挑战成功"}
        description={[
          TIERS[game.tier],
          `第 ${String(game.level?.id ?? 1).padStart(3, "0")} 关`,
          game.level?.shape,
        ].filter(Boolean).join(" · ")}
        celebration={{
          artwork: <VictoryStars stars={earned} />,
          backdrop: <Confetti />,
        }}
      >
        <div className="win-content">
          <div className="win-stats">
            <span>
              <strong>+{game.level && state ? scoreFor(game.level, state) : 0}</strong>
              本关积分
            </span>
            <span>
              <strong>{state?.combo.best ?? 0}</strong>
              最高连击
            </span>
          </div>
          <div className="win-detail">
            <span><Lightbulb size={15} />提示 {state?.hints ?? 0} 次</span>
            <span><Heart size={15} />失误 {state?.mistakes ?? 0} 次</span>
          </div>
          <Button onClick={() => safe(next)} disabled={game.busy}>
            {game.level?.id === 1000 ? "查看通关成就" : "继续下一关"}
            <ArrowRight size={17} />
          </Button>
          {game.profile ? (
            <p className="fine-print" role="status">
              {game.sync === "saved" ? "通关记录已保存" : "正在同步通关记录…"}
            </p>
          ) : (
            <button className="inline-link" onClick={() => setModal("auth")}>
              登录后可保存后续进度
            </button>
          )}
        </div>
      </Dialog>
      <Dialog
        open={(game.timedOut || !lives) && modal === null}
        onOpenChange={(open) => {
          if (!open) setModal("reset");
        }}
        title={
          game.timedOut ? "时间到，换个思路再来！" : "休息一下，再找找方向。"
        }
        description={
          game.timedOut
            ? "本局时间已到，重新开始即可再次挑战。"
            : "爱心已用完，复活后可继续当前进度。"
        }
      >
        <div className="lose-content">
          {game.timedOut ? <Timer size={44} /> : <Heart size={44} />}
          <div className="combo-record">本局{bestLabel}</div>
          <p>
            {game.timedOut
              ? "本局不计分，重新开始后恢复全部时间和 3 颗心。"
              : `持有 ${wallet.tickets} 张复活券。每张恢复 1 颗心，剩余时间和提示次数不变。`}
          </p>
          {game.sync === "conflict" && (
            <Button disabled={game.busy} onClick={() => safe(game.refresh)}>
              载入云端进度
            </Button>
          )}
          {!game.timedOut && game.sync !== "conflict" && wallet.tickets > 0 && (
            <Button disabled={game.busy} onClick={() => safe(game.revive)}>
              <Ticket size={17} />
              使用 1 张复活券
            </Button>
          )}
          {game.run && !game.profile && (
            <Button disabled={game.busy} onClick={() => setModal("auth")}>
              重新登录
            </Button>
          )}
          {!game.timedOut &&
            !wallet.tickets &&
            !signed &&
            (!game.run || game.profile) && (
              <Button disabled={game.busy} onClick={() => setModal("daily")}>
                <CalendarCheck size={17} />
                签到领复活券
              </Button>
            )}
          <Button
            disabled={game.busy}
            variant={
              game.timedOut || (!wallet.tickets && signed)
                ? "primary"
                : "secondary"
            }
            onClick={() =>
              safe(async () => {
                await game.load(game.level!.id, true);
              })
            }
          >
            <RotateCw size={17} />
            再试一次
          </Button>
          {tierPicker}
        </div>
      </Dialog>
      {toast && (
        <div key={toast} role="status" className="toast">
          <CheckCircle2 size={18} />
          {toast}
          <button onClick={() => setToast("")} aria-label="关闭消息">
            <X size={15} />
          </button>
        </div>
      )}
    </div>
  );
}
