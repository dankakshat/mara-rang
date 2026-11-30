import type {
  AgentRunRequest,
  AgentRunResponse,
  ClipTelemetry,
  ColorGradeParams,
  ExportVideoRequest,
  LookSnapshot,
  Lut3D,
  LutSummary,
  VideoClipInfo,
} from '../../shared/types.ts';

declare global {
  interface Window {
    maraRangDesktop?: {
      isElectron: boolean;
      platform: string;
      apiBaseUrl: string;
      openVideoDialog: () => Promise<string | null>;
      openLutDialog: () => Promise<string | null>;
      saveExportDialog: (defaultName: string) => Promise<string | null>;
      windowMinimize: () => void;
      windowMaximize: () => void;
      windowClose: () => void;
    };
  }
}

export function getApiBase(): string {
  if (typeof window !== 'undefined' && window.maraRangDesktop?.apiBaseUrl) {
    return window.maraRangDesktop.apiBaseUrl;
  }
  if (typeof window !== 'undefined' && window.location.protocol === 'file:') {
    return 'http://127.0.0.1:5180';
  }
  return '';
}

export function resolveMediaUrl(urlPath: string): string {
  if (!urlPath) return '';
  if (urlPath.startsWith('http://') || urlPath.startsWith('https://') || urlPath.startsWith('data:')) {
    return urlPath;
  }
  const base = getApiBase();
  return `${base}${urlPath}`;
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${getApiBase()}${url}`, init);
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (data?.error) msg = String(data.error);
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export interface LibraryResponse {
  clips: VideoClipInfo[];
  luts: LutSummary[];
  presets: Array<{
    id: string;
    name: string;
    tag: string;
    description: string;
    swatch: [string, string, string];
  }>;
}

export const studioApi = {
  health: () =>
    apiJson<{ ok: boolean; app: string; workspaceDir: string; clipCount: number; geminiEnvConfigured: boolean }>(
      '/api/health'
    ),

  getLibrary: () => apiJson<LibraryResponse>('/api/library'),

  loadDemoClips: () =>
    apiJson<{ clips: VideoClipInfo[] }>('/api/clips/demo', { method: 'POST' }),

  importClipPath: (filePath: string) =>
    apiJson<{ clip: VideoClipInfo }>('/api/clips/import-path', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: filePath }),
    }),

  uploadClipFile: async (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return apiJson<{ clip: VideoClipInfo }>('/api/clips/upload', {
      method: 'POST',
      body: fd,
    });
  },

  saveGrade: (clipId: string, grade: ColorGradeParams) =>
    apiJson<{ clip: VideoClipInfo }>(`/api/clips/${clipId}/grade`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ grade }),
    }),

  saveSnapshot: (
    clipId: string,
    name: string,
    source: LookSnapshot['source'],
    summary: string,
    grade: ColorGradeParams
  ) =>
    apiJson<{ snapshot: LookSnapshot; clip: VideoClipInfo }>(`/api/clips/${clipId}/snapshots`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, source, summary, grade }),
    }),

  applyPreset: (clipId: string, presetId: string) =>
    apiJson<{ grade: ColorGradeParams; snapshot: LookSnapshot; clip: VideoClipInfo }>(
      `/api/clips/${clipId}/preset`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ presetId }),
      }
    ),

  inspectTelemetry: (clipId: string, timecode: number) =>
    apiJson<{ telemetry: ClipTelemetry }>(`/api/clips/${clipId}/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ timecode }),
    }),

  autoBalance: (clipId: string, timecode: number, grade: ColorGradeParams) =>
    apiJson<{
      grade: ColorGradeParams;
      explanation: string;
      telemetry: ClipTelemetry;
      snapshot: LookSnapshot;
    }>(`/api/clips/${clipId}/auto-balance`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ timecode, grade }),
    }),

  matchReference: (
    clipId: string,
    timecode: number,
    grade: ColorGradeParams,
    opts: { referenceImageBase64?: string; referenceClipId?: string }
  ) =>
    apiJson<{ grade: ColorGradeParams; summary: string; snapshot: LookSnapshot }>(
      `/api/clips/${clipId}/match-reference`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timecode, grade, ...opts }),
      }
    ),

  runAgent: (payload: AgentRunRequest) =>
    apiJson<AgentRunResponse & { snapshot?: LookSnapshot; clip?: VideoClipInfo }>(
      '/api/agent/run',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    ),

  getLut: (lutId: string) => apiJson<Lut3D>(`/api/luts/${lutId}`),

  importLutFile: async (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return apiJson<Lut3D>('/api/luts/import', { method: 'POST', body: fd });
  },

  importLutPath: (filePath: string) =>
    apiJson<Lut3D>('/api/luts/import-path', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: filePath }),
    }),

  importLutText: (name: string, text: string) =>
    apiJson<Lut3D>('/api/luts/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, text }),
    }),

  exportCubeLut: async (grade: ColorGradeParams, title: string) => {
    const res = await fetch(`${getApiBase()}/api/luts/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ grade, title }),
    });
    if (!res.ok) throw new Error('Failed to export .cube LUT');
    return res.text();
  },

  startVideoExport: (req: ExportVideoRequest) =>
    apiJson<{
      job: {
        id: string;
        status: 'running' | 'completed' | 'failed';
        progress: number;
        outputPath?: string;
        downloadUrl?: string;
        error?: string;
      };
    }>('/api/export/video', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
    }),

  getExportStatus: (jobId: string) =>
    apiJson<{
      job: {
        id: string;
        status: 'running' | 'completed' | 'failed';
        progress: number;
        outputPath?: string;
        downloadUrl?: string;
        error?: string;
      };
    }>(`/api/export/status/${jobId}`),
};
