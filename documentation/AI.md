# Generative Accompaniment in Jamin (DanZai FM-AI, Jamin-AI MIDI & Jamin-AI Audio)

Jamin provides three unified real-time generative accompaniment engines under the **AI Generative** style category, sharing a common preset schema, live chord-tone confinement / harmonic mapping, Solo/DJ progressions, and ChordPro 2-bar lookahead:

1. **DanZai FM-AI 1.0 (`engine: "fmai-wasm"`):** A lightweight, MIT-licensed Gated Recurrent Unit (GRU) neural network compiled to WebAssembly (`docs/vendor/danzai/fmai.wasm`, 329 KB) trained on 60,000 songs across 13 electronic and pop categories.
2. **Jamin-AI MIDI (`engine: "markov-grid"`):** An in-browser 1st-order Markov rhythmic and harmonic style distiller that recursively scans any local folder of Ketron `.KST` styles, learns step-by-step transition probabilities, median tempo, and General MIDI instrumentation, and saves portable `.jai` models to IndexedDB (`USER_MODELING/AI_STYLE/`).
3. **Jamin-AI Audio (`engine: "markov-audio"`):** An in-browser Web Audio loop arranger and 1st-order Markov phrase recombiner that trains directly from folders of OrinAyo pre-trimmed `.drum`, `.bass` (`12×2`), and `.chord` (`12×3`) audio files, packing them into self-contained `.jaia` binary style bundles (`USER_MODELING/AI_STYLE/*.jaia`) with real-time 12-key varispeed pitch compensation and slash-chord polychord resolution.

---

## 1. Architecture & Module Map

### Core Engine, Transport & Persistence

| File | Responsibility |
| :--- | :--- |
| `docs/vendor/danzai/fmai.wasm` | Precompiled C99 integer inference engine (`fmai.c` + `fmai_band.c`) with the 160-cell, 312,234-parameter GRU brain embedded. |
| `docs/danzai-engine.js` | Core FM-AI lifecycle manager, `AudioContext.currentTime` 16th-note scheduler, variation energy/variance scaler, and 1-bar silence watchdog. |
| `docs/danzai-jai-bridge.js` | Unified Proxy around `danzai-engine.js` that routes `fmai-wasm`, `markov-grid` (`.jai`), and `markov-audio` (`.jaia`) styles to the transport controller and audio host. |
| `docs/danzai-jai-transport.js` | Manages the 16th-note playback clock, Intro bar countdown (`INT1`–`INT3`), Ending scheduling and fade ramps (`END1`–`END3`), Solo/DJ bar stepping, and ChordPro 2-bar phrase lookahead. |
| `docs/danzai-jai-audio-host.js` | Manages the `AudioMarkovRunner` lifecycle, per-stem fade `GainNode`s (`drums`, `bass`, `chords`) routed into Jamin's mixer strips, and `.jaia` blob unpacking. |
| `docs/jai-format.js` | Defines the versioned `.jai` JSON schema (`version: 1`) and `.jaia` binary container (`JAIA0001` header + JSON manifest + raw audio payload), saving and loading styles in `USER_MODELING/AI_STYLE/`. |
| `docs/imported-assets.js` | Handles IndexedDB storage, backup ZIP export, and direct single-file `.jai` / `.jaia` importing into `USER_MODELING/AI_STYLE/`. |

### Jamin-AI MIDI (`markov-grid` / `.jai`)

| File | Responsibility |
| :--- | :--- |
| `docs/danzai-trainer.js` | Recursively collects `.KST` files from a user-selected directory, extracts 16-step grids and 1st-order Markov transitions (`pAfter`), and compiles `.jai` files. |
| `docs/danzai-markov-runner.js` | Real-time 16th-note playback engine for `markov-grid` `.jai` styles with wildness scaling and note-duration scheduling. |
| `docs/danzai-maps.js` | Built-in FM-AI style definitions (13 genres), GM drum/program lookup tables, chord-tone snapping (`snapToChordTones`), and diatonic Solo/DJ progression presets. |
| `docs/danzai-output.js` | Routes MIDI/FM-AI events into Jamin's isolated 3-stem SoundFont AudioWorklet (`kst-midi-synth.js`), prevents stuck notes, and manages the anti-gap sustain pad. |
| `docs/danzai-dj.js` | Manages the 32-step (2-bar) WASM seed buffer, phase-locked live chord updates (`band_pos() & 31`), and diatonic bar stepping during Solo / DJ Mode. |
| `docs/danzai-chordpro-bridge.js` | Samples upcoming 2-bar (8-beat / 32-step) chord windows from `chordpro-timeline.js` during `.pptx` / ChordPro playback. |

