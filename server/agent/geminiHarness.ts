import { GoogleGenAI } from '@google/genai';
import type { AgentRunRequest, AgentRunResponse } from '../../shared/types.ts';
import { LOOK_PRESETS } from '../../shared/presets.ts';
import { store } from '../store.ts';
import { extractFrameJpegBase64 } from '../services/ffmpeg.ts';
import { executeHarnessTool, type HarnessContext } from './tools.ts';
import { runLocalColorist } from './localColorist.ts';

const SYSTEM_INSTRUCTION = `You are Mara Rang (મારા રંગ), an elite AI film colorist operating inside the Mara Rang real-time grading studio.
You work in a 3-layer Scarlet-inspired architecture:
1. You inspect the video frame visually AND read objective pixel telemetry via tools.
2. You execute non-destructive color grading decisions strictly through tool calls — never invent parameter ranges outside tool schemas.
3. Keep creative judgment sharp: protect skin tones, preserve highlight rolloff, respect marked regions (pins/boxes) sent by the user, and save a concise named snapshot checkpoint at the end of every meaningful look pass.

Available built-in cinema presets (for apply_look_preset):
${LOOK_PRESETS.map((p) => `- "${p.id}": ${p.name} — ${p.description}`).join('\n')}

Workflow discipline:
- Always call inspect_frame_telemetry first if you don't already have telemetry for the current timecode.
- If a reference still or clip is attached and the user asks to match it, call match_reference_shot first, then refine with set_grade_parameters if needed.
- Always call save_look_snapshot after finishing your grade changes.
- Keep your final reply concise, citing concrete adjustments (EV, Kelvin warmth, Lift/Gamma/Gain, LUTs, film halation/grain) and scope diagnosis.`;

const GEMINI_TOOLS = [
  {
    type: 'function' as const,
    name: 'inspect_frame_telemetry',
    description: 'Extracts objective RGB24 pixel statistics, luma percentiles (p02/p50/p98), shadow/highlight clipping %, color casts, and skin-zone detection for the current video frame.',
    parameters: {
      type: 'object',
      properties: {
        timecode: { type: 'number', description: 'Timestamp in seconds to inspect.' },
      },
      required: ['timecode'],
    },
  },
  {
    type: 'function' as const,
    name: 'auto_balance_clip',
    description: 'Automatically calibrates exposure, dynamic range contrast, shadow/highlight recovery, and neutral gray-world white balance from frame telemetry.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function' as const,
    name: 'apply_look_preset',
    description: 'Applies a curated cinema look preset (LUT + wheels + film finish).',
    parameters: {
      type: 'object',
      properties: {
        preset_id: {
          type: 'string',
          enum: LOOK_PRESETS.map((p) => p.id),
          description: 'The look preset ID to apply.',
        },
        strength: {
          type: 'number',
          description: 'Blend strength from 0.1 to 1.0 (default 1.0).',
        },
      },
      required: ['preset_id'],
    },
  },
  {
    type: 'function' as const,
    name: 'set_grade_parameters',
    description: 'Adjusts primary color controls, 3-way wheels, split toning, LUTs, or film finishing effects. Use mode="delta" for relative tweaks or mode="set" for explicit values.',
    parameters: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['set', 'delta'] },
        reset: { type: 'boolean', description: 'Set true to reset all nodes to neutral.' },
        inputProfile: { type: 'string', enum: ['rec709', 'slog3', 'clog', 'vlog', 'logc'] },
        exposure: { type: 'number', description: 'Exposure in stops (-4.0 to +4.0).' },
        contrast: { type: 'number', description: 'Contrast multiplier (0.2 to 2.0, 1.0 neutral).' },
        pivot: { type: 'number', description: 'Contrast pivot (0.1 to 0.9, default 0.435).' },
        highlights: { type: 'number', description: 'Highlight recovery/boost (-1.0 to 1.0).' },
        shadows: { type: 'number', description: 'Shadow lift/crush (-1.0 to 1.0).' },
        whites: { type: 'number', description: 'White point (-1.0 to 1.0).' },
        blacks: { type: 'number', description: 'Black point (-1.0 to 1.0).' },
        temperature: { type: 'number', description: 'Warm/Cool (-1.0 cool blue to +1.0 warm amber).' },
        tint: { type: 'number', description: 'Green/Magenta (-1.0 green to +1.0 magenta).' },
        saturation: { type: 'number', description: 'Saturation (0.0 monochrome to 2.0, 1.0 neutral).' },
        vibrance: { type: 'number', description: 'Smart chroma boost (-1.0 to 1.0).' },
        lutId: { type: 'string', description: 'Optional 3D LUT ID or empty string to clear.' },
        lutStrength: { type: 'number', description: 'LUT opacity (0.0 to 1.0).' },
        lift: {
          type: 'object',
          properties: { r: { type: 'number' }, g: { type: 'number' }, b: { type: 'number' }, y: { type: 'number' } },
        },
        gamma: {
          type: 'object',
          properties: { r: { type: 'number' }, g: { type: 'number' }, b: { type: 'number' }, y: { type: 'number' } },
        },
        gain: {
          type: 'object',
          properties: { r: { type: 'number' }, g: { type: 'number' }, b: { type: 'number' }, y: { type: 'number' } },
        },
        splitTone: {
          type: 'object',
          properties: {
            shadowHue: { type: 'number' },
            shadowSat: { type: 'number' },
            highlightHue: { type: 'number' },
            highlightSat: { type: 'number' },
            balance: { type: 'number' },
          },
        },
        film: {
          type: 'object',
          properties: {
            halation: { type: 'number' },
            grain: { type: 'number' },
            vignette: { type: 'number' },
            bloom: { type: 'number' },
            fade: { type: 'number' },
          },
        },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'match_reference_shot',
    description: 'Matches the current clip look to the user-loaded reference still or reference clip using CIELAB distribution alignment.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function' as const,
    name: 'save_look_snapshot',
    description: 'Saves a named version snapshot of the current grade in history.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Short descriptive name for the grade checkpoint.' },
      },
      required: ['name'],
    },
  },
];

