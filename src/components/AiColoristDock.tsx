import React, { useEffect, useRef, useState } from 'react';
import {
  Bot,
  History,
  ImagePlus,
  Layers,
  Mic,
  Send,
  Sparkles,
  Wand2,
  Wrench,
  X,
} from 'lucide-react';
import type {
  AgentChatMessage,
  FrameMarkup,
  LookSnapshot,
  VideoClipInfo,
} from '../../shared/types.ts';

interface AiColoristDockProps {
  clip: VideoClipInfo | null;
  allClips: VideoClipInfo[];
  messages: AgentChatMessage[];
  running: boolean;
  markups: FrameMarkup[];
  referenceImage: string | null;
  referenceClipId: string | null;
  onSetReferenceImage: (dataUrl: string | null) => void;
  onSetReferenceClipId: (clipId: string | null) => void;
  onSendPrompt: (prompt: string) => void;
  onMatchReference: () => void;
  onRestoreSnapshot: (snap: LookSnapshot) => void;
  onApplyGradeToAllClips: () => void;
}

const QUICK_CHIPS = [
  'Auto balance & fix skin',
  'Mara Rang Golden Hour',
  'Kodak 2383 + subtle halation',
  'Teal & Orange cinema',
  'Neon Noir 2049 moody',
  'Match reference still',
];

