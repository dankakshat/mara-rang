import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ColorGradeParams, ExportVideoRequest, Lut3D } from '../../shared/types.ts';
import { generateCubeLutText } from '../../shared/colorPipeline.ts';

const execFileAsync = promisify(execFile);

export interface VideoMetadata {
  width: number;
  height: number;
  fps: number;
  duration: number;
  codec: string;
  colorSpace: string;
  hasAudio: boolean;
}

function parseFraction(rate?: string): number {
  if (!rate) return 30;
  const parts = rate.split('/');
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    if (den > 0 && Number.isFinite(num)) return Number((num / den).toFixed(3));
  }
  const n = Number(rate);
  return Number.isFinite(n) && n > 0 ? n : 30;
}

export async function probeVideo(filePath: string): Promise<VideoMetadata> {
  const { stdout } = await execFileAsync('ffprobe', [
    '-v', 'quiet',
    '-print_format', 'json',
    '-show_format',
    '-show_streams',
    filePath,
  ]);
  const info = JSON.parse(stdout);
  const streams = Array.isArray(info.streams) ? info.streams : [];
  const vStream = streams.find((s: { codec_type?: string }) => s.codec_type === 'video');
  const aStream = streams.find((s: { codec_type?: string }) => s.codec_type === 'audio');
  if (!vStream) {
    throw new Error('No video stream found in file.');
  }
  const duration = Number(info.format?.duration ?? vStream.duration ?? 5);
  return {
    width: Number(vStream.width ?? 1280),
    height: Number(vStream.height ?? 720),
    fps: parseFraction(vStream.avg_frame_rate || vStream.r_frame_rate),
    duration: Number.isFinite(duration) && duration > 0 ? duration : 5,
    codec: String(vStream.codec_name ?? 'unknown'),
    colorSpace: String(vStream.color_space || vStream.color_transfer || 'bt709'),
    hasAudio: Boolean(aStream),
  };
}

export async function ensurePlayableProxy(
  originalPath: string,
  proxyDir: string,
  meta: VideoMetadata,
  clipId: string
): Promise<{ playbackPath: string; proxyGenerated: boolean }> {
  const ext = path.extname(originalPath).toLowerCase();
  const browserNativeCodecs = new Set(['h264', 'vp8', 'vp9', 'av1']);
  const browserNativeExts = new Set(['.mp4', '.webm', '.m4v']);

  if (browserNativeCodecs.has(meta.codec.toLowerCase()) && browserNativeExts.has(ext)) {
    return { playbackPath: originalPath, proxyGenerated: false };
  }

  await fs.mkdir(proxyDir, { recursive: true });
  const proxyPath = path.join(proxyDir, `${clipId}_proxy.mp4`);
  await execFileAsync('ffmpeg', [
    '-y',
    '-i', originalPath,
    '-vf', "scale='min(1280,iw)':-2",
    '-c:v', 'libx264',
    '-preset', 'ultrafast',
    '-crf', '20',
    '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
    ...(meta.hasAudio ? ['-c:a', 'aac', '-b:a', '128k'] : ['-an']),
    proxyPath,
  ]);
  return { playbackPath: proxyPath, proxyGenerated: true };
}

export async function extractThumbnails(
  filePath: string,
  thumbDir: string,
  duration: number,
  clipId: string,
  count = 8
): Promise<string[]> {
  const clipThumbDir = path.join(thumbDir, clipId);
  await fs.mkdir(clipThumbDir, { recursive: true });
  const results: string[] = [];
  const actualCount = Math.max(1, count);

  for (let i = 0; i < actualCount; i++) {
    const ts = Math.min(Math.max(0.05, (duration * (i + 0.5)) / actualCount), Math.max(0.05, duration - 0.05));
    const outFile = path.join(clipThumbDir, `thumb_${i}.jpg`);
    await execFileAsync('ffmpeg', [
      '-y',
      '-ss', ts.toFixed(3),
      '-i', filePath,
      '-frames:v', '1',
      '-vf', 'scale=200:-2',
      '-q:v', '5',
      outFile,
    ]);
    results.push(`/api/media/thumb/${clipId}/thumb_${i}.jpg`);
  }
  return results;
}

