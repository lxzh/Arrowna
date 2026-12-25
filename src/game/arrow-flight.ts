import { direction, type Arrow, type Point } from "../../shared/game";
export const CELL_SIZE = 36;
// Keep the stroke cap off screen after the last playable grid point.
const exitPadding = 24;
const pulseRadius = 10;
export function arrowHeadPath(head: Point, [dx, dy]: Point, solid = false) {
  const [x, y] = head,
    tip = solid ? 15 : 7.5;
  // On a dense board a small chevron closes up at phone resolution.
  // Keep the triangle centered on its cell with space before the next path.
  if (solid) {
    const u = x - dx * tip,
      v = y - dy * tip;
    return `M${u - dy * 12},${v + dx * 12} L${x + dx * 8},${y + dy * 8} L${u + dy * 12},${v - dx * 12}Z`;
  }
  return `M${x - dx * tip - dy * tip * 0.7},${y - dy * tip + dx * tip * 0.7} L${x + dx * 1.5},${y + dy * 1.5} L${x - dx * tip + dy * tip * 0.7},${y - dy * tip - dx * tip * 0.7}`;
}
export function polylinePath(points: Point[]) {
  return points.map(([x, y], i) => `${i ? "L" : "M"}${x},${y}`).join(" ");
}
// A guide and a departing arrow share the same exit, including across
// gaps in a silhouette. The SVG includes one cell of total margin per axis.
export function arrowExit(arrow: Arrow, size: number, height = size): Point {
  const [x, y] = arrow.points.at(-1)!;
  const [dx, dy] = direction(arrow);
  if (dx) return [dx > 0 ? (size + 1) * CELL_SIZE : 0, (y + 1) * CELL_SIZE];
  return [(x + 1) * CELL_SIZE, dy > 0 ? (height + 1) * CELL_SIZE : 0];
}

export function createArrowFlight(arrow: Arrow, size: number, height?: number) {
  // An explicit height selects filled heads even on square silhouettes.
  // Use the same rule as the SVG paint and screenshot export.
  const solid = height !== undefined;
  const points = arrow.points.map(
    ([x, y]) => [x * CELL_SIZE + CELL_SIZE, y * CELL_SIZE + CELL_SIZE] as Point,
  );
  const heading = direction(arrow),
    head = points.at(-1)!,
    // The tail must clear the actual edge even on portrait boards.
    [exitX, exitY] = arrowExit(arrow, size, height);
  const exitDistance =
    Math.hypot(exitX - head[0], exitY - head[1]) + exitPadding;
  const distances = [0];
  for (let i = 1; i < points.length; i++)
    distances.push(
      distances[i - 1] +
        Math.hypot(
          points[i][0] - points[i - 1][0],
          points[i][1] - points[i - 1][1],
        ),
    );
  const length = distances.at(-1)!,
    travel = length + exitDistance;
  points.push([head[0] + heading[0] * travel, head[1] + heading[1] * travel]);
  distances.push(length + travel);
  function pointAt(distance: number): Point {
    for (let i = 1; i < distances.length; i++)
      if (distance <= distances[i]) {
        const t =
          (distance - distances[i - 1]) / (distances[i] - distances[i - 1]);
        return [
          points[i - 1][0] + (points[i][0] - points[i - 1][0]) * t,
          points[i - 1][1] + (points[i][1] - points[i - 1][1]) * t,
        ];
      }
    return points.at(-1)!;
  }
  // Sample only when a flight actually starts. Every bend is on a cell,
  // so a fixed arc-length step visits the centers in the order vacated.
  const duration = Math.max(0.18, travel / 1700);
  function createTrail() {
    const dots: Point[] = [];
    for (let d = 0; d < travel - exitPadding; d += CELL_SIZE)
      dots.push(pointAt(d));
    const step = (duration * 1000 * CELL_SIZE) / travel;
    const lifetime = 260;
    return {
      end: (dots.length - 1) * step + lifetime,
      // One SVG path per moving arrow. Only the short window of live
      // pulses needs work, independent of the number of grid cells.
      path(elapsed: number) {
        const first = Math.max(0, Math.ceil((elapsed - lifetime) / step));
        const last = Math.min(dots.length - 1, Math.floor(elapsed / step));
        let path = "";
        for (let i = first; i <= last; i++) {
          const [x, y] = dots[i];
          // A quick swell followed by a slower return exposes the grid dot.
          const phase = (elapsed - i * step) / lifetime;
          const radius = pulseRadius * Math.sin(Math.PI * Math.sqrt(phase));
          const r = Math.round(radius * 10) / 10;
          if (r > 0)
            path += `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
        }
        return path;
      },
    };
  }
  return {
    createTrail,
    length,
    travel,
    duration,
    frame: (advance: number) => {
      const tail = Math.max(0, Math.min(advance, travel)),
        tip = tail + length;
      const body = [
        pointAt(tail),
        ...points.filter((_, i) => distances[i] > tail && distances[i] < tip),
        pointAt(tip),
      ];
      return {
        body: polylinePath(body),
        head: arrowHeadPath(pointAt(tip), heading, solid),
      };
    },
  };
}
