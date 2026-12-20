import { direction, type Arrow, type Point } from "../../shared/game";
export const CELL_SIZE = 36;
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
    edge = ((heading[0] ? size : (height ?? size)) + 1) * CELL_SIZE;
  const exitDistance =
    (heading[0] > 0
      ? edge - head[0]
      : heading[0] < 0
        ? head[0]
        : heading[1] > 0
          ? edge - head[1]
          : head[1]) + 24;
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
  return {
    length,
    travel,
    duration: Math.max(0.18, travel / 1700),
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