export async function extractRawRgbFrame(
  filePath: string,
  timecode: number,
  width = 160,
  height = 90
): Promise<{ buffer: Buffer; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const args = [
      '-ss', Math.max(0, timecode).toFixed(3),
      '-i', filePath,
      '-frames:v', '1',
      '-vf', `scale=${width}:${height}:flags=bilinear`,
      '-f', 'rawvideo',
      '-pix_fmt', 'rgb24',
      'pipe:1',
    ];
    const child = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks: Buffer[] = [];
    let errText = '';

    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => {
      errText += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => {
      const full = Buffer.concat(chunks);
      if (code !== 0 || full.length < width * height * 3) {
        reject(new Error(`FFmpeg raw frame extraction failed (code ${code}): ${errText.slice(-300)}`));
        return;
      }
      resolve({ buffer: full.subarray(0, width * height * 3), width, height });
    });
  });
}

export async function extractRawRgbFromImageBuffer(
  imageBuffer: Buffer,
  tempDir: string,
  width = 160,
  height = 90
): Promise<{ buffer: Buffer; width: number; height: number }> {
  await fs.mkdir(tempDir, { recursive: true });
  const tmpFile = path.join(tempDir, `ref_${Date.now()}_${Math.random().toString(36).slice(2)}.img`);
  await fs.writeFile(tmpFile, imageBuffer);
  try {
    return await extractRawRgbFrame(tmpFile, 0, width, height);
  } finally {
    await fs.unlink(tmpFile).catch(() => {});
  }
}

export async function extractFrameJpegBase64(filePath: string, timecode: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'ffmpeg',
      [
        '-ss', Math.max(0, timecode).toFixed(3),
        '-i', filePath,
        '-frames:v', '1',
        '-vf', "scale='min(960,iw)':-2",
        '-f', 'image2pipe',
        '-vcodec', 'mjpeg',
        '-q:v', '4',
        'pipe:1',
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );
    const chunks: Buffer[] = [];
    let errText = '';
    child.stdout.on('data', (d: Buffer) => chunks.push(d));
    child.stderr.on('data', (d: Buffer) => { errText += d.toString(); });
    child.on('error', reject);
    child.on('close', (code) => {
      const buf = Buffer.concat(chunks);
      if (code !== 0 || buf.length === 0) {
        reject(new Error(`Frame JPEG capture failed: ${errText.slice(-200)}`));
        return;
      }
      resolve(buf.toString('base64'));
    });
  });
}

/**
 * Generates 3 crisp synthetic cinema demo clips via FFmpeg lavfi so users
 * can test real-time grading, Log-to-Rec709, AI agent matching, and export immediately.
 */
export async function generateBuiltInDemoClips(samplesDir: string): Promise<string[]> {
  await fs.mkdir(samplesDir, { recursive: true });

  const specs: Array<{ filename: string; filter: string }> = [
    {
      filename: 'mara_rang_golden_portrait_demo.mp4',
      // Warm sunset/skin-range cinema gradient with soft optical vignette (fast native SIMD)
      filter:
        'gradients=s=1280x720:d=4:r=30:n=4:c0=#1b2436:c1=#d97706:c2=#f59e0b:c3=#fb7185:speed=0.05,vignette=angle=0.42',
    },
    {
      filename: 'mara_rang_flat_log_demo.mp4',
      // Low-contrast flat log-style dynamic range scene
      filter: 'testsrc2=s=1280x720:d=4:r=30,eq=contrast=0.45:brightness=0.08:saturation=0.42',
    },
    {
      filename: 'mara_rang_neon_night_demo.mp4',
      // Deep moody night contrast with cyan/magenta neon gradients
      filter:
        'gradients=s=1280x720:d=4:r=30:n=4:c0=#050712:c1=#0891b2:c2=#be185d:c3=#1e1b4b:speed=0.08,eq=contrast=1.25:saturation=1.2,vignette=angle=0.48',
    },
  ];

  const paths: string[] = [];
  for (const spec of specs) {
    const outPath = path.join(samplesDir, spec.filename);
    try {
      await fs.access(outPath);
      paths.push(outPath);
      continue;
    } catch {
      // generate
    }
    await execFileAsync('ffmpeg', [
      '-y',
      '-f', 'lavfi',
      '-i', spec.filter,
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '18',
      '-pix_fmt', 'yuv420p',
      outPath,
    ]);
    paths.push(outPath);
  }
  return paths;
}

