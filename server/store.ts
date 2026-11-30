import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import type { ColorGradeParams, LookSnapshot, Lut3D, VideoClipInfo } from '../shared/types.ts';
import { BUILTIN_LUTS } from '../shared/cinemaLuts.ts';
import { createDefaultGrade } from '../shared/gradeDefaults.ts';

export interface ExportJobState {
  id: string;
  clipId: string;
  status: 'running' | 'completed' | 'failed';
  progress: number;
  outputPath?: string;
  cubePath?: string;
  downloadUrl?: string;
  error?: string;
}

class StudioStore {
  public readonly workspaceDir: string;
  public readonly uploadsDir: string;
  public readonly proxyDir: string;
  public readonly thumbDir: string;
  public readonly samplesDir: string;
  public readonly exportsDir: string;
  public readonly lutsDir: string;

  public clips = new Map<string, VideoClipInfo>();
  public customLuts = new Map<string, Lut3D>();
  public exportJobs = new Map<string, ExportJobState>();

  constructor() {
    this.workspaceDir = path.join(os.homedir(), '.mara-rang');
    this.uploadsDir = path.join(this.workspaceDir, 'uploads');
    this.proxyDir = path.join(this.workspaceDir, 'proxies');
    this.thumbDir = path.join(this.workspaceDir, 'thumbs');
    this.samplesDir = path.join(this.workspaceDir, 'samples');
    this.exportsDir = path.join(this.workspaceDir, 'exports');
    this.lutsDir = path.join(this.workspaceDir, 'luts');
  }

  async init(): Promise<void> {
    await Promise.all([
      fs.mkdir(this.workspaceDir, { recursive: true }),
      fs.mkdir(this.uploadsDir, { recursive: true }),
      fs.mkdir(this.proxyDir, { recursive: true }),
      fs.mkdir(this.thumbDir, { recursive: true }),
      fs.mkdir(this.samplesDir, { recursive: true }),
      fs.mkdir(this.exportsDir, { recursive: true }),
      fs.mkdir(this.lutsDir, { recursive: true }),
    ]);
  }

  getLutById(id: string | null): Lut3D | null {
    if (!id) return null;
    const builtin = BUILTIN_LUTS.find((l) => l.id === id);
    if (builtin) return builtin;
    return this.customLuts.get(id) ?? null;
  }

  getAllLuts(): Lut3D[] {
    return [...BUILTIN_LUTS, ...this.customLuts.values()];
  }

  addSnapshot(
    clipId: string,
    name: string,
    source: LookSnapshot['source'],
    summary: string,
    grade: ColorGradeParams
  ): LookSnapshot | null {
    const clip = this.clips.get(clipId);
    if (!clip) return null;
    const snap: LookSnapshot = {
      id: `snap_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name,
      timestamp: Date.now(),
      source,
      summary,
      grade: structuredClone(grade),
    };
    clip.snapshots = [snap, ...clip.snapshots].slice(0, 30);
    clip.grade = structuredClone(grade);
    return snap;
  }

  createInitialClip(partial: Omit<VideoClipInfo, 'grade' | 'snapshots'>): VideoClipInfo {
    const baseGrade = createDefaultGrade();
    const initialSnap: LookSnapshot = {
      id: `snap_init_${Date.now()}`,
      name: 'Original Baseline',
      timestamp: Date.now(),
      source: 'manual',
      summary: 'Unmodified camera baseline',
      grade: structuredClone(baseGrade),
    };
    return {
      ...partial,
      grade: baseGrade,
      snapshots: [initialSnap],
    };
  }
}

export const store = new StudioStore();