export async function runColoristAgent(req: AgentRunRequest): Promise<AgentRunResponse> {
  const apiKey = req.apiKey?.trim() || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!apiKey) {
    return runLocalColorist(req);
  }

  const clip = store.clips.get(req.clipId);
  if (!clip) {
    throw new Error(`Clip ${req.clipId} not found`);
  }

  const model = req.model?.trim() || 'gemini-4-hydrogen';
  const client = new GoogleGenAI({ apiKey });

  const ctx: HarnessContext = {
    clipId: req.clipId,
    timecode: req.timecode,
    grade: structuredClone(req.currentGrade),
    referenceImageBase64: req.referenceImageBase64,
    referenceClipId: req.referenceClipId,
    traces: [],
  };

  // Capture current video frame (use client canvas capture if supplied, else FFmpeg frame)
  let frameBase64 = req.frameImageBase64?.replace(/^data:image\/\w+;base64,/, '') || '';
  if (!frameBase64) {
    try {
      frameBase64 = await extractFrameJpegBase64(clip.originalPath, req.timecode);
    } catch {
      frameBase64 = '';
    }
  }

  const markupDescription =
    req.markups && req.markups.length > 0
      ? `\nUser Frame Markups (normalized 0..1 coordinates):\n${req.markups
          .map((m) =>
            m.kind === 'box'
              ? `- Box "${m.label}" at x=${m.x.toFixed(2)}, y=${m.y.toFixed(2)}, w=${(m.w ?? 0.1).toFixed(2)}, h=${(m.h ?? 0.1).toFixed(2)}`
              : `- Pin "${m.label}" at x=${m.x.toFixed(2)}, y=${m.y.toFixed(2)}`
          )
          .join('\n')}`
      : '';

  const contextSummary = [
    `Clip: ${clip.name} (${clip.width}x${clip.height}, ${clip.fps}fps, timecode=${req.timecode.toFixed(2)}s)`,
    `Current Grade: ${JSON.stringify({
      inputProfile: ctx.grade.inputProfile,
      exposure: ctx.grade.exposure,
      contrast: ctx.grade.contrast,
      temperature: ctx.grade.temperature,
      tint: ctx.grade.tint,
      saturation: ctx.grade.saturation,
      vibrance: ctx.grade.vibrance,
      lutId: ctx.grade.lutId,
      lutStrength: ctx.grade.lutStrength,
      film: ctx.grade.film,
    })}`,
    req.referenceImageBase64 ? 'Reference Still: Attached below.' : '',
    req.referenceClipId ? `Reference Clip Loaded: ${req.referenceClipId}` : '',
    markupDescription,
    `\nUser Colorist Request: ${req.prompt}`,
  ]
    .filter(Boolean)
    .join('\n');

  const inputItems: Array<Record<string, unknown>> = [{ type: 'text', text: contextSummary }];
  if (frameBase64) {
    inputItems.push({
      type: 'image',
      data: frameBase64,
      mime_type: 'image/jpeg',
    });
  }
  if (req.referenceImageBase64) {
    const cleanedRef = req.referenceImageBase64.replace(/^data:image\/\w+;base64,/, '');
    const mimeMatch = req.referenceImageBase64.match(/^data:(image\/[\w+.-]+);base64,/);
    inputItems.push({
      type: 'image',
      data: cleanedRef,
      mime_type: mimeMatch?.[1] ?? 'image/jpeg',
    });
  }

  try {
    let interaction = await client.interactions.create({
      model,
      system_instruction: SYSTEM_INSTRUCTION,
      tools: GEMINI_TOOLS,
      input: inputItems as never,
      ...(req.previousInteractionId ? { previous_interaction_id: req.previousInteractionId } : {}),
    });

    // Multi-step tool-calling agent loop (capped cleanly at 6 turns)
    for (let turn = 0; turn < 6; turn++) {
      const steps = interaction.steps ?? [];
      const functionCalls = steps.filter(
        (s): s is typeof s & { type: 'function_call'; id: string; name: string; arguments?: Record<string, unknown> } =>
          s.type === 'function_call'
      );

      if (functionCalls.length === 0) {
        break;
      }

      const functionResults: Array<Record<string, unknown>> = [];
      for (const fc of functionCalls) {
        let toolOutput: Record<string, unknown>;
        try {
          toolOutput = await executeHarnessTool(
            fc.name,
            (fc.arguments as Record<string, unknown>) ?? {},
            ctx
          );
        } catch (err) {
          toolOutput = { error: err instanceof Error ? err.message : String(err) };
        }
        functionResults.push({
          type: 'function_result',
          name: fc.name,
          call_id: fc.id,
          result: [{ type: 'text', text: JSON.stringify(toolOutput) }],
        });
      }

      interaction = await client.interactions.create({
        model,
        system_instruction: SYSTEM_INSTRUCTION,
        tools: GEMINI_TOOLS,
        previous_interaction_id: interaction.id,
        input: functionResults as never,
      });
    }

    return {
      reply:
        interaction.output_text ||
        'Applied your color grade adjustments and saved a new snapshot.',
      updatedGrade: ctx.grade,
      toolTraces: ctx.traces,
      telemetry: ctx.telemetry,
      snapshotName: ctx.snapshotName,
      interactionId: interaction.id,
      mode: 'gemini',
      modelUsed: model,
    };
  } catch (err) {
    // Graceful fallback to local deterministic colorist if API call errors (e.g. bad key / offline)
    const fallback = await runLocalColorist(req);
    const errMsg = err instanceof Error ? err.message : String(err);
    return {
      ...fallback,
      reply: `[Gemini fallback -> Local Engine due to: ${errMsg}]\n\n${fallback.reply}`,
    };
  }
}
