import React, { useEffect, useState } from 'react';
import { CheckCircle2, Download, FileCode2, Film, Loader2, X } from 'lucide-react';
import type { ColorGradeParams, ExportVideoRequest, VideoClipInfo } from '../../shared/types.ts';
import { getApiBase, studioApi } from '../api/studioClient.ts';

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  clip: VideoClipInfo | null;
  grade: ColorGradeParams;
}

export const ExportModal: React.FC<ExportModalProps> = ({ open, onClose, clip, grade }) => {
  const [format, setFormat] = useState<ExportVideoRequest['format']>('mp4-h264');
  const [quality, setQuality] = useState<ExportVideoRequest['quality']>('high');
  const [jobId, setJobId] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState<'idle' | 'running' | 'completed' | 'failed'>('idle');
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [outputPath, setOutputPath] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!jobId || status !== 'running') return;
    const timer = window.setInterval(async () => {
      try {
        const res = await studioApi.getExportStatus(jobId);
        setProgress(res.job.progress);
        if (res.job.status === 'completed') {
          setStatus('completed');
          setDownloadUrl(res.job.downloadUrl ?? null);
          setOutputPath(res.job.outputPath ?? null);
          window.clearInterval(timer);
        } else if (res.job.status === 'failed') {
          setStatus('failed');
          setErrorMsg(res.job.error || 'Render failed');
          window.clearInterval(timer);
        }
      } catch (err) {
        setStatus('failed');
        setErrorMsg(err instanceof Error ? err.message : String(err));
        window.clearInterval(timer);
      }
    }, 500);
    return () => window.clearInterval(timer);
  }, [jobId, status]);

  if (!open || !clip) return null;

  const startRender = async () => {
    setErrorMsg(null);
    setProgress(1);
    setStatus('running');
    try {
      let chosenPath: string | undefined;
      if (window.maraRangDesktop?.isElectron) {
        const ext = format === 'mov-prores' ? '.mov' : '.mp4';
        const base = clip.name.replace(/\.[^.]+$/, '');
        const picked = await window.maraRangDesktop.saveExportDialog(`${base}_MaraRang${ext}`);
        if (picked) chosenPath = picked;
      }
      const res = await studioApi.startVideoExport({
        clipId: clip.id,
        grade,
        format,
        quality,
        outputPath: chosenPath,
      });
      setJobId(res.job.id);
    } catch (err) {
      setStatus('failed');
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const downloadCubeLut = async () => {
    const title = `${clip.name.replace(/\.[^.]+$/, '')}_MaraRang`;
    const cubeText = await studioApi.exportCubeLut(grade, title);
    const blob = new Blob([cubeText], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${title}.cube`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-2xl border border-white/12 bg-[#12121a] p-5 shadow-2xl space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Film className="h-4 w-4 text-rose-400" />
            <h2 className="text-sm font-semibold text-white">Export Graded Master &amp; LUT</h2>
          </div>
          <button type="button" onClick={onClose} className="text-zinc-400 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="rounded-lg border border-white/8 bg-[#0b0b10] p-3 text-xs text-zinc-300 space-y-1">
          <div className="font-medium text-white truncate">{clip.name}</div>
          <div className="text-[11px] text-zinc-400">
            Source: {clip.width}x{clip.height} · {clip.fps}fps · {clip.codec}
          </div>
          <div className="text-[11px] text-zinc-500">
            Bakes 33³ tetrahedral 3D LUT + grain/vignette via FFmpeg 8
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 text-xs">
          <div className="space-y-1">
            <label className="text-[11px] text-zinc-400">Codec / Container</label>
            <select
              value={format}
              onChange={(e) => setFormat(e.target.value as ExportVideoRequest['format'])}
              className="w-full rounded-lg border border-white/10 bg-[#191924] px-2.5 py-2 text-zinc-100 outline-none"
            >
              <option value="mp4-h264">MP4 (H.264 Universal)</option>
              <option value="mp4-h265">MP4 (H.265 HEVC)</option>
              <option value="mov-prores">MOV (ProRes 422 HQ)</option>
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-[11px] text-zinc-400">Render Quality</label>
            <select
              value={quality}
              onChange={(e) => setQuality(e.target.value as ExportVideoRequest['quality'])}
              className="w-full rounded-lg border border-white/10 bg-[#191924] px-2.5 py-2 text-zinc-100 outline-none"
            >
              <option value="fast-preview">Fast Preview</option>
              <option value="high">High (CRF 17)</option>
              <option value="master">Master (CRF 13)</option>
            </select>
          </div>
        </div>

        {status === 'running' && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs text-zinc-300">
              <span className="inline-flex items-center gap-1.5">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-rose-400" />
                Rendering with FFmpeg...
              </span>
              <span className="font-mono">{progress}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full bg-gradient-to-r from-rose-500 to-amber-500 transition-all"
                style={{ width: `${progress}%` }}
              />
            </div>
          </div>
        )}

        {status === 'completed' && (
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200 space-y-1.5">
            <div className="flex items-center gap-1.5 font-semibold">
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              Export Complete!
            </div>
            {outputPath && <div className="text-[10px] text-emerald-300/80 break-all">{outputPath}</div>}
            {downloadUrl && (
              <a
                href={`${getApiBase()}${downloadUrl}`}
                download
                className="inline-flex items-center gap-1.5 rounded bg-emerald-500 px-3 py-1 text-[11px] font-semibold text-zinc-950 hover:bg-emerald-400"
              >
                <Download className="h-3.5 w-3.5" />
                Download Video
              </a>
            )}
          </div>
        )}

        {status === 'failed' && errorMsg && (
          <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 p-2.5 text-xs text-rose-200">
            {errorMsg}
          </div>
        )}

        <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/8">
          <button
            type="button"
            onClick={downloadCubeLut}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-white/5 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-white/10"
          >
            <FileCode2 className="h-3.5 w-3.5 text-amber-400" />
            Export .cube LUT
          </button>

          <button
            type="button"
            onClick={startRender}
            disabled={status === 'running'}
            className="inline-flex items-center gap-1.5 rounded-lg bg-rose-500 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-400 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            Render Video
          </button>
        </div>
      </div>
    </div>
  );
};