### Jamin-AI Audio (`markov-audio` / `.jaia`)

| File | Responsibility |
| :--- | :--- |
| `docs/orinayo-trainer.js` | Scans a local folder for OrinAyo `.drum`, `.bass`, and `.chord` files (up to 4 files per stem within ±25% of median BPM), measures bar RMS loudness normalization, and builds `.jaia` bundles named after the folder (`AI: <FolderName>`). |
| `docs/orinayo-sections.js` | Parses `.drum` filename millisecond section metadata, detects 1-bar count-ins (`INT1`) and final crash bars (`END1`), distributes drum grooves across `ARRA`–`ARRH`, and balances multiple `.bass`/`.chord` takes by energy. |
| `docs/realtracks-manifest.js` | Packs the `.jaia` `JAIA0001` binary header, JSON manifest, 16-step Markov pools, and slash-chord polychord lookup table (`slashChordRules`). |
| `docs/audio-markov-runner.js` | Manages `.jaia` `AudioBuffer` decoding, 8-variation bank switching (`VAR 1–4` vs. `VAR 5–8`), immediate live-chord grace-window re-triggering (`< 110ms`), and bar-level riff recombination. |
| `docs/audio-markov-voice.js` | Schedules full-bar Web Audio `BufferSourceNode` playback with click-free `cancelAndHoldAtTime` crossfades, 12-key varispeed pitch/detune compensation, and Intro/Ending swell/fade envelopes. |

### UI & Settings

| File | Responsibility |
| :--- | :--- |
| `docs/style-editor-ai.js` & `docs/style-editor-ai-io.js` | Renders the AI Style Editor, enabling live BPM, DJ progression, wildness, and GM program edits, **Save (.jai/.jaia)**, **Save As…**, **Train MIDI (.jai)…**, and **Train Audio (.jaia)…**. |
| `docs/settings-ui-ai.js` | Renders the global **AI** settings tab and persists default preferences under `settings.danzai` in `localStorage`. |

---

## 2. Audio & MIDI Stem Routing
All three AI engines route directly into Jamin's isolated 3-stem mixer channels (`drums`, `bass`, `chords`), giving every AI style full access to channel faders, mutes, the WAM insert plugin rack, the `-3 dB` master limiter, MoQ live broadcasting, and audio recording:

* **MIDI & FM-AI Stems** → Route through `createKstMidiSynth` AudioWorklet (`MIDI Ch 10` Drums, `Ch 5` Bass, `Ch 3/4/6` Chords & Pad).
* **Jamin-AI Audio Stems** → `AudioMarkovRunner` outputs pass through per-stem fade `GainNode`s (`danzai-jai-audio-host.js`) directly into `mixer.drums`, `mixer.bass`, and `mixer.chords`.

---

## 3. Style Formats & Folder Training (`USER_MODELING/AI_STYLE/`)

### Built-In & Trained Styles
Selecting **AI Generative** in the style browser lists the 13 built-in FM-AI styles (`AI: Drum & Bass` through `AI: Retro`) alongside any saved `.jai` or `.jaia` files in `USER_MODELING/AI_STYLE/`.

### Training Audio Styles (`.jaia` Binary Format)
1. Open **Style Edit** and click **Train Audio (.jaia)…** (leave the Style Name field blank to automatically name the style `AI: <FolderName>`).
2. Select a folder containing OrinAyo audio loops (up to **4 `.drum` + 4 `.bass` + 4 `.chord` = 12 files max** per bundle, keeping decoded Web Audio RAM compact and fast):
   * **`.drum` (`name_bpm_ms1_ms2_....drum`):** Automatically identifies 1-bar stick count-ins (`INT1`), distributes main multi-bar sections across `ARRA`–`ARRH`, isolates 1-bar fills into `FILA`–`FILD`, and captures the final crash bar into `END1`.
   * **`.bass` (`12×2 = 24` slices):** Quality-first layout (`12 MAJ`, `12 MIN`) normalized for loudness (`gainNorm`).
   * **`.chord` (`12×3 = 36` slices):** Quality-first layout (`12 MAJ`, `12 MIN`, `12 SUS4`) supporting full 12-chord polychord/slash-chord mapping (`7`, `Maj7`, `Min7`, `Sus2`, `6`, `Min6`, `9`, `Dim`, `Aug`).
