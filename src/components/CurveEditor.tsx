import React, { useState, useRef, useMemo } from 'react';
import type { CurvePoint, GradeCurves } from '../../shared/types.ts';
import { evaluateMonotoneCurve } from '../../shared/colorPipeline.ts';
import { createLinearCurve } from '../../shared/gradeDefaults.ts';

interface CurveEditorProps {
  curves: GradeCurves;
  onChange: (next: GradeCurves) => void;
}

type Channel = keyof GradeCurves;

const CHANNEL_META: Record<Channel, { label: string; stroke: string; pill: string }> = {
  master: { label: 'Luma', stroke: '#f4f4f5', pill: 'bg-zinc-200 text-zinc-950' },
  red: { label: 'Red', stroke: '#fb7185', pill: 'bg-rose-500 text-white' },
  green: { label: 'Green', stroke: '#34d399', pill: 'bg-emerald-500 text-zinc-950' },
  blue: { label: 'Blue', stroke: '#38bdf8', pill: 'bg-sky-500 text-zinc-950' },
};

export const CurveEditor: React.FC<CurveEditorProps> = ({ curves, onChange }) => {
  const [channel, setChannel] = useState<Channel>('master');
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const pts = curves[channel];

  const pathData = useMemo(() => {
    const lut = evaluateMonotoneCurve(pts, 64);
    return Array.from(lut)
      .map((y, idx) => {
        const px = (idx / 63) * 180;
        const py = (1 - y) * 180;
        return `${idx === 0 ? 'M' : 'L'}${px.toFixed(1)},${py.toFixed(1)}`;
      })
      .join(' ');
  }, [pts]);

  const toNormalized = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0.5, y: 0.5 };
    const rect = svg.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / rect.height));
    return { x: Number(x.toFixed(3)), y: Number(y.toFixed(3)) };
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const { x, y } = toNormalized(e.clientX, e.clientY);
    // Check if near existing point
    const hitIdx = pts.findIndex((p) => Math.hypot(p.x - x, p.y - y) < 0.06);
    if (hitIdx !== -1) {
      setDragIdx(hitIdx);
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    // Insert new control point
    const nextPts: CurvePoint[] = [...pts, { x, y }].sort((a, b) => a.x - b.x);
    const insertedIdx = nextPts.findIndex((p) => p.x === x && p.y === y);
    onChange({ ...curves, [channel]: nextPts });
    setDragIdx(insertedIdx);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (dragIdx === null || e.buttons !== 1) return;
    const { x, y } = toNormalized(e.clientX, e.clientY);
    const updated = [...pts];
    if (dragIdx === 0) {
      updated[0] = { x: 0, y };
    } else if (dragIdx === updated.length - 1) {
      updated[updated.length - 1] = { x: 1, y };
    } else {
      const minX = updated[dragIdx - 1].x + 0.02;
      const maxX = updated[dragIdx + 1].x - 0.02;
      updated[dragIdx] = { x: Math.max(minX, Math.min(maxX, x)), y };
    }
    onChange({ ...curves, [channel]: updated });
  };

  const handleSvgPointerUp = () => setDragIdx(null);

  const removePoint = (idx: number, e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    if (idx === 0 || idx === pts.length - 1 || pts.length <= 2) return;
    const nextPts = pts.filter((_, i) => i !== idx);
    onChange({ ...curves, [channel]: nextPts });
  };

  return (
    <div className="space-y-2.5 rounded-lg border border-white/8 bg-[#12121a] p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          {(Object.keys(CHANNEL_META) as Channel[]).map((ch) => (
            <button
              key={ch}
              type="button"
              onClick={() => setChannel(ch)}
              className={`rounded px-2 py-0.5 text-[11px] font-medium transition ${
                channel === ch
                  ? CHANNEL_META[ch].pill
                  : 'bg-white/5 text-zinc-400 hover:bg-white/10'
              }`}
            >
              {CHANNEL_META[ch].label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => onChange({ ...curves, [channel]: createLinearCurve() })}
          className="text-[11px] text-zinc-400 hover:text-rose-400 transition-colors"
        >
          Reset
        </button>
      </div>

      <div className="flex justify-center">
        <svg
          ref={svgRef}
          viewBox="0 0 180 180"
          onPointerDown={handleSvgPointerDown}
          onPointerMove={handleSvgPointerMove}
          onPointerUp={handleSvgPointerUp}
          className="h-44 w-full max-w-[220px] cursor-crosshair rounded border border-white/10 bg-[#0a0a0f]"
        >
          {/* Grid lines */}
          {[45, 90, 135].map((g) => (
            <React.Fragment key={g}>
              <line x1={g} y1={0} x2={g} y2={180} stroke="rgba(255,255,255,0.06)" strokeWidth="1" />
              <line x1={0} y1={g} x2={180} y2={g} stroke="rgba(255,255,255,0.06)" strokeWidth="1" />
            </React.Fragment>
          ))}
          {/* Diagonal neutral reference */}
          <line x1={0} y1={180} x2={180} y2={0} stroke="rgba(255,255,255,0.12)" strokeDasharray="3 3" strokeWidth="1" />

          {/* Smooth curve */}
          <path d={pathData} fill="none" stroke={CHANNEL_META[channel].stroke} strokeWidth="2" />

          {/* Control points */}
          {pts.map((p, i) => (
            <circle
              key={`${i}-${p.x}`}
              cx={p.x * 180}
              cy={(1 - p.y) * 180}
              r={dragIdx === i ? 5 : 4}
              fill={CHANNEL_META[channel].stroke}
              stroke="#09090d"
              strokeWidth="1.5"
              onContextMenu={(e) => removePoint(i, e)}
              onDoubleClick={(e) => removePoint(i, e)}
            />
          ))}
        </svg>
      </div>

      <p className="text-[10px] text-zinc-500 text-center">
        Click curve to add point · Drag to shape · Double-click or right-click point to remove
      </p>
    </div>
  );
};
