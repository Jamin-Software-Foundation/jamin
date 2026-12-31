# Generative Accompaniment in Jamin (DanZai FM-AI & Jamin-AI)

Jamin provides two unified real-time generative accompaniment engines under the **AI Generative** style category, sharing a common `.jai` (Jamin AI Style) preset schema, live chord-tone confinement, Solo/DJ progressions, and ChordPro 2-bar lookahead:

1. **DanZai FM-AI 1.0 (`engine: "fmai-wasm"`):** A lightweight, MIT-licensed Gated Recurrent Unit (GRU) neural network compiled to WebAssembly (`docs/vendor/danzai/fmai.wasm`, 329 KB) trained on 60,000 songs across 13 electronic and pop categories.
2. **Jamin-AI (`engine: "markov-grid"`):** An in-browser 1st-order Markov rhythmic and harmonic style distiller that recursively scans any local folder of Ketron `.KST` styles, learns step-by-step transition probabilities, median tempo, and General MIDI instrumentation, and saves portable `.jai` models to IndexedDB (`USER_MODELING/AI_STYLE/`).

---

## 1. Architecture & Module Map

| File | Responsibility |
| :--- | :--- |
| `docs/vendor/danzai/fmai.wasm` | Precompiled C99 integer inference engine (`fmai.c` + `fmai_band.c`) with the 160-cell, 312,234-parameter GRU brain embedded. |
| `docs/danzai-engine.js` | Core FM-AI lifecycle manager, `AudioContext.currentTime` 16th-note scheduler, variation energy/variance scaler, and 1-bar silence watchdog. |
| `docs/danzai-jai-bridge.js` | Unified proxy around `danzai-engine.js` that routes `fmai-wasm` vs. `markov-grid` `.jai` styles, manages per-style presets, Solo/DJ progressions, and ChordPro phrase lookahead for trained models. |
| `docs/jai-format.js` | Defines the versioned `.jai` JSON schema (`format: "jamin-ai-style"`, `version: 1`), saves styles to `USER_MODELING/AI_STYLE/`, and merges the 13 built-in FM-AI styles with user `.jai` files on boot. |
| `docs/danzai-trainer.js` | Recursively collects `.KST` files from a user-selected directory (`showDirectoryPicker` / `webkitdirectory`), extracts 16-step grids and 1st-order Markov transitions (`pAfter`), and compiles `.jai` files. |
| `docs/danzai-markov-runner.js` | Real-time 16th-note playback engine for `markov-grid` `.jai` styles with wildness scaling and note-duration scheduling. |
| `docs/style-editor-ai.js` | Renders the AI Style Editor when an AI style is active, enabling live BPM, DJ progression, wildness, and GM program edits, **Save (.jai)**, **Save As…**, and **Select Folder & Train…**. |
| `docs/danzai-maps.js` | Built-in FM-AI style definitions (13 genres), GM drum/program lookup tables, chord-tone snapping (`snapToChordTones`), and diatonic Solo/DJ progression presets. |
| `docs/danzai-output.js` | Routes AI events into Jamin's isolated 3-stem SoundFont AudioWorklet (`kst-midi-synth.js`), tracks active notes to prevent stuck pitches, and manages the anti-gap sustain pad. |
| `docs/danzai-dj.js` | Manages the 32-step (2-bar) WASM seed buffer, phase-locked live chord updates (`band_pos() & 31`), and diatonic bar stepping during Solo / DJ Mode. |
| `docs/danzai-chordpro-bridge.js` | Samples upcoming 2-bar (8-beat / 32-step) chord windows from `chordpro-timeline.js` during `.pptx` / ChordPro playback. |
| `docs/settings-ui-ai.js` | Renders the global **AI** settings tab and persists default preferences under `settings.danzai` in `localStorage`. |

### Audio & MIDI Stem Routing
Both FM-AI and Jamin-AI output callbacks feed directly into `kst-midi-engine.js`'s `createKstMidiSynth` AudioWorklet, giving all AI styles full access to Jamin's channel faders, mutes, WAM insert rack, master limiter, and MoQ broadcast output:

