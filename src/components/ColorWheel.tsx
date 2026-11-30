import React, { useRef, useCallback } from 'react';
import type { ColorWheelValue } from '../../shared/types.ts';
import { createNeutralWheel } from '../../shared/gradeDefaults.ts';

interface ColorWheelProps {
  label: string;
  value: ColorWheelValue;
  onChange: (next: ColorWheelValue) => void;
}

/**
 * Maps a 2D wheel vector (dx, dy) in [-1..1] inside unit circle to RGB color offsets.
 * Standard DaVinci-style wheel orientation: Red at ~0 deg (top-right/right), Green top-left, Blue bottom.
 */
function wheelOffsetToRgb(dx: number, dy: number): { r: number; g: number; b: number } {
  const angle = Math.atan2(-dy, dx); // rad
  const mag = Math.min(1, Math.hypot(dx, dy));
  // Project onto R (30 deg), G (150 deg), B (270 deg)
  const r = Math.cos(angle - Math.PI / 6) * mag;
  const g = Math.cos(angle - (5 * Math.PI) / 6) * mag;
  const b = Math.cos(angle - (9 * Math.PI) / 6) * mag;
  const mean = (r + g + b) / 3;
  return {
    r: Number((r - mean).toFixed(3)),
    g: Number((g - mean).toFixed(3)),
    b: Number((b - mean).toFixed(3)),
  };
}

function rgbToWheelOffset(v: ColorWheelValue): { dx: number; dy: number } {
  const angleR = Math.PI / 6;
  const angleG = (5 * Math.PI) / 6;
  const angleB = (9 * Math.PI) / 6;
  const x = (2 / 3) * (v.r * Math.cos(angleR) + v.g * Math.cos(angleG) + v.b * Math.cos(angleB));
  const y = -(2 / 3) * (v.r * Math.sin(angleR) + v.g * Math.sin(angleG) + v.b * Math.sin(angleB));
  const mag = Math.hypot(x, y);
  if (mag > 1) return { dx: x / mag, dy: y / mag };
  return { dx: x, dy: y };
}

export const ColorWheel: React.FC<ColorWheelProps> = ({ label, value, onChange }) => {
  const wheelRef = useRef<HTMLDivElement>(null);

  const updateFromPointer = useCallback(
    (clientX: number, clientY: number) => {
      const el = wheelRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const radius = rect.width / 2 - 4;
      let dx = (clientX - cx) / radius;
      let dy = (clientY - cy) / radius;
      const dist = Math.hypot(dx, dy);
      if (dist > 1) {
        dx /= dist;
        dy /= dist;
      }
      const rgb = wheelOffsetToRgb(dx, dy);
      onChange({ ...value, ...rgb });
    },
    [onChange, value]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    updateFromPointer(e.clientX, e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.buttons !== 1) return;
    updateFromPointer(e.clientX, e.clientY);
  };

  const { dx, dy } = rgbToWheelOffset(value);
  const puckLeft = `${50 + dx * 44}%`;
  const puckTop = `${50 + dy * 44}%`;

  return (
    <div className="flex flex-col items-center gap-1.5 rounded-lg border border-white/8 bg-[#12121a] p-2.5">
      <div className="flex w-full items-center justify-between text-[11px] font-medium text-zinc-300">
        <span>{label}</span>
        <button
          type="button"
          onClick={() => onChange(createNeutralWheel())}
          className="text-[10px] text-zinc-500 hover:text-rose-400 transition-colors"
          title="Reset wheel"
        >
          Reset
        </button>
      </div>

      <div
        ref={wheelRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onDoubleClick={() => onChange({ ...value, r: 0, g: 0, b: 0 })}
        className="relative h-24 w-24 rounded-full cursor-crosshair border border-white/15 shadow-inner"
        style={{
          background:
            'radial-gradient(circle, rgba(24,24,32,0.92) 0%, rgba(24,24,32,0.35) 58%, rgba(24,24,32,0.05) 100%), conic-gradient(from 60deg, #ff3b5c, #f59e0b, #eab308, #22c55e, #06b6d4, #3b82f6, #a855f7, #ff3b5c)',
        }}
      >
        <div className="pointer-events-none absolute inset-0 rounded-full border border-black/40" />
        <div className="pointer-events-none absolute left-1/2 top-1/2 h-1 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/30" />
        <div
          className="pointer-events-none absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-zinc-950 shadow-[0_0_6px_rgba(0,0,0,0.9)]"
          style={{ left: puckLeft, top: puckTop }}
        />
      </div>

      <div className="w-full space-y-0.5">
        <div className="flex items-center justify-between text-[10px] text-zinc-400 font-mono">
          <span>Y</span>
          <span>{value.y >= 0 ? `+${value.y.toFixed(2)}` : value.y.toFixed(2)}</span>
        </div>
        <input
          type="range"
          min={-0.6}
          max={0.6}
          step={0.01}
          value={value.y}
          onChange={(e) => onChange({ ...value, y: Number(e.target.value) })}
          onDoubleClick={() => onChange({ ...value, y: 0 })}
          className="rang-slider w-full"
        />
      </div>

      <div className="grid w-full grid-cols-3 gap-1 text-center font-mono text-[9px] text-zinc-500">
        <span className="text-rose-400/80">R {value.r.toFixed(2)}</span>
        <span className="text-emerald-400/80">G {value.g.toFixed(2)}</span>
        <span className="text-sky-400/80">B {value.b.toFixed(2)}</span>
      </div>
    </div>
  );
};
