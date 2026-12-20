// Coordinates use a common 100-unit canvas so each outline scales with progress.
// Multiple primitives form a union. Subtractions preserve holes at every size.
type Region = (x: number, y: number) => boolean;
function oval(cx: number, cy: number, rx: number, ry = rx): Region {
  return (x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
}

// Odd-even crossing handles concave outlines such as tails and star points.
function polygon(...coords: number[]): Region {
  return (x, y) => {
    let inside = false;
    for (let i = 0, j = coords.length - 2; i < coords.length; j = i, i += 2) {
      const a = coords[i + 1],
        b = coords[j + 1];
      if (
        a > y !== b > y &&
        x < coords[i] + ((coords[j] - coords[i]) * (y - a)) / (b - a)
      )
        inside = !inside;
    }
    return inside;
  };
}
const union =
  (...parts: Region[]): Region =>
  (x, y) =>
    parts.some((p) => p(x, y));
const mirror =
  (half: Region): Region =>
  (x, y) =>
    half(Math.min(x, 100 - x), y);
const moon = oval(67, 38, 39);
const windowHole = oval(50, 36, 10);
const arch = oval(50, 54, 12, 17);

// Narrow appendages have room for at least one bend at the introductory scale.
export const shapes: Record<string, Region> = {
  猫咪: union(oval(50, 57, 48, 38), mirror(polygon(5, 53, 9, 4, 40, 26))),
  爱心: union(
    oval(27, 31, 25),
    oval(73, 31, 25),
    polygon(5, 43, 50, 26, 95, 43, 50, 97),
  ),
  兔子: union(oval(50, 68, 43, 31), mirror(oval(29, 32, 14, 32))),
  星星: polygon(
    50,
    1,
    65,
    33,
    100,
    37,
    74,
    62,
    81,
    98,
    50,
    80,
    19,
    98,
    26,
    62,
    0,
    37,
    35,
    33,
  ),
  鲸鱼: union(
    oval(59, 60, 40, 31),
    polygon(4, 37, 21, 44, 38, 29, 34, 51, 40, 70, 17, 71),
    oval(8, 30, 8, 15),
    oval(27, 24, 9, 18),
  ),
  火箭: (x, y) =>
    !windowHole(x, y) &&
    union(
      oval(50, 48, 25, 47),
      mirror(polygon(32, 44, 9, 71, 9, 93, 36, 77)),
      polygon(36, 78, 64, 78, 50, 100),
    )(x, y),
  蝴蝶: mirror(
    union(oval(22, 31, 21, 28), oval(30, 73, 18, 23), oval(50, 53, 9, 37)),
  ),
  字母A: (x, y) =>
    !arch(x, y) &&
    polygon(0, 99, 38, 1, 62, 1, 100, 99, 75, 99, 68, 81, 32, 81, 25, 99)(x, y),
  小熊: union(oval(50, 57, 44, 40), mirror(oval(19, 21, 18))),
  月牙: (x, y) => oval(50, 50, 48)(x, y) && !moon(x, y),
  乌龟: union(
    oval(50, 55, 35, 36),
    oval(50, 15, 14),
    mirror(union(oval(16, 33, 15, 11), oval(21, 84, 12, 14))),
  ),
  皇冠: polygon(1, 12, 29, 44, 50, 3, 71, 44, 99, 12, 86, 94, 14, 94),
  小鱼: union(
    oval(38, 50, 37, 34),
    polygon(61, 47, 99, 14, 92, 50, 99, 86, 61, 56),
    polygon(19, 31, 48, 3, 57, 29),
  ),
  蘑菇: union(
    (x, y) => y <= 55 && oval(50, 55, 49, 52)(x, y),
    oval(50, 68, 23, 31),
  ),
  小鸟: union(
    oval(48, 61, 35, 32),
    oval(66, 31, 23),
    polygon(80, 25, 100, 35, 80, 42),
    polygon(0, 35, 33, 53, 23, 78, 5, 66),
  ),
  闪电: polygon(39, 1, 88, 1, 58, 40, 91, 40, 17, 100, 39, 56, 7, 56),
  脚印: union(
    oval(50, 72, 35, 26),
    mirror(union(oval(36, 22, 11, 18), oval(12, 41, 10, 15))),
  ),
  城堡: mirror(
    polygon(
      3,
      97,
      3,
      29,
      14,
      9,
      26,
      29,
      26,
      46,
      36,
      46,
      36,
      24,
      50,
      1,
      54,
      1,
      54,
      97,
    ),
  ),
  幽灵: union(
    oval(50, 45, 43),
    polygon(7, 45, 93, 45, 93, 99, 71, 83, 50, 99, 29, 83, 7, 99),
  ),
  音符: union(
    oval(20, 81, 19, 16),
    oval(76, 68, 19, 16),
    polygon(22, 81, 22, 17, 95, 2, 95, 68, 78, 68, 78, 28, 39, 36, 39, 81),
  ),
  小象: union(
    oval(42, 46, 40, 34),
    oval(71, 39, 26),
    polygon(11, 51, 32, 51, 32, 96, 11, 96),
    polygon(48, 51, 69, 51, 69, 96, 48, 96),
    polygon(79, 40, 96, 39, 99, 87, 84, 87),
  ),
  松树: polygon(
    50,
    0,
    82,
    37,
    68,
    37,
    92,
    62,
    74,
    62,
    100,
    86,
    61,
    86,
    61,
    100,
    39,
    100,
    39,
    86,
    0,
    86,
    26,
    62,
    8,
    62,
    32,
    37,
    18,
    37,
  ),
  企鹅: union(
    oval(50, 32, 30),
    oval(50, 61, 34, 35),
    mirror(union(oval(15, 58, 11, 21), oval(30, 92, 17, 8))),
  ),
  花朵: union(
    oval(50, 50, 23),
    oval(50, 20, 19),
    oval(50, 80, 19),
    mirror(oval(20, 50, 19)),
  ),
  蝙蝠: mirror(
    polygon(
      0,
      18,
      25,
      26,
      39,
      42,
      41,
      9,
      50,
      25,
      52,
      25,
      52,
      94,
      31,
      66,
      16,
      78,
      12,
      50,
    ),
  ),
};

// Sample cell centers. Cropping empty margins keeps asymmetrical shapes centered.
export function shapeMask(name: string, scale: number) {
  const rows = Array.from({ length: scale }, (_, y) =>
    Array.from({ length: scale }, (_, x) =>
      Number(
        shapes[name](((x + 0.5) * 100) / scale, ((y + 0.5) * 100) / scale),
      ),
    ),
  );
  const active = rows.map((row) => row.includes(1));
  const used = rows.slice(active.indexOf(true), active.lastIndexOf(true) + 1);
  const left = Math.min(
    ...used.map((row) => (row.includes(1) ? row.indexOf(1) : scale)),
  );
  const right = Math.max(...used.map((row) => row.lastIndexOf(1)));
  return {
    size: right - left + 1,
    height: used.length,
    mask: Uint8Array.from(used.flatMap((row) => row.slice(left, right + 1))),
  };
}
