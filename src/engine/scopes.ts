export type ScopeMode = 'parade' | 'waveform' | 'vectorscope' | 'histogram';

const sampleCanvas = document.createElement('canvas');
sampleCanvas.width = 160;
sampleCanvas.height = 90;
const sampleCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });

export interface LiveScopeStats {
  avgIre: number;
  shadowClipPct: number;
  highlightClipPct: number;
}

/**
 * Downsamples the live WebGL2 graded canvas onto a 160x90 buffer (fast, GPU-friendly)
 * and renders hardware-accurate RGB Parade, Luma Waveform, Vectorscope (+ Skin Line), or Histogram.
 */
export function renderVideoScope(
  sourceCanvas: HTMLCanvasElement,
  targetCanvas: HTMLCanvasElement,
  mode: ScopeMode
): LiveScopeStats {
  const stats: LiveScopeStats = { avgIre: 50, shadowClipPct: 0, highlightClipPct: 0 };
  if (!sampleCtx || sourceCanvas.width === 0 || sourceCanvas.height === 0) return stats;

  const sw = sampleCanvas.width;
  const sh = sampleCanvas.height;
  sampleCtx.drawImage(sourceCanvas, 0, 0, sw, sh);
  const { data } = sampleCtx.getImageData(0, 0, sw, sh);

  const ctx = targetCanvas.getContext('2d');
  if (!ctx) return stats;
  const W = targetCanvas.width;
  const H = targetCanvas.height;

  ctx.fillStyle = '#09090d';
  ctx.fillRect(0, 0, W, H);

  // Compute summary IRE stats
  let sumL = 0;
  let shClip = 0;
  let hiClip = 0;
  const totalPx = sw * sh;
  for (let i = 0; i < data.length; i += 4) {
    const y = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
    sumL += y;
    if (y < 0.025) shClip++;
    if (y > 0.975) hiClip++;
  }
  stats.avgIre = Math.round((sumL / totalPx) * 100);
  stats.shadowClipPct = Number(((shClip / totalPx) * 100).toFixed(1));
  stats.highlightClipPct = Number(((hiClip / totalPx) * 100).toFixed(1));

  if (mode === 'waveform' || mode === 'parade') {
    // Graticule lines
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 1;
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.font = '9px ui-monospace, monospace';
    for (const ire of [0, 25, 50, 75, 100]) {
      const y = H - 8 - (ire / 100) * (H - 16);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
      ctx.fillText(String(ire), 3, y - 2);
    }

    const img = ctx.getImageData(0, 0, W, H);
    const out = img.data;

    const plotDot = (px: number, val01: number, rAdd: number, gAdd: number, bAdd: number) => {
      const py = Math.max(0, Math.min(H - 1, Math.round(H - 8 - val01 * (H - 16))));
      const x = Math.max(0, Math.min(W - 1, Math.round(px)));
      const idx = (py * W + x) * 4;
      out[idx] = Math.min(255, out[idx] + rAdd);
      out[idx + 1] = Math.min(255, out[idx + 1] + gAdd);
      out[idx + 2] = Math.min(255, out[idx + 2] + bAdd);
      out[idx + 3] = 255;
    };

    if (mode === 'waveform') {
      for (let sy = 0; sy < sh; sy++) {
        for (let sx = 0; sx < sw; sx++) {
          const i = (sy * sw + sx) * 4;
          const r = data[i] / 255;
          const g = data[i + 1] / 255;
          const b = data[i + 2] / 255;
          const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          const px = (sx / sw) * (W - 22) + 20;
          plotDot(px, y, 24, 58, 42);
        }
      }
      ctx.putImageData(img, 0, 0);
    } else {
      const colW = (W - 22) / 3;
      for (let sy = 0; sy < sh; sy++) {
        for (let sx = 0; sx < sw; sx++) {
          const i = (sy * sw + sx) * 4;
          const r = data[i] / 255;
          const g = data[i + 1] / 255;
          const b = data[i + 2] / 255;
          const xBase = (sx / sw) * (colW - 4);
          plotDot(20 + xBase, r, 62, 16, 18);
          plotDot(20 + colW + xBase, g, 18, 62, 26);
          plotDot(20 + colW * 2 + xBase, b, 20, 38, 72);
        }
      }
      ctx.putImageData(img, 0, 0);
    }
    return stats;
  }

  if (mode === 'vectorscope') {
    const cx = W / 2;
    const cy = H / 2;
    const radius = Math.min(W, H) * 0.43;

    // Outer circle + crosshairs
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - radius, cy);
    ctx.lineTo(cx + radius, cy);
    ctx.moveTo(cx, cy - radius);
    ctx.lineTo(cx, cy + radius);
    ctx.stroke();

    // Skin-tone I-line (~123 degrees in Rec.709 Cb/Cr plane -> upper-left quadrant)
    const skinAngle = (-123 * Math.PI) / 180;
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.45)';
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(skinAngle) * radius, cy + Math.sin(skinAngle) * radius);
    ctx.stroke();
    ctx.setLineDash([]);

    // Color targets (R, Mg, B, Cy, G, Yl)
    const targets: Array<{ label: string; r: number; g: number; b: number }> = [
      { label: 'R', r: 1, g: 0, b: 0 },
      { label: 'Mg', r: 1, g: 0, b: 1 },
      { label: 'B', r: 0, g: 0, b: 1 },
      { label: 'Cy', r: 0, g: 1, b: 1 },
      { label: 'G', r: 0, g: 1, b: 0 },
      { label: 'Yl', r: 1, g: 1, b: 0 },
    ];
    ctx.font = '9px ui-monospace, monospace';
    for (const t of targets) {
      const cb = -0.1687 * t.r - 0.3313 * t.g + 0.5 * t.b;
      const cr = 0.5 * t.r - 0.4187 * t.g - 0.0813 * t.b;
      const tx = cx + cb * radius * 1.8;
      const ty = cy - cr * radius * 1.8;
      ctx.strokeStyle = `rgb(${t.r * 220}, ${t.g * 220}, ${t.b * 220})`;
      ctx.strokeRect(tx - 4, ty - 4, 8, 8);
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.fillText(t.label, tx + 6, ty + 3);
    }

    const img = ctx.getImageData(0, 0, W, H);
    const out = img.data;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i] / 255;
      const g = data[i + 1] / 255;
      const b = data[i + 2] / 255;
      const cb = -0.1687 * r - 0.3313 * g + 0.5 * b;
      const cr = 0.5 * r - 0.4187 * g - 0.0813 * b;
      const px = Math.round(cx + cb * radius * 1.85);
      const py = Math.round(cy - cr * radius * 1.85);
      if (px >= 0 && px < W && py >= 0 && py < H) {
        const idx = (py * W + px) * 4;
        out[idx] = Math.min(255, out[idx] + Math.round(25 + r * 45));
        out[idx + 1] = Math.min(255, out[idx + 1] + Math.round(25 + g * 45));
        out[idx + 2] = Math.min(255, out[idx + 2] + Math.round(25 + b * 45));
        out[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return stats;
  }

  // Histogram mode
  const binsR = new Uint32Array(64);
  const binsG = new Uint32Array(64);
  const binsB = new Uint32Array(64);
  const binsL = new Uint32Array(64);
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const l = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
    binsR[r >> 2]++;
    binsG[g >> 2]++;
    binsB[b >> 2]++;
    binsL[Math.min(63, l >> 2)]++;
  }
  const peak = Math.max(
    1,
    ...Array.from(binsR),
    ...Array.from(binsG),
    ...Array.from(binsB),
    ...Array.from(binsL)
  );

  const drawChannel = (bins: Uint32Array, stroke: string, fill: string) => {
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let i = 0; i < 64; i++) {
      const x = (i / 63) * W;
      const y = H - (bins[i] / peak) * (H - 12);
      ctx.lineTo(x, y);
    }
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  };

  drawChannel(binsR, 'rgba(244,63,94,0.85)', 'rgba(244,63,94,0.16)');
  drawChannel(binsG, 'rgba(52,211,153,0.85)', 'rgba(52,211,153,0.16)');
  drawChannel(binsB, 'rgba(56,189,248,0.85)', 'rgba(56,189,248,0.16)');
  drawChannel(binsL, 'rgba(244,244,245,0.6)', 'rgba(244,244,245,0.08)');
  return stats;
}
