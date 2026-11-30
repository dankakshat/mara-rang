export type ColorSpaceInput = 'rec709' | 'slog3' | 'clog' | 'vlog' | 'logc';

export interface ColorWheelValue {
  r: number; // -1.0 to 1.0
  g: number; // -1.0 to 1.0
  b: number; // -1.0 to 1.0
  y: number; // -1.0 to 1.0 (master luminance)
}

export interface CurvePoint {
  x: number; // 0.0 to 1.0
  y: number; // 0.0 to 1.0
}

export interface GradeCurves {
  master: CurvePoint[];
  red: CurvePoint[];
  green: CurvePoint[];
  blue: CurvePoint[];
}

export interface SplitToneParams {
  shadowHue: number;    // 0 to 360
  shadowSat: number;    // 0 to 1
  highlightHue: number; // 0 to 360
  highlightSat: number; // 0 to 1
  balance: number;      // -1 to 1
}

export interface FilmFinishParams {
  halation: number; // 0 to 1
  grain: number;    // 0 to 1
  vignette: number; // 0 to 1
  bloom: number;    // 0 to 1
  fade: number;     // 0 to 1 (filmic black lift)
}

export interface ColorGradeParams {
  inputProfile: ColorSpaceInput;
  exposure: number;    // -4.0 to 4.0 EV
  contrast: number;    // 0.2 to 2.0 (1.0 neutral)
  pivot: number;       // 0.1 to 0.9 (0.435 neutral)
  highlights: number;  // -1.0 to 1.0
  shadows: number;     // -1.0 to 1.0
  whites: number;      // -1.0 to 1.0
  blacks: number;      // -1.0 to 1.0
  temperature: number; // -1.0 (cool) to 1.0 (warm)
  tint: number;        // -1.0 (green) to 1.0 (magenta)
  saturation: number;  // 0.0 to 2.0 (1.0 neutral)
  vibrance: number;    // -1.0 to 1.0
  lift: ColorWheelValue;
  gamma: ColorWheelValue;
  gain: ColorWheelValue;
  offset: ColorWheelValue;
  curves: GradeCurves;
  splitTone: SplitToneParams;
  lutId: string | null;
  lutName: string | null;
  lutStrength: number; // 0.0 to 1.0
  film: FilmFinishParams;
}

export interface Lut3D {
  id: string;
  name: string;
  category: 'cinema' | 'film' | 'editorial' | 'custom';
  description: string;
  size: number; // e.g., 17 or 33
  /** Flat RGB float array of length size * size * size * 3 in [0..1] (R fastest, then G, then B per .cube spec) */
  data: number[];
}

export interface LutSummary {
  id: string;
  name: string;
  category: 'cinema' | 'film' | 'editorial' | 'custom';
  description: string;
  size: number;
}

export interface FrameMarkup {
  id: string;
  kind: 'box' | 'pin';
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  w?: number;
  h?: number;
  label: string;
  color: string;
}

export interface LookSnapshot {
  id: string;
  name: string;
  timestamp: number;
  source: 'manual' | 'ai' | 'match' | 'auto' | 'preset';
  summary: string;
  grade: ColorGradeParams;
}

export interface VideoClipInfo {
  id: string;
  name: string;
  originalPath: string;
  playbackUrl: string;
  proxyGenerated: boolean;
  width: number;
  height: number;
  fps: number;
  duration: number;
  codec: string;
  colorSpace: string;
  hasAudio: boolean;
  thumbnailUrls: string[];
  grade: ColorGradeParams;
  snapshots: LookSnapshot[];
}

export interface ClipTelemetry {
  meanRgb: [number, number, number];
  meanLuma: number;
  stdLuma: number;
  p02Luma: number;
  p50Luma: number;
  p98Luma: number;
  shadowClippedPct: number;
  highlightClippedPct: number;
  shadowCast: { r: number; g: number; b: number };
  midtoneCast: { r: number; g: number; b: number };
  highlightCast: { r: number; g: number; b: number };
  dominantColors: string[];
  avgSaturation: number;
  skinZonePct: number;
  diagnosis: string[];
}

export interface AgentToolTrace {
  id: string;
  name: string;
  args: Record<string, unknown>;
  resultSummary: string;
  durationMs: number;
}

export interface AgentChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  timestamp: number;
  toolTraces?: AgentToolTrace[];
  snapshotId?: string;
  modelUsed?: string;
  markupsUsed?: FrameMarkup[];
}

export interface AgentRunRequest {
  clipId: string;
  prompt: string;
  currentGrade: ColorGradeParams;
  timecode: number;
  frameImageBase64?: string;
  referenceImageBase64?: string;
  referenceClipId?: string;
  markups?: FrameMarkup[];
  previousInteractionId?: string | null;
  apiKey?: string;
  model?: string;
}

export interface AgentRunResponse {
  reply: string;
  updatedGrade: ColorGradeParams;
  toolTraces: AgentToolTrace[];
  telemetry?: ClipTelemetry;
  snapshotName?: string;
  interactionId?: string | null;
  mode: 'gemini' | 'local-engine';
  modelUsed: string;
}

export interface ExportVideoRequest {
  clipId: string;
  grade: ColorGradeParams;
  format: 'mp4-h264' | 'mp4-h265' | 'mov-prores';
  quality: 'fast-preview' | 'high' | 'master';
  outputPath?: string;
  trimStart?: number;
  trimEnd?: number;
}
