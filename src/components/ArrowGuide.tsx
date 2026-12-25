import {
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
} from "react";
import { direction, type Arrow, type Level } from "../../shared/game";
import { arrowExit, CELL_SIZE } from "../game/arrow-flight";

const holdMs = 350;
const dragThreshold = 10;

// Delegate to the board so dense puzzles need only one gesture timer.
// The game state never sees a preview, including a blocked arrow.
export function useArrowGuide(level: Level | null, enabled: boolean) {
  const [guide, setGuide] = useState<Arrow | null>(null);
  const pending = useRef<AbortController | null>(null);
  const consumed = useRef(false);

  // Cancel before a new board, dialog or pause can inherit the gesture.
  useLayoutEffect(() => {
    setGuide(null);
    return () => pending.current?.abort();
  }, [level, enabled]);

  function begin(event: PointerEvent<SVGSVGElement>) {
    if (!enabled || !level || event.button !== 0) return;
    // A second finger belongs to scrolling/zooming, never a second move.
    if (!event.isPrimary) {
      consumed.current = true;
      pending.current?.abort();
      setGuide(null);
      return;
    }
    pending.current?.abort();
    consumed.current = false;
    const target = (event.target as Element).closest("[data-arrow-id]");
    if (!target) return;
    const id = Number(target.getAttribute("data-arrow-id"));
    const arrow = level.arrows.find((item) => item.id === id);
    if (!arrow) return;

    const { pointerId, clientX, clientY } = event;
    const controller = new AbortController();
    pending.current = controller;
    const { signal } = controller;
    const timer = window.setTimeout(() => {
      consumed.current = true;
      setGuide(arrow);
    }, holdMs);

    // Window listeners catch releases outside the SVG. Keeping native
    // pointer behavior lets the enlarged board scroll on touch devices.
    function end() {
      controller.abort();
      setGuide(null);
    }
    function cancel() {
      consumed.current = true;
      end();
    }
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        pending.current = null;
      },
      { once: true },
    );
    window.addEventListener(
      "pointermove",
      (e) => {
        if (
          e.pointerId === pointerId &&
          Math.hypot(e.clientX - clientX, e.clientY - clientY) > dragThreshold
        )
          cancel();
      },
      { signal, passive: true },
    );
    window.addEventListener(
      "pointerup",
      (e) => {
        if (e.pointerId === pointerId) end();
      },
      { signal },
    );
    window.addEventListener("pointercancel", cancel, { signal });
    window.addEventListener("blur", cancel, { signal });
    document.addEventListener("visibilitychange", cancel, { signal });
  }

  function preventMove(event: MouseEvent<SVGSVGElement>) {
    // Browsers can synthesize a click after pointerup. A fresh press
    // resets the guard even on devices which skip that synthetic click.
    if (consumed.current && event.detail > 0) {
      event.preventDefault();
      event.stopPropagation();
    }
  }
  return { guide, begin, preventMove };
}

export function ArrowGuide({ arrow, level }: { arrow: Arrow; level: Level }) {
  const [x, y] = arrow.points.at(-1)!;
  const [dx, dy] = direction(arrow);
  const [endX, endY] = arrowExit(arrow, level.size, level.height);
  const startX = (x + 1) * CELL_SIZE + dx * 11;
  const startY = (y + 1) * CELL_SIZE + dy * 11;
  const ray = `M${startX},${startY} L${endX},${endY}`;
  // Draw over crossings without hiding the arrow underneath. A short
  // perpendicular end cap marks the exit even for an edge-facing tip.
  return (
    <g
      className="arrow-guide"
      pointerEvents="none"
      aria-hidden="true"
      fill="none"
      strokeLinecap="round"
    >
      <path d={ray} stroke="var(--board)" opacity=".85" strokeWidth="7" />
      <path
        d={ray}
        stroke="currentColor"
        strokeWidth="4"
        strokeDasharray="10 8"
      />
      <path
        d={`M${endX - dx * 4 - dy * 9} ${endY - dy * 4 - dx * 9} l${dy * 18} ${dx * 18}`}
        stroke="currentColor"
        strokeWidth="6"
      />
    </g>
  );
}
