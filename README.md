# Jamin

Jamin is a static, browser-based live music arranger. It combines:

- Ketron-style accompaniment loops with bar-quantized variations, fills, breaks, and endings
- Two independent SoundFont voices
- Web MIDI, an on-screen keyboard, Bluetooth NeoUke input, and CRKD guitar-controller input
- A live strum sequencer, dual-guitar/voice engine, and guitar pedalboard/IR cabinet
- Registrations, imported assets, and browser-local storage
- Peer-to-peer band sessions and Media over QUIC broadcasts (temporarily unavailable)
- A separate Media over QUIC audience stage
- PPTX presentation control, including an optional second-screen audience view
- Offline installation through a service worker

The app has no server runtime or build step. The repository is served as static files, and the browser executes local JavaScript modules directly.

<img width="1660" height="1102" alt="image" src="https://github.com/user-attachments/assets/3ad60885-5a9f-4fe5-9fc7-c3dd39b0a4cd" />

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
4. Choose the guitar device in **Settings → Guitar**, then enable Guitar, MIDI, or Keyboard.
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

### Full Ketron .KST compatibility

Jamin supports all three Ketron .KST style formats out of the box:
- Audio-Only .KST: Plays LiveDrum, RealBass, and RealChord audio loops referenced in the style's KSHP block.
- MIDI-Only .KST: Parses embedded Standard MIDI File (SMF) Ketron sections (ARRA–ARRD, FILA–FILD, BRKA–BRKD, INT1–INT3, and END1–END3 across _MAJ, _MIN, and _SEV tables) and renders them through an isolated three-stem AudioWorklet synthesizer backed by the General MIDI SoundFont in VOICES/.
- Hybrid Audio + MIDI .KST: Combines audio loops and MIDI tracks within the same style. Audio always takes priority per stem and per section—wherever a LiveDrum, RealBass, or RealChord audio loop is present, its corresponding MIDI stem is muted automatically, while MIDI fills in any missing stems or sections (such as MIDI intros, fills, or chord tracks paired with audio drums).

Key details of the MIDI style engine:
- Three Isolated Mixer Stems: Ketron MIDI channels are split into independent Drums (MIDI Ch 9–10), Bass (MIDI Ch 5), and Chords (MIDI Ch 3–4, 6–8, 11–12) AudioWorklet outputs wired directly into Jamin's Drums, Bass, and Chord mixer sliders, mute buttons, master limiter, and MoQ broadcast.
- Real-Time Chord Adaptation: Automatically transposes C-Major/Minor/Seventh Ketron accompaniment patterns to any detected chord root and quality, adapting _MAJ-only patterns for Minor and Seventh chords when dedicated _MIN/_SEV tables are empty.
- Bar-Phase Transitions: Synchronizes MIDI playback to AudioContext.currentTime so mid-bar fills/breaks pick up at the exact current beat position and land cleanly on Beat 1 of the target variation.

### Guitar and `.strumseq`

Connect a CRKD Les Paul-style receiver in PC/guitar-default mode (not KEYJAM or Festival). Press **Guitar Off** to enable the gamepad input.

The controller stages chord voicings from fret combinations, commits them through the strum bar, and drives:

- Voice 1: six-string guitar, `.strumseq` rhythms, basslines, arpeggios, and guitar noise
- Voice 2: a sustaining pad or strings voice
- StrumSeq, Boom-Chick, and three arpeggio modes
- Auto-Hold and Auto-Strum
- Direct variation, fill, break, stop, transpose, and mute commands

NeoUke can provide an alternate Bluetooth-capable input. The profile in `crkd-gamepad.js` can be adapted to compatible controller layouts.

### Settings

Open **Settings** for General, MIDI, Guitar, Keyboard, and Band configuration. Settings are saved in this browser on this device. The default tempo is used when a style has no embedded or audio-folder tempo; style tempos take precedence. Auto-fill can also be changed from the performance toolbar.

**Reset to defaults** resets these settings, including Trystero peer options. The separately stored MoQ relay URL and tokens are kept.