* **Drums (`drum_hit`)** → **Drums Stem** (`MIDI Ch 10` / `KETRON_CHANNELS.DRUMS[1]`)
* **Bass 1 (`part 0`)** → **Bass Stem** (`MIDI Ch 5` / `KETRON_CHANNELS.BASS[0]`)
* **Chords (`part 2`)** → **Chords Stem** (`MIDI Ch 3` / `KETRON_CHANNELS.CHORDS[0]`)
* **Lead Melody (`part 1`)** → **Chords Stem** (`MIDI Ch 4` / `KETRON_CHANNELS.CHORDS[1]`, muted by default on FM-AI; enabled by default on trained `.jai` styles)
* **Anti-Gap Sustain Pad** → **Chords Stem** (`MIDI Ch 6` / `KETRON_CHANNELS.CHORDS[2]`)

---

## 2. Included & Custom Generative Styles
Selecting **AI Generative** in the style browser exposes the 13 built-in FM-AI styles plus any customized or trained `.jai` styles stored in `USER_MODELING/AI_STYLE/`:

1. **AI: Drum & Bass** (`174 BPM`)
2. **AI: Dubstep** (`140 BPM`)
3. **AI: UK Garage** (`132 BPM`)
4. **AI: Trap** (`140 BPM`)
5. **AI: House** (`124 BPM`)
6. **AI: Techno** (`130 BPM`)
7. **AI: Trance** (`138 BPM`)
8. **AI: Hard Dance** (`150 BPM`)
9. **AI: Electro** (`128 BPM`)
10. **AI: Experimental** (`120 BPM`)
11. **AI: Pop** (`118 BPM`)
12. **AI: Downtempo** (`95 BPM`)
13. **AI: Retro** (`110 BPM`)

### The `.jai` File Format (`USER_MODELING/AI_STYLE/*.jai`)
Every AI style can be edited in the **Style Editor** and saved as a portable JSON `.jai` file:
* **Built-in overrides (`"engine": "fmai-wasm"`):** Saving edits to a built-in style (e.g., *AI: Pop*) writes `USER_MODELING/AI_STYLE/AI_ Pop.jai`, overriding its default tempo, DJ progression, wildness, or GM instrument programs while still using `fmai.wasm` for synthesis.
* **Trained models (`"engine": "markov-grid"`):** Training from a `.KST` directory writes a new `.jai` file containing 16-step drum, bass, chord, and lead probability tables (`p` and 1st-order Markov `pAfter` transition probabilities) for `ARRA`–`ARRD` and `FILA`–`FILD`.
* **Asset Management:** `.jai` files appear automatically in Jamin's Storage Manager under `USER_MODELING/AI_STYLE/`, where they can be exported, backed up, or deleted to restore factory defaults.

---

## 3. Performance Modes

### A. Live Controller Mode (Default)
When performing with a CRKD guitar controller, QWERTY keyboard, Sonicake NeoUke, LiberLive C1, or Web MIDI keyboard:
* **Phase-Locked Seed Steering (FM-AI):** `setChord(type, root, bass)` reads the neural network's current 16th-note position (`W.band_pos() & 31`) and writes the new chord voicing ahead into the 32-step seed buffer without resetting the drum groove.
* **Strict Chord-Tone Confinement:** `snapToChordTones()` confines every AI bass note (both FM-AI and Jamin-AI) to the chord's bass root/fifth and snaps every chord stab to the nearest allowed chord tone (`Maj`, `Min`, `7th`, `Min7`, `Maj7`, `6th`, `Min6`, `9th`, `Sus2`, `Sus4`, `Dim`, `Aug`).
* **Anti-Gap Sustain Pad:** Holds a gentle background pad voicing on `MIDI Ch 6` across chord changes so rhythmic gaps never leave dead air.

