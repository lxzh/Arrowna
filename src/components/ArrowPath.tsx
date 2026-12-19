import { useEffect, useMemo, useRef } from "react";
import { animate, motion, usePresence } from "motion/react";
import { COLORS, direction, type Arrow, type Level } from "../../shared/game";
import { createArrowFlight } from "../game/arrow-flight";
// Use the same persistent mistake color in the board and its export.
export const MISSED_COLOR = "#d45b62";
export function ArrowPath({
  arrow,
  level,
  remove,
  highlight,
  missed,
  shaking,
  reduced,
}: {
  arrow: Arrow;
  level: Level;
  remove: (id: number) => void;
  highlight: boolean;
  missed: boolean;
  shaking: boolean;
  reduced: boolean;
}) {
  const [present, safeToRemove] = usePresence();
  const finishExit = useRef(safeToRemove);
  useEffect(() => {
    finishExit.current = safeToRemove;
  }, [safeToRemove]);
  const body = useRef<SVGPathElement>(null),
    head = useRef<SVGPathElement>(null);
  const flight = useMemo(
      () => createArrowFlight(arrow, level.size, level.height),
      [arrow, level.size, level.height],
    ),
    initial = flight.frame(0),
    [dx, dy] = direction(arrow);
  // Center clipped hints when the player has scrolled to the controls or
  // zoomed in. Leave a visible target in place to avoid moving the board.
  useEffect(() => {
    if (!highlight || !present || !head.current) return;
    const { top, bottom } = head.current.getBoundingClientRect();
    if (
      head.current.closest(".enlarged") ||
      top < 48 ||
      bottom > window.innerHeight - 88
    )
      head.current.scrollIntoView({ block: "center", inline: "center" });
  }, [highlight, present]);
  useEffect(() => {
    const draw = (advance: number) => {
      const frame = flight.frame(advance);
      body.current?.setAttribute("d", frame.body);
      head.current?.setAttribute("d", frame.head);
    };
    if (present) {
      draw(0);
      return;
    }
    if (reduced) {
      finishExit.current?.();
      return;
    }
    // Only the visible geometry remains. Collision and hit testing stop immediately.
    const animation = animate(0, flight.travel, {
      duration: flight.duration,
      ease: "linear",
      onUpdate: draw,
      onComplete: () => finishExit.current?.(),
    });
    return () => animation.stop();
  }, [present, flight, reduced]);
  // Only the shake is transient. The line stays red as it flies out.
  const color = missed ? MISSED_COLOR : COLORS[arrow.color];
  return (
    <motion.g
      role={present ? "button" : undefined}
      tabIndex={present ? 0 : -1}
      aria-hidden={!present}
      aria-label={`箭头 ${arrow.id + 1}，向${dx === 1 ? "右" : dx === -1 ? "左" : dy === 1 ? "下" : "上"}`}
      className={`arrow ${present && highlight ? "arrow-hint" : ""} ${missed ? "arrow-missed" : ""}`}
      style={{ pointerEvents: present ? "auto" : "none" }}
      // Pointer interaction must not leave a focus ring on an SVG path.
      // Tab navigation retains the keyboard focus indicator.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => {
        if (present) remove(arrow.id);
      }}
      onKeyDown={(e) => {
        if (present && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          remove(arrow.id);
        }
      }}
      initial={false}
      animate={present && shaking ? { x: [0, 4, -4, 3, -3, 0] } : { x: 0 }}
      transition={{ duration: reduced ? 0 : 0.22 }}
    >
      {present && (
        <path
          d={initial.body}
          stroke="transparent"
          strokeWidth="24"
          fill="none"
        />
      )}
      <g
        stroke={color}
        strokeWidth="5.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      >
        <path ref={body} d={initial.body} />
        <path
          ref={head}
          d={initial.head}
          fill={level.height ? color : "none"}
          stroke={level.height ? "none" : undefined}
        />
      </g>
    </motion.g>
  );
}