3. **Import / Export:** `.jai` and `.jaia` files can be exported from the Style Editor and re-imported directly via Jamin's top-bar **Import** button (`#btn-import`).

---

## 4. Performance Modes & Varispeed Pitch Lock

* **Live Controller Mode (Default):**
  * **FM-AI & Jamin-AI MIDI:** Steers the 32-step seed buffer and confines notes via `snapToChordTones()`.
  * **Jamin-AI Audio:** Triggers full 1-bar studio riffs on bar boundaries (or immediately on beat boundaries / within a `110ms` live grace window when a chord is played slightly after the beat) with a `3ms` transient attack and `20ms` click-free outgoing crossfade.
* **Tempo Shift (`-6` to `+6` Steps) & Pitch Compensation:**
  * When `ctrl-tempo` shifts playback speed (`rate = targetBpm / sourceBpm`), `audio-markov-voice.js` automatically offsets the chromatic key lookup (`compensatedKey = (rawRoot - semitoneShift) mod 12`) and applies fractional `detune` cents so bass and chords remain locked to concert pitch while drums tighten/loosen naturally.
* **ChordPro 2-Bar Lookahead Mode:** Samples 32-step chord windows from `chordpro-timeline.js` during `.pptx` playback.
* **Solo / DJ Mode (`#btn-solo`):** Steps automatically through diatonic chord progressions anchored to `#ctrl-key`.

---

## 5. Arranger Variations, Intros & Endings

* **8 Variations (`VAR 1–4` / `VAR 5–8`):**
  * **FM-AI:** Scales Song Energy (`Knob 1`) and Chord Variance (`Knob 5`) across `ARRA`–`ARRD`.
  * **Jamin-AI MIDI:** Switches across learned 16-step Markov grids (`ARRA`–`ARRD`).
  * **Jamin-AI Audio:** `VAR 1–4` (`ARRA`–`ARRD`) plays primary drum grooves and foundational bass/chord files; toggling `VAR 5–8` (`ARRE`–`ARRH`) switches to alternate drum sections/secondary `.drum` files, shifts bass/chords to secondary recordings, and adds `+6` `wildness` lift.
* **Fills & Breaks (`FILA`–`FILD`, `BRKA`–`BRKD`):** Triggered automatically on phrase boundaries (4 or 8 bars) or manually via performance buttons.
* **Intros (`INT1`–`INT3`):**
  * **`INT1` (1 Bar):** Plays the 1-bar drumstick count-in while swelling bass and chords smoothly into Beat 1 of `ARRA`.
  * **`INT2` (2 Bars) & `INT3` (4 Bars):** Plays a sparse chord-and-drum intro (bass enters when `ARRA` begins).
* **Endings (`END1`–`END3`):**
  * **`END1` (2 Bars):** Fires the final ending drum crash at 100% volume while smoothly fading bass and chords underneath (or plays a 1-bar fill into a final sustained chord cadence on `.jai` MIDI styles).
  * **`END2` (2 Bars) & `END3` (4 Bars):** Executes a smooth logarithmic fade-out across 2 bars (`END2`) or 4 bars (`END3`) before stopping transport cleanly.

---

## 6. Licensing & Attribution
* **DanZai FM-AI Model & C Engine:** Released by DanZai under the permissive **MIT License**.
* **Rebuilding `fmai.wasm`:** Compiled from DanZai's open-source C99 files (`demo/src/wasm_glue.c`, `fm1/fmai_band.c`, `engine/fmai.c`, `engine/fmai_brain_main.c`) using `clang --target=wasm32 -O2 -nostdlib -ffreestanding -fno-builtin`.
