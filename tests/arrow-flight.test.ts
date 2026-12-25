import { test } from "node:test";
import assert from "node:assert/strict";
import { arrowExit, createArrowFlight } from "../src/game/arrow-flight.ts";
import type { Arrow, Point } from "../shared/game.ts";
function points(d: string) {
  return [...d.matchAll(/[ML](-?[\d.]+),(-?[\d.]+)/g)].map(
    (m) => [Number(m[1]), Number(m[2])] as Point,
  );
}
function length(ps: Point[]) {
  return ps
    .slice(1)
    .reduce((l, p, i) => l + Math.hypot(p[0] - ps[i][0], p[1] - ps[i][1]), 0);
}
test("arrow body follows its own bends at constant length, then fully leaves the board", () => {
  const a: Arrow = {
      id: 0,
      color: 0,
      points: [
        [0, 0],
        [2, 0],
        [2, 2],
      ],
    },
    flight = createArrowFlight(a, 8);
  const halfway = points(flight.frame(18).body);
  assert.deepEqual(halfway[0], [54, 36]);
  assert.deepEqual(halfway[1], [108, 36]);
  assert.deepEqual(halfway.at(-1), [108, 126]);
  for (let t = 0; t <= flight.travel; t += 3.7)
    assert.ok(
      Math.abs(length(points(flight.frame(t).body)) - flight.length) < 0.00001,
    );
  assert.ok(points(flight.frame(flight.travel).body).every((p) => p[1] > 324));
  const short = createArrowFlight(
    {
      ...a,
      points: [
        [2, 1],
        [2, 2],
      ],
    },
    8,
  );
  assert.ok(flight.duration > short.duration);
});
test("all four exit directions carry the entire tail outside the viewport", () => {
  const paths: Point[][] = [
    [
      [1, 1],
      [2, 1],
    ],
    [
      [2, 1],
      [1, 1],
    ],
    [
      [1, 1],
      [1, 2],
    ],
    [
      [1, 2],
      [1, 1],
    ],
  ];
  for (const path of paths) {
    const flight = createArrowFlight({ id: 0, color: 0, points: path }, 8);
    assert.ok(
      points(flight.frame(flight.travel).body).every(
        ([x, y]) => x < 0 || y < 0 || x > 324 || y > 324,
      ),
    );
  }
});

test("portrait flights clear the bottom edge of the last row", () => {
  // A square-width exit would stop while still on the portrait board.
  const flight = createArrowFlight(
    {
      id: 0,
      color: 0,
      points: [
        [2, 48],
        [2, 49],
        [2, 50],
      ],
    },
    36,
    53,
  );
  assert.ok(
    points(flight.frame(flight.travel).body).every(([, y]) => y > 54 * 36),
  );
});

test("square silhouettes keep closed arrowheads at rest and in flight", () => {
  // Both boards have equal dimensions. Only the silhouette uses fill without stroke.
  const arrow: Arrow = {
    id: 0,
    color: 0,
    points: [
      [2, 1],
      [2, 2],
    ],
  };
  const square = createArrowFlight(arrow, 37, 37);
  assert.ok(square.frame(0).head.endsWith("Z"));
  assert.ok(square.frame(18).head.endsWith("Z"));
  assert.ok(!createArrowFlight(arrow, 37).frame(0).head.endsWith("Z"));
});

test("guides hit the correct SVG edge on all four sides of a portrait board", () => {
  // The origin lies outside the first grid point. Include that margin at
  // the far edge even when the silhouette leaves cells empty before it.
  const arrow = (head: Point): Arrow => ({
    id: 0,
    color: 0,
    points: [[3, 5], head],
  });
  assert.deepEqual(arrowExit(arrow([4, 5]), 8, 12), [324, 216]);
  assert.deepEqual(arrowExit(arrow([2, 5]), 8, 12), [0, 216]);
  assert.deepEqual(arrowExit(arrow([3, 6]), 8, 12), [144, 468]);
  assert.deepEqual(arrowExit(arrow([3, 4]), 8, 12), [144, 0]);
});

test("trail swells behind the tail, rounds corners and clears at the last cell", () => {
  const arrow: Arrow = {
    id: 0,
    color: 0,
    points: [
      [0, 0],
      [2, 0],
      [2, 2],
    ],
  };
  const flight = createArrowFlight(arrow, 8);
  const trail = flight.createTrail();
  // Each pair of semicircles begins at the left edge of its grid point.
  // Recover center and radius to test timing independently of SVG paint.
  const pulses = (elapsed: number) =>
    [...trail.path(elapsed).matchAll(/M([\d.-]+) ([\d.-]+)a([\d.]+)/g)].map(
      ([, x, y, r]) => [
        Math.round(Number(x) + Number(r)),
        Number(y),
        Number(r),
      ],
    );
  assert.deepEqual(pulses(0), []);
  assert.deepEqual(pulses(65)[0], [36, 36, 10]);
  assert.ok(pulses(160)[0][2] < pulses(65)[0][2]);
  assert.deepEqual(
    pulses(80).map(([x, y]) => [x, y]),
    [
      [36, 36],
      [72, 36],
      [108, 36],
      [108, 72],
    ],
  );
  assert.deepEqual(
    pulses(flight.duration * 1000)
      .at(-1)
      ?.slice(0, 2),
    [108, 288],
  );
  assert.equal(trail.path(trail.end), "");
});
