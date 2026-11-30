import React, { useEffect, useRef, useState } from 'react';
import { Activity, Sparkles } from 'lucide-react';
import { renderVideoScope, type LiveScopeStats, type ScopeMode } from '../engine/scopes.ts';
import type { ClipTelemetry } from '../../shared/types.ts';

interface ScopesPanelProps {
  glCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  renderTick: number;
  telemetry: ClipTelemetry | null;
  onInspectTelemetry: () => void;
  inspectingTelemetry: boolean;
}

const MODES: Array<{ id: ScopeMode; label: string }> = [
  { id: 'parade', label: 'RGB Parade' },
  { id: 'waveform', label: 'Waveform' },
  { id: 'vectorscope', label: 'Vectorscope' },
  { id: 'histogram', label: 'Histogram' },
];

export const ScopesPanel: React.FC<ScopesPanelProps> = ({
  glCanvasRef,
  renderTick,
  telemetry,
  onInspectTelemetry,
  inspectingTelemetry,
}) => {
  const [mode, setMode] = useState<ScopeMode>('parade');
  const [stats, setStats] = useState<LiveScopeStats>({
    avgIre: 50,
    shadowClipPct: 0,
    highlightClipPct: 0,
  });
  const scopeCanvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const src = glCanvasRef.current;
    const dst = scopeCanvasRef.current;
    if (!src || !dst || src.width === 0) return;
    const s = renderVideoScope(src, dst, mode);
    setStats(s);
  }, [glCanvasRef, renderTick, mode]);

  return (
    <div className="flex flex-col rounded-xl border border-white/8 bg-[#101016] p-2.5 gap-2">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5">
          <Activity className="h-3.5 w-3.5 text-rose-400" />
          <span className="text-[11px] font-semibold tracking-wide text-zinc-200 uppercase">
            Live Scopes
          </span>
        </div>

        <div className="flex items-center gap-1">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setMode(m.id)}
              className={`rounded px-2 py-0.5 text-[11px] font-medium transition ${
                mode === m.id
                  ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                  : 'text-zinc-400 hover:bg-white/5 hover:text-zinc-200 border border-transparent'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 text-[10px] font-mono text-zinc-400">
          <span>IRE {stats.avgIre}%</span>
          <span className={stats.shadowClipPct > 5 ? 'text-amber-400' : ''}>
            SH {stats.shadowClipPct}%
          </span>
          <span className={stats.highlightClipPct > 4 ? 'text-rose-400' : ''}>
            HI {stats.highlightClipPct}%
          </span>
          <button
            type="button"
            onClick={onInspectTelemetry}
            disabled={inspectingTelemetry}
            className="inline-flex items-center gap-1 rounded bg-white/8 px-2 py-0.5 text-[10px] font-sans font-medium text-zinc-200 hover:bg-white/15 disabled:opacity-50"
          >
            <Sparkles className="h-3 w-3 text-amber-400" />
            {inspectingTelemetry ? 'Analyzing...' : 'Deep Scan'}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[1fr_240px] gap-2 items-stretch">
        <canvas
          ref={scopeCanvasRef}
          width={360}
          height={138}
          className="h-[138px] w-full rounded-lg border border-white/8 bg-[#09090d]"
        />

        <div className="flex flex-col justify-between rounded-lg border border-white/8 bg-[#0c0c12] p-2 text-[11px]">
          {telemetry ? (
            <>
              <div className="flex items-center justify-between">
                <span className="text-[10px] uppercase tracking-wider text-zinc-500 font-semibold">
                  Source Telemetry
                </span>
                <div className="flex items-center gap-1">
                  {telemetry.dominantColors.map((hex) => (
                    <span
                      key={hex}
                      title={hex}
                      className="h-3 w-3 rounded-sm border border-white/20"
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-3 gap-1 font-mono text-[10px] text-zinc-300 my-1">
                <div>p02: {telemetry.p02Luma}</div>
                <div>p50: {telemetry.p50Luma}</div>
                <div>p98: {telemetry.p98Luma}</div>
              </div>
              <div className="space-y-0.5 text-[10px] text-zinc-400 max-h-[64px] overflow-y-auto">
                {telemetry.diagnosis.map((d, idx) => (
                  <div key={idx} className="truncate" title={d}>
                    • {d}
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="flex h-full flex-col items-center justify-center text-center text-zinc-500 text-[11px] gap-1">
              <span>Click &quot;Deep Scan&quot; or ask Mara Rang AI</span>
              <span className="text-[10px] text-zinc-600">to diagnose exposure, casts &amp; skin zones</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
