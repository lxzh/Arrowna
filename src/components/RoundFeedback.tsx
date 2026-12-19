import { Zap } from "lucide-react";
import type { Level } from "../../shared/game";
import {
  BASE_ENERGY,
  checkedIn,
  comboDeadline,
  type Combo,
  type Wallet,
} from "../../shared/rewards";
import { CELL_SIZE } from "../game/arrow-flight";

export const comboLabel = (count: number) => `最高连击 ${count} 次`;

export function ComboMeter({
  combo,
  wallet,
  now,
  ended,
}: {
  combo: Combo;
  wallet: Wallet;
  now: number;
  ended: boolean;
}) {
  // Keep capacity and personal best in place while idle, so showing
  // the timer on the second hit never shifts the board under a finger.
  const capacity = BASE_ENERGY + Number(checkedIn(wallet, now));
  const left = combo.count >= 2 ? comboDeadline(combo.last, wallet) - now : 0;
  const active = !ended && left > 0;
  const seconds = Math.min(capacity, left / 1000);
  return (
    <div
      className={`combo-meter ${active ? "running" : ""}`}
      title="3 秒内消除两支箭头开启连击，之后每次消除刷新倒计时"
    >
      <b>
        <Zap size={15} fill="currentColor" />
        {active ? `剩余 ${Math.ceil(seconds)}s` : `体力 ${capacity}`}
      </b>
      {active && (
        <>
          <span className="energy-track" aria-hidden="true">
            <i style={{ transform: `scaleX(${seconds / capacity})` }} />
          </span>
          <strong>连击 ×{combo.count}</strong>
        </>
      )}
      <span>{comboLabel(combo.best)}</span>
    </div>
  );
}

// Use the same coordinate system as the arrow paths. Mirror the hand
// toward the center so it stays inside the board even at a corner.
// The pointer never captures taps, including taps on the arrowhead.
export function HintPointer({ level, id }: { level: Level; id: number }) {
  const head = level.arrows.find((a) => a.id === id)?.points.at(-1);
  if (!head) return null;
  const [x, y] = head;
  const sx = x < level.size / 2 ? 1 : -1,
    sy = y < (level.height ?? level.size) / 2 ? 1 : -1;
  const scale = (level.size + 1) * 0.13;
  const radius = Math.max(13, scale * 5);
  return (
    <g
      aria-hidden="true"
      pointerEvents="none"
      transform={`translate(${(x + 1) * CELL_SIZE} ${(y + 1) * CELL_SIZE})`}
    >
      <circle r={radius} fill="none" stroke="white" strokeWidth={scale * 3.5} />
      <circle
        r={radius}
        fill="none"
        stroke="#ec7116"
        strokeWidth={scale * 1.9}
      />
      <g
        transform={`scale(${sx} ${sy}) rotate(-28) translate(0 ${radius}) scale(${scale})`}
      >
        <path
          className="hint-hand"
          stroke="#59361a"
          strokeWidth="1.55"
          strokeLinejoin="round"
          fill="#ffdf8c"
          d="M-2 12V2a2 2 0 0 1 4 0v6a2 2 0 0 1 4 0v1a2 2 0 0 1 4 0v1a2 2 0 0 1 4 0v5c0 5-3 8-8 8H4c-3 0-5-1-7-4l-5-6a2.2 2.2 0 0 1 3-3l3 2Z"
        />
      </g>
    </g>
  );
}
