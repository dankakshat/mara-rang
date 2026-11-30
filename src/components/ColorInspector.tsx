import React, { useState } from 'react';
import {
  Film,
  Palette,
  RotateCcw,
  Sliders,
  Sparkles,
  TrendingUp,
  Upload,
} from 'lucide-react';
import type { ColorGradeParams, ColorSpaceInput, LutSummary } from '../../shared/types.ts';
import { createDefaultGrade } from '../../shared/gradeDefaults.ts';
import { LOOK_PRESETS } from '../../shared/presets.ts';
import { ColorWheel } from './ColorWheel.tsx';
import { CurveEditor } from './CurveEditor.tsx';

interface ColorInspectorProps {
  grade: ColorGradeParams;
  luts: LutSummary[];
  onChange: (next: ColorGradeParams) => void;
  onAutoBalance: () => void;
  autoBalancing: boolean;
  onApplyPreset: (presetId: string) => void;
  onImportLut: () => void;
}

type TabId = 'primary' | 'wheels' | 'curves' | 'looks';

const INPUT_PROFILES: Array<{ id: ColorSpaceInput; label: string }> = [
  { id: 'rec709', label: 'Rec.709' },
  { id: 'slog3', label: 'Sony S-Log3' },
  { id: 'clog', label: 'Canon C-Log' },
  { id: 'vlog', label: 'Panasonic V-Log' },
  { id: 'logc', label: 'ARRI LogC' },
];

interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  defaultVal?: number;
  unit?: string;
  accentGradient?: string;
  onChange: (v: number) => void;
}

const SliderRow: React.FC<SliderRowProps> = ({
  label,
  value,
  min,
  max,
  step = 0.01,
  defaultVal = 0,
  unit = '',
  accentGradient,
  onChange,
}) => (
  <div className="space-y-1">
    <div className="flex items-center justify-between text-[11px]">
      <span className="text-zinc-300 font-medium">{label}</span>
      <button
        type="button"
        onClick={() => onChange(defaultVal)}
        title="Click to reset parameter"
        className="font-mono text-[10px] text-zinc-400 hover:text-rose-400"
      >
        {value > 0 && defaultVal === 0 ? `+${value.toFixed(2)}` : value.toFixed(2)}
        {unit}
      </button>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      onDoubleClick={() => onChange(defaultVal)}
      style={accentGradient ? { background: accentGradient } : undefined}
      className="rang-slider w-full"
    />
  </div>
);

