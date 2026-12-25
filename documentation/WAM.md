# Web Audio Modules 2.0 (WAM 2.0) in Jamin

Jamin supports both **WAM 2.0 audio effect insert chains** (across `master`, `drums`, `bass`, `chords`, `voice1`, and `voice2`) and **WAM 2.0 synthesizer/instrument plugins** (assignable to `Voice 1` and `Voice 2`)—powered by an offline-capable Service Worker virtual filesystem and a dual-mode WAM host bootstrapper.

---

## Features

- **Separate Settings Tabs (`WAM FX` & `WAM Inst`):**
  - **Settings → WAM FX:** Build per-channel serial effect chains (`Master Mix`, `Drums`, `Bass`, `Chords`, `Voice 1`, `Voice 2`), reorder effects (`▲` / `▼`), toggle click-free `Bypass`, or remove inserts.
  - **Settings → WAM Inst:** Assign WAM 2.0 instruments (`isInstrument: true`) to **Voice 1** and/or **Voice 2** (replacing the SpessaSynth SoundFont voice on that slot) and launch each synth's custom GUI.
- **Modal Plugin GUIs (`#wam-gui-dialog`):** Opens native WAM 2.0 WebComponent interfaces inside a shared `<dialog>` host with automatic `destroyGui()` cleanup when closed.
- **Built-In + ZIP-Imported Plugins:** Supports both repository-bundled plugins (`docs/assets/USER_WAM/<slug>/`) and user-imported ZIP archives stored in IndexedDB (`USER_WAM/<slug>/`).
- **Offline Service Worker Hosting:** Intercepts scope-relative `GET` requests under `USER_WAM/` (including `no-store` dynamic module imports) and serves JS modules, `AudioWorklet` processors, WebAssembly binaries, and shared `@webaudiomodules/sdk` helpers directly from IndexedDB.
- **Registration Persistence:** Saves and recalls active effect chains (`wamInserts`) and Voice 1 / Voice 2 WAM instruments (`wamSlug`, `wamState`) across all 20 local registrations.
- **Band External Input:** In a band session, select an external instrument input and use **Input effect** to insert, open, bypass, replace, or remove a WAM effect. The processed signal is sent to band members and to the local monitor; the Ext In mixer volume and mute affect only the local monitor. This effect is local to the member and is cleared when leaving the session.

---

## Architecture Overview

```mermaid
flowchart LR
  subgraph Storage ["Storage & Discovery"]
    Manifest["manifest.json<br/>assets/USER_WAM/&lt;slug&gt;/"]
    IDB["IndexedDB (jamin / files)<br/>USER_WAM/&lt;slug&gt;/"]
    SW["service-worker.js<br/>Virtual USER_WAM/ Route"]
    StorageMod["wam-storage.js<br/>listAvailableWams()"]
  end

  subgraph Host ["WAM Host, Voices & UI"]
    UI["wam-ui.js + wam-dialog.js<br/>WAM FX &amp; WAM Inst Tabs"]
    Rack["wam-rack.js<br/>WamEnv / SDK Host + FX Chains"]
    Inst["wam-instrument.js + voices.js<br/>Voice 1 &amp; Voice 2 MIDI Routing"]
    Regs["registrations.js + rig-bridge.js<br/>State Save / Recall"]
  end

  subgraph Audio ["Web Audio Mixer Graph"]
    Synth["WAM Instrument<br/>(Voice 1 / Voice 2)"]
    Fader["Channel Fader<br/>mixer[ch]"]
    FX["Active WAM FX Chain<br/>(Slot 0 → Slot N)"]
    Out["insertOut[ch]"]
    Master["mixer.master → Limiter → Speakers / MoQ"]
  end

  Manifest --> StorageMod
  IDB --> StorageMod
  IDB --> SW
  StorageMod --> UI
  StorageMod --> Rack
  StorageMod --> Inst
  UI <--> Rack
  UI <--> Inst
  Regs <--> Rack
  Regs <--> Inst
  SW -. "import() / addModule()" .-> Rack
  SW -. "import() / addModule()" .-> Inst
  Synth --> Fader --> FX --> Out --> Master
```

---

## Audio & MIDI Signal Routing