### B. ChordPro 2-Bar Lookahead Mode
During `.pptx` / ChordPro sequencer playback (`ppt-sequencer-bridge.js`):
* `danzai-chordpro-bridge.js` slices upcoming 2-bar (8-beat = 32 sixteenth-note steps) chord windows and loads them via `scheduleChordProPhrase()`, allowing both FM-AI and Jamin-AI `.jai` styles to track upcoming chord changes in lockstep.
* When ChordPro playback stops, `releaseLiveChordMode()` returns control to live controller input.

### C. Solo / DJ Mode (`#btn-solo`)
When **SOLO** is toggled ON, live chord detection is bypassed so the performer can play lead melodies over an automatic diatonic progression anchored to `#ctrl-key`:
* On every bar downbeat (`step % 16 === 0`), both FM-AI and Jamin-AI advance through the selected progression preset (e.g., `I – V – vi – IV`), confine bass and chords to that bar's diatonic harmony, and display the active chord and song key in `#out-chord` (`AI DJ`).

---

## 4. Arranger Variations & Transitions
* **Variations (`ARRA`–`ARRD`):**
  * **FM-AI:** Scales **Song Energy** (`Knob 1`: `64`, `64`, `96`, `127`) and **Chord Variance / VARY** (`Knob 5`: `-8`, `0`, `+8`, `+16`), with progressive drum velocity (`85%`–`100%`) and hi-hat subdivisions.
  * **Jamin-AI:** Switches directly to the trained 16-step Markov grid learned from each `.KST` section (`ARRA`–`ARRD`).
* **Fills & Breaks (`FILA`–`FILD`, `BRKA`–`BRKD`):** Temporarily spike **Creativity / WILD** and **VARY** on FM-AI, or switch to the learned `FILA`–`FILD` Markov fill grid on Jamin-AI for up to 8 sixteenth-note steps before transitioning to the target variation.
* **Endings (`END1`–`END3`):** Executes a smooth 2-bar exponential MIDI volume taper (`setMasterFade`) before stopping playback cleanly.

---

## 5. AI Settings & Style Editor (`settings.danzai` & `.jai`)
Global defaults live in **Settings → AI** (`localStorage` key `jamin-settings-v1`), while per-style overrides and `.KST` folder training live in the **Style Editor** (`style-editor-ai.js`):

* **Instruments:** GM/GS Drum kit (`0`–`127`), Bass/Chords/Melody program overrides (`-1` Auto or `0`–`127`), and **Mute AI Melody**.
* **Anti-Gap Sustain Pad:** Toggle (`fillGaps`), GM patch (`gapProgram`, default `89`), and velocity (`gapVelocity`, default `54`).
* **Generator Behavior:** **Creativity / WILD** (`0–32` on `.jai` editor / `0–127` global), **Fill / Variation VARY** (`0–127`), **Auto-Fill Interval** (`4` or `8` bars), **Bass +1 Octave**, **1-Bar Silence Watchdog**, and **Solo / DJ Progression** (`Pop`, `Minor Epic`, `50s / Doo-Wop`, `Jazz Turnaround`, `Blues Groove`, `Club / House`, `One-Chord Vamp`, `Minor Vamp`).
* **Folder Training (`Select Folder & Train…`):** Recursively scans any local directory for `.KST` files, computes median BPM, dominant GM programs, and 1st-order Markov step transitions (`p` / `pAfter`), and saves the resulting `.jai` file to `USER_MODELING/AI_STYLE/`.

---

## 6. Licensing & Attribution
* **DanZai FM-AI Model & C Engine:** Released by DanZai under the permissive **MIT License**.
* **Rebuilding `fmai.wasm`:** Compiled from DanZai's open-source C99 files (`demo/src/wasm_glue.c`, `fm1/fmai_band.c`, `engine/fmai.c`, `engine/fmai_brain_main.c`) using `clang --target=wasm32 -O2 -nostdlib -ffreestanding -fno-builtin`.
