import { useEffect, useMemo, useRef } from "react";
import { animate, motion, usePresence } from "motion/react";
import { COLORS, direction, type Arrow, type Level } from "../../shared/game";
import { createArrowFlight } from "../game/arrow-flight";
export function ArrowPath({
  arrow,
  level,
  remove,
  highlight,
  wrong,
  reduced,
}: {
  arrow: Arrow;
  level: Level;
  remove: (id: number) => void;
  highlight: boolean;
  wrong: boolean;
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
  // A hint can point outside the visible portion of an enlarged board.
  // Reveal just the head, leaving normal arrow clicks free of focus effects.
  useEffect(() => {
    if (highlight && present && head.current?.closest(".enlarged")) {
      head.current.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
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
  const color = present && wrong ? "#d45b62" : COLORS[arrow.color];
  return (
    <motion.g
      role={present ? "button" : undefined}
      tabIndex={present ? 0 : -1}
      aria-hidden={!present}
      aria-label={`箭头 ${arrow.id + 1}，向${dx === 1 ? "右" : dx === -1 ? "左" : dy === 1 ? "下" : "上"}`}
      className={`arrow ${present && highlight ? "arrow-hint" : ""}`}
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
      animate={present && wrong ? { x: [0, 4, -4, 3, -3, 0] } : { x: 0 }}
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
