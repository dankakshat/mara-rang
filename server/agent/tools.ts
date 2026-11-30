import type {
  AgentToolTrace,
  ClipTelemetry,
  ColorGradeParams,
  ColorSpaceInput,
} from '../../shared/types.ts';
import { createDefaultGrade, mergeAndClampGrade } from '../../shared/gradeDefaults.ts';
import { LOOK_PRESETS } from '../../shared/presets.ts';
import { store } from '../store.ts';
import {
  extractRawRgbFrame,
  extractRawRgbFromImageBuffer,
} from '../services/ffmpeg.ts';
import {
  analyzeRgbBuffer,
  computeAutoBalanceGrade,
  computeReferenceMatchGrade,
} from '../services/colorScience.ts';

export interface HarnessContext {
  clipId: string;
  timecode: number;
  grade: ColorGradeParams;
  referenceImageBase64?: string;
  referenceClipId?: string;
  telemetry?: ClipTelemetry;
  traces: AgentToolTrace[];
  snapshotName?: string;
}

export async function executeHarnessTool(
  name: string,
  args: Record<string, unknown>,
  ctx: HarnessContext
): Promise<Record<string, unknown>> {
  const start = performance.now();
  const clip = store.clips.get(ctx.clipId);
  if (!clip) {
    throw new Error(`Clip ${ctx.clipId} not found`);
  }

  let result: Record<string, unknown> = {};
  let summary = '';

  if (name === 'inspect_frame_telemetry') {
    const tc = typeof args.timecode === 'number' ? args.timecode : ctx.timecode;
    const raw = await extractRawRgbFrame(clip.originalPath, tc, 160, 90);
    const telemetry = analyzeRgbBuffer(raw.buffer, raw.width, raw.height);
    ctx.telemetry = telemetry;
    result = { telemetry };
    summary = `Luma p50=${telemetry.p50Luma}, sat=${telemetry.avgSaturation}, skin=${telemetry.skinZonePct}%, notes: ${telemetry.diagnosis.join('; ')}`;
  } else if (name === 'auto_balance_clip') {
    let telemetry = ctx.telemetry;
    if (!telemetry) {
      const raw = await extractRawRgbFrame(clip.originalPath, ctx.timecode, 160, 90);
      telemetry = analyzeRgbBuffer(raw.buffer, raw.width, raw.height);
      ctx.telemetry = telemetry;
    }
    const balanced = computeAutoBalanceGrade(telemetry, ctx.grade);
    ctx.grade = balanced.grade;
    result = { explanation: balanced.explanation, updatedGrade: ctx.grade };
    summary = balanced.explanation;
  } else if (name === 'apply_look_preset') {
    const presetId = String(args.preset_id ?? '');
    const preset = LOOK_PRESETS.find(
      (p) => p.id === presetId || p.name.toLowerCase() === presetId.toLowerCase()
    );
    if (!preset) {
      result = {
        error: `Unknown preset '${presetId}'`,
        availablePresets: LOOK_PRESETS.map((p) => ({ id: p.id, name: p.name })),
      };
      summary = `Preset '${presetId}' not found`;
    } else {
      const strength = typeof args.strength === 'number' ? Math.max(0.1, Math.min(1, args.strength)) : 1;
      const presetGrade = preset.buildGrade(ctx.grade.inputProfile);
      if (strength < 0.99) {
        ctx.grade = mergeAndClampGrade(ctx.grade, {
          exposure: ctx.grade.exposure + (presetGrade.exposure - ctx.grade.exposure) * strength,
          contrast: ctx.grade.contrast + (presetGrade.contrast - ctx.grade.contrast) * strength,
          temperature: ctx.grade.temperature + (presetGrade.temperature - ctx.grade.temperature) * strength,
          tint: ctx.grade.tint + (presetGrade.tint - ctx.grade.tint) * strength,
          saturation: ctx.grade.saturation + (presetGrade.saturation - ctx.grade.saturation) * strength,
          vibrance: ctx.grade.vibrance + (presetGrade.vibrance - ctx.grade.vibrance) * strength,
          highlights: ctx.grade.highlights + (presetGrade.highlights - ctx.grade.highlights) * strength,
          shadows: ctx.grade.shadows + (presetGrade.shadows - ctx.grade.shadows) * strength,
          lutId: presetGrade.lutId,
          lutName: presetGrade.lutName,
          lutStrength: presetGrade.lutStrength * strength,
          splitTone: presetGrade.splitTone,
          film: presetGrade.film,
        });
      } else {
        ctx.grade = presetGrade;
      }
      result = { applied: preset.name, lutName: ctx.grade.lutName };
      summary = `Applied "${preset.name}" look (${Math.round(strength * 100)}% blend)`;
    }
  } else if (name === 'set_grade_parameters') {
    const mode = args.mode === 'delta' ? 'delta' : 'set';
    const g = ctx.grade;
    const patch: Record<string, unknown> = {};
    const changedKeys: string[] = [];

    const numKeys = [
      'exposure', 'contrast', 'pivot', 'highlights', 'shadows', 'whites',
      'blacks', 'temperature', 'tint', 'saturation', 'vibrance', 'lutStrength',
    ] as const;

    for (const k of numKeys) {
      if (typeof args[k] === 'number') {
        patch[k] = mode === 'delta' ? (g[k] as number) + (args[k] as number) : (args[k] as number);
        changedKeys.push(k);
      }
    }

    if (typeof args.inputProfile === 'string') {
      patch.inputProfile = args.inputProfile as ColorSpaceInput;
      changedKeys.push(`profile:${args.inputProfile}`);
    }

    if (args.lutId !== undefined) {
      const lutId = args.lutId === null || args.lutId === '' ? null : String(args.lutId);
      const found = store.getLutById(lutId);
      patch.lutId = found ? found.id : null;
      patch.lutName = found ? found.name : null;
      changedKeys.push(found ? `lut:${found.name}` : 'lut:none');
    }

    for (const wheelKey of ['lift', 'gamma', 'gain', 'offset'] as const) {
      const w = args[wheelKey] as Record<string, number> | undefined;
      if (w && typeof w === 'object') {
        const cur = g[wheelKey];
        patch[wheelKey] = {
          r: typeof w.r === 'number' ? (mode === 'delta' ? cur.r + w.r : w.r) : cur.r,
          g: typeof w.g === 'number' ? (mode === 'delta' ? cur.g + w.g : w.g) : cur.g,
          b: typeof w.b === 'number' ? (mode === 'delta' ? cur.b + w.b : w.b) : cur.b,
          y: typeof w.y === 'number' ? (mode === 'delta' ? cur.y + w.y : w.y) : cur.y,
        };
        changedKeys.push(wheelKey);
      }
    }

    if (args.splitTone && typeof args.splitTone === 'object') {
      const st = args.splitTone as Record<string, number>;
      patch.splitTone = {
        shadowHue: st.shadowHue ?? g.splitTone.shadowHue,
        shadowSat: st.shadowSat ?? g.splitTone.shadowSat,
        highlightHue: st.highlightHue ?? g.splitTone.highlightHue,
        highlightSat: st.highlightSat ?? g.splitTone.highlightSat,
        balance: st.balance ?? g.splitTone.balance,
      };
      changedKeys.push('splitTone');
    }

    if (args.film && typeof args.film === 'object') {
      const fm = args.film as Record<string, number>;
      patch.film = {
        halation: fm.halation ?? g.film.halation,
        grain: fm.grain ?? g.film.grain,
        vignette: fm.vignette ?? g.film.vignette,
        bloom: fm.bloom ?? g.film.bloom,
        fade: fm.fade ?? g.film.fade,
      };
      changedKeys.push('film');
    }

    if (args.reset === true) {
      ctx.grade = createDefaultGrade();
      changedKeys.push('reset');
    } else {
      ctx.grade = mergeAndClampGrade(ctx.grade, patch);
    }

    result = { ok: true, changed: changedKeys, updatedGrade: ctx.grade };
    summary = `Updated ${changedKeys.length > 0 ? changedKeys.join(', ') : 'grade parameters'} (${mode})`;
  } else if (name === 'match_reference_shot') {
    const srcRaw = await extractRawRgbFrame(clip.originalPath, ctx.timecode, 160, 90);
    let refRaw: { buffer: Buffer; width: number; height: number } | null = null;

    if (ctx.referenceImageBase64) {
      const cleaned = ctx.referenceImageBase64.replace(/^data:image\/\w+;base64,/, '');
      const imgBuf = Buffer.from(cleaned, 'base64');
      refRaw = await extractRawRgbFromImageBuffer(imgBuf, store.proxyDir, 160, 90);
    } else if (ctx.referenceClipId) {
      const refClip = store.clips.get(ctx.referenceClipId);
      if (refClip) {
        refRaw = await extractRawRgbFrame(refClip.originalPath, 0.5, 160, 90);
      }
    }

    if (!refRaw) {
      result = { error: 'No reference image or reference clip is loaded.' };
      summary = 'No reference still/clip provided';
    } else {
      const matched = computeReferenceMatchGrade(
        srcRaw.buffer,
        srcRaw.width,
        srcRaw.height,
        refRaw.buffer,
        refRaw.width,
        refRaw.height,
        ctx.grade
      );
      ctx.grade = matched.grade;
      result = { summary: matched.summary, updatedGrade: ctx.grade };
      summary = matched.summary;
    }
  } else if (name === 'save_look_snapshot') {
    const snapName = String(args.name || 'AI Color Grade');
    ctx.snapshotName = snapName;
    result = { saved: snapName };
    summary = `Saved checkpoint "${snapName}"`;
  } else {
    result = { error: `Unknown tool: ${name}` };
    summary = `Unknown tool ${name}`;
  }

  ctx.traces.push({
    id: `trace_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name,
    args,
    resultSummary: summary,
    durationMs: Math.round(performance.now() - start),
  });

  return result;
}
