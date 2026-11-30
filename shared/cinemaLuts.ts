import type { Lut3D, LutSummary } from './types.ts';
import { clamp } from './gradeDefaults.ts';

type RgbTransform = (r: number, g: number, b: number) => [number, number, number];

function buildProceduralLut(
  id: string,
  name: string,
  category: Lut3D['category'],
  description: string,
  transform: RgbTransform,
  size = 17
): Lut3D {
  const data: number[] = [];
  const denom = size - 1;
  for (let bi = 0; bi < size; bi++) {
    const b = bi / denom;
    for (let gi = 0; gi < size; gi++) {
      const g = gi / denom;
      for (let ri = 0; ri < size; ri++) {
        const r = ri / denom;
        const [or, og, ob] = transform(r, g, b);
        data.push(clamp(or, 0, 1), clamp(og, 0, 1), clamp(ob, 0, 1));
      }
    }
  }
  return { id, name, category, description, size, data };
}

function luma(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function sCurve(x: number, strength: number): number {
  const t = clamp(x, 0, 1);
  const sig = t * t * (3 - 2 * t);
  return t + (sig - t) * strength;
}

function mix3(
  a: [number, number, number],
  b: [number, number, number],
  t: number
): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

export const BUILTIN_LUTS: Lut3D[] = [
  buildProceduralLut(
    'mara-rang-golden',
    'Mara Rang Golden Hour',
    'cinema',
    'Warm saffron highlights, rich festive reds, luminous skin & clean shadow depth',
    (r, g, b) => {
      const rr = sCurve(r, 0.35);
      const gg = sCurve(g, 0.3);
      const bb = sCurve(b, 0.28);
      const y = luma(rr, gg, bb);
      // Warm highlights, slightly cool deep shadows, protective red richness
      const hi = Math.pow(y, 1.15);
      const sh = Math.pow(1 - y, 2.2);
      const warm: [number, number, number] = [
        rr + hi * 0.06 - sh * 0.015,
        gg + hi * 0.025 - sh * 0.005,
        bb - hi * 0.055 + sh * 0.025,
      ];
      // Boost skin/warm tones slightly while keeping neutrals anchored
      const warmth = clamp((rr - bb) * 1.4, 0, 1);
      return [
        warm[0] + warmth * 0.025,
        warm[1] + warmth * 0.01,
        warm[2] - warmth * 0.015,
      ];
    }
  ),
  buildProceduralLut(
    'kodak-2383-print',
    'Kodak 2383 Print',
    'film',
    'Classic theatrical print film S-curve, dense neutral blacks, creamy skin highlights',
    (r, g, b) => {
      // Subtle crosstalk matrix + filmic print S-curve
      const mr = 0.96 * r + 0.05 * g - 0.01 * b;
      const mg = 0.02 * r + 0.95 * g + 0.03 * b;
      const mb = -0.02 * r + 0.05 * g + 0.97 * b;
      const cr = sCurve(mr, 0.58);
      const cg = sCurve(mg, 0.54);
      const cb = sCurve(mb, 0.52);
      const y = luma(cr, cg, cb);
      // Warm mid-highlights, subtle cyan-emerald shadow cast
      return [
        cr + y * 0.025 - (1 - y) * 0.018,
        cg + y * 0.012 + (1 - y) * 0.004,
        cb - y * 0.03 + (1 - y) * 0.022,
      ];
    }
  ),
  buildProceduralLut(
    'teal-orange-cinema',
    'Teal & Orange Cinema',
    'cinema',
    'Hollywood complementary split: warm amber skin tones against crisp cyan shadows',
    (r, g, b) => {
      const cr = sCurve(r, 0.42);
      const cg = sCurve(g, 0.38);
      const cb = sCurve(b, 0.36);
      const y = luma(cr, cg, cb);
      // Push luminance-weighted color separation
      const skinLikelihood = clamp((cr - cb) * 1.5, 0, 1);
      const coolAmt = (1 - y) * (1 - skinLikelihood * 0.7);
      const warmAmt = y * 0.65 + skinLikelihood * 0.45;
      return [
        cr + warmAmt * 0.065 - coolAmt * 0.085,
        cg + warmAmt * 0.015 + coolAmt * 0.018,
        cb - warmAmt * 0.075 + coolAmt * 0.08,
      ];
    }
  ),
  buildProceduralLut(
    'fuji-eterna-250d',
    'Fujifilm Eterna 250D',
    'film',
    'Soft highlight rolloff, muted greens, organic documentary skin fidelity',
    (r, g, b) => {
      // Gentle shoulder compression & desaturated vibrant greens
      const roll = (v: number) => {
        const s = sCurve(v, 0.22);
        return s > 0.75 ? 0.75 + (s - 0.75) * 0.84 : s;
      };
      const rr = roll(r);
      const gg = roll(g);
      const bb = roll(b);
      const y = luma(rr, gg, bb);
      // Gently tame harsh digital green/cyan
      const greenExcess = Math.max(0, gg - Math.max(rr, bb));
      return [
        y + (rr - y) * 0.92 + 0.008,
        y + (gg - y) * 0.88 - greenExcess * 0.08,
        y + (bb - y) * 0.9 + (1 - y) * 0.012,
      ];
    }
  ),
  buildProceduralLut(
    'dune-desert-gold',
    'Arid Ochre Gold',
    'cinema',
    'Sun-baked sand highlights, muted blues, monumental golden-bronze atmosphere',
    (r, g, b) => {
      const cr = sCurve(r, 0.45);
      const cg = sCurve(g, 0.42);
      const cb = sCurve(b, 0.4);
      const y = luma(cr, cg, cb);
      // Desaturate blues heavily and warm the mid-to-highlight spectrum
      const bluePenalty = Math.max(0, cb - cr) * 0.35;
      return [
        y + (cr - y) * 0.85 + 0.045 - bluePenalty * 0.2,
        y + (cg - y) * 0.82 + 0.015 - bluePenalty * 0.2,
        y + (cb - y) * 0.68 - 0.055 - bluePenalty * 0.3,
      ];
    }
  ),
  buildProceduralLut(
    'neon-noir-2049',
    'Neon Noir 2049',
    'cinema',
    'Deep slate-indigo shadows with electric cyan & warm amber highlight glow',
    (r, g, b) => {
      const cr = sCurve(r, 0.62);
      const cg = sCurve(g, 0.58);
      const cb = sCurve(b, 0.56);
      const y = luma(cr, cg, cb);
      const sh = Math.pow(1 - y, 1.7);
      const hi = Math.pow(y, 1.4);
      return [
        cr - sh * 0.065 + hi * 0.05,
        cg - sh * 0.01 + hi * 0.01,
        cb + sh * 0.07 - hi * 0.035,
      ];
    }
  ),
  buildProceduralLut(
    'silver-bleach-bypass',
    'Bleach Bypass',
    'film',
    'High-contrast silver-retention look: metallic highlights & desaturated punch',
    (r, g, b) => {
      const y = luma(r, g, b);
      const contrastY = sCurve(y, 0.72);
      const desat = mix3([r, g, b], [contrastY, contrastY, contrastY], 0.52);
      return [
        sCurve(desat[0], 0.48),
        sCurve(desat[1], 0.48),
        sCurve(desat[2], 0.5),
      ];
    }
  ),
  buildProceduralLut(
    'soft-pastel-editorial',
    'Pastel Matte Editorial',
    'editorial',
    'Lifted matte blacks, airy pastel highlights, clean commercial warmth',
    (r, g, b) => {
      const y = luma(r, g, b);
      const soft: [number, number, number] = [
        y + (r - y) * 0.84,
        y + (g - y) * 0.84,
        y + (b - y) * 0.86,
      ];
      return [
        0.045 + soft[0] * 0.91 + 0.012,
        0.042 + soft[1] * 0.91 + 0.006,
        0.052 + soft[2] * 0.89,
      ];
    }
  ),
];

export function getBuiltinLutSummaries(): LutSummary[] {
  return BUILTIN_LUTS.map((l) => ({
    id: l.id,
    name: l.name,
    category: l.category,
    description: l.description,
    size: l.size,
  }));
}
