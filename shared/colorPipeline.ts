import type { ColorGradeParams, ColorSpaceInput, CurvePoint, Lut3D } from './types.ts';
import { clamp } from './gradeDefaults.ts';

/**
 * Monotone cubic Hermite spline (Fritsch-Carlson) evaluator for grading curves.
 * Guarantees smooth interpolation without unnatural overshoot.
 */
export function evaluateMonotoneCurve(points: CurvePoint[], sampleCount = 256): Float32Array {
  const pts = [...points]
    .map((p) => ({ x: clamp(p.x, 0, 1), y: clamp(p.y, 0, 1) }))
    .sort((a, b) => a.x - b.x);

  const out = new Float32Array(sampleCount);
  if (pts.length === 0) {
    for (let i = 0; i < sampleCount; i++) out[i] = i / (sampleCount - 1);
    return out;
  }
  if (pts.length === 1) {
    out.fill(pts[0].y);
    return out;
  }

  // Deduplicate identical x values
  const dedup: CurvePoint[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].x - dedup[dedup.length - 1].x > 1e-5) {
      dedup.push(pts[i]);
    } else {
      dedup[dedup.length - 1] = pts[i];
    }
  }
  if (dedup.length < 2) {
    out.fill(dedup[0].y);
    return out;
  }

  const n = dedup.length;
  const dxs: number[] = [];
  const dys: number[] = [];
  const ms: number[] = [];

  for (let i = 0; i < n - 1; i++) {
    const dx = dedup[i + 1].x - dedup[i].x;
    const dy = dedup[i + 1].y - dedup[i].y;
    dxs.push(dx);
    dys.push(dy);
    ms.push(dy / Math.max(dx, 1e-6));
  }

  const c1s: number[] = [ms[0]];
  for (let i = 0; i < dxs.length - 1; i++) {
    const m = ms[i];
    const mNext = ms[i + 1];
    if (m * mNext <= 0) {
      c1s.push(0);
    } else {
      const dx = dxs[i];
      const dxNext = dxs[i + 1];
      const common = dx + dxNext;
      c1s.push((3 * common) / ((common + dxNext) / m + (common + dx) / mNext));
    }
  }
  c1s.push(ms[ms.length - 1]);

  const c2s: number[] = [];
  const c3s: number[] = [];
  for (let i = 0; i < c1s.length - 1; i++) {
    const c1 = c1s[i];
    const m = ms[i];
    const invDx = 1 / Math.max(dxs[i], 1e-6);
    const common = c1 + c1s[i + 1] - m - m;
    c2s.push((m - c1 - common) * invDx);
    c3s.push(common * invDx * invDx);
  }

  for (let s = 0; s < sampleCount; s++) {
    const x = s / (sampleCount - 1);
    if (x <= dedup[0].x) {
      out[s] = dedup[0].y;
      continue;
    }
    if (x >= dedup[n - 1].x) {
      out[s] = dedup[n - 1].y;
      continue;
    }
    let idx = 0;
    for (let i = 0; i < n - 1; i++) {
      if (x >= dedup[i].x && x <= dedup[i + 1].x) {
        idx = i;
        break;
      }
    }
    const diff = x - dedup[idx].x;
    const val = dedup[idx].y + c1s[idx] * diff + c2s[idx] * diff * diff + c3s[idx] * diff * diff * diff;
    out[s] = clamp(val, 0, 1);
  }
  return out;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function luma709(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function hslToRgb(hDeg: number, s: number, l: number): [number, number, number] {
  const h = (((hDeg % 360) + 360) % 360) / 360;
  if (s === 0) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue2rgb = (t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return [hue2rgb(h + 1 / 3), hue2rgb(h), hue2rgb(h - 1 / 3)];
}

/**
 * Input Color Space Transform (Log to Display Rec.709 filmic rolloff).
 * Kept identical to WebGL2 fragment shader applyInputProfile().
 */
export function applyInputProfile(r: number, g: number, b: number, profile: ColorSpaceInput): [number, number, number] {
  if (profile === 'rec709') return [r, g, b];
  // Filmic log-to-Rec709 expansion profiles
  const expand = (v: number, blackPt: number, slope: number, shoulder: number, satGain: number) => {
    const x = Math.max(0, (v - blackPt) * slope);
    // Soft Reinhard-like highlight rolloff
    const mapped = (x * (1 + x * shoulder)) / (1 + x);
    return clamp(Math.pow(mapped, 0.96), 0, 1);
  };

  let blackPt = 0.09;
  let slope = 1.48;
  let shoulder = 0.35;
  let satBoost = 1.32;

  if (profile === 'slog3') {
    blackPt = 0.095;
    slope = 1.56;
    shoulder = 0.28;
    satBoost = 1.38;
  } else if (profile === 'clog') {
    blackPt = 0.075;
    slope = 1.42;
    shoulder = 0.32;
    satBoost = 1.28;
  } else if (profile === 'vlog') {
    blackPt = 0.11;
    slope = 1.58;
    shoulder = 0.3;
    satBoost = 1.35;
  } else if (profile === 'logc') {
    blackPt = 0.085;
    slope = 1.46;
    shoulder = 0.34;
    satBoost = 1.3;
  }

  let nr = expand(r, blackPt, slope, shoulder, satBoost);
  let ng = expand(g, blackPt, slope, shoulder, satBoost);
  let nb = expand(b, blackPt, slope, shoulder, satBoost);
  const lum = luma709(nr, ng, nb);
  nr = clamp(lum + (nr - lum) * satBoost, 0, 1);
  ng = clamp(lum + (ng - lum) * satBoost, 0, 1);
  nb = clamp(lum + (nb - lum) * satBoost, 0, 1);
  return [nr, ng, nb];
}

/**
 * Trilinear sample from a 3D LUT in R-fastest order.
 */
export function sampleLut3D(lut: Lut3D, rIn: number, gIn: number, bIn: number): [number, number, number] {
  const N = lut.size;
  const maxIdx = N - 1;
  const r = clamp(rIn, 0, 1) * maxIdx;
  const g = clamp(gIn, 0, 1) * maxIdx;
  const b = clamp(bIn, 0, 1) * maxIdx;

  const r0 = Math.floor(r);
  const g0 = Math.floor(g);
  const b0 = Math.floor(b);
  const r1 = Math.min(r0 + 1, maxIdx);
  const g1 = Math.min(g0 + 1, maxIdx);
  const b1 = Math.min(b0 + 1, maxIdx);

  const fr = r - r0;
  const fg = g - g0;
  const fb = b - b0;

  const at = (ri: number, gi: number, bi: number, c: number) =>
    lut.data[((bi * N + gi) * N + ri) * 3 + c];

  const out: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const c000 = at(r0, g0, b0, c);
    const c100 = at(r1, g0, b0, c);
    const c010 = at(r0, g1, b0, c);
    const c110 = at(r1, g1, b0, c);
    const c001 = at(r0, g0, b1, c);
    const c101 = at(r1, g0, b1, c);
    const c011 = at(r0, g1, b1, c);
    const c111 = at(r1, g1, b1, c);

    const c00 = c000 + (c100 - c000) * fr;
    const c10 = c010 + (c110 - c010) * fr;
    const c01 = c001 + (c101 - c001) * fr;
    const c11 = c011 + (c111 - c011) * fr;

    const c0 = c00 + (c10 - c00) * fg;
    const c1 = c01 + (c11 - c01) * fg;
    out[c] = c0 + (c1 - c0) * fb;
  }
  return out;
}

export interface CompiledGradeTables {
  curveMaster: Float32Array;
  curveRed: Float32Array;
  curveGreen: Float32Array;
  curveBlue: Float32Array;
}

export function compileGradeCurves(grade: ColorGradeParams): CompiledGradeTables {
  return {
    curveMaster: evaluateMonotoneCurve(grade.curves.master, 256),
    curveRed: evaluateMonotoneCurve(grade.curves.red, 256),
    curveGreen: evaluateMonotoneCurve(grade.curves.green, 256),
    curveBlue: evaluateMonotoneCurve(grade.curves.blue, 256),
  };
}

function sample1D(lut: Float32Array, x: number): number {
  const clamped = clamp(x, 0, 1) * (lut.length - 1);
  const i0 = Math.floor(clamped);
  const i1 = Math.min(i0 + 1, lut.length - 1);
  const f = clamped - i0;
  return lut[i0] + (lut[i1] - lut[i0]) * f;
}

/**
 * Evaluates the full Mara Rang non-destructive color pipeline on a single RGB triplet [0..1].
 * Matches the WebGL2 fragment shader stage-by-stage for pixel-accurate FFmpeg & .cube export.
 */
export function evaluateColorGradeRgb(
  rIn: number,
  gIn: number,
  bIn: number,
  grade: ColorGradeParams,
  tables: CompiledGradeTables,
  lut: Lut3D | null
): [number, number, number] {
  // 1. Input Profile CST
  let [r, g, b] = applyInputProfile(rIn, gIn, bIn, grade.inputProfile);

  // 2. Exposure (photographic stops in perceptual space)
  if (grade.exposure !== 0) {
    const evGain = Math.pow(2, grade.exposure * 0.65);
    r *= evGain;
    g *= evGain;
    b *= evGain;
  }

  // 3. White Balance (Temperature & Tint)
  if (grade.temperature !== 0 || grade.tint !== 0) {
    const temp = grade.temperature * 0.22;
    const tint = grade.tint * 0.18;
    r *= 1 + temp + tint * 0.45;
    g *= 1 - tint * 0.75;
    b *= 1 - temp + tint * 0.45;
  }

  // 4. Tonal Zones: Blacks, Shadows, Highlights, Whites
  let lum = luma709(r, g, b);
  const shadowMask = 1 - smoothstep(0.0, 0.55, lum);
  const blackMask = 1 - smoothstep(0.0, 0.24, lum);
  const highMask = smoothstep(0.45, 1.0, lum);
  const whiteMask = smoothstep(0.72, 1.0, lum);

  const toneDelta =
    grade.shadows * 0.24 * shadowMask +
    grade.blacks * 0.16 * blackMask +
    grade.highlights * 0.24 * highMask +
    grade.whites * 0.18 * whiteMask;

  r += toneDelta;
  g += toneDelta;
  b += toneDelta;

  // 5. Contrast around Pivot
  if (grade.contrast !== 1) {
    const piv = grade.pivot;
    r = (r - piv) * grade.contrast + piv;
    g = (g - piv) * grade.contrast + piv;
    b = (b - piv) * grade.contrast + piv;
  }

  r = clamp(r, 0, 1);
  g = clamp(g, 0, 1);
  b = clamp(b, 0, 1);

  // 6. 3-Way Color Wheels (Offset -> Lift -> Gamma -> Gain)
  r += grade.offset.r * 0.2 + grade.offset.y * 0.25;
  g += grade.offset.g * 0.2 + grade.offset.y * 0.25;
  b += grade.offset.b * 0.2 + grade.offset.y * 0.25;

  const liftR = grade.lift.r * 0.25 + grade.lift.y * 0.22;
  const liftG = grade.lift.g * 0.25 + grade.lift.y * 0.22;
  const liftB = grade.lift.b * 0.25 + grade.lift.y * 0.22;
  r = r + liftR * (1 - r);
  g = g + liftG * (1 - g);
  b = b + liftB * (1 - b);

  const gainR = 1 + grade.gain.r * 0.45 + grade.gain.y * 0.45;
  const gainG = 1 + grade.gain.g * 0.45 + grade.gain.y * 0.45;
  const gainB = 1 + grade.gain.b * 0.45 + grade.gain.y * 0.45;
  r *= gainR;
  g *= gainG;
  b *= gainB;

  r = clamp(r, 0, 1);
  g = clamp(g, 0, 1);
  b = clamp(b, 0, 1);

  const gammaExpR = Math.pow(2, -(grade.gamma.r * 0.65 + grade.gamma.y * 0.65));
  const gammaExpG = Math.pow(2, -(grade.gamma.g * 0.65 + grade.gamma.y * 0.65));
  const gammaExpB = Math.pow(2, -(grade.gamma.b * 0.65 + grade.gamma.y * 0.65));
  r = Math.pow(r, gammaExpR);
  g = Math.pow(g, gammaExpG);
  b = Math.pow(b, gammaExpB);

  // 7. Curves (Master then R, G, B)
  r = sample1D(tables.curveMaster, r);
  g = sample1D(tables.curveMaster, g);
  b = sample1D(tables.curveMaster, b);
  r = sample1D(tables.curveRed, r);
  g = sample1D(tables.curveGreen, g);
  b = sample1D(tables.curveBlue, b);

  // 8. Vibrance & Saturation
  lum = luma709(r, g, b);
  if (grade.vibrance !== 0) {
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    const sat = mx - mn;
    const vibAmt = grade.vibrance * (1 - clamp(sat * 1.4, 0, 1)) * 0.7;
    const f = 1 + vibAmt;
    r = lum + (r - lum) * f;
    g = lum + (g - lum) * f;
    b = lum + (b - lum) * f;
  }
  if (grade.saturation !== 1) {
    lum = luma709(r, g, b);
    r = lum + (r - lum) * grade.saturation;
    g = lum + (g - lum) * grade.saturation;
    b = lum + (b - lum) * grade.saturation;
  }

  r = clamp(r, 0, 1);
  g = clamp(g, 0, 1);
  b = clamp(b, 0, 1);

  // 9. Split Toning
  if (grade.splitTone.shadowSat > 0 || grade.splitTone.highlightSat > 0) {
    lum = luma709(r, g, b);
    const bal = 0.5 - grade.splitTone.balance * 0.35;
    const hiW = smoothstep(bal - 0.25, bal + 0.3, lum);
    const shW = 1 - hiW;
    const [sr, sg, sb] = hslToRgb(grade.splitTone.shadowHue, 1, 0.5);
    const [hr, hg, hb] = hslToRgb(grade.splitTone.highlightHue, 1, 0.5);

    const shAmt = grade.splitTone.shadowSat * 0.26 * shW;
    const hiAmt = grade.splitTone.highlightSat * 0.26 * hiW;
    r = r * (1 - shAmt - hiAmt) + sr * shAmt + hr * hiAmt;
    g = g * (1 - shAmt - hiAmt) + sg * shAmt + hg * hiAmt;
    b = b * (1 - shAmt - hiAmt) + sb * shAmt + hb * hiAmt;
  }

  // 10. Creative 3D LUT
  if (lut && grade.lutStrength > 0) {
    const [lr, lg, lb] = sampleLut3D(lut, r, g, b);
    const str = clamp(grade.lutStrength, 0, 1);
    r = r + (lr - r) * str;
    g = g + (lg - g) * str;
    b = b + (lb - b) * str;
  }

  // 11. Filmic Black Fade
  if (grade.film.fade > 0) {
    const liftFloor = grade.film.fade * 0.1;
    r = liftFloor + r * (1 - liftFloor * 0.65);
    g = liftFloor + g * (1 - liftFloor * 0.65);
    b = liftFloor + b * (1 - liftFloor * 0.65);
  }

  return [clamp(r, 0, 1), clamp(g, 0, 1), clamp(b, 0, 1)];
}

/**
 * Generates an Adobe / DaVinci Resolve standard .cube 3D LUT string
 * encoding the complete Mara Rang non-destructive grade.
 */
export function generateCubeLutText(
  grade: ColorGradeParams,
  creativeLut: Lut3D | null,
  size = 33,
  title = 'Mara Rang Grade'
): string {
  const tables = compileGradeCurves(grade);
  const lines: string[] = [
    `TITLE "${title.replace(/"/g, "'")}"`,
    '# Generated by Mara Rang AI Color Grading Studio',
    `LUT_3D_SIZE ${size}`,
    'DOMAIN_MIN 0.0 0.0 0.0',
    'DOMAIN_MAX 1.0 1.0 1.0',
    '',
  ];

  const denom = size - 1;
  // .cube standard order: R varies fastest, then G, then B
  for (let bi = 0; bi < size; bi++) {
    const b = bi / denom;
    for (let gi = 0; gi < size; gi++) {
      const g = gi / denom;
      for (let ri = 0; ri < size; ri++) {
        const r = ri / denom;
        const [or, og, ob] = evaluateColorGradeRgb(r, g, b, grade, tables, creativeLut);
        lines.push(`${or.toFixed(6)} ${og.toFixed(6)} ${ob.toFixed(6)}`);
      }
    }
  }
  return lines.join('\n');
}

/**
 * Parses a standard .cube 3D LUT file into a Lut3D object.
 */
export function parseCubeLutText(
  text: string,
  id: string,
  fallbackName = 'Custom LUT'
): Lut3D {
  const lines = text.split(/\r?\n/);
  let title = fallbackName;
  let size = 0;
  let domainMin: [number, number, number] = [0, 0, 0];
  let domainMax: [number, number, number] = [1, 1, 1];
  const data: number[] = [];

  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.toUpperCase().startsWith('TITLE')) {
      const m = line.match(/TITLE\s+"?([^"]+)"?/i);
      if (m) title = m[1].trim();
      continue;
    }
    if (line.toUpperCase().startsWith('LUT_3D_SIZE')) {
      const parts = line.split(/\s+/);
      size = parseInt(parts[1] ?? '0', 10);
      continue;
    }
    if (line.toUpperCase().startsWith('DOMAIN_MIN')) {
      const parts = line.split(/\s+/).slice(1).map(Number);
      if (parts.length >= 3 && parts.every(Number.isFinite)) {
        domainMin = [parts[0], parts[1], parts[2]];
      }
      continue;
    }
    if (line.toUpperCase().startsWith('DOMAIN_MAX')) {
      const parts = line.split(/\s+/).slice(1).map(Number);
      if (parts.length >= 3 && parts.every(Number.isFinite)) {
        domainMax = [parts[0], parts[1], parts[2]];
      }
      continue;
    }
    if (/^[A-Z_]/i.test(line)) continue;

    const nums = line.split(/\s+/).map(Number);
    if (nums.length >= 3 && nums.slice(0, 3).every(Number.isFinite)) {
      const nr = (nums[0] - domainMin[0]) / Math.max(domainMax[0] - domainMin[0], 1e-6);
      const ng = (nums[1] - domainMin[1]) / Math.max(domainMax[1] - domainMin[1], 1e-6);
      const nb = (nums[2] - domainMin[2]) / Math.max(domainMax[2] - domainMin[2], 1e-6);
      data.push(clamp(nr, 0, 1), clamp(ng, 0, 1), clamp(nb, 0, 1));
    }
  }

  if (size <= 1) {
    const inferred = Math.round(Math.cbrt(data.length / 3));
    size = inferred >= 2 ? inferred : 17;
  }
  const expected = size * size * size * 3;
  if (data.length !== expected) {
    throw new Error(`Invalid .cube LUT: expected ${expected} values for size ${size}, got ${data.length}`);
  }

  return {
    id,
    name: title,
    category: 'custom',
    description: `Imported ${size}x${size}x${size} .cube LUT`,
    size,
    data,
  };
}
