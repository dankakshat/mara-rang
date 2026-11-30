import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Server } from 'node:http';
import fs from 'node:fs/promises';
import { startServer } from '../server/index.ts';
import { createDefaultGrade } from '../shared/gradeDefaults.ts';

let server: Server;
const TEST_PORT = 5197;
const BASE = `http://127.0.0.1:${TEST_PORT}`;

beforeAll(async () => {
  server = await startServer(TEST_PORT);
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('Mara Rang Studio API & FFmpeg Pipeline', () => {
  it('generates FFmpeg demo clips, inspects telemetry, runs AI colorist, and exports .cube + MP4', async () => {
    const health = await fetch(`${BASE}/api/health`).then((r) => r.json());
    expect(health.ok).toBe(true);

    // 1. Demo clip generation via FFmpeg
    const demoRes = await fetch(`${BASE}/api/clips/demo`, { method: 'POST' }).then((r) => r.json());
    expect(demoRes.clips.length).toBe(3);
    const clip = demoRes.clips[0];
    expect(clip.width).toBe(1280);
    expect(clip.height).toBe(720);

    // 1b. Verify generated clip thumbnail actually serves HTTP 200
    const thumbRes = await fetch(`${BASE}${clip.thumbnailUrls[0]}`);
    expect(thumbRes.status).toBe(200);

    // 2. Telemetry analysis
    const teleRes = await fetch(`${BASE}/api/clips/${clip.id}/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ timecode: 0.5 }),
    }).then((r) => r.json());
    expect(teleRes.telemetry.p50Luma).toBeGreaterThan(0);
    expect(teleRes.telemetry.dominantColors.length).toBeGreaterThan(0);

    // 3. AI Colorist Harness (Local Engine)
    const agentRes = await fetch(`${BASE}/api/agent/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clipId: clip.id,
        prompt: 'Apply Kodak 2383 cinema look with subtle halation and grain',
        currentGrade: createDefaultGrade(),
        timecode: 0.5,
      }),
    }).then((r) => r.json());
    expect(agentRes.toolTraces.length).toBeGreaterThanOrEqual(2);
    expect(agentRes.updatedGrade.lutId).toBe('kodak-2383-print');
    expect(agentRes.updatedGrade.film.halation).toBeGreaterThan(0);

    // 3b. Verify "Teal & Orange cinema" maps to Teal & Orange (not Kodak generic cinema)
    const tealRes = await fetch(`${BASE}/api/agent/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clipId: clip.id,
        prompt: 'Teal & Orange cinema',
        currentGrade: createDefaultGrade(),
        timecode: 0.5,
      }),
    }).then((r) => r.json());
    expect(tealRes.updatedGrade.lutId).toBe('teal-orange-cinema');

    // 4. Export .cube LUT
    const cubeText = await fetch(`${BASE}/api/luts/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ grade: agentRes.updatedGrade, title: 'VerifyExport' }),
    }).then((r) => r.text());
    expect(cubeText).toContain('LUT_3D_SIZE 33');

    // 5. Render real graded MP4 via FFmpeg
    const expStart = await fetch(`${BASE}/api/export/video`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clipId: clip.id,
        grade: agentRes.updatedGrade,
        format: 'mp4-h264',
        quality: 'fast-preview',
        trimStart: 0,
        trimEnd: 1.0,
      }),
    }).then((r) => r.json());
    expect(expStart.job.id).toBeTruthy();

    let finalJob = expStart.job;
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 250));
      const st = await fetch(`${BASE}/api/export/status/${expStart.job.id}`).then((r) => r.json());
      finalJob = st.job;
      if (finalJob.status === 'completed' || finalJob.status === 'failed') break;
    }
    expect(finalJob.status).toBe('completed');
    const stat = await fs.stat(finalJob.outputPath);
    expect(stat.size).toBeGreaterThan(5000);
    const dlRes = await fetch(`${BASE}${finalJob.downloadUrl}`);
    expect(dlRes.status).toBe(200);
  }, 45000);
});
