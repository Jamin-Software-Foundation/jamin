# Jamin

Jamin is a static, browser-based live music arranger. It combines:

- Ketron-style accompaniment loops with bar-quantized variations, fills, breaks, and endings
- Two independent SoundFont voices
- Web MIDI, an on-screen keyboard, Bluetooth NeoUke input, and CRKD guitar-controller input
- A live strum sequencer, dual-guitar/voice engine, and guitar pedalboard/IR cabinet
- Registrations, imported assets, and browser-local storage
- Peer-to-peer band sessions with chat, role assignment, controller sharing, WebRTC voice, and external instrument audio
- Optional Media over QUIC performance broadcasts and a separate audience stage
- PPTX presentation control, including an optional second-screen audience view
- Offline installation through a service worker

The app has no server runtime or build step. The repository is served as static files, and the browser executes local JavaScript modules directly.

<img width="1904" height="1079" alt="Jamin console" src="https://github.com/user-attachments/assets/43af808a-cd26-4e16-94e8-db39202fd809" />

See [ARCHITECTURE.md](ARCHITECTURE.md) for module dependencies, persistence boundaries, and detailed Mermaid workflows.

## How it works

```mermaid
flowchart LR
    HTML["index.html"] --> Layout["console-layout.js"]
    HTML --> Offline["offline.js"]
    Layout --> App["index.js"]
    App --> Assets["Manifest + IndexedDB"]
    App --> Arranger["Arranger player"]
    App --> Synth["Two SoundFont voices"]
    App --> Guitar["Guitar controller"]
    App --> Band["Band session"]
    App --> Present["PPT presenter"]
    App --> Broadcast["MoQ broadcaster"]
    Inputs["MIDI / keyboard / NeoUke / CRKD"] --> Arranger
    Inputs --> Synth
    Assets --> KST["KST & loop loader"]
    KST --> Arranger
    Arranger --> Mixer["Web Audio mixer"]
    Synth --> Mixer
    Guitar --> Synth
    Mixer --> Output["Speakers"]
    Mixer --> Broadcast
    Band <-->|"Trystero + WebRTC"| Peers["Other browsers"]
    Band --> Mixer
    Present --> Audience["Second-screen BroadcastChannel"]
    Broadcast --> Relay["MoQ relay"]
    Relay --> Listener["listen/ audience stage"]
```

## Quick start

Serve the repository over localhost or HTTPS:

```sh
python3 -m http.server 8000
```

Open `http://localhost:8000/`.

1. Press **OFF/ON** to load `manifest.json` and the browser's imported assets.
2. Select a style in the Style browser.
3. Select patches for Voice 1 and Voice 2.
4. Enable MIDI, NeoUke, or the guitar controller.
5. Press **START** to begin the arranger.

Hardware input requires a compatible browser and, for some devices, HTTPS or localhost and explicit permission.

On a phone, use **Browse**, **Setup**, **Sound**, **Mixer**, and **Play** to switch between console sections. The desktop console returns automatically on wider screens. Hardware and browser feature availability varies by device.

## Core features

### Arranger and mixer

- Loads `.KST` style metadata and drum, bass, and chord loop folders.
- Supports tempo shift, key transpose, eight arranger variations, fills, breaks, and quantized endings.
- Synchronizes arranger downbeats with an active `.strumseq` guitar clock.
- Provides separate drum, bass, chord, Voice 1, Voice 2, and master channels.
- Applies a shared DynamicsCompressor limiter at the master output.
- Saves and recalls 20 local registrations containing style and performance settings.

Select a style and open **Style Edit** to replace drum parts with matching parts from other
tempo-compatible LiveDrum folders, or choose tempo-compatible RealBass and RealChord variations.
**Save** overwrites the style in browser storage after confirmation; **Save As** creates and
selects a named copy. When drum parts change, the editor stores a new LiveDrum folder in
IndexedDB using the original folder name plus a short edit suffix, and points the KST to it;
the original loops remain unchanged. These folders are
included in storage backups and band asset transfers.
**Preview** plays the current selections without saving, and the arranger controls can be used
to try variations. Press **Stop Preview** to restore the saved style; preview also stops when
leaving the editor and is unavailable during a band session.

### Guitar and `.strumseq`

Connect a CRKD Les Paul-style receiver in PC/guitar-default mode (not KEYJAM or Festival). Press **Guitar Off** to enable the gamepad input.

The controller stages chord voicings from fret combinations, commits them through the strum bar, and drives:

- Voice 1: six-string guitar, `.strumseq` rhythms, basslines, arpeggios, and guitar noise
- Voice 2: a sustaining pad or strings voice
- StrumSeq, Boom-Chick, and three arpeggio modes
- Auto-Hold and Auto-Strum
- Direct variation, fill, break, stop, transpose, and mute commands

NeoUke can provide an alternate Bluetooth-capable input. The profile in `crkd-gamepad.js` can be adapted to compatible controller layouts.

### Importing assets

Use **Import** to select a ZIP containing:

