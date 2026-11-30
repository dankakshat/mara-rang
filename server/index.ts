import express from 'express';
import cors from 'cors';
import multer from 'multer';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { AgentRunRequest, ColorGradeParams, ExportVideoRequest } from '../shared/types.ts';
import { getBuiltinLutSummaries } from '../shared/cinemaLuts.ts';
import { LOOK_PRESETS } from '../shared/presets.ts';
import { generateCubeLutText, parseCubeLutText } from '../shared/colorPipeline.ts';
import { createDefaultGrade, mergeAndClampGrade } from '../shared/gradeDefaults.ts';
import { store } from './store.ts';
import {
  ensurePlayableProxy,
  exportGradedVideo,
  extractRawRgbFrame,
  extractRawRgbFromImageBuffer,
  extractThumbnails,
  generateBuiltInDemoClips,
  probeVideo,
} from './services/ffmpeg.ts';
import {
  analyzeRgbBuffer,
  computeAutoBalanceGrade,
  computeReferenceMatchGrade,
} from './services/colorScience.ts';
import { runColoristAgent } from './agent/geminiHarness.ts';

export async function createServerApp() {
  await store.init();
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '25mb' }));

  const upload = multer({
    dest: store.uploadsDir,
    limits: { fileSize: 2 * 1024 * 1024 * 1024 },
  });

  async function registerVideoFile(filePath: string, displayName?: string) {
    const resolved = path.resolve(filePath);
    const clipId = `clip_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const meta = await probeVideo(resolved);
    const { playbackPath, proxyGenerated } = await ensurePlayableProxy(
      resolved,
      store.proxyDir,
      meta,
      clipId
    );
    const thumbnailUrls = await extractThumbnails(playbackPath, store.thumbDir, meta.duration, clipId, 8);
    const clip = store.createInitialClip({
      id: clipId,
      name: displayName || path.basename(resolved),
      originalPath: resolved,
      playbackUrl: `/api/media/video/${clipId}`,
      proxyGenerated,
      width: meta.width,
      height: meta.height,
      fps: meta.fps,
      duration: meta.duration,
      codec: meta.codec,
      colorSpace: meta.colorSpace,
      hasAudio: meta.hasAudio,
      thumbnailUrls,
    });
    // Store playback path map on clip metadata via internal cache
    playbackPathByClipId.set(clipId, playbackPath);
    store.clips.set(clipId, clip);
    return clip;
  }

  const playbackPathByClipId = new Map<string, string>();

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      app: 'Mara Rang',
      workspaceDir: store.workspaceDir,
      clipCount: store.clips.size,
      geminiEnvConfigured: Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY),
    });
  });

  app.get('/api/library', (_req, res) => {
    res.json({
      clips: Array.from(store.clips.values()),
      luts: [
        ...getBuiltinLutSummaries(),
        ...Array.from(store.customLuts.values()).map((l) => ({
          id: l.id,
          name: l.name,
          category: l.category,
          description: l.description,
          size: l.size,
        })),
      ],
      presets: LOOK_PRESETS.map((p) => ({
        id: p.id,
        name: p.name,
        tag: p.tag,
        description: p.description,
        swatch: p.swatch,
      })),
    });
  });

  app.get('/api/luts/:id', (req, res) => {
    const lut = store.getLutById(req.params.id);
    if (!lut) {
      res.status(404).json({ error: 'LUT not found' });
      return;
    }
    res.json(lut);
  });

  app.post('/api/luts/import-path', async (req, res) => {
    try {
      const filePath = String(req.body?.path || '');
      if (!filePath) {
        res.status(400).json({ error: 'Missing LUT path' });
        return;
      }
      const cubeText = await fsp.readFile(filePath, 'utf8');
      const baseName = path.basename(filePath, path.extname(filePath));
      const id = `lut_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const lut = parseCubeLutText(cubeText, id, baseName);
      store.customLuts.set(id, lut);
      res.json(lut);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/luts/import', upload.single('file'), async (req, res) => {
    try {
      let cubeText = '';
      let baseName = 'Custom LUT';
      if (req.file) {
        cubeText = await fsp.readFile(req.file.path, 'utf8');
        baseName = path.basename(req.file.originalname, path.extname(req.file.originalname));
        await fsp.unlink(req.file.path).catch(() => {});
      } else if (typeof req.body?.text === 'string') {
        cubeText = req.body.text;
        baseName = String(req.body.name || 'Custom LUT');
      } else {
        res.status(400).json({ error: 'No .cube LUT file provided' });
        return;
      }

      const id = `lut_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const lut = parseCubeLutText(cubeText, id, baseName);
      store.customLuts.set(id, lut);
      res.json(lut);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/luts/export', (req, res) => {
    try {
      const grade = mergeAndClampGrade(createDefaultGrade(), req.body?.grade ?? {});
      const title = String(req.body?.title || 'Mara Rang Grade');
      const creativeLut = store.getLutById(grade.lutId);
      const cubeText = generateCubeLutText(grade, creativeLut, 33, title);
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${title.replace(/[^a-zA-Z0-9_-]/g, '_')}.cube"`
      );
      res.send(cubeText);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  let demoInitInFlight: Promise<Awaited<ReturnType<typeof registerVideoFile>>[]> | null = null;

  app.post('/api/clips/demo', async (_req, res) => {
    try {
      if (!demoInitInFlight) {
        demoInitInFlight = (async () => {
          const paths = await generateBuiltInDemoClips(store.samplesDir);
          const created = [];
          for (const p of paths) {
            const already = Array.from(store.clips.values()).find((c) => c.originalPath === path.resolve(p));
            if (already) {
              created.push(already);
            } else {
              created.push(await registerVideoFile(p));
            }
          }
          return created;
        })().finally(() => {
          demoInitInFlight = null;
        });
      }
      const created = await demoInitInFlight;
      res.json({ clips: created });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/clips/import-path', async (req, res) => {
    try {
      const filePath = String(req.body?.path || '');
      if (!filePath) {
        res.status(400).json({ error: 'Missing file path' });
        return;
      }
      await fsp.access(filePath);
      const clip = await registerVideoFile(filePath);
      res.json({ clip });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/clips/upload', upload.single('file'), async (req, res) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: 'No video file uploaded' });
        return;
      }
      const ext = path.extname(req.file.originalname) || '.mp4';
      const namedPath = `${req.file.path}${ext}`;
      await fsp.rename(req.file.path, namedPath);
      const clip = await registerVideoFile(namedPath, req.file.originalname);
      res.json({ clip });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.put('/api/clips/:id/grade', (req, res) => {
    const clip = store.clips.get(req.params.id);
    if (!clip) {
      res.status(404).json({ error: 'Clip not found' });
      return;
    }
    const next = mergeAndClampGrade(clip.grade, req.body?.grade ?? {});
    clip.grade = next;
    res.json({ clip });
  });

  app.post('/api/clips/:id/snapshots', (req, res) => {
    const clip = store.clips.get(req.params.id);
    if (!clip) {
      res.status(404).json({ error: 'Clip not found' });
      return;
    }
    const name = String(req.body?.name || 'Look Checkpoint');
    const source = req.body?.source || 'manual';
    const summary = String(req.body?.summary || 'Saved color grade snapshot');
    const grade = mergeAndClampGrade(clip.grade, req.body?.grade ?? clip.grade);
    const snapshot = store.addSnapshot(clip.id, name, source, summary, grade);
    res.json({ snapshot, clip });
  });

  app.post('/api/clips/:id/preset', (req, res) => {
    const clip = store.clips.get(req.params.id);
    if (!clip) {
      res.status(404).json({ error: 'Clip not found' });
      return;
    }
    const presetId = String(req.body?.presetId || '');
    const preset = LOOK_PRESETS.find((p) => p.id === presetId);
    if (!preset) {
      res.status(404).json({ error: 'Preset not found' });
      return;
    }
    const next = preset.buildGrade(clip.grade.inputProfile);
    const snapshot = store.addSnapshot(clip.id, preset.name, 'preset', preset.description, next);
    res.json({ grade: next, snapshot, clip });
  });

  app.post('/api/clips/:id/telemetry', async (req, res) => {
    try {
      const clip = store.clips.get(req.params.id);
      if (!clip) {
        res.status(404).json({ error: 'Clip not found' });
        return;
      }
      const timecode = Number(req.body?.timecode ?? 0);
      const raw = await extractRawRgbFrame(clip.originalPath, timecode, 160, 90);
      const telemetry = analyzeRgbBuffer(raw.buffer, raw.width, raw.height);
      res.json({ telemetry });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/clips/:id/auto-balance', async (req, res) => {
    try {
      const clip = store.clips.get(req.params.id);
      if (!clip) {
        res.status(404).json({ error: 'Clip not found' });
        return;
      }
      const timecode = Number(req.body?.timecode ?? 0);
      const currentGrade: ColorGradeParams = req.body?.grade ?? clip.grade;
      const raw = await extractRawRgbFrame(clip.originalPath, timecode, 160, 90);
      const telemetry = analyzeRgbBuffer(raw.buffer, raw.width, raw.height);
      const balanced = computeAutoBalanceGrade(telemetry, currentGrade);
      const snapshot = store.addSnapshot(clip.id, 'Auto Balance', 'auto', balanced.explanation, balanced.grade);
      res.json({ grade: balanced.grade, explanation: balanced.explanation, telemetry, snapshot });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/clips/:id/match-reference', async (req, res) => {
    try {
      const clip = store.clips.get(req.params.id);
      if (!clip) {
        res.status(404).json({ error: 'Clip not found' });
        return;
      }
      const timecode = Number(req.body?.timecode ?? 0);
      const currentGrade: ColorGradeParams = req.body?.grade ?? clip.grade;
      const srcRaw = await extractRawRgbFrame(clip.originalPath, timecode, 160, 90);

      let refRaw: { buffer: Buffer; width: number; height: number } | null = null;
      if (typeof req.body?.referenceImageBase64 === 'string' && req.body.referenceImageBase64) {
        const cleaned = req.body.referenceImageBase64.replace(/^data:image\/\w+;base64,/, '');
        refRaw = await extractRawRgbFromImageBuffer(Buffer.from(cleaned, 'base64'), store.proxyDir, 160, 90);
      } else if (typeof req.body?.referenceClipId === 'string') {
        const refClip = store.clips.get(req.body.referenceClipId);
        if (refClip) {
          refRaw = await extractRawRgbFrame(refClip.originalPath, Number(req.body?.refTimecode ?? 0.5), 160, 90);
        }
      }

      if (!refRaw) {
        res.status(400).json({ error: 'Provide referenceImageBase64 or referenceClipId' });
        return;
      }

      const matched = computeReferenceMatchGrade(
        srcRaw.buffer,
        srcRaw.width,
        srcRaw.height,
        refRaw.buffer,
        refRaw.width,
        refRaw.height,
        currentGrade
      );
      const snapshot = store.addSnapshot(clip.id, 'Reference Match', 'match', matched.summary, matched.grade);
      res.json({ grade: matched.grade, summary: matched.summary, snapshot });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/agent/run', async (req, res) => {
    try {
      const payload = req.body as AgentRunRequest;
      const clip = store.clips.get(payload.clipId);
      if (!clip) {
        res.status(404).json({ error: 'Clip not found' });
        return;
      }
      const response = await runColoristAgent(payload);
      const snapshot = store.addSnapshot(
        clip.id,
        response.snapshotName || 'AI Color Grade',
        'ai',
        response.reply.slice(0, 120),
        response.updatedGrade
      );
      res.json({ ...response, snapshot, clip });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/export/video', async (req, res) => {
    try {
      const body = req.body as ExportVideoRequest;
      const clip = store.clips.get(body.clipId);
      if (!clip) {
        res.status(404).json({ error: 'Clip not found' });
        return;
      }
      const ext = body.format === 'mov-prores' ? '.mov' : '.mp4';
      const base = path.basename(clip.name, path.extname(clip.name)).replace(/[^a-zA-Z0-9_-]/g, '_');
      const jobId = `exp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const outFile = body.outputPath || path.join(store.exportsDir, `${base}_MaraRang_${jobId}${ext}`);

      const job = {
        id: jobId,
        clipId: clip.id,
        status: 'running' as const,
        progress: 1,
        outputPath: outFile,
      };
      store.exportJobs.set(jobId, job);

      const creativeLut = store.getLutById(body.grade.lutId);
      const meta = await probeVideo(clip.originalPath);

      void exportGradedVideo(
        clip.originalPath,
        outFile,
        meta,
        body,
        creativeLut,
        store.exportsDir,
        (pct) => {
          const j = store.exportJobs.get(jobId);
          if (j) j.progress = pct;
        }
      )
        .then(({ outputPath, cubePath }) => {
          const j = store.exportJobs.get(jobId);
          if (j) {
            j.status = 'completed';
            j.progress = 100;
            j.outputPath = outputPath;
            j.cubePath = cubePath;
            j.downloadUrl = `/api/export/download/${jobId}`;
          }
        })
        .catch((err) => {
          const j = store.exportJobs.get(jobId);
          if (j) {
            j.status = 'failed';
            j.error = err instanceof Error ? err.message : String(err);
          }
        });

      res.json({ job });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/export/status/:jobId', (req, res) => {
    const job = store.exportJobs.get(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: 'Export job not found' });
      return;
    }
    res.json({ job });
  });

  app.get('/api/export/download/:jobId', async (req, res) => {
    const job = store.exportJobs.get(req.params.jobId);
    if (!job || !job.outputPath || job.status !== 'completed') {
      res.status(404).json({ error: 'Export output not ready' });
      return;
    }
    if (!fs.existsSync(job.outputPath)) {
      res.status(404).json({ error: 'Export file missing on disk' });
      return;
    }
    const filename = path.basename(job.outputPath);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.sendFile(path.resolve(job.outputPath), { dotfiles: 'allow' });
  });

  app.get('/api/media/thumb/:clipId/:file', (req, res) => {
    const safeClip = path.basename(req.params.clipId);
    const safeFile = path.basename(req.params.file);
    const target = path.resolve(path.join(store.thumbDir, safeClip, safeFile));
    if (!fs.existsSync(target)) {
      res.status(404).end();
      return;
    }
    res.sendFile(target, { dotfiles: 'allow' });
  });

  // HTTP Range Streaming for smooth <video> playback + seeking in WebGL2
  app.get('/api/media/video/:clipId', async (req, res) => {
    const clip = store.clips.get(req.params.clipId);
    if (!clip) {
      res.status(404).end();
      return;
    }
    const videoPath = playbackPathByClipId.get(clip.id) || clip.originalPath;
    if (!fs.existsSync(videoPath)) {
      res.status(404).end();
      return;
    }
    const stat = await fsp.stat(videoPath);
    const fileSize = stat.size;
    const range = req.headers.range;
    const ext = path.extname(videoPath).toLowerCase();
    const contentType = ext === '.webm' ? 'video/webm' : 'video/mp4';

    if (range) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
      const chunksize = end - start + 1;
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${fileSize}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunksize,
        'Content-Type': contentType,
      });
      fs.createReadStream(videoPath, { start, end }).pipe(res);
    } else {
      res.writeHead(200, {
        'Content-Length': fileSize,
        'Content-Type': contentType,
      });
      fs.createReadStream(videoPath).pipe(res);
    }
  });

  return app;
}

export async function startServer(port = Number(process.env.MARA_RANG_PORT || 5180)) {
  const app = await createServerApp();
  return new Promise<import('node:http').Server>((resolve) => {
    const server = app.listen(port, '127.0.0.1', () => {
      console.log(`[Mara Rang Engine] listening on http://127.0.0.1:${port}`);
      resolve(server);
    });
  });
}

// Start directly when invoked as entry script
const isMain = process.argv[1] && path.resolve(process.argv[1]).endsWith(path.join('server', 'index.ts'));
if (isMain || process.env.MARA_RANG_STANDALONE === '1') {
  void startServer();
}
