import React, { useState } from 'react';
import { KeyRound, Settings, X } from 'lucide-react';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  apiKey: string;
  model: string;
  envConfigured: boolean;
  onSave: (apiKey: string, model: string) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  apiKey,
  model,
  envConfigured,
  onSave,
}) => {
  const [draftKey, setDraftKey] = useState(apiKey);
  const [draftModel, setDraftModel] = useState(model);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-2xl border border-white/12 bg-[#12121a] p-5 shadow-2xl space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Settings className="h-4 w-4 text-rose-400" />
            <h2 className="text-sm font-semibold text-white">Mara Rang AI Engine Settings</h2>
          </div>
          <button type="button" onClick={onClose} className="text-zinc-400 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="rounded-lg border border-white/8 bg-[#0b0b10] p-3 text-xs text-zinc-400 space-y-1">
          <div className="text-zinc-200 font-medium">3-Layer Scarlet-Style AI Harness</div>
          <div>
            Without an API key, Mara Rang uses its instant deterministic Local Colorist Engine.
            Add a Gemini API key to enable multimodal frame vision + Interactions API tool calling.
          </div>
          {envConfigured && (
            <div className="text-emerald-400 text-[11px] pt-1">
              ✓ GEMINI_API_KEY detected in system environment
            </div>
          )}
        </div>

        <div className="space-y-3 text-xs">
          <div className="space-y-1">
            <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-300">
              <KeyRound className="h-3.5 w-3.5 text-amber-400" />
              Gemini API Key (optional, saved locally)
            </label>
            <input
              type="password"
              value={draftKey}
              onChange={(e) => setDraftKey(e.target.value)}
              placeholder="AIza..."
              className="w-full rounded-lg border border-white/10 bg-[#191924] px-3 py-2 text-zinc-100 outline-none focus:border-rose-500"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11px] text-zinc-300">Reasoning Model</label>
            <select
              value={draftModel}
              onChange={(e) => setDraftModel(e.target.value)}
              className="w-full rounded-lg border border-white/10 bg-[#191924] px-3 py-2 text-zinc-100 outline-none focus:border-rose-500"
            >
              <option value="gemini-4-hydrogen">Gemini 4 Hydrogen (Fast &amp; Balanced)</option>
              <option value="gemini-4-neon">Gemini 4 Neon (Frontier Intelligence)</option>
              <option value="gemini-4-argon">Gemini 4 Argon (Interactive Loop)</option>
            </select>
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-white/8">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-white/5 px-3 py-1.5 text-xs text-zinc-300 hover:bg-white/10"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              onSave(draftKey.trim(), draftModel);
              onClose();
            }}
            className="rounded-lg bg-rose-500 px-4 py-1.5 text-xs font-semibold text-white hover:bg-rose-400"
          >
            Save Settings
          </button>
        </div>
      </div>
    </div>
  );
};