- `USER_STYLE/` - `.KST` styles
- `USER_MODELING/` - drum, bass, and chord loops
- `USER_IR/` - cabinet impulse responses
- `VOICES/` - `.sf2` files or chunked `part_00`, `part_01`, ... voice folders
- `STRUMSEQ/` - Ample Sound `.strumseq` pattern XML

Parent folders inside the ZIP are supported. Paths are validated, files are staged in IndexedDB, and a complete staged import replaces existing files atomically. Reimporting a path replaces that import; imported modeling audio takes precedence over a built-in file with the same normalized name.

WAV audio is converted to Ogg Vorbis quality 4 in mono or stereo. FLAC and OGG are stored without conversion. Imported assets are local to the browser profile and subject to storage quotas.

The **Storage** browser lists imported files, supports category/search filtering, backup ZIP export, staged-import cleanup, orphaned modeling-loop cleanup, and filtered or individual deletion.

### Registrations

The **Save reg** and **Recall** controls persist 20 registrations in `localStorage`. A registration includes style/tempo/key state, mixer levels and mutes, SoundFont selections/effects, guitar mode settings, and active strum patterns. Registrations do not include all imported file data.

Save and recall are unavailable while in a band session.

## Band mode

```mermaid
sequenceDiagram
    actor Leader
    actor Member
    participant LeaderApp as Leader browser
    participant Room as Trystero/WebRTC room
    participant MemberApp as Member browser
    participant Assets as Member IndexedDB
    participant Audio as Local mixer

    Leader->>LeaderApp: Join room
    Leader->>MemberApp: Share invitation link
    Member->>MemberApp: Open invitation
    MemberApp->>Room: Join
    Room-->>LeaderApp: Member joined
    LeaderApp->>MemberApp: Snapshot, roles, and recalled registration
    MemberApp->>Assets: Check required files
    opt Missing asset
        MemberApp->>LeaderApp: Request asset path
        LeaderApp->>MemberApp: Stream chunked file
        MemberApp->>Assets: Store and activate
    end
    Leader->>Room: Transport, mixer, rig, voice, or role changes
    Room-->>MemberApp: Shared state
    Member->>Room: Assigned guitar or MIDI events
    Room-->>MemberApp: Peer events
    MemberApp->>Audio: Render locally
```

- The leader creates and administers the room.
- Members open a private invitation link and join automatically.
- Guitar and MIDI roles are held by at most one member each.
- The leader snapshots the latest recalled registration, style, transport, voice, rig, synth, and mixer state.
- Missing SoundFonts, selected style loops, and cabinet IRs are transferred into member IndexedDB storage.
- Strum patterns are not transferred and must be installed by each browser.
- Controller events are rendered locally, so playback timing may differ with network and audio latency.
- External instrument inputs send mono PCM through an unreliable, unordered WebRTC data channel.
- Remote instrument slots provide volume, mute, and RTT display.

Use **Enable sound** for browser audio activation and **Enable microphone** for explicit voice capture. Chat and private voice audio remain inside the Trystero/WebRTC session.

## Live audience broadcast

Band leaders can broadcast the post-limiter master mix over Media over QUIC:

1. Open the Band browser and enter the relay URL.
2. Optionally enter publish and subscribe JWT tokens.
3. Press **Go live**.
4. Share the generated listener URL.

Jamin creates a random public broadcast ID, decoupled from the private band room ID, and publishes:

- A stereo 160 kbps Opus `.hang` audio track
- A throttled `meta.json` track with style, BPM, key, chord, variation, lineup, and gestures

The standalone `listen/` page uses `moq-watch`, taps the live Web Audio output for an analyser, and renders an animated canvas stage. Band text chat and private WebRTC voice are not included in the broadcast.

Relay URLs and tokens are stored separately in `localStorage`. The MoQ bundles can be rebuilt with `npm run vendor:moq` or `create-moq-bundles.ps1`.

## PPTX presentations

Open **PPT** in the console to load a `.pptx` file. Jamin renders it in-canvas and provides previous/next controls. **2nd Screen** opens `audience.html`, selects a secondary display when permission is available, and synchronizes slide loading and navigation through `BroadcastChannel`.

A `.pptx` can be saved automatically alongside a selected style as `STYLE_NAME.pptx`; the PPT presenter restores matching saved presentations and supports deletion of browser-owned copies.

If no frets are held, a CRKD strum-down/up event advances or reverses the loaded presentation when the PPT view or audience window is active.

## Offline use

Jamin supports PWA-style offline caching on HTTPS or localhost:

- `offline.js` registers `service-worker.js`.
- Installation fetches `manifest.json` and caches the app shell plus every listed asset.
- Cached same-origin GET requests are served cache-first.
- Activation removes older `jamin-offline-*` caches.
- Updates wait until all Jamin tabs are closed.
- Imported assets remain in separate IndexedDB storage and do not have to be cached by the service worker.

Clear site data to remove both offline app data and imported assets.

## Development and tests

There is no application build or install step. Node 20+ and npm are used for vendoring and tests:

```sh
npm install
npm test
```

Tests cover imported assets, KST and arranger behavior, mixer routing, MIDI and guitar input, band session state, asset sync, IR cabinets, voice routing, PPT storage, MoQ metadata, the listener stage, and service-worker behavior.