export const AiColoristDock: React.FC<AiColoristDockProps> = ({
  clip,
  allClips,
  messages,
  running,
  markups,
  referenceImage,
  referenceClipId,
  onSetReferenceImage,
  onSetReferenceClipId,
  onSendPrompt,
  onMatchReference,
  onRestoreSnapshot,
  onApplyGradeToAllClips,
}) => {
  const [input, setInput] = useState('');
  const [tab, setTab] = useState<'agent' | 'history'>('agent');
  const [listening, setListening] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages.length, running]);

  // Scarlet-inspired Push-to-Talk ('V' key when not typing in an input)
  useEffect(() => {
    interface SpeechRecognitionLike {
      lang: string;
      interimResults: boolean;
      onresult: ((ev: { results?: ArrayLike<ArrayLike<{ transcript?: string }>> }) => void) | null;
      onend: (() => void) | null;
      onerror: (() => void) | null;
      start: () => void;
      stop: () => void;
    }
    type SpeechRecognitionCtor = new () => SpeechRecognitionLike;
    const win = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (!SpeechRec) return;

    let activeRec: SpeechRecognitionLike | null = null;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key.toLowerCase() === 'v' && !e.repeat && !listening) {
        try {
          activeRec = new SpeechRec();
          activeRec.lang = 'en-US';
          activeRec.interimResults = false;
          activeRec.onresult = (ev) => {
            const transcript = ev.results?.[0]?.[0]?.transcript;
            if (transcript) {
              setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
              inputRef.current?.focus();
            }
          };
          activeRec.onend = () => setListening(false);
          activeRec.onerror = () => setListening(false);
          activeRec.start();
          setListening(true);
        } catch {
          setListening(false);
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'v' && activeRec) {
        try {
          activeRec.stop();
        } catch {
          // ignore
        }
        setListening(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [listening]);

  const submit = (text?: string) => {
    const trimmed = (text ?? input).trim();
    if (!trimmed || running || !clip) return;
    if (!text) setInput('');
    onSendPrompt(trimmed);
  };

  const handleRefUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onSetReferenceClipId(null);
        onSetReferenceImage(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  return (
    <aside className="flex h-full w-full flex-col rounded-xl border border-white/8 bg-[#101016] overflow-hidden">
      {/* Dock Header */}
      <div className="flex items-center justify-between border-b border-white/8 px-3 py-2">
        <div className="flex items-center gap-2">
          <div className="flex h-5 w-5 items-center justify-center rounded bg-gradient-to-br from-rose-500 to-amber-500 text-white">
            <Bot className="h-3.5 w-3.5" />
          </div>
          <span className="text-xs font-semibold text-zinc-100">Mara Rang AI Colorist</span>
        </div>

        <div className="flex items-center gap-1 rounded-md bg-[#0b0b10] p-0.5">
          <button
            type="button"
            onClick={() => setTab('agent')}
            className={`rounded px-2 py-0.5 text-[11px] font-medium transition ${
              tab === 'agent' ? 'bg-white/12 text-white' : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Agent
          </button>
          <button
            type="button"
            onClick={() => setTab('history')}
            className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition ${
              tab === 'history' ? 'bg-white/12 text-white' : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <History className="h-3 w-3" />
            Looks ({clip?.snapshots.length ?? 0})
          </button>
        </div>
      </div>

      {tab === 'agent' ? (
        <>
          {/* Reference Shot / Clip Match Bar */}
          <div className="border-b border-white/8 bg-[#0c0c12] p-2.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                Reference Shot Match
              </span>
              <div className="flex items-center gap-1">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleRefUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded bg-white/8 px-2 py-0.5 text-[10px] font-medium text-zinc-200 hover:bg-white/15"
                >
                  <ImagePlus className="h-3 w-3 text-amber-400" />
                  Load Still
                </button>
                {(referenceImage || referenceClipId) && (
                  <button
                    type="button"
                    onClick={onMatchReference}
                    disabled={!clip || running}
                    className="inline-flex items-center gap-1 rounded bg-amber-500 px-2 py-0.5 text-[10px] font-semibold text-zinc-950 hover:bg-amber-400 disabled:opacity-50"
                  >
                    <Wand2 className="h-3 w-3" />
                    Match
                  </button>
                )}
              </div>
            </div>

            {referenceImage ? (
              <div className="relative flex items-center gap-2 rounded-lg border border-amber-500/30 bg-black/40 p-1.5">
                <img src={referenceImage} alt="Ref" className="h-10 w-16 rounded object-cover" />
                <div className="flex-1 min-w-0">
                  <div className="text-[11px] font-medium text-amber-200 truncate">
                    Reference Still Loaded
                  </div>
                  <div className="text-[10px] text-zinc-500">
                    Ready for CIELAB + Gemini vision match
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onSetReferenceImage(null)}
                  className="rounded p-1 text-zinc-400 hover:text-rose-400"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              allClips.length > 1 && (
                <select
                  value={referenceClipId ?? ''}
                  onChange={(e) => onSetReferenceClipId(e.target.value || null)}
                  className="w-full rounded border border-white/8 bg-[#15151e] px-2 py-1 text-[11px] text-zinc-300 outline-none"
                >
                  <option value="">Match to another timeline clip...</option>
                  {allClips
                    .filter((c) => c.id !== clip?.id)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        Ref Clip: {c.name}
                      </option>
                    ))}
                </select>
              )
            )}
          </div>

          {/* Chat & Tool-Call Reasoning Feed */}
          <div ref={scrollRef} className="flex-1 overflow-y-auto p-3 space-y-3 selectable">
            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex flex-col gap-1.5 ${
                  m.role === 'user' ? 'items-end' : 'items-start'
                }`}
              >
                <div
                  className={`max-w-[92%] rounded-xl px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap ${
                    m.role === 'user'
                      ? 'bg-rose-500/20 border border-rose-500/35 text-rose-50'
                      : 'bg-[#16161f] border border-white/8 text-zinc-200'
                  }`}
                >
                  {m.text}
                </div>

                {m.toolTraces && m.toolTraces.length > 0 && (
                  <div className="w-full space-y-1 pl-1">
                    {m.toolTraces.map((tr) => (
                      <div
                        key={tr.id}
                        className="flex items-start gap-1.5 rounded-md border border-white/6 bg-[#0c0c11] px-2 py-1 text-[10px] text-zinc-400"
                      >
                        <Wrench className="h-3 w-3 text-amber-400 shrink-0 mt-0.5" />
                        <div className="min-w-0 flex-1">
                          <span className="font-mono text-zinc-300">{tr.name}</span>
                          <span className="text-zinc-600 ml-1">({tr.durationMs}ms)</span>
                          <div className="text-zinc-500 truncate" title={tr.resultSummary}>
                            {tr.resultSummary}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}

            {running && (
              <div className="flex items-center gap-2 rounded-lg border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                <Sparkles className="h-3.5 w-3.5 animate-spin" />
                <span>Analyzing frame scopes &amp; grading nodes...</span>
              </div>
            )}
          </div>

          {/* Quick Prompt Chips */}
          <div className="flex gap-1.5 overflow-x-auto px-3 py-1.5 border-t border-white/6 bg-[#0d0d13]">
            {QUICK_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                disabled={!clip || running}
                onClick={() => submit(chip)}
                className="shrink-0 rounded-full border border-white/10 bg-[#171722] px-2.5 py-1 text-[10px] text-zinc-300 hover:border-rose-500/40 hover:text-white transition disabled:opacity-40"
              >
                {chip}
              </button>
            ))}
          </div>

          {/* Input Box */}
          <div className="border-t border-white/8 bg-[#0d0d13] p-2.5 space-y-1.5">
            {markups.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {markups.map((mk) => (
                  <span
                    key={mk.id}
                    className="rounded bg-amber-500/15 border border-amber-500/30 px-1.5 py-0.5 text-[10px] text-amber-200"
                  >
                    @{mk.label}
                  </span>
                ))}
              </div>
            )}
            <div className="flex items-end gap-1.5">
              <textarea
                ref={inputRef}
                rows={2}
                value={input}
                disabled={!clip || running}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    submit();
                  }
                }}
                placeholder={
                  listening
                    ? 'Listening... release V when done'
                    : 'Ask Mara Rang (e.g. "warm golden skin, deep shadows, subtle halation") · Hold V to speak'
                }
                className="flex-1 resize-none rounded-lg border border-white/10 bg-[#161620] px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 outline-none focus:border-rose-500"
              />
              <button
                type="button"
                onClick={() => submit()}
                disabled={!clip || running || !input.trim()}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-rose-500 text-white hover:bg-rose-400 disabled:opacity-40"
                title="Run AI Colorist"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="flex items-center justify-between text-[10px] text-zinc-500 px-0.5">
              <span className="inline-flex items-center gap-1">
                <Mic className={`h-3 w-3 ${listening ? 'text-rose-400 animate-pulse' : ''}`} />
                Hold <kbd className="rounded bg-white/10 px-1">V</kbd> to dictate
              </span>
              <span>Non-destructive versioned nodes</span>
            </div>
          </div>
        </>
      ) : (
        /* Snapshot Version Stack (Scarlet-style safe versioning) */
        <div className="flex-1 flex flex-col min-h-0">
          <div className="flex items-center justify-between border-b border-white/8 px-3 py-2">
            <span className="text-[11px] text-zinc-400">Click any version to restore</span>
            {allClips.length > 1 && (
              <button
                type="button"
                onClick={onApplyGradeToAllClips}
                className="inline-flex items-center gap-1 rounded bg-white/8 px-2 py-0.5 text-[10px] font-medium text-zinc-200 hover:bg-white/15"
              >
                <Layers className="h-3 w-3 text-rose-400" />
                Sync to All Clips
              </button>
            )}
          </div>
          <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
            {(clip?.snapshots ?? []).map((snap) => (
              <button
                key={snap.id}
                type="button"
                onClick={() => onRestoreSnapshot(snap)}
                className="w-full rounded-lg border border-white/8 bg-[#15151f] p-2.5 text-left hover:border-rose-500/40 transition"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-zinc-100">{snap.name}</span>
                  <span className="rounded bg-white/8 px-1.5 py-0.5 text-[9px] uppercase text-zinc-400">
                    {snap.source}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-zinc-400 line-clamp-2">{snap.summary}</p>
                <div className="mt-1.5 font-mono text-[9px] text-zinc-500">
                  {new Date(snap.timestamp).toLocaleTimeString()} · EV {snap.grade.exposure.toFixed(2)} · C {snap.grade.contrast.toFixed(2)}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
};
