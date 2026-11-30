import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  Camera,
  Columns2,
  Eye,
  MapPin,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  SplitSquareHorizontal,
  SquareDashedMousePointer,
  Trash2,
} from 'lucide-react';
import type { ColorGradeParams, FrameMarkup, Lut3D, VideoClipInfo } from '../../shared/types.ts';
import { WebGLColorGrader } from '../engine/webglGrader.ts';
import { resolveMediaUrl } from '../api/studioClient.ts';

interface GradingViewportProps {
  clip: VideoClipInfo | null;
  grade: ColorGradeParams;
  activeLut: Lut3D | null;
  referenceImage: string | null;
  markups: FrameMarkup[];
  onChangeMarkups: (next: FrameMarkup[]) => void;
  glCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  timecode: number;
  onTimecodeChange: (sec: number) => void;
  onRenderTick: () => void;
  onQuickSnapshot: () => void;
}

function formatTimecode(sec: number, fps = 30): string {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const secs = Math.floor(s % 60);
  const frames = Math.floor((s - Math.floor(s)) * fps);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}:${String(frames).padStart(2, '0')}`;
}

export const GradingViewport: React.FC<GradingViewportProps> = ({
  clip,
  grade,
  activeLut,
  referenceImage,
  markups,
  onChangeMarkups,
  glCanvasRef,
  timecode,
  onTimecodeChange,
  onRenderTick,
  onQuickSnapshot,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const graderRef = useRef<WebGLColorGrader | null>(null);
  const overlayRef = useRef<HTMLDivElement>(null);

  const [playing, setPlaying] = useState(false);
  const [bypassGrade, setBypassGrade] = useState(false);
  const [splitEnabled, setSplitEnabled] = useState(false);
  const [wipePos, setWipePos] = useState(0.5);
  const [sideBySideRef, setSideBySideRef] = useState(false);
  const [markupMode, setMarkupMode] = useState<'none' | 'box' | 'pin'>('none');
  const [draftBox, setDraftBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [draggingWipe, setDraggingWipe] = useState(false);

  // Initialize WebGL2 Grader once canvas mounts
  useEffect(() => {
    const canvas = glCanvasRef.current;
    if (!canvas) return;
    if (!graderRef.current) {
      graderRef.current = new WebGLColorGrader(canvas);
    }
  }, [glCanvasRef]);

  // Reusable immediate frame render function
  const renderNow = useCallback(() => {
    const video = videoRef.current;
    const grader = graderRef.current;
    if (!video || !grader || video.readyState < 2) return;
    if (bypassGrade) {
      grader.renderFrame(video, grade, {
        splitEnabled: true,
        wipePos: 1.0,
        activeLut: null,
      });
    } else {
      grader.renderFrame(video, grade, {
        splitEnabled,
        wipePos,
        activeLut,
      });
    }
    onRenderTick();
  }, [grade, activeLut, bypassGrade, splitEnabled, wipePos, onRenderTick]);

  // Continuous render loop synchronized with video playback or slider tweaks
  useEffect(() => {
    let rafId = 0;
    let lastScopeTick = 0;

    const renderLoop = (now: number) => {
      const video = videoRef.current;
      const grader = graderRef.current;
      if (video && grader && video.readyState >= 2) {
        if (bypassGrade) {
          grader.renderFrame(video, grade, {
            splitEnabled: true,
            wipePos: 1.0,
            activeLut: null,
          });
        } else {
          grader.renderFrame(video, grade, {
            splitEnabled,
            wipePos,
            activeLut,
          });
        }
        // Throttle live scopes update to ~12fps while playing, immediate on static edits
        if (!playing || now - lastScopeTick > 80) {
          lastScopeTick = now;
          onRenderTick();
        }
      }
      if (playing) {
        rafId = requestAnimationFrame(renderLoop);
      }
    };

    rafId = requestAnimationFrame(renderLoop);
    return () => cancelAnimationFrame(rafId);
  }, [clip?.id, grade, activeLut, playing, bypassGrade, splitEnabled, wipePos, onRenderTick]);

  // Sync video source when clip changes
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !clip) return;
    setPlaying(false);
    video.src = resolveMediaUrl(clip.playbackUrl);
    video.load();
  }, [clip?.id, clip?.playbackUrl]);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video || !clip) return;
    if (video.paused) {
      void video.play();
      setPlaying(true);
    } else {
      video.pause();
      setPlaying(false);
    }
  }, [clip]);

  const stepFrame = useCallback(
    (deltaFrames: number) => {
      const video = videoRef.current;
      if (!video || !clip) return;
      video.pause();
      setPlaying(false);
      const step = 1 / Math.max(1, clip.fps);
      const next = Math.max(0, Math.min(clip.duration, video.currentTime + deltaFrames * step));
      video.currentTime = next;
      onTimecodeChange(next);
    },
    [clip, onTimecodeChange]
  );

  // Keyboard shortcuts: Space = play/pause, \ = hold/toggle bypass, Left/Right = frame step
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === '\\') {
        setBypassGrade(true);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepFrame(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepFrame(1);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === '\\') setBypassGrade(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [togglePlay, stepFrame]);

  const getNormCoords = (clientX: number, clientY: number) => {
    const el = overlayRef.current;
    if (!el) return { x: 0.5, y: 0.5 };
    const r = el.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (clientX - r.left) / r.width)),
      y: Math.max(0, Math.min(1, (clientY - r.top) / r.height)),
    };
  };

  const handleOverlayPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingWipe) return;
    if (markupMode === 'none') return;
    const { x, y } = getNormCoords(e.clientX, e.clientY);

    if (markupMode === 'pin') {
      const label = window.prompt('Label this frame pin (e.g. Skin Tone, Sky, Jacket):', 'Skin / Subject');
      if (!label) return;
      const next: FrameMarkup = {
        id: `mk_${Date.now()}`,
        kind: 'pin',
        x,
        y,
        label,
        color: '#f43f5e',
      };
      onChangeMarkups([...markups, next]);
      setMarkupMode('none');
      return;
    }

    if (markupMode === 'box') {
      setDraftBox({ x0: x, y0: y, x1: x, y1: y });
      e.currentTarget.setPointerCapture(e.pointerId);
    }
  };

  const handleOverlayPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingWipe) {
      const { x } = getNormCoords(e.clientX, e.clientY);
      setWipePos(x);
      return;
    }
    if (draftBox && e.buttons === 1) {
      const { x, y } = getNormCoords(e.clientX, e.clientY);
      setDraftBox((prev) => (prev ? { ...prev, x1: x, y1: y } : null));
    }
  };

  const handleOverlayPointerUp = () => {
    if (draggingWipe) {
      setDraggingWipe(false);
      return;
    }
    if (!draftBox) return;
    const x = Math.min(draftBox.x0, draftBox.x1);
    const y = Math.min(draftBox.y0, draftBox.y1);
    const w = Math.abs(draftBox.x1 - draftBox.x0);
    const h = Math.abs(draftBox.y1 - draftBox.y0);
    setDraftBox(null);
    if (w < 0.02 || h < 0.02) return;
    const label = window.prompt('Label this marked region (e.g. Background, Face, Highlight):', 'Subject');
    if (!label) return;
    onChangeMarkups([
      ...markups,
      {
        id: `mk_${Date.now()}`,
        kind: 'box',
        x,
        y,
        w,
        h,
        label,
        color: '#f59e0b',
      },
    ]);
    setMarkupMode('none');
  };

  return (
    <div className="flex flex-col flex-1 min-h-0 rounded-xl border border-white/8 bg-[#0d0d13] overflow-hidden">
      {/* Top Viewport Toolbar */}
      <div className="flex items-center justify-between border-b border-white/8 bg-[#111118] px-3 py-1.5 text-xs">
        <div className="flex items-center gap-2">
          <span className="font-mono text-[11px] text-zinc-400">
            {clip ? `${clip.name} · ${clip.width}x${clip.height} · ${clip.fps}fps` : 'No clip loaded'}
          </span>
          {grade.lutName && (
            <span className="rounded-full bg-rose-500/15 border border-rose-500/30 px-2 py-0.5 text-[10px] font-medium text-rose-300">
              LUT: {grade.lutName}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSplitEnabled((v) => !v)}
            className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition ${
              splitEnabled
                ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                : 'bg-white/5 text-zinc-300 hover:bg-white/10'
            }`}
            title="Before / After Split Wipe"
          >
            <SplitSquareHorizontal className="h-3.5 w-3.5" />
            Wipe
          </button>

          {referenceImage && (
            <button
              type="button"
              onClick={() => setSideBySideRef((v) => !v)}
              className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition ${
                sideBySideRef
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                  : 'bg-white/5 text-zinc-300 hover:bg-white/10'
              }`}
              title="Compare side-by-side with Reference Still"
            >
              <Columns2 className="h-3.5 w-3.5" />
              Ref Split
            </button>
          )}

          <button
            type="button"
            onMouseDown={() => setBypassGrade(true)}
            onMouseUp={() => setBypassGrade(false)}
            onMouseLeave={() => setBypassGrade(false)}
            onClick={() => setBypassGrade((v) => !v)}
            className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition ${
              bypassGrade
                ? 'bg-amber-500 text-zinc-950'
                : 'bg-white/5 text-zinc-300 hover:bg-white/10'
            }`}
            title="Toggle Original Bypass (Shortcut: hold \\)"
          >
            <Eye className="h-3.5 w-3.5" />
            {bypassGrade ? 'Original' : 'Bypass'}
          </button>

          <div className="mx-1 h-4 w-px bg-white/10" />

          <button
            type="button"
            onClick={() => setMarkupMode((m) => (m === 'box' ? 'none' : 'box'))}
            className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition ${
              markupMode === 'box'
                ? 'bg-amber-500 text-zinc-950'
                : 'bg-white/5 text-zinc-300 hover:bg-white/10'
            }`}
            title="Draw Region Box for AI Colorist"
          >
            <SquareDashedMousePointer className="h-3.5 w-3.5" />
            Box
          </button>
          <button
            type="button"
            onClick={() => setMarkupMode((m) => (m === 'pin' ? 'none' : 'pin'))}
            className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition ${
              markupMode === 'pin'
                ? 'bg-rose-500 text-white'
                : 'bg-white/5 text-zinc-300 hover:bg-white/10'
            }`}
            title="Drop Region Pin for AI Colorist"
          >
            <MapPin className="h-3.5 w-3.5" />
            Pin
          </button>
          {markups.length > 0 && (
            <button
              type="button"
              onClick={() => onChangeMarkups([])}
              className="inline-flex items-center gap-1 rounded bg-white/5 px-1.5 py-1 text-[11px] text-zinc-400 hover:text-rose-400"
              title="Clear frame markups"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Main WebGL2 Viewport Area */}
      <div className="relative flex-1 min-h-0 flex items-center justify-center bg-[#060609] p-2 overflow-hidden">
        <video
          ref={videoRef}
          crossOrigin="anonymous"
          playsInline
          onLoadedMetadata={() => {
            const v = videoRef.current;
            if (v && v.currentTime === 0 && v.duration > 0.05) {
              v.currentTime = 0.04;
            }
          }}
          onLoadedData={() => {
            renderNow();
            requestAnimationFrame(() => renderNow());
          }}
          onCanPlay={() => {
            renderNow();
          }}
          onSeeked={() => {
            if (videoRef.current) onTimecodeChange(videoRef.current.currentTime);
            renderNow();
          }}
          onTimeUpdate={() => {
            if (videoRef.current) onTimecodeChange(videoRef.current.currentTime);
          }}
          onEnded={() => setPlaying(false)}
          className="hidden"
        />

        <div
          className={`grid h-full w-full place-items-center gap-2 ${
            sideBySideRef && referenceImage ? 'grid-cols-2' : 'grid-cols-1'
          }`}
        >
          {/* Graded WebGL2 Canvas + Markup / Wipe Overlay */}
          <div className="relative flex h-full w-full items-center justify-center overflow-hidden">
            <canvas
              ref={glCanvasRef}
              className="max-h-full max-w-full rounded border border-white/10 object-contain shadow-2xl"
            />

            {/* Interactive Overlay positioned over rendered area */}
            <div
              ref={overlayRef}
              onPointerDown={handleOverlayPointerDown}
              onPointerMove={handleOverlayPointerMove}
              onPointerUp={handleOverlayPointerUp}
              className={`absolute inset-0 ${
                markupMode !== 'none' ? 'cursor-crosshair' : 'pointer-events-auto'
              }`}
            >
              {/* Split Wipe Handle */}
              {splitEnabled && !bypassGrade && (
                <div
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setDraggingWipe(true);
                    e.currentTarget.setPointerCapture(e.pointerId);
                  }}
                  style={{ left: `${wipePos * 100}%` }}
                  className="absolute top-0 bottom-0 w-0.5 bg-rose-400 cursor-ew-resize shadow-[0_0_12px_rgba(244,63,94,0.9)]"
                >
                  <div className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-rose-300 bg-zinc-950/90 px-1.5 py-0.5 text-[9px] font-mono text-rose-200 whitespace-nowrap">
                    RAW | RANG
                  </div>
                </div>
              )}

              {/* Draft markup box */}
              {draftBox && (
                <div
                  className="absolute border-2 border-dashed border-amber-400 bg-amber-400/15"
                  style={{
                    left: `${Math.min(draftBox.x0, draftBox.x1) * 100}%`,
                    top: `${Math.min(draftBox.y0, draftBox.y1) * 100}%`,
                    width: `${Math.abs(draftBox.x1 - draftBox.x0) * 100}%`,
                    height: `${Math.abs(draftBox.y1 - draftBox.y0) * 100}%`,
                  }}
                />
              )}

              {/* Existing Scarlet-style Markups */}
              {markups.map((m) =>
                m.kind === 'box' ? (
                  <div
                    key={m.id}
                    className="absolute border-2 border-amber-400 bg-amber-400/10 rounded-sm"
                    style={{
                      left: `${m.x * 100}%`,
                      top: `${m.y * 100}%`,
                      width: `${(m.w ?? 0.1) * 100}%`,
                      height: `${(m.h ?? 0.1) * 100}%`,
                    }}
                  >
                    <span className="absolute -top-5 left-0 rounded bg-amber-400 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-950 whitespace-nowrap">
                      {m.label}
                    </span>
                  </div>
                ) : (
                  <div
                    key={m.id}
                    className="absolute -translate-x-1/2 -translate-y-1/2 flex items-center gap-1"
                    style={{ left: `${m.x * 100}%`, top: `${m.y * 100}%` }}
                  >
                    <div className="h-3.5 w-3.5 rounded-full border-2 border-white bg-rose-500 shadow" />
                    <span className="rounded bg-rose-500 px-1.5 py-0.5 text-[10px] font-semibold text-white whitespace-nowrap shadow">
                      {m.label}
                    </span>
                  </div>
                )
              )}
            </div>
          </div>

          {/* Optional Reference Side-by-Side Still */}
          {sideBySideRef && referenceImage && (
            <div className="relative flex h-full w-full items-center justify-center overflow-hidden rounded border border-amber-500/30 bg-black/50 p-1">
              <img
                src={referenceImage}
                alt="Reference Still"
                className="max-h-full max-w-full object-contain rounded"
              />
              <span className="absolute top-2 left-2 rounded bg-amber-500/90 px-2 py-0.5 text-[10px] font-bold text-zinc-950">
                REFERENCE STILL
              </span>
            </div>
          )}
        </div>

        {!clip && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-zinc-400">
            <span className="text-sm font-medium">Load a video or click &quot;Load Demo Clips&quot; in the timeline</span>
          </div>
        )}
      </div>

      {/* Transport & Scrub Bar */}
      <div className="flex items-center gap-3 border-t border-white/8 bg-[#111118] px-3 py-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => stepFrame(-1)}
            disabled={!clip}
            className="rounded p-1.5 text-zinc-300 hover:bg-white/10 disabled:opacity-40"
            title="Previous frame (Left Arrow)"
          >
            <SkipBack className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={togglePlay}
            disabled={!clip}
            className="rounded-full bg-rose-500 p-1.5 text-white hover:bg-rose-400 disabled:opacity-40 shadow-sm shadow-rose-500/30"
            title="Play / Pause (Space)"
          >
            {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => stepFrame(1)}
            disabled={!clip}
            className="rounded p-1.5 text-zinc-300 hover:bg-white/10 disabled:opacity-40"
            title="Next frame (Right Arrow)"
          >
            <SkipForward className="h-3.5 w-3.5" />
          </button>
        </div>

        <span className="font-mono text-[11px] text-rose-300 min-w-[68px]">
          {formatTimecode(timecode, clip?.fps ?? 30)}
        </span>

        <input
          type="range"
          min={0}
          max={clip?.duration ?? 1}
          step={0.01}
          value={Math.min(timecode, clip?.duration ?? 1)}
          disabled={!clip}
          onChange={(e) => {
            const t = Number(e.target.value);
            if (videoRef.current) videoRef.current.currentTime = t;
            onTimecodeChange(t);
          }}
          className="rang-slider flex-1"
        />

        <span className="font-mono text-[11px] text-zinc-500 min-w-[68px] text-right">
          {formatTimecode(clip?.duration ?? 0, clip?.fps ?? 30)}
        </span>

        <button
          type="button"
          onClick={onQuickSnapshot}
          disabled={!clip}
          className="inline-flex items-center gap-1 rounded bg-white/8 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:bg-white/15 disabled:opacity-40"
          title="Save Look Snapshot"
        >
          <Camera className="h-3.5 w-3.5 text-amber-400" />
          Snapshot
        </button>
      </div>
    </div>
  );
};
