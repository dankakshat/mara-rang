import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  Film,
  FolderOpen,
  Minus,
  Redo2,
  Settings,
  Sparkles,
  Square,
  Undo2,
  X,
} from 'lucide-react';
import type {
  AgentChatMessage,
  ClipTelemetry,
  ColorGradeParams,
  FrameMarkup,
  LookSnapshot,
  Lut3D,
  LutSummary,
  VideoClipInfo,
} from '../shared/types.ts';
import { createDefaultGrade } from '../shared/gradeDefaults.ts';
import { BUILTIN_LUTS } from '../shared/cinemaLuts.ts';
import { resolveMediaUrl, studioApi } from './api/studioClient.ts';
import { ColorInspector } from './components/ColorInspector.tsx';
import { GradingViewport } from './components/GradingViewport.tsx';
import { ScopesPanel } from './components/ScopesPanel.tsx';
import { AiColoristDock } from './components/AiColoristDock.tsx';
import { ExportModal } from './components/ExportModal.tsx';
import { SettingsModal } from './components/SettingsModal.tsx';

export function App() {
  const [clips, setClips] = useState<VideoClipInfo[]>([]);
  const [activeClipId, setActiveClipId] = useState<string | null>(null);
  const [luts, setLuts] = useState<LutSummary[]>([]);
  const [loadedLutCache, setLoadedLutCache] = useState<Record<string, Lut3D>>(() => {
    const map: Record<string, Lut3D> = {};
    for (const l of BUILTIN_LUTS) map[l.id] = l;
    return map;
  });

  const [grade, setGrade] = useState<ColorGradeParams>(createDefaultGrade());
  const [undoStack, setUndoStack] = useState<ColorGradeParams[]>([]);
  const [redoStack, setRedoStack] = useState<ColorGradeParams[]>([]);

  const [timecode, setTimecode] = useState(0);
  const [renderTick, setRenderTick] = useState(0);
  const [telemetry, setTelemetry] = useState<ClipTelemetry | null>(null);
  const [inspectingTelemetry, setInspectingTelemetry] = useState(false);
  const [autoBalancing, setAutoBalancing] = useState(false);
  const [loadingDemo, setLoadingDemo] = useState(false);
  const [importing, setImporting] = useState(false);

  const [markups, setMarkups] = useState<FrameMarkup[]>([]);
  const [referenceImage, setReferenceImage] = useState<string | null>(null);
  const [referenceClipId, setReferenceClipId] = useState<string | null>(null);

  const [messages, setMessages] = useState<AgentChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'Namaste! Welcome to Mara Rang (મારા રંગ).\nLoad a video or click "Demo Clips", drop a reference still, or draw a Box/Pin on the frame and tell me the look you want.',
      timestamp: Date.now(),
    },
  ]);
  const [agentRunning, setAgentRunning] = useState(false);
  const [interactionId, setInteractionId] = useState<string | null>(null);

  const [exportOpen, setExportOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [envConfigured, setEnvConfigured] = useState(false);
  const [apiKey, setApiKey] = useState(() => localStorage.getItem('mara_rang_gemini_key') || '');
  const [model, setModel] = useState(() => localStorage.getItem('mara_rang_model') || 'gemini-4-hydrogen');
  const [toast, setToast] = useState<string | null>(null);

  const glCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoFileInputRef = useRef<HTMLInputElement>(null);
  const lutFileInputRef = useRef<HTMLInputElement>(null);
  const bootInitRef = useRef(false);

  const activeClip = useMemo(
    () => clips.find((c) => c.id === activeClipId) ?? null,
    [clips, activeClipId]
  );

  const activeLut = useMemo(() => {
    if (!grade.lutId) return null;
    return loadedLutCache[grade.lutId] ?? null;
  }, [grade.lutId, loadedLutCache]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3200);
  }, []);

  // Fetch initial library & health; auto-generate demo clips if empty
  useEffect(() => {
    if (bootInitRef.current) return;
    bootInitRef.current = true;
    (async () => {
      try {
        const [health, lib] = await Promise.all([studioApi.health(), studioApi.getLibrary()]);
        setEnvConfigured(health.geminiEnvConfigured);
        setLuts(lib.luts);
        if (lib.clips.length > 0) {
          setClips(lib.clips);
          setActiveClipId(lib.clips[0].id);
          setGrade(lib.clips[0].grade);
        } else {
          setLoadingDemo(true);
          const demo = await studioApi.loadDemoClips();
          setClips(demo.clips);
          if (demo.clips[0]) {
            setActiveClipId(demo.clips[0].id);
            setGrade(demo.clips[0].grade);
          }
          setLoadingDemo(false);
        }
      } catch (err) {
        setLoadingDemo(false);
        showToast(`Engine startup notice: ${err instanceof Error ? err.message : String(err)}`);
      }
    })();
  }, [showToast]);

  // Fetch custom LUT payload lazily if missing from cache
  useEffect(() => {
    const id = grade.lutId;
    if (!id || loadedLutCache[id]) return;
    studioApi
      .getLut(id)
      .then((lut) => setLoadedLutCache((prev) => ({ ...prev, [id]: lut })))
      .catch(() => {});
  }, [grade.lutId, loadedLutCache]);

  // Debounced persist active grade to backend clip state
  useEffect(() => {
    if (!activeClipId) return;
    const timer = window.setTimeout(() => {
      studioApi.saveGrade(activeClipId, grade).catch(() => {});
      setClips((prev) =>
        prev.map((c) => (c.id === activeClipId ? { ...c, grade } : c))
      );
    }, 280);
    return () => window.clearTimeout(timer);
  }, [activeClipId, grade]);

  const commitGrade = useCallback(
    (next: ColorGradeParams, recordUndo = true) => {
      if (recordUndo) {
        setUndoStack((prev) => [...prev.slice(-29), grade]);
        setRedoStack([]);
      }
      setGrade(next);
    },
    [grade]
  );

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((s) => [...s, grade]);
    setGrade(prev);
  }, [undoStack, grade]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((s) => s.slice(0, -1));
    setUndoStack((s) => [...s, grade]);
    setGrade(next);
  }, [redoStack, grade]);

  // Keyboard Ctrl+Z / Ctrl+Shift+Z
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleUndo, handleRedo]);

  const selectClip = (clip: VideoClipInfo) => {
    setActiveClipId(clip.id);
    setGrade(clip.grade);
    setTimecode(0);
    setTelemetry(null);
    setUndoStack([]);
    setRedoStack([]);
    setMarkups([]);
  };

  const handleImportVideoClick = async () => {
    if (window.maraRangDesktop?.isElectron) {
      const p = await window.maraRangDesktop.openVideoDialog();
      if (!p) return;
      setImporting(true);
      try {
        const res = await studioApi.importClipPath(p);
        setClips((prev) => [...prev, res.clip]);
        selectClip(res.clip);
        showToast(`Imported ${res.clip.name}`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err));
      } finally {
        setImporting(false);
      }
      return;
    }
    videoFileInputRef.current?.click();
  };

  const handleVideoFileSelected = async (file: File) => {
    setImporting(true);
    try {
      const res = await studioApi.uploadClipFile(file);
      setClips((prev) => [...prev, res.clip]);
      selectClip(res.clip);
      showToast(`Imported ${res.clip.name}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    } finally {
      setImporting(false);
    }
  };

  const handleImportLutClick = async () => {
    if (window.maraRangDesktop?.isElectron) {
      const p = await window.maraRangDesktop.openLutDialog();
      if (!p) return;
      try {
        const lut = await studioApi.importLutPath(p);
        setLoadedLutCache((prev) => ({ ...prev, [lut.id]: lut }));
        setLuts((prev) => [
          ...prev,
          { id: lut.id, name: lut.name, category: lut.category, description: lut.description, size: lut.size },
        ]);
        commitGrade({ ...grade, lutId: lut.id, lutName: lut.name });
        showToast(`Loaded 3D LUT: ${lut.name}`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err));
      }
      return;
    }
    lutFileInputRef.current?.click();
  };

  const handleLutFileSelected = async (file: File) => {
    try {
      const lut = await studioApi.importLutFile(file);
      setLoadedLutCache((prev) => ({ ...prev, [lut.id]: lut }));
      setLuts((prev) => [
        ...prev,
        { id: lut.id, name: lut.name, category: lut.category, description: lut.description, size: lut.size },
      ]);
      commitGrade({ ...grade, lutId: lut.id, lutName: lut.name });
      showToast(`Loaded 3D LUT: ${lut.name}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    }
  };

  const handleLoadDemos = async () => {
    setLoadingDemo(true);
    try {
      const res = await studioApi.loadDemoClips();
      setClips((prev) => {
        const existingIds = new Set(prev.map((c) => c.id));
        const merged = [...prev];
        for (const c of res.clips) {
          if (!existingIds.has(c.id)) merged.push(c);
        }
        return merged;
      });
      if (!activeClipId && res.clips[0]) {
        selectClip(res.clips[0]);
      }
      showToast('Demo clips ready');
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingDemo(false);
    }
  };

  const handleInspectTelemetry = async () => {
    if (!activeClip) return;
    setInspectingTelemetry(true);
    try {
      const res = await studioApi.inspectTelemetry(activeClip.id, timecode);
      setTelemetry(res.telemetry);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    } finally {
      setInspectingTelemetry(false);
    }
  };

  const handleAutoBalance = async () => {
    if (!activeClip) return;
    setAutoBalancing(true);
    try {
      const res = await studioApi.autoBalance(activeClip.id, timecode, grade);
      commitGrade(res.grade);
      setTelemetry(res.telemetry);
      if (res.snapshot) {
        setClips((prev) =>
          prev.map((c) =>
            c.id === activeClip.id
              ? { ...c, grade: res.grade, snapshots: [res.snapshot, ...c.snapshots] }
              : c
          )
        );
      }
      showToast(res.explanation);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    } finally {
      setAutoBalancing(false);
    }
  };

  const handleApplyPreset = async (presetId: string) => {
    if (!activeClip) return;
    try {
      const res = await studioApi.applyPreset(activeClip.id, presetId);
      commitGrade(res.grade);
      setClips((prev) => prev.map((c) => (c.id === activeClip.id ? res.clip : c)));
      showToast(`Applied ${res.snapshot.name}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    }
  };

  const handleMatchReference = async () => {
    if (!activeClip || (!referenceImage && !referenceClipId)) return;
    setAgentRunning(true);
    try {
      const res = await studioApi.matchReference(activeClip.id, timecode, grade, {
        referenceImageBase64: referenceImage ?? undefined,
        referenceClipId: referenceClipId ?? undefined,
      });
      commitGrade(res.grade);
      setClips((prev) =>
        prev.map((c) =>
          c.id === activeClip.id
            ? { ...c, grade: res.grade, snapshots: [res.snapshot, ...c.snapshots] }
            : c
        )
      );
      setMessages((prev) => [
        ...prev,
        {
          id: `msg_${Date.now()}`,
          role: 'assistant',
          text: `CIELAB Color Match complete: ${res.summary}`,
          timestamp: Date.now(),
        },
      ]);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    } finally {
      setAgentRunning(false);
    }
  };

  const handleQuickSnapshot = async () => {
    if (!activeClip) return;
    const name = `Look ${activeClip.snapshots.length}`;
    try {
      const res = await studioApi.saveSnapshot(
        activeClip.id,
        name,
        'manual',
        `Saved at ${timecode.toFixed(2)}s`,
        grade
      );
      setClips((prev) => prev.map((c) => (c.id === activeClip.id ? res.clip : c)));
      showToast(`Saved snapshot "${name}"`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSendAgentPrompt = async (prompt: string) => {
    if (!activeClip) return;
    const userMsg: AgentChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: prompt,
      timestamp: Date.now(),
      markupsUsed: markups.length > 0 ? [...markups] : undefined,
    };
    setMessages((prev) => [...prev, userMsg]);
    setAgentRunning(true);

    let frameImageBase64: string | undefined;
    try {
      if (glCanvasRef.current && glCanvasRef.current.width > 0) {
        frameImageBase64 = glCanvasRef.current.toDataURL('image/jpeg', 0.8);
      }
    } catch {
      // fallback to server FFmpeg capture
    }

    try {
      const res = await studioApi.runAgent({
        clipId: activeClip.id,
        prompt,
        currentGrade: grade,
        timecode,
        frameImageBase64,
        referenceImageBase64: referenceImage ?? undefined,
        referenceClipId: referenceClipId ?? undefined,
        markups: markups.length > 0 ? markups : undefined,
        previousInteractionId: interactionId,
        apiKey: apiKey || undefined,
        model,
      });

      commitGrade(res.updatedGrade);
      if (res.telemetry) setTelemetry(res.telemetry);
      if (res.interactionId) setInteractionId(res.interactionId);
      if (res.clip) {
        setClips((prev) => prev.map((c) => (c.id === activeClip.id ? res.clip! : c)));
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          text: res.reply,
          timestamp: Date.now(),
          toolTraces: res.toolTraces,
          modelUsed: res.modelUsed,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e_${Date.now()}`,
          role: 'assistant',
          text: `Error: ${err instanceof Error ? err.message : String(err)}`,
          timestamp: Date.now(),
        },
      ]);
    } finally {
      setAgentRunning(false);
    }
  };

  const handleRestoreSnapshot = (snap: LookSnapshot) => {
    commitGrade(structuredClone(snap.grade));
    showToast(`Restored "${snap.name}"`);
  };

  const handleApplyGradeToAllClips = async () => {
    for (const c of clips) {
      if (c.id !== activeClipId) {
        await studioApi.saveGrade(c.id, grade).catch(() => {});
      }
    }
    setClips((prev) => prev.map((c) => ({ ...c, grade: structuredClone(grade) })));
    showToast(`Synced active grade across ${clips.length} clips`);
  };

  const onDropFile = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    if (file.name.toLowerCase().endsWith('.cube')) {
      await handleLutFileSelected(file);
    } else if (file.type.startsWith('image/')) {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          setReferenceClipId(null);
          setReferenceImage(reader.result);
          showToast('Loaded Reference Still');
        }
      };
      reader.readAsDataURL(file);
    } else {
      await handleVideoFileSelected(file);
    }
  };

  const isElectron = Boolean(window.maraRangDesktop?.isElectron);

  return (
    <div
      onDragOver={(e) => e.preventDefault()}
      onDrop={onDropFile}
      className="flex h-screen w-screen flex-col bg-[#09090d] text-zinc-100 overflow-hidden"
    >
      {/* Hidden File Inputs */}
      <input
        ref={videoFileInputRef}
        type="file"
        accept="video/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleVideoFileSelected(f);
          e.target.value = '';
        }}
      />
      <input
        ref={lutFileInputRef}
        type="file"
        accept=".cube"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleLutFileSelected(f);
          e.target.value = '';
        }}
      />

      {/* Top Studio Header Bar */}
      <header className="electron-drag flex h-11 shrink-0 items-center justify-between border-b border-white/8 bg-[#0e0e14] px-3">
        <div className="flex items-center gap-3 electron-no-drag">
          <div className="flex items-center gap-2">
            <div className="h-6 w-6 rounded-lg bg-gradient-to-br from-rose-500 via-orange-500 to-amber-400 flex items-center justify-center shadow-sm shadow-rose-500/30">
              <Sparkles className="h-3.5 w-3.5 text-white" />
            </div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-sm font-bold tracking-tight text-white">Mara Rang</span>
              <span className="text-[11px] font-medium text-amber-400/90">મારા રંગ</span>
            </div>
          </div>

          <div className="h-4 w-px bg-white/10" />

          <button
            type="button"
            onClick={handleImportVideoClick}
            disabled={importing}
            className="inline-flex items-center gap-1.5 rounded-md bg-white/8 px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-white/14 disabled:opacity-50"
          >
            <FolderOpen className="h-3.5 w-3.5 text-amber-400" />
            {importing ? 'Importing...' : 'Import Video'}
          </button>

          <button
            type="button"
            onClick={handleLoadDemos}
            disabled={loadingDemo}
            className="inline-flex items-center gap-1.5 rounded-md bg-white/5 px-2.5 py-1 text-xs text-zinc-300 hover:bg-white/10 disabled:opacity-50"
          >
            <Film className="h-3.5 w-3.5 text-rose-400" />
            {loadingDemo ? 'Generating Demos...' : 'Demo Clips'}
          </button>
        </div>

        <div className="flex items-center gap-2 electron-no-drag">
          <button
            type="button"
            onClick={handleUndo}
            disabled={undoStack.length === 0}
            className="rounded p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white disabled:opacity-30"
            title="Undo (Ctrl+Z)"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={redoStack.length === 0}
            className="rounded p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white disabled:opacity-30"
            title="Redo (Ctrl+Shift+Z)"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>

          <div className="h-4 w-px bg-white/10" />

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-md bg-white/6 px-2.5 py-1 text-xs text-zinc-300 hover:bg-white/12"
          >
            <Settings className="h-3.5 w-3.5" />
            <span>{apiKey || envConfigured ? 'Gemini Connected' : 'Local AI'}</span>
          </button>

          <button
            type="button"
            onClick={() => setExportOpen(true)}
            disabled={!activeClip}
            className="inline-flex items-center gap-1.5 rounded-md bg-rose-500 px-3 py-1 text-xs font-semibold text-white hover:bg-rose-400 disabled:opacity-40 shadow-sm shadow-rose-500/25"
          >
            <Download className="h-3.5 w-3.5" />
            Export
          </button>

          {isElectron && (
            <div className="flex items-center gap-1 pl-2 border-l border-white/10">
              <button
                type="button"
                onClick={() => window.maraRangDesktop?.windowMinimize()}
                className="rounded p-1.5 text-zinc-400 hover:bg-white/10"
              >
                <Minus className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => window.maraRangDesktop?.windowMaximize()}
                className="rounded p-1.5 text-zinc-400 hover:bg-white/10"
              >
                <Square className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => window.maraRangDesktop?.windowClose()}
                className="rounded p-1.5 text-zinc-400 hover:bg-rose-500 hover:text-white"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Main 3-Column Darkroom Workstation */}
      <main className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[310px_1fr_340px] gap-2 p-2">
        {/* Left: Non-destructive Color Nodes */}
        <div className="min-h-0 overflow-hidden">
          <ColorInspector
            grade={grade}
            luts={luts}
            onChange={(next) => commitGrade(next)}
            onAutoBalance={handleAutoBalance}
            autoBalancing={autoBalancing}
            onApplyPreset={handleApplyPreset}
            onImportLut={handleImportLutClick}
          />
        </div>

        {/* Center: Viewport + Scopes + Multi-Clip Filmstrip */}
        <div className="flex flex-col min-h-0 gap-2 overflow-hidden">
          <GradingViewport
            clip={activeClip}
            grade={grade}
            activeLut={activeLut}
            referenceImage={referenceImage}
            markups={markups}
            onChangeMarkups={setMarkups}
            glCanvasRef={glCanvasRef}
            timecode={timecode}
            onTimecodeChange={setTimecode}
            onRenderTick={() => setRenderTick((t) => t + 1)}
            onQuickSnapshot={handleQuickSnapshot}
          />

          <ScopesPanel
            glCanvasRef={glCanvasRef}
            renderTick={renderTick}
            telemetry={telemetry}
            onInspectTelemetry={handleInspectTelemetry}
            inspectingTelemetry={inspectingTelemetry}
          />

          {/* Multi-Clip Bin / Timeline Strip */}
          <div className="flex h-20 shrink-0 items-center gap-2 overflow-x-auto rounded-xl border border-white/8 bg-[#101016] px-2.5 py-1.5">
            {clips.length === 0 ? (
              <div className="flex w-full items-center justify-center text-xs text-zinc-500">
                Drop MP4 / MOV / MKV video files or .cube LUTs anywhere, or wait for demo clips...
              </div>
            ) : (
              clips.map((c) => {
                const selected = c.id === activeClipId;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => selectClip(c)}
                    className={`group relative flex h-full shrink-0 items-center gap-2 rounded-lg border p-1 pr-2.5 text-left transition ${
                      selected
                        ? 'border-rose-500/70 bg-rose-500/12'
                        : 'border-white/8 bg-[#15151f] hover:border-white/20'
                    }`}
                  >
                    <div className="h-full w-20 overflow-hidden rounded bg-black shrink-0">
                      {c.thumbnailUrls[0] && (
                        <img
                          src={resolveMediaUrl(c.thumbnailUrls[0])}
                          alt={c.name}
                          className="h-full w-full object-cover"
                        />
                      )}
                    </div>
                    <div className="min-w-0 max-w-[140px]">
                      <div className="truncate text-[11px] font-semibold text-zinc-100">
                        {c.name}
                      </div>
                      <div className="text-[10px] font-mono text-zinc-400">
                        {c.width}x{c.height} · {c.duration.toFixed(1)}s
                      </div>
                      <div className="text-[9px] text-rose-300/80 truncate">
                        {c.grade.lutName || (c.grade.exposure !== 0 || c.grade.contrast !== 1 ? 'Graded' : 'Baseline')}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Scarlet-Inspired AI Colorist Dock */}
        <div className="min-h-0 overflow-hidden">
          <AiColoristDock
            clip={activeClip}
            allClips={clips}
            messages={messages}
            running={agentRunning}
            markups={markups}
            referenceImage={referenceImage}
            referenceClipId={referenceClipId}
            onSetReferenceImage={setReferenceImage}
            onSetReferenceClipId={setReferenceClipId}
            onSendPrompt={handleSendAgentPrompt}
            onMatchReference={handleMatchReference}
            onRestoreSnapshot={handleRestoreSnapshot}
            onApplyGradeToAllClips={handleApplyGradeToAllClips}
          />
        </div>
      </main>

      {/* Modals & Toast */}
      <ExportModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        clip={activeClip}
        grade={grade}
      />
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        apiKey={apiKey}
        model={model}
        envConfigured={envConfigured}
        onSave={(k, m) => {
          setApiKey(k);
          setModel(m);
          localStorage.setItem('mara_rang_gemini_key', k);
          localStorage.setItem('mara_rang_model', m);
          showToast('Saved AI engine settings');
        }}
      />

      {toast && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 rounded-full border border-white/15 bg-zinc-900/95 px-4 py-1.5 text-xs text-zinc-100 shadow-xl backdrop-blur">
          {toast}
        </div>
      )}
    </div>
  );
}

export default App;
