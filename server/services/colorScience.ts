import type { ClipTelemetry, ColorGradeParams } from '../../shared/types.ts';
import { clamp, mergeAndClampGrade } from '../../shared/gradeDefaults.ts';

/**
 * Converts sRGB [0..1] to linear RGB [0..1] then to CIELAB (L*, a*, b*).
 */
function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function rgbToLab(r8: number, g8: number, b8: number): [number, number, number] {
  const r = srgbToLinear(r8 / 255);
  const g = srgbToLinear(g8 / 255);
  const b = srgbToLinear(b8 / 255);

  // sRGB D65 to XYZ
  let x = (r * 0.4124564 + g * 0.3575761 + b * 0.1804375) / 0.95047;
  let y = (r * 0.2126729 + g * 0.7151522 + b * 0.072175) / 1.0;
  let z = (r * 0.0193339 + g * 0.119192 + b * 0.9503041) / 1.08883;

  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  x = f(x);
  y = f(y);
  z = f(z);

  const L = 116 * y - 16;
  const a = 500 * (x - y);
  const bb = 200 * (y - z);
  return [L, a, bb];
}

function luma709(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function toHex(r: number, g: number, b: number): string {
  const h = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

/**
 * Analyzes an RGB24 buffer to produce detailed colorist telemetry and diagnosis.
 */
export function analyzeRgbBuffer(buffer: Buffer, width: number, height: number): ClipTelemetry {
  const pixelCount = Math.max(1, Math.min(width * height, Math.floor(buffer.length / 3)));
  const lumaHist = new Uint32Array(256);

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let sumL = 0;
  let sumL2 = 0;
  let sumSat = 0;
  let shadowClip = 0;
  let highClip = 0;
  let skinCount = 0;

  let shR = 0, shG = 0, shB = 0, shN = 0;
  let mdR = 0, mdG = 0, mdB = 0, mdN = 0;
  let hiR = 0, hiG = 0, hiB = 0, hiN = 0;

  // Coarse 4x4x4 color quantization for dominant palette
  const bins = new Uint32Array(64);
  const binR = new Float64Array(64);
  const binG = new Float64Array(64);
  const binB = new Float64Array(64);

  for (let i = 0; i < pixelCount; i++) {
    const idx = i * 3;
    const r = buffer[idx] / 255;
    const g = buffer[idx + 1] / 255;
    const b = buffer[idx + 2] / 255;
    const y = luma709(r, g, b);

    sumR += r;
    sumG += g;
    sumB += b;
    sumL += y;
    sumL2 += y * y;

    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const sat = maxC > 1e-4 ? (maxC - minC) / maxC : 0;
    sumSat += sat;

    if (y < 0.025) shadowClip++;
    if (y > 0.975) highClip++;

    // Heuristic skin-tone zone check (YCbCr-like bounds)
    if (r > 0.28 && g > 0.16 && b > 0.08 && r > g && g > b * 0.85 && r - g > 0.04 && r - b < 0.45 && y > 0.18 && y < 0.88) {
      skinCount++;
    }

    const qBin = clamp(Math.round(y * 255), 0, 255);
    lumaHist[qBin]++;

    if (y < 0.3) {
      shR += r - y;
      shG += g - y;
      shB += b - y;
      shN++;
    } else if (y < 0.72) {
      mdR += r - y;
      mdG += g - y;
      mdB += b - y;
      mdN++;
    } else {
      hiR += r - y;
      hiG += g - y;
      hiB += b - y;
      hiN++;
    }

    const br = Math.min(3, Math.floor(r * 4));
    const bg = Math.min(3, Math.floor(g * 4));
    const bb = Math.min(3, Math.floor(b * 4));
    const bIdx = (br << 4) | (bg << 2) | bb;
    bins[bIdx]++;
    binR[bIdx] += buffer[idx];
    binG[bIdx] += buffer[idx + 1];
    binB[bIdx] += buffer[idx + 2];
  }

  const percentile = (p: number) => {
    const target = p * pixelCount;
    let acc = 0;
    for (let i = 0; i < 256; i++) {
      acc += lumaHist[i];
      if (acc >= target) return i / 255;
    }
    return 1;
  };

  const meanLuma = sumL / pixelCount;
  const variance = Math.max(0, sumL2 / pixelCount - meanLuma * meanLuma);
  const stdLuma = Math.sqrt(variance);
  const p02Luma = percentile(0.02);
  const p50Luma = percentile(0.5);
  const p98Luma = percentile(0.98);
  const shadowClippedPct = (shadowClip / pixelCount) * 100;
  const highlightClippedPct = (highClip / pixelCount) * 100;

  const normCast = (r: number, g: number, b: number, n: number) =>
    n > 0
      ? {
          r: Number((r / n).toFixed(4)),
          g: Number((g / n).toFixed(4)),
          b: Number((b / n).toFixed(4)),
        }
      : { r: 0, g: 0, b: 0 };

  const shadowCast = normCast(shR, shG, shB, shN);
  const midtoneCast = normCast(mdR, mdG, mdB, mdN);
  const highlightCast = normCast(hiR, hiG, hiB, hiN);

  const dominantColors = Array.from(bins)
    .map((count, idx) => ({ count, idx }))
    .filter((x) => x.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 5)
    .map(({ count, idx }) => toHex(binR[idx] / count, binG[idx] / count, binB[idx] / count));

  const avgSaturation = sumSat / pixelCount;
  const skinZonePct = (skinCount / pixelCount) * 100;

  const diagnosis: string[] = [];
  if (meanLuma < 0.28) diagnosis.push('Underexposed frame (low average luminance)');
  else if (meanLuma > 0.72) diagnosis.push('Bright/overexposed frame (high average luminance)');
  if (p98Luma - p02Luma < 0.48 && stdLuma < 0.16) diagnosis.push('Flat/Log-like contrast (compressed dynamic range)');
  if (shadowClippedPct > 6) diagnosis.push(`Crushed blacks (${shadowClippedPct.toFixed(1)}% clipped shadows)`);
  if (highlightClippedPct > 5) diagnosis.push(`Blown highlights (${highlightClippedPct.toFixed(1)}% clipped peaks)`);

  if (midtoneCast.g > 0.035 && midtoneCast.g > midtoneCast.r && midtoneCast.g > midtoneCast.b) {
    diagnosis.push('Green cast detected in midtones');
  } else if (midtoneCast.b - midtoneCast.r > 0.06) {
    diagnosis.push('Cool blue color cast in midtones');
  } else if (midtoneCast.r - midtoneCast.b > 0.08) {
    diagnosis.push('Warm amber/red shift in midtones');
  }

  if (avgSaturation < 0.18) diagnosis.push('Low chroma / desaturated footage');
  else if (avgSaturation > 0.65) diagnosis.push('High chroma saturation — watch clipping');

  if (skinZonePct > 4) diagnosis.push(`Skin-tone region present (~${skinZonePct.toFixed(0)}% of frame)`);
  if (diagnosis.length === 0) diagnosis.push('Well-balanced exposure and neutral baseline');

  return {
    meanRgb: [
      Number((sumR / pixelCount).toFixed(3)),
      Number((sumG / pixelCount).toFixed(3)),
      Number((sumB / pixelCount).toFixed(3)),
    ],
    meanLuma: Number(meanLuma.toFixed(3)),
    stdLuma: Number(stdLuma.toFixed(3)),
    p02Luma: Number(p02Luma.toFixed(3)),
    p50Luma: Number(p50Luma.toFixed(3)),
    p98Luma: Number(p98Luma.toFixed(3)),
    shadowClippedPct: Number(shadowClippedPct.toFixed(2)),
    highlightClippedPct: Number(highlightClippedPct.toFixed(2)),
    shadowCast,
    midtoneCast,
    highlightCast,
    dominantColors,
    avgSaturation: Number(avgSaturation.toFixed(3)),
    skinZonePct: Number(skinZonePct.toFixed(1)),
    diagnosis,
  };
}

/**
 * Computes an automated exposure, contrast, and neutral white balance correction
 * from live frame telemetry.
 */
export function computeAutoBalanceGrade(
  telemetry: ClipTelemetry,
  currentGrade: ColorGradeParams
): { grade: ColorGradeParams; explanation: string } {
  const targetMid = 0.45;
  const exposureDelta = clamp((targetMid - telemetry.p50Luma) * 2.1, -1.6, 1.6);

  const drSpan = Math.max(0.12, telemetry.p98Luma - telemetry.p02Luma);
  const contrastTarget = drSpan < 0.55 ? clamp(1 + (0.72 - drSpan) * 0.75, 1.02, 1.38) : 1.05;

  const shadows = telemetry.shadowClippedPct > 4 ? clamp(telemetry.shadowClippedPct * 0.025, 0.08, 0.38) : 0.04;
  const highlights = telemetry.highlightClippedPct > 3 ? -clamp(telemetry.highlightClippedPct * 0.03, 0.08, 0.4) : -0.06;

  // Gray-world neutralizer damped carefully so intentional lighting stays natural
  const [mr, mg, mb] = telemetry.meanRgb;
  const avg = (mr + mg + mb) / 3 || 0.5;
  const tempCorrection = clamp((mb - mr) * 1.4, -0.45, 0.45);
  const tintCorrection = clamp((mg - (mr + mb) * 0.5) * 1.6, -0.4, 0.4);

  // Subtle saturation lift if footage looks flat/log
  const satBoost = telemetry.avgSaturation < 0.25 ? clamp(1 + (0.28 - telemetry.avgSaturation) * 1.1, 1.0, 1.24) : currentGrade.saturation;

  const updated = mergeAndClampGrade(currentGrade, {
    exposure: Number((currentGrade.exposure + exposureDelta).toFixed(2)),
    contrast: Number(contrastTarget.toFixed(2)),
    shadows: Number(shadows.toFixed(2)),
    highlights: Number(highlights.toFixed(2)),
    temperature: Number(clamp(currentGrade.temperature + tempCorrection, -0.7, 0.7).toFixed(2)),
    tint: Number(clamp(currentGrade.tint + tintCorrection, -0.7, 0.7).toFixed(2)),
    saturation: Number(satBoost.toFixed(2)),
    vibrance: telemetry.avgSaturation < 0.28 ? 0.16 : currentGrade.vibrance,
  });

  const notes: string[] = [];
  if (Math.abs(exposureDelta) > 0.08) notes.push(`exposure ${exposureDelta > 0 ? '+' : ''}${exposureDelta.toFixed(2)} EV`);
  if (contrastTarget > 1.08) notes.push(`contrast ${contrastTarget.toFixed(2)}x`);
  if (Math.abs(tempCorrection) > 0.04) notes.push(`temp ${tempCorrection > 0 ? '+' : ''}${tempCorrection.toFixed(2)}`);
  if (Math.abs(tintCorrection) > 0.04) notes.push(`tint ${tintCorrection > 0 ? '+' : ''}${tintCorrection.toFixed(2)}`);

  return {
    grade: updated,
    explanation: notes.length > 0
      ? `Auto-balanced ${notes.join(', ')} based on p02/p50/p98 luma & gray-world telemetry.`
      : 'Frame is already well-balanced; applied gentle highlight rolloff.',
  };
}

interface LabStats {
  meanL: number;
  stdL: number;
  meanA: number;
  stdA: number;
  meanB: number;
  stdB: number;
  shA: number;
  shB: number;
  hiA: number;
  hiB: number;
}

function computeLabStats(buf: Buffer, width: number, height: number): LabStats {
  const n = Math.max(1, Math.min(width * height, Math.floor(buf.length / 3)));
  let sL = 0, sA = 0, sB = 0;
  let sL2 = 0, sA2 = 0, sB2 = 0;
  let shA = 0, shB = 0, shN = 0;
  let hiA = 0, hiB = 0, hiN = 0;

  for (let i = 0; i < n; i++) {
    const idx = i * 3;
    const [L, a, b] = rgbToLab(buf[idx], buf[idx + 1], buf[idx + 2]);
    sL += L;
    sA += a;
    sB += b;
    sL2 += L * L;
    sA2 += a * a;
    sB2 += b * b;
    if (L < 35) {
      shA += a;
      shB += b;
      shN++;
    } else if (L > 65) {
      hiA += a;
      hiB += b;
      hiN++;
    }
  }

  const meanL = sL / n;
  const meanA = sA / n;
  const meanB = sB / n;
  return {
    meanL,
    stdL: Math.sqrt(Math.max(1e-4, sL2 / n - meanL * meanL)),
    meanA,
    stdA: Math.sqrt(Math.max(1e-4, sA2 / n - meanA * meanA)),
    meanB,
    stdB: Math.sqrt(Math.max(1e-4, sB2 / n - meanB * meanB)),
    shA: shN > 0 ? shA / shN : meanA,
    shB: shN > 0 ? shB / shN : meanB,
    hiA: hiN > 0 ? hiA / hiN : meanA,
    hiB: hiN > 0 ? hiB / hiN : meanB,
  };
}

/**
 * Computes an editable parametric color-match grade by aligning CIELAB
 * luminance, contrast, temperature/tint, saturation, and shadow/highlight split-tone
 * distributions between the source frame and a reference still/frame.
 */
export function computeReferenceMatchGrade(
  srcBuf: Buffer,
  srcW: number,
  srcH: number,
  refBuf: Buffer,
  refW: number,
  refH: number,
  currentGrade: ColorGradeParams
): { grade: ColorGradeParams; summary: string } {
  const src = computeLabStats(srcBuf, srcW, srcH);
  const ref = computeLabStats(refBuf, refW, refH);

  // Luminance & dynamic range alignment
  const exposureDelta = clamp(((ref.meanL - src.meanL) / 100) * 2.4, -1.8, 1.8);
  const contrastRatio = clamp(ref.stdL / Math.max(src.stdL, 6), 0.7, 1.48);

  // Temperature (LAB b*: yellow+ vs blue-) and Tint (LAB a*: magenta/red+ vs green-)
  const deltaB = ref.meanB - src.meanB;
  const deltaA = ref.meanA - src.meanA;
  const tempShift = clamp(deltaB / 42, -0.65, 0.65);
  const tintShift = clamp(deltaA / 42, -0.55, 0.55);

  // Chroma spread alignment -> Saturation
  const srcChromaSpread = Math.hypot(src.stdA, src.stdB);
  const refChromaSpread = Math.hypot(ref.stdA, ref.stdB);
  const satTarget = clamp(refChromaSpread / Math.max(srcChromaSpread, 6), 0.55, 1.45);

  // Shadow & highlight chromatic split wheels (Lift & Gain subtle push)
  const shDiffA = clamp((ref.shA - src.shA) / 55, -0.35, 0.35);
  const shDiffB = clamp((ref.shB - src.shB) / 55, -0.35, 0.35);
  const hiDiffA = clamp((ref.hiA - src.hiA) / 55, -0.35, 0.35);
  const hiDiffB = clamp((ref.hiB - src.hiB) / 55, -0.35, 0.35);

  // Map LAB a/b deltas into subtle RGB Lift & Gain wheel offsets
  const liftR = clamp(shDiffA * 0.55 + shDiffB * 0.3, -0.35, 0.35);
  const liftG = clamp(-shDiffA * 0.35 + shDiffB * 0.1, -0.35, 0.35);
  const liftB = clamp(-shDiffB * 0.65, -0.35, 0.35);

  const gainR = clamp(hiDiffA * 0.55 + hiDiffB * 0.35, -0.35, 0.35);
  const gainG = clamp(-hiDiffA * 0.35 + hiDiffB * 0.1, -0.35, 0.35);
  const gainB = clamp(-hiDiffB * 0.65, -0.35, 0.35);

  const matched = mergeAndClampGrade(currentGrade, {
    exposure: Number(exposureDelta.toFixed(2)),
    contrast: Number(contrastRatio.toFixed(2)),
    temperature: Number(tempShift.toFixed(2)),
    tint: Number(tintShift.toFixed(2)),
    saturation: Number(satTarget.toFixed(2)),
    lift: { r: Number(liftR.toFixed(3)), g: Number(liftG.toFixed(3)), b: Number(liftB.toFixed(3)), y: 0 },
    gain: { r: Number(gainR.toFixed(3)), g: Number(gainG.toFixed(3)), b: Number(gainB.toFixed(3)), y: 0 },
    gamma: { r: 0, g: 0, b: 0, y: 0 },
  });

  const summary = `Matched CIELAB profile (ΔL*=${(ref.meanL - src.meanL).toFixed(1)}, Δa*=${deltaA.toFixed(1)}, Δb*=${deltaB.toFixed(1)}, contrast ${contrastRatio.toFixed(2)}x, sat ${satTarget.toFixed(2)}x).`;
  return { grade: matched, summary };
}
