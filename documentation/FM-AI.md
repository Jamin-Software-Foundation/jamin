# DanZai FM-AI Generative Accompaniment in Jamin

Jamin integrates **DanZai FM-AI 1.0**—a lightweight, MIT-licensed Gated Recurrent Unit (GRU) neural network compiled to WebAssembly (`docs/vendor/danzai/fmai.wasm`, 329 KB)—as a zero-dependency generative accompaniment mode. Rather than relying on pre-recorded `.KST` MIDI patterns or audio loops, FM-AI generates drums, basslines, and chord rhythms in real time on every 16th-note step while remaining strictly confined to Jamin's active harmony.

---

## 1. Architecture & Module Map

| File | Responsibility |
| :--- | :--- |
| `docs/vendor/danzai/fmai.wasm` | Precompiled C99 integer inference engine (`fmai.c` + `fmai_band.c`) with the 160-cell, 312,234-parameter GRU brain embedded. |
| `docs/danzai-engine.js` | Core lifecycle manager, `AudioContext.currentTime` 16th-note scheduler, variation energy/variance scaler, and 1-bar silence watchdog. |
| `docs/danzai-maps.js` | Style definitions (13 genres), General MIDI drum/program lookup tables, chord-tone snapping (`snapToChordTones`), and diatonic Solo/DJ progression presets. |
| `docs/danzai-output.js` | Routes AI events into Jamin's isolated 3-stem SoundFont AudioWorklet (`kst-midi-synth.js`), tracks active notes to prevent stuck pitches, and manages the anti-gap sustain pad. |
| `docs/danzai-dj.js` | Manages the 32-step (2-bar) WASM seed buffer, phase-locked live chord updates (`band_pos() & 31`), and diatonic bar stepping during Solo / DJ Mode. |
| `docs/danzai-chordpro-bridge.js` | Samples upcoming 2-bar (8-beat / 32-step) chord windows from `chordpro-timeline.js` during `.pptx` / ChordPro playback. |
| `docs/settings-ui-ai.js` | Renders the **AI** settings tab and persists user preferences under `settings.danzai` in `localStorage`. |

### Audio & MIDI Stem Routing
DanZai's output callbacks feed directly into `kst-midi-engine.js`'s `createKstMidiSynth` AudioWorklet, giving AI styles full access to Jamin's channel faders, mutes, WAM insert rack, master limiter, and MoQ broadcast output:

* **Drums (`drum_hit`)** → **Drums Stem** (`MIDI Ch 10` / `KETRON_CHANNELS.DRUMS[1]`)
* **Bass 1 (`part 0`)** → **Bass Stem** (`MIDI Ch 5` / `KETRON_CHANNELS.BASS[0]`)
* **Chords (`part 2`)** → **Chords Stem** (`MIDI Ch 3` / `KETRON_CHANNELS.CHORDS[0]`)
* **Lead Melody (`part 1`)** → **Chords Stem** (`MIDI Ch 4` / `KETRON_CHANNELS.CHORDS[1]`, muted by default)
* **Anti-Gap Sustain Pad** → **Chords Stem** (`MIDI Ch 6` / `KETRON_CHANNELS.CHORDS[2]`)

---

## 2. Included Generative Styles
Selecting **AI Generative** in the style browser exposes 13 trained genre styles with native default tempos:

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

---

## 3. Performance Modes

### A. Live Controller Mode (Default)
When performing with a CRKD guitar controller, QWERTY keyboard, Sonicake NeoUke, LiberLive C1, or Web MIDI keyboard:
* **Phase-Locked Seed Steering:** `setChord(type, root, bass)` reads the neural network's current 16th-note position (`W.band_pos() & 31`) and writes the new chord voicing ahead into the 32-step seed buffer without resetting the drum groove.
* **Strict Chord-Tone Confinement:** `snapToChordTones()` confines every AI bass note to the chord's bass root/fifth and snaps every chord stab to the nearest allowed chord tone (`Maj`, `Min`, `7th`, `Min7`, `Maj7`, `6th`, `Min6`, `9th`, `Sus2`, `Sus4`, `Dim`, `Aug`).
* **Anti-Gap Sustain Pad:** Holds a gentle background pad voicing on `MIDI Ch 6` across chord changes so rhythmic gaps in the neural network never leave dead air.

### B. ChordPro 2-Bar Lookahead Mode
During `.pptx` / ChordPro sequencer playback (`ppt-sequencer-bridge.js`):
* `danzai-chordpro-bridge.js` slices the upcoming 2 bars (8 beats = 32 sixteenth-note steps) ahead of each 2-bar boundary and loads them via `scheduleChordProPhrase()`, allowing the GRU to anticipate upcoming chord changes.
* When ChordPro playback stops, `releaseLiveChordMode()` returns control to live controller input.

