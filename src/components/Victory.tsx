import { memo, useEffect, useRef } from "react";

// The center star is the first earned. Flanking stars complete the arc
// without moving the existing award when only one or two are earned.
const placements = [
  { x: 106, y: 95, tilt: -15, scale: 0.72, rank: 2 },
  { x: 294, y: 95, tilt: 15, scale: 0.72, rank: 3 },
  { x: 200, y: 73, tilt: 0, scale: 1, rank: 1 },
];
const outline =
  "M0 -51 15 -17 52 -15 23 10 32 47 0 27 -32 47 -23 10 -52 -15 -15 -17Z";

// Ten facets catch light from the upper left. A second offset silhouette
// gives the stars a beveled edge without an expensive animated blur.
function StarGem({ earned }: { earned: boolean }) {
  if (!earned)
    return <path d={outline} fill="#123e40" stroke="#7eaaa2" strokeWidth="4" />;
  return (
    <>
      <path
        d={outline}
        transform="translate(0 5)"
        stroke="#b36317"
        strokeWidth="6"
        fill="#cf8018"
      />
      <path d={outline} fill="#ffca41" stroke="#fff1a2" strokeWidth="5" />
      <path d="M0 0 -15 -17 0 -51Z M0 0 -52 -15 -23 10Z" fill="#fff8be" />
      <path d="M0 0 0 -51 15 -17Z M0 0 15 -17 52 -15Z" fill="#ffe777" />
      <path d="M0 0 52 -15 23 10Z M0 0 0 27 -32 47Z" fill="#ffa523" />
      <path d="M0 0 23 10 32 47Z M0 0 -23 10 -32 47Z" fill="#ed881c" />
      <path d="M0 0 32 47 0 27Z M0 0 -15 -17 -52 -15Z" fill="#ffda58" />
    </>
  );
}

export const VictoryStars = memo(function VictoryStars({
  stars,
}: {
  stars: number;
}) {
  return (
    <svg
      viewBox="0 0 400 150"
      className="victory-art"
      role="img"
      aria-label={`获得 ${stars} 颗星`}
    >
      {/* The routes at the edges echo the game's right-angle paths. */}
      {["", "translate(400 0) scale(-1 1)"].map((transform) => (
        <g key={transform} transform={transform} strokeLinejoin="round">
          <g
            fill="none"
            stroke="#6be3ba"
            strokeWidth="3"
            strokeLinecap="round"
            opacity=".68"
          >
            <path d="M0 95H25V64H64 M56 57L64 64 56 71" />
            <path d="M11 125H50V112H58 M52 106L58 112 52 118" opacity=".55" />
          </g>
          <path d="M87 23l2 8 8 2-8 2-2 8-2-8-8-2 8-2Z" fill="#ffdb73" />
          <path
            d="M139 26l5 11m-86 6-8-4m74 97 9-5"
            stroke="#79cfc1"
            strokeWidth="4"
          />
          <path d="M108 52l8-8m38 72-4 8" stroke="#ff9878" strokeWidth="4" />
          <circle cx="31" cy="77" r="2.5" fill="#ffeeb1" />
        </g>
      ))}
      {placements.map(({ x, y, tilt, scale, rank }) => (
        <g
          key={rank}
          transform={`translate(${x} ${y}) rotate(${tilt}) scale(${scale})`}
          strokeLinejoin="round"
        >
          <g
            className={rank <= stars ? "earned-star" : undefined}
            style={{ animationDelay: `${110 + (rank - 1) * 155}ms` }}
          >
            <StarGem earned={rank <= stars} />
          </g>
        </g>
      ))}
      <path
        className="star-glint"
        fill="white"
        d="M224 38Q225 56 240 57Q225 58 224 76Q223 58 208 57Q223 56 224 38"
      />
    </svg>
  );
});

const palette = [
  "#ffda58",
  "#82f5cd",
  "#f98784",
  "#b6a3ff",
  "#fff3c9",
  "#56c9ff",
];
const lifetime = 3.6;

// Normalized launch coordinates keep the bursts clear of the title in
// portrait and landscape. A delayed shower fills the gap above the dialog.
function launch(index: number) {
  const shower = index % 4 === 0;
  const side = index % 2 ? 1 : -1;
  const random = Math.random;
  return {
    at: random() * 0.25 + (shower ? 0.32 : 0),
    x: shower ? random() : 0.5 - 0.52 * side,
    y: shower ? -0.05 : 0.72 + random() * 0.14,
    vx: shower ? (random() - 0.5) * 0.35 : side * (0.24 + random() * 1.18),
    vy: shower ? random() * 0.16 : -1.28 - random() * 1.42,
    angle: random() * Math.PI,
    spin: (random() * 7 + 3) * side,
    size: 5 + random() * 6,
    color: palette[Math.floor(random() * palette.length)],
    ribbon: index % 7 === 0,
  };
}

// All particles share one canvas and one frame loop. Closed-form drag
// and gravity keep their timing independent of display refresh rate.
function paint(
  ctx: CanvasRenderingContext2D,
  piece: ReturnType<typeof launch>,
  time: number,
) {
  const t = time - piece.at;
  if (t < 0) return;
  const drift = (1 - Math.exp(-1.9 * t)) / 1.9;
  const spin = piece.angle + t * piece.spin;
  // The vertical velocity tends to a gentle terminal fall speed.
  const y = piece.y + 0.68 * t + (piece.vy - 0.68) * drift;
  if (y > 1.1) return;
  const x = piece.x + piece.vx * drift;
  const width = piece.size;
  ctx.save();
  ctx.translate(
    x * ctx.canvas.width + 22 * Math.sin(spin * 0.48),
    y * ctx.canvas.height,
  );
  ctx.rotate(spin);
  ctx.scale(1, Math.cos(spin * 0.73));
  if (piece.ribbon) {
    // Curled foil turns edge-on as it tumbles.
    ctx.lineWidth = width * 0.42;
    ctx.strokeStyle = piece.color;
    ctx.beginPath();
    ctx.moveTo(-width, -width);
    ctx.bezierCurveTo(width * 2, -width, -width * 2, width, width, width);
    ctx.stroke();
  } else {
    ctx.fillStyle = piece.color;
    ctx.fillRect(-width / 2, -width * 0.35, width, width * 0.7);
  }
  ctx.restore();
}

export function Confetti() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (
      !canvas ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      console.warn("Confetti canvas unavailable");
      return;
    }
    // CSS pixels are sufficient for these small, fast-moving fragments.
    // Resize the surface only when the viewport actually changes.
    const resize = () => {
      canvas.width = canvas.clientWidth;
      canvas.height = canvas.clientHeight;
    };
    resize();
    const pieces = Array.from(
      { length: canvas.width < 600 ? 145 : 240 },
      (_, i) => launch(i),
    );
    const start = performance.now();
    let frame: number;
    const render = (now: number) => {
      const time = (now - start) / 1000;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (time >= lifetime) return;
      ctx.globalAlpha = Math.min(1, (lifetime - time) * 2);
      for (const piece of pieces) paint(ctx, piece, time);
      frame = requestAnimationFrame(render);
    };
    frame = requestAnimationFrame(render);
    window.addEventListener("resize", resize);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
    };
  }, []);
  return <canvas ref={ref} className="victory-confetti" aria-hidden="true" />;
}