MIDI settings include the input device, generic mixer and start/stop CC numbers, and program changes. Program numbers shown in settings are 1–128: by default 1–8 select variations, 9–12 select fills A–D, and 13–16 select breaks A–D. Launchkey and iRig device-specific controls retain their existing mappings. The KST SoundFont defaults to General MIDI; changing it takes effect when the next MIDI or hybrid style is loaded.

Guitar settings select CRKD or NeoUke, initial play mode, strum/hold and noise defaults, fret chords, and whammy fret masks. Keyboard settings reassign the physical keys used by the commands and modifier combinations; assigning a key already in use swaps the two assignments. Band settings hold the MoQ relay URL and optional tokens (kept separately in local storage) plus Trystero peer options: room namespace, Nostr relay URLs or relay count, and an optional TURN server. Peer options apply the next time a band is joined; peers must share the same room namespace.

### QWERTY controller

Select **Keyboard Off** to enable the computer keyboard instead of the guitar. **Keyboard On** disables it. It uses the same voices, modes and arranger-key transposition as the guitar controller. Chord keys stage a chord; Up strums up and Down strums down. Releasing both strum keys releases the sound unless Auto-Hold is on.

| Key | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 0 | - | = |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Third bass | A | E | B | F# | Db | Ab | Eb | Bb | F | C | G | D |
| **Key** | **Q** | **W** | **E** | **R** | **T** | **Y** | **U** | **I** | **O** | **P** | **[** | **]** |
| Chord | F | C | G | D | A | E | B | F# | Db | Ab | Eb | Bb |
| **Key** | **A** | **S** | **D** | **F** | **G** | **H** | **J** | **K** | **L** | **;** | **'** | **# / \\** |
| Chord | Dm | Am | Em | Bm | F#m | C#m | G#m | D#m | Bbm | Fm | Cm | Gm |
| **Key** | **ISO** | **Z** | **X** | **C** | **V** | **B** | **N** | **M** | **,** | **.** | **/** | — |
| Fifth bass | C | G | D | A | E | B | F# | Db | Ab | Eb | Bb | — |

The ISO key is the extra key immediately left of Z; on keyboards without it, reassign it in Keyboard settings. A bass key by itself selects its column's major chord over that bass. Within a column, major + minor selects major sus4; major + upper-row bass selects major over its second; minor + upper-row bass selects the minor chord with the fifth of its paired major chord in the bass (for example, S + 2 = Am/G); major or minor + fifth-row bass selects a dominant or minor seventh; upper-row + fifth-row bass selects major sixth. The most recently held chord column takes precedence. Chords are relative to the selected arranger key. If a style lacks an extended chord loop, its major or minor loop is used while the guitar voice plays the extension.

| Keys | Action |
| --- | --- |
| Shift+1–5 | StrumSeq, Boom-Chick, yellow/blue/orange arpeggio |
| Shift+6–9 | Toggle Auto-Hold, Auto-Strum, noise mode, pad |
| Shift+0, Shift+-, Shift+= | Stop and reset, tap tempo, break |
| Ctrl+1–5 | Toggle drums, bass, chords, guitar, pad |
| Alt+1–0 | Recall registrations 1–10 |
| Ctrl+Shift+1–0 | Recall registrations 11–20 |
| Delete, Home, End, Page Up, Page Down | StrumSeq, Boom-Chick, yellow/blue/orange arpeggio |
| Backspace | Fill |

Right/Left cycle variations forward/backward within the active 1–4 or 5–8 bank; Insert switches banks. Enter starts/ends; Escape stops immediately and silences guitar notes. Keyboard input is ignored in editable fields and while Meta is held. Losing window focus silences the keyboard; turn it off when typing elsewhere.

Press the modifier before the number key. Modified number keys do not select a bass chord; unmodified keys retain the chord mapping. Ctrl+Alt combinations are not assigned. Browser or operating system shortcuts may intercept some combinations; available shortcuts vary by device.


### Importing assets

Use **Import** to select a ZIP containing:

- `USER_STYLE/` - `.KST` styles
- `USER_MODELING/` - drum, bass, and chord loops
- `USER_IR/` - cabinet impulse responses
- `VOICES/` - `.sf2` files or chunked `part_00`, `part_01`, ... voice folders
- `STRUMSEQ/` - Ample Sound `.strumseq` pattern XML

Parent folders inside the ZIP are supported. Paths are validated, files are staged in IndexedDB, and a complete staged import replaces existing files atomically. Reimporting a path replaces that import; imported modeling audio takes precedence over a built-in file with the same normalized name.

Under **Settings → General → Imports**, choose whether imported WAV files are kept unchanged, encoded as FLAC, or encoded as Ogg Vorbis. OGG defaults to quality 4 and supports whole-number qualities from -1 to 10. OGG encoding supports mono or stereo; FLAC supports up to eight channels and encodes the browser-decoded audio at 24-bit precision. Browser decoding may resample to the audio context's sample rate. Existing FLAC and OGG files are stored without conversion. Imported assets are local to the browser profile and subject to storage quotas.

The **Storage** browser lists imported files, supports category/search filtering, backup ZIP export, staged-import cleanup, orphaned modeling-loop cleanup, and filtered or individual deletion.

### Registrations

The **Save reg** and **Recall** controls persist 20 registrations in `localStorage`. A registration includes style/tempo/key state, mixer levels and mutes, SoundFont selections/effects, guitar mode settings, and active strum patterns. Registrations do not include all imported file data.

## Band mode

**Temporarily unavailable.** Creating and joining rooms, including invitation links,
is disabled because band synchronization does not yet support the current WAM voice
state, ChordPro sequencer, and Bluetooth guitar controller paths. The QWERTY
controller remains available for local playing. The workflow below describes the
existing implementation, not a currently available feature.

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
- Missing SoundFonts (including the General MIDI bank for MIDI styles), selected style loops, and cabinet IRs are transferred into member IndexedDB storage. Large soundfont banks may take time and storage to transfer.
- Strum patterns are not transferred and must be installed by each browser.
- Controller events are rendered locally, so playback timing may differ with network and audio latency.
- External instrument inputs send mono PCM through an unreliable, unordered WebRTC data channel.
- Remote instrument slots provide volume, mute, and RTT display.

Use **Enable sound** for browser audio activation and **Enable microphone** for explicit voice capture. Chat and private voice audio remain inside the Trystero/WebRTC session.

## Live audience broadcast

Broadcasting from Jamin is temporarily unavailable because its controls require an
active band session. When band mode is available, band leaders can broadcast the
post-limiter master mix over Media over QUIC:

1. Open the Band browser and enter the relay URL.
2. Optionally enter publish and subscribe JWT tokens.
3. Press **Go live**.
4. Share the generated listener URL.

Jamin creates a random public broadcast ID, decoupled from the private band room ID, and publishes:

- A stereo 160 kbps Opus `.hang` audio track
- A throttled `meta.json` track with style, BPM, key, chord, variation, lineup, and gestures

The standalone `listen/` page uses `moq-watch`, taps the live Web Audio output for an analyser, and renders an animated canvas stage. Band text chat and private WebRTC voice are not included in the broadcast.

Relay URLs and tokens are stored separately in `localStorage`. Rebuild the bundles in `docs/vendor/moq/` with `npm run vendor:moq` or `create-moq-bundles.ps1`.

## PPTX presentations

Open **PPT** in the console to load a `.pptx` file. Jamin renders it in-canvas and provides previous/next controls. **2nd Screen** opens `audience.html`, selects a secondary display when permission is available, and synchronizes slide loading and navigation through `BroadcastChannel`.

A `.pptx` can be saved automatically alongside a selected style as `STYLE_NAME.pptx`; the PPT presenter restores matching saved presentations and supports deletion of browser-owned copies.

If no frets are held, a CRKD strum-down/up event advances or reverses the loaded presentation when the PPT view or audience window is active.

Presenter notes can contain extended ChordPro for synchronized arranger playback, slide lyrics and MIDI export. See [ChordPro presenter and sequencer](CHORDPRO.md).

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

The app is served from `docs/`. Node 20+ and npm are used for vendoring and tests:

```sh
npm ci
npm test
```

Tests cover imported assets, KST and arranger behavior, mixer routing, MIDI and guitar input, band session state, asset sync, IR cabinets, voice routing, PPT storage, MoQ metadata, the listener stage, and service-worker behavior.
