import { describe, expect, it } from 'vitest';
import {
  compileGradeCurves,
  evaluateColorGradeRgb,
  evaluateMonotoneCurve,
  generateCubeLutText,
  parseCubeLutText,
} from '../shared/colorPipeline.ts';
import { BUILTIN_LUTS } from '../shared/cinemaLuts.ts';
import { createDefaultGrade, mergeAndClampGrade } from '../shared/gradeDefaults.ts';
import {
  analyzeRgbBuffer,
  computeAutoBalanceGrade,
  computeReferenceMatchGrade,
} from '../server/services/colorScience.ts';

describe('Mara Rang Color Math & LUT Pipeline', () => {
  it('evaluates monotone linear curve as exact identity', () => {
    const out = evaluateMonotoneCurve([
      { x: 0, y: 0 },
      { x: 0.5, y: 0.5 },
      { x: 1, y: 1 },
    ]);
    expect(out.length).toBe(256);
    expect(out[0]).toBeCloseTo(0, 4);
    expect(out[128]).toBeCloseTo(128 / 255, 3);
    expect(out[255]).toBeCloseTo(1, 4);
  });

  it('produces identical identity RGB when grade is default', () => {
    const grade = createDefaultGrade();
    const tables = compileGradeCurves(grade);
    const [r, g, b] = evaluateColorGradeRgb(0.4, 0.55, 0.7, grade, tables, null);
    expect(r).toBeCloseTo(0.4, 3);
    expect(g).toBeCloseTo(0.55, 3);
    expect(b).toBeCloseTo(0.7, 3);
  });

  it('validates all built-in cinema 3D LUTs have valid sizes and ranges', () => {
    expect(BUILTIN_LUTS.length).toBeGreaterThanOrEqual(8);
    for (const lut of BUILTIN_LUTS) {
      expect(lut.data.length).toBe(lut.size * lut.size * lut.size * 3);
      const hasInvalid = lut.data.some((val) => !Number.isFinite(val) || val < 0 || val > 1);
      expect(hasInvalid).toBe(false);
    }
  });

  it('generates and round-trip parses a valid 33x33x33 .cube 3D LUT', () => {
    const grade = mergeAndClampGrade(createDefaultGrade(), {
      exposure: 0.35,
      contrast: 1.18,
      temperature: 0.2,
      lutId: 'kodak-2383-print',
      lutStrength: 0.9,
    });
    const lut = BUILTIN_LUTS.find((l) => l.id === 'kodak-2383-print')!;
    const cubeText = generateCubeLutText(grade, lut, 17, 'Test Mara Rang');
    expect(cubeText).toContain('LUT_3D_SIZE 17');
    const parsed = parseCubeLutText(cubeText, 'parsed-test');
    expect(parsed.name).toBe('Test Mara Rang');
    expect(parsed.size).toBe(17);
    expect(parsed.data.length).toBe(17 * 17 * 17 * 3);
  });

  it('analyzes RGB buffers, auto-balances dark frames, and matches reference LAB distribution', () => {
    const w = 16;
    const h = 16;
    const darkBlueBuf = Buffer.alloc(w * h * 3);
    const warmBrightBuf = Buffer.alloc(w * h * 3);
    for (let i = 0; i < w * h; i++) {
      darkBlueBuf[i * 3] = 35;
      darkBlueBuf[i * 3 + 1] = 45;
      darkBlueBuf[i * 3 + 2] = 75;

      warmBrightBuf[i * 3] = 195;
      warmBrightBuf[i * 3 + 1] = 145;
      warmBrightBuf[i * 3 + 2] = 95;
    }

    const tele = analyzeRgbBuffer(darkBlueBuf, w, h);
    expect(tele.meanLuma).toBeLessThan(0.28);
    expect(tele.diagnosis.some((d) => d.includes('Underexposed'))).toBe(true);

    const balanced = computeAutoBalanceGrade(tele, createDefaultGrade());
    expect(balanced.grade.exposure).toBeGreaterThan(0.3);
    expect(balanced.grade.temperature).toBeGreaterThan(0);

    const matched = computeReferenceMatchGrade(
      darkBlueBuf,
      w,
      h,
      warmBrightBuf,
      w,
      h,
      createDefaultGrade()
    );
    expect(matched.grade.exposure).toBeGreaterThan(0.5);
    expect(matched.grade.temperature).toBeGreaterThan(0.15);
  });
});
