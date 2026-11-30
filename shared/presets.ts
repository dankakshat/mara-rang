import type { ColorGradeParams } from './types.ts';
import { createDefaultGrade, mergeAndClampGrade } from './gradeDefaults.ts';

export interface LookPreset {
  id: string;
  name: string;
  tag: string;
  description: string;
  swatch: [string, string, string];
  buildGrade: (currentInputProfile?: ColorGradeParams['inputProfile']) => ColorGradeParams;
}

function presetFrom(
  patch: Parameters<typeof mergeAndClampGrade>[1],
  inputProfile: ColorGradeParams['inputProfile'] = 'rec709'
): ColorGradeParams {
  return mergeAndClampGrade(createDefaultGrade(), { ...patch, inputProfile });
}

export const LOOK_PRESETS: LookPreset[] = [
  {
    id: 'neutral-clean',
    name: 'Neutral Rec.709',
    tag: 'Balanced',
    description: 'Clean, calibrated baseline with gentle highlight protection.',
    swatch: ['#3f3f46', '#a1a1aa', '#f4f4f5'],
    buildGrade: (p) => presetFrom({}, p),
  },
  {
    id: 'mara-rang-signature',
    name: 'Mara Rang Gold',
    tag: 'Signature',
    description: 'Warm Gujarati golden hour glow, luminous skin & cinematic depth.',
    swatch: ['#3b1d12', '#d97706', '#fde68a'],
    buildGrade: (p) =>
      presetFrom(
        {
          exposure: 0.12,
          contrast: 1.14,
          highlights: -0.18,
          shadows: 0.12,
          temperature: 0.18,
          tint: 0.04,
          vibrance: 0.22,
          saturation: 1.06,
          lift: { r: -0.02, g: 0, b: 0.03, y: -0.02 },
          gain: { r: 0.08, g: 0.03, b: -0.05, y: 0.02 },
          lutId: 'mara-rang-golden',
          lutName: 'Mara Rang Golden Hour',
          lutStrength: 0.85,
          film: { halation: 0.24, grain: 0.15, vignette: 0.2, bloom: 0.14, fade: 0.05 },
        },
        p
      ),
  },
  {
    id: 'kodak-2383',
    name: 'Kodak 2383 Cinema',
    tag: '35mm Film',
    description: 'Rich theatrical print curve with deep blacks & creamy highlights.',
    swatch: ['#0f172a', '#b45309', '#fef3c7'],
    buildGrade: (p) =>
      presetFrom(
        {
          contrast: 1.18,
          pivot: 0.44,
          highlights: -0.22,
          blacks: -0.08,
          temperature: 0.06,
          saturation: 1.05,
          lift: { r: -0.03, g: 0.01, b: 0.04, y: -0.04 },
          gain: { r: 0.06, g: 0.02, b: -0.04, y: 0.03 },
          lutId: 'kodak-2383-print',
          lutName: 'Kodak 2383 Print',
          lutStrength: 0.9,
          film: { halation: 0.3, grain: 0.24, vignette: 0.25, bloom: 0.1, fade: 0.04 },
        },
        p
      ),
  },
  {
    id: 'teal-orange',
    name: 'Teal & Orange',
    tag: 'Blockbuster',
    description: 'Complementary cyan shadows & warm amber skin separation.',
    swatch: ['#0e7490', '#ea580c', '#fed7aa'],
    buildGrade: (p) =>
      presetFrom(
        {
          contrast: 1.16,
          highlights: -0.15,
          shadows: 0.08,
          vibrance: 0.18,
          splitTone: { shadowHue: 196, shadowSat: 0.32, highlightHue: 32, highlightSat: 0.28, balance: 0 },
          lutId: 'teal-orange-cinema',
          lutName: 'Teal & Orange Cinema',
          lutStrength: 0.82,
          film: { halation: 0.1, grain: 0.12, vignette: 0.22, bloom: 0.05, fade: 0.04 },
        },
        p
      ),
  },
  {
    id: 'neon-noir',
    name: 'Neon Noir 2049',
    tag: 'Sci-Fi',
    description: 'Deep moody indigo shadows with electric magenta-amber highlights.',
    swatch: ['#1e1b4b', '#06b6d4', '#f43f5e'],
    buildGrade: (p) =>
      presetFrom(
        {
          exposure: -0.15,
          contrast: 1.24,
          highlights: -0.12,
          shadows: -0.08,
          temperature: -0.16,
          tint: 0.08,
          saturation: 1.12,
          splitTone: { shadowHue: 205, shadowSat: 0.42, highlightHue: 340, highlightSat: 0.25, balance: -0.1 },
          lutId: 'neon-noir-2049',
          lutName: 'Neon Noir 2049',
          lutStrength: 0.88,
          film: { halation: 0.42, grain: 0.2, vignette: 0.38, bloom: 0.28, fade: 0.06 },
        },
        p
      ),
  },
  {
    id: 'dune-amber',
    name: 'Desert Monochrome',
    tag: 'Epic',
    description: 'Sun-scorched ochre palette with tamed blues & monumental contrast.',
    swatch: ['#451a03', '#ca8a04', '#fef08a'],
    buildGrade: (p) =>
      presetFrom(
        {
          contrast: 1.15,
          highlights: -0.25,
          temperature: 0.24,
          saturation: 0.88,
          vibrance: -0.1,
          lutId: 'dune-desert-gold',
          lutName: 'Arid Ochre Gold',
          lutStrength: 0.9,
          film: { halation: 0.15, grain: 0.26, vignette: 0.2, fade: 0.08 },
        },
        p
      ),
  },
  {
    id: 'fuji-docu',
    name: 'Eterna Documentary',
    tag: 'Natural',
    description: 'Soft rolloff, faithful skin tones, understated organic greens.',
    swatch: ['#14532d', '#78716c', '#e7e5e4'],
    buildGrade: (p) =>
      presetFrom(
        {
          contrast: 0.96,
          highlights: -0.28,
          shadows: 0.18,
          saturation: 0.92,
          vibrance: 0.12,
          lutId: 'fuji-eterna-250d',
          lutName: 'Fujifilm Eterna 250D',
          lutStrength: 0.85,
          film: { halation: 0.08, grain: 0.16, vignette: 0.1, fade: 0.08 },
        },
        p
      ),
  },
  {
    id: 'bleach-grit',
    name: 'Silver Bleach',
    tag: 'Gritty',
    description: 'High-contrast metallic monochrome tension for thrillers & action.',
    swatch: ['#09090b', '#52525b', '#e4e4e7'],
    buildGrade: (p) =>
      presetFrom(
        {
          contrast: 1.32,
          highlights: 0.12,
          blacks: -0.14,
          saturation: 0.62,
          lutId: 'silver-bleach-bypass',
          lutName: 'Bleach Bypass',
          lutStrength: 0.88,
          film: { halation: 0.06, grain: 0.34, vignette: 0.34, bloom: 0, fade: 0.02 },
        },
        p
      ),
  },
  {
    id: 'pastel-editorial',
    name: 'Airy Pastel Matte',
    tag: 'Fashion',
    description: 'Lifted matte shadows, gentle contrast & clean editorial skin.',
    swatch: ['#4c1d95', '#f472b6', '#fdf2f8'],
    buildGrade: (p) =>
      presetFrom(
        {
          exposure: 0.18,
          contrast: 0.88,
          highlights: -0.22,
          shadows: 0.24,
          temperature: 0.08,
          tint: 0.06,
          saturation: 0.94,
          lutId: 'soft-pastel-editorial',
          lutName: 'Pastel Matte Editorial',
          lutStrength: 0.82,
          film: { halation: 0.2, grain: 0.1, vignette: 0.08, bloom: 0.22, fade: 0.35 },
        },
        p
      ),
  },
];