export const ColorInspector: React.FC<ColorInspectorProps> = ({
  grade,
  luts,
  onChange,
  onAutoBalance,
  autoBalancing,
  onApplyPreset,
  onImportLut,
}) => {
  const [tab, setTab] = useState<TabId>('primary');

  const updateField = <K extends keyof ColorGradeParams>(key: K, val: ColorGradeParams[K]) => {
    onChange({ ...grade, [key]: val });
  };

  return (
    <aside className="flex h-full w-full flex-col rounded-xl border border-white/8 bg-[#101016] overflow-hidden">
      {/* Header + Quick Auto & Reset */}
      <div className="flex items-center justify-between border-b border-white/8 px-3 py-2">
        <span className="text-xs font-semibold tracking-wide text-zinc-200 uppercase">
          Color Nodes
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onAutoBalance}
            disabled={autoBalancing}
            className="inline-flex items-center gap-1 rounded bg-rose-500/15 border border-rose-500/35 px-2 py-0.5 text-[11px] font-medium text-rose-300 hover:bg-rose-500/25 disabled:opacity-50"
          >
            <Sparkles className="h-3 w-3" />
            {autoBalancing ? 'Balancing...' : 'Auto'}
          </button>
          <button
            type="button"
            onClick={() => onChange(createDefaultGrade())}
            className="inline-flex items-center gap-1 rounded bg-white/5 px-2 py-0.5 text-[11px] text-zinc-400 hover:bg-white/10 hover:text-zinc-200"
            title="Reset all color parameters"
          >
            <RotateCcw className="h-3 w-3" />
            Reset
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="grid grid-cols-4 border-b border-white/8 bg-[#0c0c11] p-1 gap-1">
        {(
          [
            { id: 'primary', label: 'Primary', icon: Sliders },
            { id: 'wheels', label: 'Wheels', icon: Palette },
            { id: 'curves', label: 'Curves', icon: TrendingUp },
            { id: 'looks', label: 'LUT & Film', icon: Film },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`flex items-center justify-center gap-1 rounded-md py-1.5 text-[11px] font-medium transition ${
                active
                  ? 'bg-[#1b1b26] text-white shadow-sm border border-white/10'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Icon className="h-3 w-3" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        {tab === 'primary' && (
          <>
            <div className="space-y-1.5">
              <label className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                Input Color Space (CST)
              </label>
              <select
                value={grade.inputProfile}
                onChange={(e) => updateField('inputProfile', e.target.value as ColorSpaceInput)}
                className="w-full rounded-lg border border-white/10 bg-[#171721] px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-rose-500"
              >
                {INPUT_PROFILES.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2.5 rounded-lg border border-white/8 bg-[#12121a] p-2.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                White Balance &amp; Chroma
              </div>
              <SliderRow
                label="Temperature"
                value={grade.temperature}
                min={-1}
                max={1}
                accentGradient="linear-gradient(90deg, #3b82f6, #71717a, #f59e0b)"
                onChange={(v) => updateField('temperature', v)}
              />
              <SliderRow
                label="Tint"
                value={grade.tint}
                min={-1}
                max={1}
                accentGradient="linear-gradient(90deg, #10b981, #71717a, #ec4899)"
                onChange={(v) => updateField('tint', v)}
              />
              <SliderRow
                label="Vibrance"
                value={grade.vibrance}
                min={-1}
                max={1}
                onChange={(v) => updateField('vibrance', v)}
              />
              <SliderRow
                label="Saturation"
                value={grade.saturation}
                min={0}
                max={2}
                defaultVal={1}
                onChange={(v) => updateField('saturation', v)}
              />
            </div>

            <div className="space-y-2.5 rounded-lg border border-white/8 bg-[#12121a] p-2.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                Exposure &amp; Dynamic Range
              </div>
              <SliderRow
                label="Exposure"
                value={grade.exposure}
                min={-3}
                max={3}
                unit=" EV"
                onChange={(v) => updateField('exposure', v)}
              />
              <SliderRow
                label="Contrast"
                value={grade.contrast}
                min={0.3}
                max={1.9}
                defaultVal={1}
                onChange={(v) => updateField('contrast', v)}
              />
              <SliderRow
                label="Pivot"
                value={grade.pivot}
                min={0.15}
                max={0.85}
                defaultVal={0.435}
                onChange={(v) => updateField('pivot', v)}
              />
              <SliderRow
                label="Highlights"
                value={grade.highlights}
                min={-1}
                max={1}
                onChange={(v) => updateField('highlights', v)}
              />
              <SliderRow
                label="Shadows"
                value={grade.shadows}
                min={-1}
                max={1}
                onChange={(v) => updateField('shadows', v)}
              />
              <SliderRow
                label="Whites"
                value={grade.whites}
                min={-1}
                max={1}
                onChange={(v) => updateField('whites', v)}
              />
              <SliderRow
                label="Blacks"
                value={grade.blacks}
                min={-1}
                max={1}
                onChange={(v) => updateField('blacks', v)}
              />
            </div>
          </>
        )}

        {tab === 'wheels' && (
          <div className="grid grid-cols-2 gap-2">
            <ColorWheel label="Lift (Shadows)" value={grade.lift} onChange={(w) => updateField('lift', w)} />
            <ColorWheel label="Gamma (Mids)" value={grade.gamma} onChange={(w) => updateField('gamma', w)} />
            <ColorWheel label="Gain (Highs)" value={grade.gain} onChange={(w) => updateField('gain', w)} />
            <ColorWheel label="Offset (Global)" value={grade.offset} onChange={(w) => updateField('offset', w)} />
          </div>
        )}

        {tab === 'curves' && (
          <CurveEditor curves={grade.curves} onChange={(c) => updateField('curves', c)} />
        )}

        {tab === 'looks' && (
          <>
            {/* Curated Cinema Presets */}
            <div className="space-y-1.5">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                Cinema Look Presets
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                {LOOK_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onApplyPreset(p.id)}
                    className="group flex flex-col gap-1 rounded-lg border border-white/8 bg-[#14141d] p-2 text-left hover:border-rose-500/40 hover:bg-[#191924] transition"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11px] font-semibold text-zinc-100 truncate">
                        {p.name}
                      </span>
                      <div className="flex -space-x-1 shrink-0">
                        {p.swatch.map((c) => (
                          <span
                            key={c}
                            className="h-2.5 w-2.5 rounded-full border border-black/40"
                            style={{ backgroundColor: c }}
                          />
                        ))}
                      </div>
                    </div>
                    <span className="text-[10px] text-zinc-500 truncate">{p.tag}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* 3D LUT Browser */}
            <div className="space-y-2 rounded-lg border border-white/8 bg-[#12121a] p-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                  3D .cube LUT
                </span>
                <button
                  type="button"
                  onClick={onImportLut}
                  className="inline-flex items-center gap-1 rounded bg-white/8 px-2 py-0.5 text-[10px] font-medium text-zinc-200 hover:bg-white/15"
                >
                  <Upload className="h-3 w-3" />
                  Import .cube
                </button>
              </div>
              <select
                value={grade.lutId ?? ''}
                onChange={(e) => {
                  const id = e.target.value || null;
                  const found = luts.find((l) => l.id === id);
                  onChange({
                    ...grade,
                    lutId: id,
                    lutName: found ? found.name : null,
                  });
                }}
                className="w-full rounded-lg border border-white/10 bg-[#171721] px-2 py-1.5 text-xs text-zinc-100 outline-none focus:border-rose-500"
              >
                <option value="">None (Bypass LUT)</option>
                {luts.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} ({l.size}³)
                  </option>
                ))}
              </select>

              {grade.lutId && (
                <SliderRow
                  label="LUT Intensity"
                  value={grade.lutStrength}
                  min={0}
                  max={1}
                  defaultVal={0.85}
                  onChange={(v) => updateField('lutStrength', v)}
                />
              )}
            </div>

            {/* Split Toning */}
            <div className="space-y-2 rounded-lg border border-white/8 bg-[#12121a] p-2.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                Split Toning
              </div>
              <SliderRow
                label="Shadow Hue"
                value={grade.splitTone.shadowHue}
                min={0}
                max={360}
                step={1}
                defaultVal={210}
                unit="°"
                accentGradient="linear-gradient(90deg, #ef4444, #eab308, #22c55e, #06b6d4, #3b82f6, #a855f7, #ef4444)"
                onChange={(v) =>
                  updateField('splitTone', { ...grade.splitTone, shadowHue: v })
                }
              />
              <SliderRow
                label="Shadow Tint Amount"
                value={grade.splitTone.shadowSat}
                min={0}
                max={1}
                onChange={(v) =>
                  updateField('splitTone', { ...grade.splitTone, shadowSat: v })
                }
              />
              <SliderRow
                label="Highlight Hue"
                value={grade.splitTone.highlightHue}
                min={0}
                max={360}
                step={1}
                defaultVal={38}
                unit="°"
                accentGradient="linear-gradient(90deg, #ef4444, #eab308, #22c55e, #06b6d4, #3b82f6, #a855f7, #ef4444)"
                onChange={(v) =>
                  updateField('splitTone', { ...grade.splitTone, highlightHue: v })
                }
              />
              <SliderRow
                label="Highlight Tint Amount"
                value={grade.splitTone.highlightSat}
                min={0}
                max={1}
                onChange={(v) =>
                  updateField('splitTone', { ...grade.splitTone, highlightSat: v })
                }
              />
            </div>

            {/* Film Finishing */}
            <div className="space-y-2 rounded-lg border border-white/8 bg-[#12121a] p-2.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                Film Emulation &amp; Finishing
              </div>
              <SliderRow
                label="Halation (Red Edge Glow)"
                value={grade.film.halation}
                min={0}
                max={1}
                onChange={(v) => updateField('film', { ...grade.film, halation: v })}
              />
              <SliderRow
                label="Highlight Bloom"
                value={grade.film.bloom}
                min={0}
                max={1}
                onChange={(v) => updateField('film', { ...grade.film, bloom: v })}
              />
              <SliderRow
                label="35mm Film Grain"
                value={grade.film.grain}
                min={0}
                max={1}
                onChange={(v) => updateField('film', { ...grade.film, grain: v })}
              />
              <SliderRow
                label="Optical Vignette"
                value={grade.film.vignette}
                min={0}
                max={1}
                onChange={(v) => updateField('film', { ...grade.film, vignette: v })}
              />
              <SliderRow
                label="Matte Black Fade"
                value={grade.film.fade}
                min={0}
                max={1}
                onChange={(v) => updateField('film', { ...grade.film, fade: v })}
              />
            </div>
          </>
        )}
      </div>
    </aside>
  );
};
