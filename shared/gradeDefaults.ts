import type { ColorGradeParams, ColorWheelValue, CurvePoint } from './types.ts';

export function createNeutralWheel(): ColorWheelValue {
  return { r: 0, g: 0, b: 0, y: 0 };
}

export function createLinearCurve(): CurvePoint[] {
  return [
    { x: 0, y: 0 },
    { x: 0.25, y: 0.25 },
    { x: 0.5, y: 0.5 },
    { x: 0.75, y: 0.75 },
    { x: 1, y: 1 },
  ];
}

export function createDefaultGrade(): ColorGradeParams {
  return {
    inputProfile: 'rec709',
    exposure: 0,
    contrast: 1,
    pivot: 0.435,
    highlights: 0,
    shadows: 0,
    whites: 0,
    blacks: 0,
    temperature: 0,
    tint: 0,
    saturation: 1,
    vibrance: 0,
    lift: createNeutralWheel(),
    gamma: createNeutralWheel(),
    gain: createNeutralWheel(),
    offset: createNeutralWheel(),
    curves: {
      master: createLinearCurve(),
      red: createLinearCurve(),
      green: createLinearCurve(),
      blue: createLinearCurve(),
    },
    splitTone: {
      shadowHue: 210,
      shadowSat: 0,
      highlightHue: 38,
      highlightSat: 0,
      balance: 0,
    },
    lutId: null,
    lutName: null,
    lutStrength: 0.85,
    film: {
      halation: 0,
      grain: 0,
      vignette: 0,
      bloom: 0,
      fade: 0,
    },
  };
}

export function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

function clampWheel(w?: Partial<ColorWheelValue>, fallback?: ColorWheelValue): ColorWheelValue {
  const base = fallback ?? createNeutralWheel();
  return {
    r: clamp(w?.r ?? base.r, -1, 1),
    g: clamp(w?.g ?? base.g, -1, 1),
    b: clamp(w?.b ?? base.b, -1, 1),
    y: clamp(w?.y ?? base.y, -1, 1),
  };
}

function sanitizeCurve(pts?: CurvePoint[], fallback?: CurvePoint[]): CurvePoint[] {
  const src = Array.isArray(pts) && pts.length >= 2 ? pts : (fallback ?? createLinearCurve());
  const cleaned = src
    .map((p) => ({ x: clamp(p.x, 0, 1), y: clamp(p.y, 0, 1) }))
    .sort((a, b) => a.x - b.x);
  cleaned[0] = { x: 0, y: cleaned[0].y };
  cleaned[cleaned.length - 1] = { x: 1, y: cleaned[cleaned.length - 1].y };
  return cleaned;
}

export type GradePatch = Omit<
  Partial<ColorGradeParams>,
  'lift' | 'gamma' | 'gain' | 'offset' | 'splitTone' | 'film' | 'curves'
> & {
  lift?: Partial<ColorWheelValue>;
  gamma?: Partial<ColorWheelValue>;
  gain?: Partial<ColorWheelValue>;
  offset?: Partial<ColorWheelValue>;
  splitTone?: Partial<ColorGradeParams['splitTone']>;
  film?: Partial<ColorGradeParams['film']>;
  curves?: Partial<ColorGradeParams['curves']>;
};

export function mergeAndClampGrade(
  base: ColorGradeParams,
  patch: GradePatch
): ColorGradeParams {
  const profiles = new Set(['rec709', 'slog3', 'clog', 'vlog', 'logc']);
  const nextProfile = patch.inputProfile && profiles.has(patch.inputProfile)
    ? patch.inputProfile
    : base.inputProfile;

  return {
    inputProfile: nextProfile,
    exposure: clamp(patch.exposure ?? base.exposure, -4, 4),
    contrast: clamp(patch.contrast ?? base.contrast, 0.2, 2),
    pivot: clamp(patch.pivot ?? base.pivot, 0.1, 0.9),
    highlights: clamp(patch.highlights ?? base.highlights, -1, 1),
    shadows: clamp(patch.shadows ?? base.shadows, -1, 1),
    whites: clamp(patch.whites ?? base.whites, -1, 1),
    blacks: clamp(patch.blacks ?? base.blacks, -1, 1),
    temperature: clamp(patch.temperature ?? base.temperature, -1, 1),
    tint: clamp(patch.tint ?? base.tint, -1, 1),
    saturation: clamp(patch.saturation ?? base.saturation, 0, 2),
    vibrance: clamp(patch.vibrance ?? base.vibrance, -1, 1),
    lift: clampWheel(patch.lift, base.lift),
    gamma: clampWheel(patch.gamma, base.gamma),
    gain: clampWheel(patch.gain, base.gain),
    offset: clampWheel(patch.offset, base.offset),
    curves: {
      master: sanitizeCurve(patch.curves?.master, base.curves.master),
      red: sanitizeCurve(patch.curves?.red, base.curves.red),
      green: sanitizeCurve(patch.curves?.green, base.curves.green),
      blue: sanitizeCurve(patch.curves?.blue, base.curves.blue),
    },
    splitTone: {
      shadowHue: ((patch.splitTone?.shadowHue ?? base.splitTone.shadowHue) % 360 + 360) % 360,
      shadowSat: clamp(patch.splitTone?.shadowSat ?? base.splitTone.shadowSat, 0, 1),
      highlightHue: ((patch.splitTone?.highlightHue ?? base.splitTone.highlightHue) % 360 + 360) % 360,
      highlightSat: clamp(patch.splitTone?.highlightSat ?? base.splitTone.highlightSat, 0, 1),
      balance: clamp(patch.splitTone?.balance ?? base.splitTone.balance, -1, 1),
    },
    lutId: patch.lutId !== undefined ? patch.lutId : base.lutId,
    lutName: patch.lutName !== undefined ? patch.lutName : base.lutName,
    lutStrength: clamp(patch.lutStrength ?? base.lutStrength, 0, 1),
    film: {
      halation: clamp(patch.film?.halation ?? base.film.halation, 0, 1),
      grain: clamp(patch.film?.grain ?? base.film.grain, 0, 1),
      vignette: clamp(patch.film?.vignette ?? base.film.vignette, 0, 1),
      bloom: clamp(patch.film?.bloom ?? base.film.bloom, 0, 1),
      fade: clamp(patch.film?.fade ?? base.film.fade, 0, 1),
    },
  };
}
