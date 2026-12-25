import { memo, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { COLORS, direction, type Arrow, type Level } from "../../shared/game";
import { CELL_SIZE, createArrowFlight } from "../game/arrow-flight";
// Use the same persistent mistake color in the board and its export.
export const MISSED_COLOR = "#d45b62";
// Only the arrow whose interaction state changed needs a new SVG tree.
export const ArrowPath = memo(function ArrowPath({
  arrow,
  level,
  remove,
  highlight,
  missed,
  shaking,
  present,
  onExit,
}: {
  arrow: Arrow;
  level: Level;
  remove: (id: number) => void;
  highlight: boolean;
  missed: boolean;
  shaking: boolean;
  present: boolean;
  onExit: (id: number) => void;
}) {
  const body = useRef<SVGPathElement>(null),
    head = useRef<SVGPathElement>(null),
    pulses = useRef<SVGPathElement>(null);
  const flight = useMemo(
      () => createArrowFlight(arrow, level.size, level.height),
      [arrow, level.size, level.height],
    ),
    initial = useMemo(() => flight.frame(0), [flight]),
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
  useLayoutEffect(() => {
    const line = body.current,
      tip = head.current;
    if (present || !line || !tip) return;
    // A single visible dash slides along the extended path. The browser
    // clips its tail at bends without rebuilding either path every frame.
    const [x, y] = arrow.points.at(-1)!;
    const distance = flight.travel;
    const endX = (x + 1) * CELL_SIZE + dx * distance;
    const endY = (y + 1) * CELL_SIZE + dy * distance;
    line.setAttribute("d", initial.body + ` L${endX},${endY}`);
    line.setAttribute(
      "stroke-dasharray",
      `${flight.length} ${distance + flight.length}`,
    );
    // Use the existing flight clock for the dots. Undo and unmount cancel
    // both effects together, even when several flights overlap.
    const trail = flight.createTrail();
    const start = performance.now();
    let handle: number;
    const draw = (now: number) => {
      const elapsed = Math.max(0, now - start);
      const fraction = elapsed / (flight.duration * 1000);
      pulses.current?.setAttribute("d", trail.path(elapsed));
      const advance = Math.min(1, fraction) * distance;
      line.setAttribute("stroke-dashoffset", String(-advance));
      tip.setAttribute(
        "transform",
        `translate(${dx * advance} ${dy * advance})`,
      );
      if (fraction < 1 || elapsed < trail.end)
        handle = requestAnimationFrame(draw);
      else onExit(arrow.id);
    };
    handle = requestAnimationFrame(draw);
    // Undo may restore this exact node before its flight has ended.
    return () => {
      cancelAnimationFrame(handle);
      line.setAttribute("d", initial.body);
      line.removeAttribute("stroke-dasharray");
      line.removeAttribute("stroke-dashoffset");
      tip.removeAttribute("transform");
    };
  }, [present, arrow, dx, dy, flight, initial, onExit]);
  // Only the shake is transient. The line stays red as it flies out.
  const color = missed ? MISSED_COLOR : COLORS[arrow.color];
  return (
    <g
      data-arrow-id={present ? arrow.id : undefined}
      role={present ? "button" : undefined}
      tabIndex={present ? 0 : -1}
      aria-hidden={!present}
      aria-label={`箭头 ${arrow.id + 1}，向${dx === 1 ? "右" : dx === -1 ? "左" : dy === 1 ? "下" : "上"}`}
      className={`arrow ${present && shaking ? "arrow-shake" : ""} ${present && highlight ? "arrow-hint" : ""} ${missed ? "arrow-missed" : ""}`}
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
    >
      {!present && (
        <path
          ref={pulses}
          className="flight-dots"
          fill={color}
          pointerEvents="none"
        />
      )}
      {present && (
        <path
          d={initial.body}
          stroke="transparent"
          strokeWidth="24"
          fill="none"
        />
      )}
      <g
        color={color}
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
    </g>
  );
});