### C. Solo / DJ Mode (`#btn-solo`)
When **SOLO** is toggled ON, live chord detection is bypassed so the performer can play lead melodies over an automatic diatonic progression anchored to `#ctrl-key`:
* On every bar downbeat (`stepCounter % 16 === 0`), `danzai-dj.js` advances through the selected progression preset (e.g., `I – V – vi – IV`), confines the AI's bass and chords to that bar's diatonic harmony, and displays the active chord and song key in `#out-chord` (`AI DJ`) for sight-reading cues.

---

## 4. Arranger Variations & Transitions
* **Variations (`ARRA`–`ARRD`):** Automatically scale both **Song Energy** (`Knob 1`) and **Chord Variance / VARY** (`Knob 5`, relative to the user's configured baseline):
  * `ARRA`: Energy `64` (Calm: only the model's kick, snare, clap and closed hat), `VARY` offset `-8`, drum velocity 85%
  * `ARRB`: Energy `64` (Groove), `VARY` offset `0`, drum velocity 90%
  * `ARRC`: Energy `96` (Build), `VARY` offset `+8`, drum velocity 95% and soft hi-hats on the "and" of beats 2 and 4
  * `ARRD`: Energy `127` (Drop), `VARY` offset `+16`, full drum velocity and soft offbeat eighth-note hi-hats
* Every variation keeps a steady pulse (kick on beats 1 and 3, hi-hat on every beat). Added hits are omitted when the model already plays that drum on the step, and follow the drum mute. The model still determines the kick, snare and underlying groove; its generated density can vary and is not guaranteed to increase on every bar.
* **Fills & Breaks (`FILA`–`FILD`, `BRKA`–`BRKD`):** Temporarily spike **Creativity / WILD** (`110`) and **VARY** (`+24`) for up to 8 sixteenth-note steps. An auto-fill switches to the requested variation at the next bar; explicit fills return to the current variation.
* FM-AI has no separate intro patterns, so playback starts on `ARRA`.
* **`.strumseq` Synchronization:** `start()` anchors `lastAudioTime` to `startTimeSec` and pre-charges the step accumulator by one 16th note so Step 0 lands on Beat 1 alongside `.strumseq`.

---

## 5. AI Settings Tab (`settings.danzai`)
All parameters are configurable live from **Settings → AI** and persisted in `localStorage` (`jamin-settings-v1`):

* **Instruments:**
  * **Drum kit:** General MIDI / GS drum kit program (`0` Standard, `8` Room, `16` Power, `24` Electronic, `25` TR-808, `32` Jazz, `40` Brush, `48` Orchestra, `56` SFX).
  * **Bass / Chords / Melody patch:** `AI Auto-Pick (-1)` or any General MIDI patch (`1–128`).
  * **Mute AI lead melody:** Mutes `part 1` (`FMAI_MUTE_MELODY = 8`) by default so the AI leaves melodic space for the performer.
* **Anti-Gap Sustain Pad:**
  * **Fill harmonic gaps with sustain pad:** Enables/disables the background pad (`MIDI Ch 6`).
  * **Gap sustain patch & velocity:** Sets the GM program (default `89: Warm Pad`) and note velocity (`1–127`, default `54`).
* **Neural Network Behavior:**
  * **Creativity / WILD (`0–127`):** Controls GRU sampling temperature (default `40`).
  * **Chord variance / VARY (`0–127`):** Sets the baseline rhythmic variance scaled across `ARRA`–`ARRD` (default `24`).
  * **1-bar silence watchdog:** Temporarily nudges energy to `DROP` (`127`) if the AI produces no drum or unmuted note events for 16 consecutive steps, then restores the selected variation.
  * **Solo / DJ progression:** Selects the diatonic chord loop used when Solo Mode is active (`Pop`, `Minor Epic`, `50s / Doo-Wop`, `Jazz Turnaround`, `Blues Groove`, `Club / House`, `One-Chord Vamp`, `Minor Vamp`).

---

## 6. Licensing & Attribution
* **DanZai FM-AI Model & C Engine:** Released by DanZai under the permissive **MIT License**.
* **Rebuilding `fmai.wasm`:** Compiled from DanZai's open-source C99 files (`demo/src/wasm_glue.c`, `fm1/fmai_band.c`, `engine/fmai.c`, `engine/fmai_brain_main.c`) using `clang --target=wasm32 -O2 -nostdlib -ffreestanding -fno-builtin`.
