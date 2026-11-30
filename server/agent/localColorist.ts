import type { AgentRunRequest, AgentRunResponse } from '../../shared/types.ts';
import { executeHarnessTool, type HarnessContext } from './tools.ts';
import { LOOK_PRESETS } from '../../shared/presets.ts';

/**
 * Local Deterministic AI Colorist Engine (runs in <100ms without an API key,
 * or serves as instant fallback). Drives the exact same tool-calling harness!
 */
export async function runLocalColorist(req: AgentRunRequest): Promise<AgentRunResponse> {
  const ctx: HarnessContext = {
    clipId: req.clipId,
    timecode: req.timecode,
    grade: structuredClone(req.currentGrade),
    referenceImageBase64: req.referenceImageBase64,
    referenceClipId: req.referenceClipId,
    traces: [],
  };

  const p = req.prompt.toLowerCase();
  const hasMarkup = Boolean(req.markups && req.markups.length > 0);
  const actions: string[] = [];

  // 1. Always inspect live pixel telemetry first (Scarlet perception rule)
  await executeHarnessTool('inspect_frame_telemetry', { timecode: req.timecode }, ctx);

  // 2. Reset
  if (/\b(reset|original|clear grade|raw|neutralize completely)\b/.test(p)) {
    await executeHarnessTool('set_grade_parameters', { reset: true }, ctx);
    await executeHarnessTool('save_look_snapshot', { name: 'Reset Baseline' }, ctx);
    return {
      reply: 'Reset all grading nodes back to neutral camera baseline.',
      updatedGrade: ctx.grade,
      toolTraces: ctx.traces,
      telemetry: ctx.telemetry,
      snapshotName: ctx.snapshotName,
      mode: 'local-engine',
      modelUsed: 'Mara Rang Local Engine',
    };
  }

  // 3. Reference Shot Match
  if (
    (ctx.referenceImageBase64 || ctx.referenceClipId) &&
    /\b(match|reference|copy look|same vibe|like this image|like ref)\b/.test(p)
  ) {
    await executeHarnessTool('match_reference_shot', {}, ctx);
    actions.push('matched CIELAB luminance, contrast, temperature, and split-tone distribution to your reference');
  }

  // 4. Auto Balance / Fix Exposure / Log-to-Rec709
  if (/\b(auto|balance|fix|correct|white balance|neutral|recover|log|slog|clog|vlog|flat)\b/.test(p)) {
    if (/\bs-?log|slog3\b/.test(p)) {
      await executeHarnessTool('set_grade_parameters', { mode: 'set', inputProfile: 'slog3' }, ctx);
      actions.push('switched Input CST to S-Log3');
    } else if (/\bc-?log|clog\b/.test(p)) {
      await executeHarnessTool('set_grade_parameters', { mode: 'set', inputProfile: 'clog' }, ctx);
      actions.push('switched Input CST to C-Log');
    } else if (/\bv-?log|vlog\b/.test(p)) {
      await executeHarnessTool('set_grade_parameters', { mode: 'set', inputProfile: 'vlog' }, ctx);
      actions.push('switched Input CST to V-Log');
    } else if (/\blogc|arri\b/.test(p)) {
      await executeHarnessTool('set_grade_parameters', { mode: 'set', inputProfile: 'logc' }, ctx);
      actions.push('switched Input CST to LogC');
    }
    await executeHarnessTool('auto_balance_clip', {}, ctx);
    actions.push('auto-balanced exposure, dynamic range, and white balance');
  }

  // 5. Named Cinema Look / Style Intents (specific looks checked before generic "cinema")
  const presetMatchers: Array<{ re: RegExp; id: string; label: string }> = [
    { re: /\b(teal|orange|blockbuster|hollywood|michael bay)\b/, id: 'teal-orange', label: 'Teal & Orange' },
    { re: /\b(neon|noir|blade runner|2049|cyberpunk|night|club|moody blue)\b/, id: 'neon-noir', label: 'Neon Noir 2049' },
    { re: /\b(dune|desert|sand|ochre|arid|arrakis)\b/, id: 'dune-amber', label: 'Desert Monochrome' },
    { re: /\b(mara rang|gujarati|golden hour|sunset|festive|saffron|warm gold)\b/, id: 'mara-rang-signature', label: 'Mara Rang Gold' },
    { re: /\b(fuji|eterna|docu|documentary|natural|organic)\b/, id: 'fuji-docu', label: 'Eterna Documentary' },
    { re: /\b(bleach|grit|gritty|thriller|silver|harsh|se7en|saving private)\b/, id: 'bleach-grit', label: 'Bleach Bypass' },
    { re: /\b(pastel|matte|airy|editorial|fashion|dreamy|soft|k-drama)\b/, id: 'pastel-editorial', label: 'Airy Pastel Matte' },
    { re: /\b(kodak|2383|35mm|film print|theatrical|cinema|cinematic)\b/, id: 'kodak-2383', label: 'Kodak 2383 Cinema' },
  ];

  for (const m of presetMatchers) {
    if (m.re.test(p)) {
      await executeHarnessTool('apply_look_preset', { preset_id: m.id, strength: 0.9 }, ctx);
      actions.push(`applied the "${m.label}" cinema look`);
      break;
    }
  }

  // 6. Relative / Fine-Tune Natural Language Tweaks
  const delta: Record<string, unknown> = { mode: 'delta' };
  const tweaks: string[] = [];

  if (/\b(warmer|warm up|warm|golden|amber|sunny)\b/.test(p) && actions.length === 0) {
    delta.temperature = 0.16;
    tweaks.push('warmed temperature (+0.16)');
  } else if (/\b(cooler|cool down|cold|icy|blue|winter)\b/.test(p) && actions.length === 0) {
    delta.temperature = -0.16;
    tweaks.push('cooled temperature (-0.16)');
  }

  if (/\b(brighter|brighten|raise exposure|too dark|underexposed)\b/.test(p)) {
    delta.exposure = 0.35;
    tweaks.push('lifted exposure (+0.35 EV)');
  } else if (/\b(darker|darken|dim|lower exposure|too bright|overexposed)\b/.test(p)) {
    delta.exposure = -0.35;
    tweaks.push('lowered exposure (-0.35 EV)');
  }

  if (/\b(more contrast|punchy|punchier|pop|contrasty|crisp)\b/.test(p)) {
    delta.contrast = 0.15;
    delta.blacks = -0.06;
    tweaks.push('added punchy contrast');
  } else if (/\b(less contrast|flatter|softer|low contrast|gentle)\b/.test(p)) {
    delta.contrast = -0.12;
    delta.shadows = 0.12;
    tweaks.push('softened contrast & opened shadows');
  }

  if (/\b(lift shadows|open shadows|see shadows|shadow detail)\b/.test(p)) {
    delta.shadows = 0.22;
    tweaks.push('recovered shadow detail');
  }
  if (/\b(recover highlights|roll off highlights|highlight rolloff|clip)\b/.test(p)) {
    delta.highlights = -0.25;
    tweaks.push('rolled off highlights');
  }

  if (/\b(more vibrant|vibrance|pop colors|rich colors|colorful)\b/.test(p)) {
    delta.vibrance = 0.22;
    delta.saturation = 0.08;
    tweaks.push('boosted vibrance & color richness');
  } else if (/\b(desaturate|muted|less saturated|subtle|monochrome|b&w|black and white)\b/.test(p)) {
    if (/\b(b&w|black and white|monochrome)\b/.test(p)) {
      await executeHarnessTool('set_grade_parameters', { mode: 'set', saturation: 0, contrast: 1.2 }, ctx);
      tweaks.push('converted to monochrome');
    } else {
      delta.saturation = -0.22;
      tweaks.push('muted saturation');
    }
  }

  if (/\b(skin|face|portrait)\b/.test(p) && !/\b(reset|monochrome)\b/.test(p)) {
    delta.gamma = { r: 0.03, g: 0.01, b: -0.02, y: 0.03 };
    delta.highlights = typeof delta.highlights === 'number' ? delta.highlights : -0.1;
    tweaks.push('protected natural skin midtones');
  }

  if (/\b(halation|glow|dream|bloom)\b/.test(p)) {
    delta.film = {
      ...ctx.grade.film,
      halation: Math.min(1, ctx.grade.film.halation + 0.35),
      bloom: Math.min(1, ctx.grade.film.bloom + 0.22),
    };
    tweaks.push('added warm film halation & bloom');
  }
  if (/\b(grain|film grain|35mm texture)\b/.test(p)) {
    delta.film = {
      ...(typeof delta.film === 'object' ? (delta.film as Record<string, number>) : ctx.grade.film),
      grain: Math.min(1, ctx.grade.film.grain + 0.28),
    };
    tweaks.push('added organic 35mm film grain');
  }
  if (/\b(vignette|focus center)\b/.test(p)) {
    delta.film = {
      ...(typeof delta.film === 'object' ? (delta.film as Record<string, number>) : ctx.grade.film),
      vignette: Math.min(1, ctx.grade.film.vignette + 0.3),
    };
    tweaks.push('added optical vignette');
  }
  if (/\b(fade|matte blacks|lifted blacks)\b/.test(p)) {
    delta.film = {
      ...(typeof delta.film === 'object' ? (delta.film as Record<string, number>) : ctx.grade.film),
      fade: Math.min(1, ctx.grade.film.fade + 0.28),
    };
    tweaks.push('lifted filmic black fade');
  }

  if (tweaks.length > 0) {
    await executeHarnessTool('set_grade_parameters', delta, ctx);
    actions.push(...tweaks);
  }

  // Fallback smart cinematic enhancement if prompt was general/creative
  if (actions.length === 0) {
    await executeHarnessTool('auto_balance_clip', {}, ctx);
    await executeHarnessTool(
      'set_grade_parameters',
      {
        mode: 'delta',
        contrast: 0.08,
        vibrance: 0.14,
        highlights: -0.1,
        film: { ...ctx.grade.film, halation: Math.max(ctx.grade.film.halation, 0.12), vignette: Math.max(ctx.grade.film.vignette, 0.14) },
      },
      ctx
    );
    actions.push('auto-balanced baseline and applied subtle cinematic polish');
  }

  const label = actions[0]?.slice(0, 32) || 'AI Color Grade';
  await executeHarnessTool('save_look_snapshot', { name: `Local AI: ${label}` }, ctx);

  const markupNote = hasMarkup
    ? ` Considered ${req.markups!.length} marked frame region(s) (${req.markups!.map((m) => m.label).join(', ')}).`
    : '';
  const diagNote = ctx.telemetry?.diagnosis?.length
    ? ` Telemetry notes: ${ctx.telemetry.diagnosis.join('; ')}.`
    : '';

  const presetListHint = LOOK_PRESETS.slice(0, 4).map((x) => x.name).join(', ');
  return {
    reply: `Done — I ${actions.join(', ')}.${markupNote}${diagNote}\n\nTip: Connect a Gemini API key in Settings anytime for deep multimodal vision reasoning over frames and references. Try asking for "${presetListHint}" or fine tweaks like "warmer skin, roll off highlights".`,
    updatedGrade: ctx.grade,
    toolTraces: ctx.traces,
    telemetry: ctx.telemetry,
    snapshotName: ctx.snapshotName,
    mode: 'local-engine',
    modelUsed: 'Mara Rang Local Engine',
  };
}