```mermaid
flowchart LR
  subgraph Input ["Performance Controllers"]
    Ctrl["CRKD Guitar / QWERTY / Web MIDI / ChordPro"]
  end

  subgraph Voices ["Voice 1 & Voice 2"]
    Router["createVoiceRouter()<br/>(Octave + Transpose)"]
    WamV["WAM Instrument<br/>scheduleEvents('wam-midi')"]
    Sf2V["SpessaSynth SF2<br/>noteOn / noteOff"]
  end

  subgraph Mixer ["Post-Fader Insert Graph"]
    Fader["mixer.voice1 / voice2<br/>(Fader &amp; Mute)"]
    Chain["WAM FX Chain<br/>(e.g. Chorus → KB Verb)"]
    Out["insertOut.voice1 / voice2"]
    Master["mixer.master → Master FX → Limiter"]
  end

  Ctrl --> Router
  Router -- "if WAM loaded" --> WamV --> Fader
  Router -- "if SF2 loaded" --> Sf2V --> Fader
  Fader --> Chain --> Out --> Master
```

- **Unified Voice Output:** A WAM instrument loaded on Voice 1 or Voice 2 connects directly into `mixer.voice1` or `mixer.voice2`, so track volume sliders, mute toggles, and downstream WAM insert effects process WAM synths identically to SoundFont patches.
- **Post-Fader Stem Inserts:** Pulling down or muting a stem fader stops feeding signal into downstream reverb or delay inserts.
- **Pre-Limiter Master Inserts:** Master insert effects process the summed mix before the shared `-3 dB` limiter and Media over QUIC audience broadcast.

---

## Package Format & Helper Scripts

### Directory Structure (`USER_WAM/<slug>/`)

```text
USER_WAM/
├── kb-verb/
│   ├── descriptor.json   # { "name": "KB Verb", "isInstrument": false, ... }
│   └── index.js          # WAM 2.0 ES module entry point
├── obxd/
│   ├── descriptor.json   # { "name": "OBXD", "isInstrument": true, ... }
│   ├── index.js
│   └── ...               # AudioWorklet, .wasm, GUI assets
├── sdk/                  # Optional shared @webaudiomodules/sdk (hidden from UI lists)
└── sdk-parammgr/         # Optional shared @webaudiomodules/sdk-parammgr (hidden from UI lists)
```

For plugins copied directly into `docs/assets/USER_WAM/`, place any shared `sdk` and `sdk-parammgr` dependencies alongside the plugin folders and regenerate `docs/manifest.json`. The host prefers the SDK from the same location as the plugin, then tries the other location.

### PowerShell Packaging Helpers

- `./create-kb-verb.ps1` — Extracts `KB Verb` into `docs/assets/USER_WAM/kb-verb/`.
- `./create-test-wam-zip.ps1 -AllEffects` — Packages audio effects from `@toneflix/studio-wams` into `studio-wams-effects.zip`.
- `./pack-wam-instrument.ps1 -Plugin OBXD` — Packages WAM 2.0 instruments from `webaudiomodules/wam-examples` (including shared `sdk` and `sdk-parammgr` dependencies) into forward-slash `USER_WAM/` ZIP archives.

---

## Module Reference

| File | Responsibility |
| :--- | :--- |
| `docs/wam-storage.js` | Discovers built-in (`assets/USER_WAM/`) and IndexedDB (`USER_WAM/`) plugins while filtering out `sdk` / `sdk-parammgr` helper directories. |
| `docs/wam-rack.js` | Initializes the WAM host (`initializeWamHost` when present, or built-in `WamEnv` fallback) and manages per-channel effect insert chains (`addInsert`, `removeInsert`, `moveInsert`, `setBypass`, `getState`, `setState`). |
| `docs/wam-instrument.js` | Loads WAM 2.0 instruments (`loadWamInstrument`), routes MIDI note-on/note-off events (`createVoiceRouter`), and manages instrument cleanup. |
| `docs/wam-ui.js` | Renders the **Settings → WAM FX** and **Settings → WAM Inst** tabs. |
| `docs/wam-dialog.js` | Manages the shared `<dialog id="wam-gui-dialog">` modal host and `createGui()` / `destroyGui()` lifecycle. |
| `docs/voices.js` | Coordinates SoundFont and WAM instruments across Voice 1 and Voice 2 and persists `wamSlug` / `wamState`. |
| `docs/service-worker.js` | Serves virtual `USER_WAM/<slug>/...` requests from IndexedDB offline. |
| `test/wam-rack.test.js` | `node --test` unit and integration tests covering catalog discovery, serial FX chains, reordering, bypass, WAM instrument MIDI routing, and state round-trips. |

---

## Testing

```bash
node --test test/wam-rack.test.js
npm test
```
