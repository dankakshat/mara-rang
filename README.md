# Mara Rang (મારા રંગ) — AI-Native Video Color Grading Studio

**Mara Rang** is a fast, desktop-first AI color grading workstation inspired by the 3-layer architecture of [Scarlet](https://github.com/Forward-Future/scarlet), purpose-built for real-time non-destructive color grading.

## Architecture (3 Layers)

1. **Reasoning & Color Taste Layer (`server/agent/`)**
   - Multimodal Gemini Interactions API integration (`@google/genai` using `gemini-4-hydrogen` / `gemini-4-neon` / `gemini-4-argon`) with live frame vision, reference-still vision, and frame region markup awareness.
   - Instant zero-key **Local Colorist Engine** (`server/agent/localColorist.ts`) for offline creative presets, natural-language tweaks, auto-balance, and CIELAB shot matching.
2. **Deterministic Grading Harness (`server/agent/tools.ts`, `server/services/`)**
   - Safe parameter clamping, versioned snapshot checkpoints, RGB24 frame telemetry (`inspect_frame_telemetry`), gray-world auto-balancing, and CIELAB reference matching.
   - **FFmpeg 8** backend for probing, proxy transcoding, thumbnail strips, 33³ `.cube` 3D LUT baking/export, and H.264 / H.265 / ProRes 422 HQ rendering.
3. **Real-Time Studio Layer (`src/`, `electron/`)**
   - **WebGL2 GLSL 3D-LUT Grading Engine** (`src/engine/webglGrader.ts`) with Log CST (`Rec.709`, `S-Log3`, `C-Log`, `V-Log`, `LogC`), Exposure/Contrast/Pivot, Highlights/Shadows/Whites/Blacks, Temp/Tint, 3-Way Color Wheels + Offset, Monotone Spline Curves, Split Toning, 3D `.cube` LUTs, Halation, Bloom, 35mm Grain, Vignette, and Before/After Split Wipe.
   - **Live Scopes** (`src/engine/scopes.ts`): RGB Parade, Luma Waveform, Vectorscope (with Skin-Tone I-line), and RGB Histogram.
   - **Multimodal Frame Markup**: Draw Boxes or drop Pins directly on the viewport to guide AI grading decisions.
   - **Electron Desktop Shell** (`electron/main.ts`) with native open/save dialogs and embedded engine startup.

## Running Mara Rang

```bash
# Desktop App (Electron + Embedded Studio Engine)
npm run start

# Development Mode (Vite + API Server)
npm run dev

# Electron Dev Mode
npm run dev:electron

# Run Tests
npm test
```

Optionally set `GEMINI_API_KEY` in your environment or enter it inside **Settings** inside the app to enable Gemini multimodal reasoning.