export async function exportGradedVideo(
  sourcePath: string,
  outputPath: string,
  meta: VideoMetadata,
  req: ExportVideoRequest,
  creativeLut: Lut3D | null,
  workDir: string,
  onProgress?: (pct: number) => void
): Promise<{ outputPath: string; cubePath: string }> {
  await fs.mkdir(workDir, { recursive: true });
  await fs.mkdir(path.dirname(outputPath), { recursive: true });

  const cubePath = path.join(workDir, `export_${Date.now()}.cube`);
  const cubeText = generateCubeLutText(req.grade, creativeLut, 33, `Mara Rang Export`);
  await fs.writeFile(cubePath, cubeText, 'utf8');

  // Escape path for FFmpeg filter string on Windows (escape backslashes and drive colon)
  const escapedCube = cubePath.replace(/\\/g, '/').replace(/:/g, '\\:');

  const vfParts: string[] = [`lut3d=file='${escapedCube}':interp=tetrahedral`];

  if (req.grade.film.vignette > 0.01) {
    const angle = (0.18 + req.grade.film.vignette * 0.55).toFixed(3);
    vfParts.push(`vignette=angle=${angle}`);
  }
  if (req.grade.film.grain > 0.01) {
    const strength = Math.round(req.grade.film.grain * 24);
    if (strength > 0) {
      vfParts.push(`noise=alls=${strength}:allf=t+u`);
    }
  }

  const args: string[] = ['-y'];
  if (req.trimStart !== undefined && req.trimStart > 0) {
    args.push('-ss', req.trimStart.toFixed(3));
  }
  args.push('-i', sourcePath);
  if (req.trimEnd !== undefined && req.trimEnd > 0) {
    const dur = Math.max(0.1, req.trimEnd - (req.trimStart ?? 0));
    args.push('-t', dur.toFixed(3));
  }

  args.push('-vf', vfParts.join(','));

  if (req.format === 'mov-prores') {
    args.push('-c:v', 'prores_ks', '-profile:v', '3', '-pix_fmt', 'yuv422p10le');
  } else if (req.format === 'mp4-h265') {
    const crf = req.quality === 'master' ? '14' : req.quality === 'high' ? '18' : '24';
    const preset = req.quality === 'fast-preview' ? 'veryfast' : 'medium';
    args.push('-c:v', 'libx265', '-preset', preset, '-crf', crf, '-pix_fmt', 'yuv420p', '-tag:v', 'hvc1');
  } else {
    const crf = req.quality === 'master' ? '13' : req.quality === 'high' ? '17' : '23';
    const preset = req.quality === 'fast-preview' ? 'veryfast' : 'medium';
    args.push('-c:v', 'libx264', '-preset', preset, '-crf', crf, '-pix_fmt', 'yuv420p', '-movflags', '+faststart');
  }

  if (meta.hasAudio) {
    args.push('-c:a', req.format === 'mov-prores' ? 'pcm_s16le' : 'aac', ...(req.format === 'mov-prores' ? [] : ['-b:a', '192k']));
  } else {
    args.push('-an');
  }

  args.push('-progress', 'pipe:1', outputPath);

  const expectedDur = Math.max(
    0.1,
    (req.trimEnd ?? meta.duration) - (req.trimStart ?? 0)
  );

  await new Promise<void>((resolve, reject) => {
    const child = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let errBuf = '';
    child.stdout.on('data', (chunk: Buffer) => {
      const txt = chunk.toString();
      const match = txt.match(/out_time_us=(\d+)/);
      if (match && onProgress) {
        const sec = Number(match[1]) / 1_000_000;
        const pct = Math.min(99, Math.max(1, Math.round((sec / expectedDur) * 100)));
        onProgress(pct);
      }
    });
    child.stderr.on('data', (chunk: Buffer) => {
      errBuf += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        onProgress?.(100);
        resolve();
      } else {
        reject(new Error(`FFmpeg export failed (code ${code}): ${errBuf.slice(-400)}`));
      }
    });
  });

  return { outputPath, cubePath };
}
