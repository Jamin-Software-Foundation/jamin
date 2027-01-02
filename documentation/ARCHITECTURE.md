# Architecture

Jamin is a static browser application served from `docs/`, with no application server or build step at runtime. `index.html` supplies the DOM and import map, `console-layout.js` restructures the original controls into the performance console, and `index.js` composes ES modules through callbacks and browser APIs. Third-party bundles are prepared separately and checked in.

## Runtime topology

```mermaid
flowchart TD
    subgraph Browser["Browser page"]
        HTML["index.html"]
        Layout["console-layout.js"]
        App["index.js"]
        Offline["offline.js"]
        HTML --> Layout
        HTML --> Offline
        HTML --> App
        Layout --> App
    end

    subgraph Assets["Asset and persistence layer"]
        Manifest["manifest.json"]
        Store["IndexedDB jamin/files"]
        Staging["IndexedDB jamin/staging"]
        Registrations["localStorage registrations"]
        Imported["imported-assets.js"]
        Manager["asset-manager.js"]
        App --> Manifest
        App --> Imported
        Imported --> Store
        Imported --> Staging
        Manager --> Store
        Manager --> Imported
        RigRegs["registrations.js"] --> Registrations
    end

    subgraph Performance["Performance engine"]
        KST["kshp-loader.js"]
        KSTMidi["kst-midi-engine.js"]
        Arranger["arranger-player.js"]
        AI["AI accompaniment modules"]
        Voices["voices.js"]
        Scanner["sf2-bank-scanner.js"]
        VoiceUI["voice-ui.js"]
        Synth["SpessaSynth modules"]
        Mixer["Web Audio mixer"]
        App --> KST
        App --> Arranger
        App --> Voices
        KST --> Imported
        Imported --> KST
        KST --> Arranger
        KST --> KSTMidi
        KSTMidi --> Mixer
        App --> AI
        AI --> Mixer
        AI --> KSTMidi
        Voices --> Scanner
        Voices --> VoiceUI
        Voices --> Synth
        Arranger --> Mixer
        Voices --> Mixer
    end

    subgraph Inputs["Local input"]
        MIDI["midi-keyboard.js"]
        CRKD["crkd-bridge.js"]
        Neo["neouke-ble.js"]
        Liber["liberlive-ble.js"]
        QWERTY["qwerty-controller.js / keyboard-bridge.js"]
        Engine["crkd-strummer-engine.js"]
        Dual["dual-guitar-voice.js"]
        Clock["strum-clock-runner.js"]
        Parser["strumseq-parser.js"]
        Rig["rig-bridge.js"]
        GuitarRig["guitar-rig-ui.js"]
        Effects["xg-effects.js"]
        Cabinet["ir-cabinet.js"]

        MIDI --> Arranger
        MIDI --> Voices
        CRKD --> Engine
        QWERTY --> Engine
        Liber --> Engine
        Engine --> Dual
        Engine --> Arranger
        Engine --> Clock
        Clock --> Parser
        Dual --> Voices
        Neo --> Arranger
        Neo --> Voices
        Rig --> GuitarRig
        GuitarRig --> Effects
        GuitarRig --> Cabinet
        GuitarRig --> Mixer
    end

    subgraph Extensions["Integrations"]
        PPT["ppt-presenter.js"]
        Audience["audience.js"]
        MoQ["moq-broadcaster.js"]
        Band["band-session.js"]
        Listen["listen/listen.js"]
        App --> PPT
        App --> MoQ
        App --> Band
        PPT -->|"BroadcastChannel"| Audience
        Mixer --> MoQ
        Band -->|"WebRTC / PCM / chat"| Network["Trystero peers"]
        MoQ --> Relay["MoQ relay"]
        Relay --> Listen
    end

    subgraph Offline["Offline"]
        SW["service-worker.js"]
        Cache["Cache Storage"]
        Offline --> SW
        SW --> Cache
    end
```

## Module map

| Area | Modules | Responsibility |
| --- | --- | --- |
| Page and composition | `index.html`, `console-layout.js`, `index.js`, `app-bridges.js`, `mixer-style-bridge.js`, `mobile-layout.js` | Static DOM, responsive console, mixer and style controllers, feature wiring, and application lifecycle |
| Asset persistence | `imported-assets.js`, `asset-manager.js`, `manifest.json`, `assets/` | Manifest merging, ZIP staging/commit, WAV conversion, IndexedDB inventory, and cleanup/export |
| Styles and arranger | `kshp-loader.js`, `arranger-player.js`, `arranger-audio.js`, `kst-midi-parser.js`, `kst-midi-engine.js`, `kst-midi-synth.js`, `kst-midi-worklet.js` | Audio and MIDI KST loading, loop and MIDI scheduling, chord adaptation, and section transitions |
| AI accompaniment | `danzai-engine.js`, `danzai-jai-bridge.js`, `danzai-jai-transport.js`, `danzai-trainer.js`, `danzai-markov-runner.js`, `orinayo-trainer.js`, `orinayo-sections.js`, `audio-markov-runner.js`, `audio-markov-voice.js`, `jai-format.js`, `style-editor-ai.js`, `style-editor-ai-io.js` | FM-AI and trained `.jai`/`.jaia` generation, local folder training, format persistence, transport, stem routing, and AI style editing |
| Style editing | `style-editor.js`, `style-editor-builder.js`, `style-editor-actions.js` | Preview and save changes to style loops and MIDI channels |
| Voices and plugins | `voices.js`, `voice-ui.js`, `sf2-bank-scanner.js`, `spessasynth/`, `wam-instrument.js`, `wam-rack.js`, `wam-storage.js`, `wam-ui.js` | Two SoundFont or WAM voices, patch selection, effects, and mixer insert chains |
| Guitar and QWERTY | `crkd-bridge.js`, `crkd-gamepad.js`, `crkd-strummer-engine.js`, `keyboard-bridge.js`, `qwerty-controller.js`, `guitar-voicing.js`, `dual-guitar-voice.js` | Controller events, chord voicings, strumming, transport, and dual-voice routing |
| Strum sequences | `strumseq-parser.js`, `strum-clock-runner.js`, `strumseq-browser.js`, `strummer-playback.js` | XML pattern parsing, tempo/bar scheduling, pattern selection, and manual playback |
| Other input | `midi-keyboard.js`, `neouke-ble.js`, `liberlive-ble.js`, `webhid-keyboard.js`, `velocity-engine.js` | MIDI, virtual keys, Bluetooth guitars, and optional Hall-effect keyboard velocity |
| Guitar rig | `rig-bridge.js`, `guitar-rig-ui.js`, `xg-effects.js`, `ir-cabinet.js`, `registrations.js` | Pedals, impulse cabinets, SoundFont attachment, and local registration persistence |
| Band | `band-session.js`, `band-ui.js`, `band-protocol.js`, `band-performance.js`, `band-mixer.js`, `band-assets.js`, `band-asset-sync.js` | Room lifecycle, roles, snapshots, chat, control/state replication, mixer state, and missing asset discovery |
| Band audio | `band-audio-io.js`, `band-audio-capture.js`, `band-audio-remotes.js` | External instrument capture, PCM transport, remote slots, jitter playback, and RTT timing |
| MoQ broadcast | `moq-broadcaster.js`, `vendor/moq/`, `listen/` | Post-limiter Opus publishing, companion metadata, audience subscription, and canvas rendering |
| Presentations and songs | `ppt-*.js`, `chordpro-*.js`, `chord-transposer.js`, `audience.js`, `audience.html`, `vendor/pptx-viewer.bundle.js` | PPTX rendering, second-screen navigation, ChordPro sequencing and MIDI export |
| Settings | `settings.js`, `settings-ui.js`, `settings-ui-sections.js` | Local controller, MIDI, import, and band configuration |
| Offline | `offline.js`, `service-worker.js`, `setup/`, `manifest.json` | Secure-context registration, optional asset preloading, and app-shell/bundled-asset caching |
| Utilities | `generate-manifest.html`, `sf2-splitter.html`, `power-shell/` | Asset generation and vendored bundle preparation |
| Tests | `test/*.test.js`, `package.json` | Node test runner coverage with fake IndexedDB and module stubs |

The browser loads vendored SpessaSynth modules and `fflate` through the import map in `index.html`. `package.json` does not drive application startup.

## Composition root

`index.js` is the integration hub. It creates the:

- `ArrangerPlayer`
- Two-voice synth controller
- CRKD/QWERTY bridge and strummer
- MIDI, NeoUke and LiberLive adapters
- Guitar rig and registration manager
- Band session
- PPT presenter and ChordPro sequencer
- Asset manager
- MoQ broadcaster
- KST MIDI engine, style editor, settings and WAM rack

It owns the mixer gain nodes and master limiter. Feature modules receive `getAudio`, `ensureMixer`, state callbacks, and logger functions instead of creating independent application contexts.

```mermaid
flowchart LR
    App["index.js"] --> Arranger
    App --> Voices
    App --> Guitar["Guitar/strummer"]
    App --> Rig["Guitar rig"]
    App --> Band["Band session"]
    App --> PPT["PPT presenter"]
    App --> MoQ["MoQ broadcaster"]
    App --> Assets["Imported assets"]
    Arranger["Arranger"] --> Mixer["Mixer gains"]
    Voices --> Mixer
    Rig --> Mixer
    Guitar --> Voices
    Band -->|"state and PCM"| Mixer
    Mixer --> Limiter["Master limiter"]
    Limiter --> Destination["Audio destination"]
    Limiter --> BroadcastTap["MediaStream destination"]
    BroadcastTap --> MoQ
```

## Startup and asset discovery

```mermaid
sequenceDiagram
    actor User
    participant Page as index.html + layout
    participant App as index.js
    participant Net as manifest.json
    participant IDB as IndexedDB jamin
    participant Scanner as Style/voice/IR/strum scanners

    User->>Page: Open app
    Page->>App: initializeAssets()
    App->>Net: fetch manifest.json
    Net-->>App: built-in asset tree
    App->>IDB: read imported files
    IDB-->>App: imported entries
    App->>App: overlay imports onto manifest
    App->>Scanner: scan styles, voices, patterns, IRs
    Scanner-->>Page: populate browser panels
    App-->>User: Assets ready
```

On the window `load` event, `initializeAssets()` fetches the manifest, merges imports, renders styles, scans SoundFonts and updates the other asset browsers. SoundFont scanning can take time; choosing a style and patches is a separate user action. The manifest describes the bundled `assets/` tree. `mergeImportedAssets()` adds or replaces entries in that in-memory tree. Built-in entries are read by fetch; imported entries are read from IndexedDB.

Import processing is staged:

1. Validate the ZIP and recognized roots.
2. Reject unsafe paths and duplicate normalized entries.
3. Keep WAV unchanged or encode it as FLAC or Ogg Vorbis according to General import settings (default: Ogg quality 4).
4. Write entries to the `staging` object store.
5. Commit staged entries and replace existing file keys in one transaction.

The storage manager can export or delete imported entries and remove staging data or model-loop folders that no longer match active style references.

## Style and arranger workflow

```mermaid
sequenceDiagram
    actor User
    participant App as index.js
    participant Loader as kshp-loader.js
    participant Assets as imported-assets.js
    participant Arranger as arranger-player.js
    participant MIDI as kst-midi-engine.js
    participant Strum as strum-clock-runner.js
    participant Mixer as Web Audio mixer

    User->>App: Select style
    App->>Assets: Read KST
    Assets-->>App: KST bytes
    App->>Loader: parseAndLoadKst()
    Loader->>Assets: Read referenced audio loops
    Assets-->>Loader: FLAC/OGG/decoded data
    Loader-->>App: Tempo and loop buffers
    App->>MIDI: Parse embedded MIDI and initialize synth if present
    App->>Arranger: setStyleData()
    User->>Arranger: Start
    alt .strumseq clock is active
        Arranger->>Strum: Share/lock bar phase
    else No strum clock
        Arranger->>Strum: Create synchronized bar start
    end
    Arranger->>Mixer: Schedule intro and accompaniment
    User->>Arranger: Chord / variation / fill / break
    Arranger->>Mixer: Quantized loop transition
```

`kshp-loader.js` extracts style metadata and live-drum, real-bass, and real-chord folder references. `arranger-player.js` and `arranger-audio.js` schedule audio loops and fades; tempo shift changes playback rate and key changes select matching bass/chord loop names. `kst-midi-engine.js` schedules embedded MIDI sections through a separate worklet synth, adapting notes to the current chord. MIDI drums, bass and chords have separate mixer outputs. In hybrid styles, audio takes priority for each stem and section; MIDI fills gaps. MIDI styles require the configured KST SoundFont (General MIDI by default).

`style-editor.js` previews edits and saves modified styles and, when needed, new drum folders in IndexedDB. Preview is unavailable during a band session.

The arranger and strummer share bar timing. Starting the arranger with an active `.strumseq` clock snaps into the next bar downbeat. Controller and MIDI chord changes feed the same accompaniment state.

## AI accompaniment styles

The style browser registers Jamin's three AI accompaniment engines as a single **AI Generative** style group:

- Built-in DanZai FM-AI 1.0 styles use `danzai-engine.js` and the compiled `danzai.wasm` model.
- Trained Jamin-AI MIDI styles use the versioned `.jai` JSON format and a 16-step first-order Markov grid generated from local `.KST` MIDI sections.
- Trained Jamin-AI Audio styles use `.jaia` containers generated from OrinAyo `.drum`, `.bass`, and `.chord` loops. A `.jaia` file contains a JSON manifest plus raw concatenated audio.

`jai-format.js` owns the common format/version checks, file naming, IndexedDB saving, built-in style overlay, and `.jaia` packing/unpacking. `loadAllAiStyles()` adds built-in FM-AI entries and merges saved `.jai`/`.jaia` files from `USER_MODELING/AI_STYLE/`, with saved styles overriding built-ins of the same name.

`danzai-jai-bridge.js` proxies the DanZai engine and dispatches a selected style to one of three runtimes:

```mermaid
flowchart LR
    Browser["Style selection"]
    Bridge["danzai-jai-bridge.js"]
    FM["DanZai FM-AI / WASM"]
    MIDI["Markov MIDI runner"]
    Audio["JAIA audio host"]
    Transport["JAI transport"]
    Mixer["Drums / bass / chords"]

    Browser --> Bridge
    Bridge -->|"fmai-wasm"| FM
    Bridge -->|"markov-grid"| MIDI
    Bridge -->|"markov-audio"| Audio
    FM --> Transport
    MIDI --> Transport
    Audio --> Transport
    Transport --> Mixer
```

Training is local-browser only. `danzai-trainer.js` recursively reads `.KST` files, extracts 16-step drum/bass/chord/lead grids and median tempo, and saves a `.jai` model. `orinayo-trainer.js` and `orinayo-sections.js` select compatible audio stems, normalize RMS loudness, map drum count-in/groove/fill/break/ending sections, and create a `.jaia` package through `realtracks-manifest.js`.

`danzai-jai-transport.js` supplies one scheduler for live AI playback: it maintains bar/16th-step timing, intro and ending sections, Solo/DJ chord stepping, ChordPro phrase lookahead, fills, variation changes, and tempo shifts. `danzai-markov-runner.js` schedules trained MIDI grids through Jamin's isolated 3-stem MIDI output, while `audio-markov-runner.js` and `audio-markov-voice.js` decode and schedule full-bar Web Audio stems with 12-key pitch compensation.

The AI Style Editor in `style-editor-ai.js` and `style-editor-ai-io.js` edits BPM, DJ progression, wildness, fill/variation behavior, GM instrument overrides, and save/export operations. It can train both MIDI and audio styles and refresh the active engine or style browser after a save.

## Live input and synthesis

```mermaid
flowchart LR
    Keyboard["Web MIDI / on-screen keyboard"] --> MIDI["midi-keyboard.js"]
    MIDI -->|"note messages"| Voices["voices.js"]
    MIDI -->|"detected chord"| Arranger["arranger-player.js"]
    CRKD["CRKD Gamepad API"] --> Bridge["crkd-bridge.js"]
    QWERTY["Computer keyboard"] --> KeyboardBridge["qwerty-controller.js / keyboard-bridge.js"]
    KeyboardBridge --> Engine
    Bridge --> Profile["crkd-gamepad.js"]
    Profile --> Engine["crkd-strummer-engine.js"]
    Engine -->|"chord / transport / variation"| Arranger
    Engine --> Dual["dual-guitar-voice.js"]
    XML[".strumseq XML"] --> Parser["strumseq-parser.js"]
    Parser --> Clock["strum-clock-runner.js"]
    Clock --> Engine
    Dual -->|"guitar notes"| Voice1["Voice 1"]
    Dual -->|"pad notes"| Voice2["Voice 2"]
    Voices --> Voice1
    Voices --> Voice2
    Voice1 --> Rig["Optional rig + IR"]
    Rig --> Mixer["Channel mixer"]
    Voice2 --> Mixer
    Arranger --> Mixer
    Neo["NeoUke BLE"] --> NeoAdapter["neouke-ble.js"]
    NeoAdapter --> Arranger
    NeoAdapter --> Voices
    Liber["LiberLive BLE"] --> Engine
```

For QWERTY, chord keys stage a voicing and Up/Down commits it through the strummer; committed chords also update the arranger. The same engine drives Voice 1's guitar notes and Voice 2's pad. Keyboard velocity can be fixed, simulated, or obtained from a compatible WebHID device. See [QWERTY controller](QWERTY.md).

`voices.js` owns two selectable SoundFont or WAM voices and routes them to separate mixer channels. SoundFonts use vendored SpessaSynth and an AudioWorklet. Voice 1 can additionally pass through the pedalboard and impulse cabinet; the WAM rack supplies per-channel insert chains before the master limiter. When local MIDI and guitar/keyboard input are both active, MIDI is routed to Voice 2 and the controller pad is disabled; band routing is managed separately.

Registrations are JSON data in `localStorage`; they include style selection and performance state but are independent of asset file contents.

## Band workflow

```mermaid
flowchart TB
    subgraph Leader["Leader browser"]
        LSession["band-session.js"]
        LUI["band-ui.js"]
        LPerf["band-performance.js"]
        LAssets["band-asset-sync.js"]
        LAudio["band-audio-io.js"]
        LSession --> LUI
        LSession --> LPerf
        LSession --> LAssets
        LSession --> LAudio
    end

    subgraph Network["Trystero / WebRTC"]
        Control["band-control"]
        Play["band-play"]
        Chat["band-chat"]
        Files["band-file"]
        Voice["MediaStream"]
        PCM["band-pcm, unreliable/unordered"]
        Nostr["Nostr signaling"]
    end

    subgraph Member["Member browser"]
        MSession["band-session.js"]
        MPerf["band-performance.js"]
        MAssets["band-asset-sync.js"]
        MAudio["band-audio-io.js"]
        MSession --> MPerf
        MSession --> MAssets
        MSession --> MAudio
    end

    LSession <--> Nostr
    Nostr <--> MSession
    LSession <--> Control
    MSession <--> Control
    LPerf <--> Play
    MPerf <--> Play
    LUI <--> Chat
    MUI["band-ui.js"] <--> Chat
    LAssets <--> Files
    MAssets <--> Files
    LUI <--> Voice
    MUI <--> Voice
    LAudio <--> PCM
    MAudio <--> PCM
```

`band-session.js` coordinates the room lifecycle and exports a small public API: active state, leadership, latency, state publication, role capability, and controller event forwarding. Focused modules handle UI/chat, control protocol/snapshots, performance events, asset inventory/transfer, and PCM.

The room snapshot contains the last recalled registration and leader-owned state. The protocol separately updates:

- Style and transport
- Variations and Arranger state
- Voice selections and effects
- WAM instruments and effect insert chains
- Guitar rig and pedal state
- Mixer tracks and mutes
- Band role assignments
- ChordPro playback and Bluetooth guitar controller events

Asset synchronization discovers missing styles, SoundFonts, loops, and IRs, streams files in chunks, and writes accepted files to member IndexedDB. Unavailable, oversized, or failed transfers are reported.

### External audio latency

`band-audio-capture.js` routes a selected input through a local WAM insert before monitoring and framing mono PCM in an AudioWorklet. The Ext In fader affects monitoring only. `band-audio-io.js` sends frames over an unreliable, unordered WebRTC data channel and schedules lightweight RTT pings. `band-audio-remotes.js` maintains up to three jitter-buffered remote tracks and exposes RTT and mixer controls.

One-way RTT/2 is passed to the arranger clock offset. Independent browsers and audio clocks still make exact global synchronization impossible.

## Presentations

```mermaid
sequenceDiagram
    actor Performer
    participant Console as ppt-presenter.js
    participant Viewer as PPTXViewer
    participant Channel as BroadcastChannel
    participant Audience as audience.html

    Performer->>Console: Load PPTX
    Console->>Viewer: loadFile(buffer)
    Viewer-->>Console: slide count / dimensions
    Console->>Channel: LOAD_DECK
    Channel-->>Audience: render deck
    Performer->>Console: Prev / next / transport
    Console->>Viewer: render slide
    Console->>Channel: GOTO_SLIDE
    Channel-->>Audience: sync slide
    alt Strum/arranger navigation
        Performer->>Console: no-fret strum
        Console->>Channel: slide navigation
    end
```

The presenter can save a PPTX in the same asset folder as the current KST under `USER_STYLE/`. On style selection it finds the matching presentation and loads it automatically. The `audience.html` entry is a separate viewer with fullscreen support.

Presenter notes can contain ChordPro. The parser and timeline feed `chordpro-sequencer.js`; `ppt-sequencer-bridge.js` connects song/slide playback to the arranger, voices and band state. The presenter can also export the song as MIDI. See [ChordPro presenter and sequencer](CHORDPRO.md).

## Live audience broadcast

```mermaid
flowchart LR
    Mixer["Mixed tracks"] --> Limiter["Master limiter"]
    Limiter --> Destination["Audio destination"]
    Limiter --> MediaDest["MediaStreamAudioDestinationNode"]
    DOM["Style/chord/transport DOM"] --> Observer["MutationObserver"]
    Arranger["Arranger state"] --> Observer
    MediaDest --> Encoder["@moq/publish stereo Opus"]
    Observer --> Meta["@moq/publish meta.json"]
    Encoder --> Connection["Moq.Connection"]
    Meta --> Connection
    Connection --> Relay["MoQ relay"]
    Relay --> Watch["moq-watch element"]
    Watch --> Listener["listen/listen.js"]
    Watch --> Analyser["AnalyserNode"]
    Analyser --> Stage["stage-renderer.js"]
    Meta --> Listener
```

`MoqBroadcaster` uses `crypto.randomUUID()` for a public stream ID independent of the private band room. It publishes one `.hang` audio broadcast and one `-meta` JSON track. Metadata is throttled to 60 ms and includes style, category, BPM, key, chord, variation, lineup, external-instrument count, and gesture events.

The listener subscribes to `meta.json` with a bounded 60-second max age and writes the latest state into a canvas stage with chord-derived colors and note/gesture-reactive animation.

WebRTC voice and Trystero chat do not pass through the post-limiter capture tap and are not included in the broadcast.

## Persistence and privacy boundaries

| Data | Store | Scope |
| --- | --- | --- |
| Imported ZIP files | IndexedDB `jamin/files` | Per origin and browser profile |
| Staging/import transactions | IndexedDB `jamin/staging` | Per origin; cleaned after commit or by Storage |
| Registrations | `localStorage` | Per origin and browser profile |
| Settings | `localStorage` | Per origin and browser profile |
| Saved presentations, edited styles and imported WAM files | IndexedDB `jamin/files` | Per origin and browser profile |
| Saved AI styles (`.jai` and `.jaia`) | IndexedDB `jamin/files` at `USER_MODELING/AI_STYLE/` | Per origin and browser profile; portable files can be exported/imported |
| MoQ relay URL/tokens | `localStorage` | Per origin and browser profile |
| Offline app shell/assets | Cache Storage `jamin-offline-*` | Per origin and browser profile |
| Room state/control | In-memory + Trystero/WebRTC | Ephemeral peers |
| Audience metadata/audio | MoQ relay | Public by shared broadcast ID/link |

Imported assets and registrations are not automatically transferred with a listener or audience link. Band asset sync separately transfers assets required by the live room. A Band invitation grants private room access, but a MoQ listener link grants only access to the public audio/meta stream.

## Offline lifecycle

```mermaid
flowchart TD
    Secure["HTTPS or localhost"] --> Register["offline.js"]
    Register --> Worker["service-worker.js"]
    Worker --> Install["Install event"]
    Install --> Manifest["Read manifest.json"]
    Manifest --> Shell["Cache app shell"]
    Manifest --> Assets["Cache every manifest file"]
    Previous["Previous cache or setup preload"] -->|"Reuse unchanged assets"| Assets
    Shell --> Ready["Activate and report ready"]
    Assets --> Ready
    Page["Same-origin GET"] --> CacheFirst{"Cache hit?"}
    CacheFirst -->|Yes| Cached["Return cached response"]
    CacheFirst -->|No| Network["Fetch network"]
    Update["Updated worker installed"] --> Activate["Skip waiting and claim clients"]
    Activate --> Cleanup["Remove old jamin-offline-* caches"]
    Activate --> Reload["Reload previously controlled pages"]
```

The optional `setup/` page can preload an asset ZIP into cache. During installation the worker reuses unchanged assets from a previous or preloaded cache when fingerprints match and fetches the rest. The cache and IndexedDB stores are independent. `CACHE_NAME` must change when app-shell or bundled assets change, and `manifest.json` must match deployed files.

## Testing

Run:

```sh
npm ci
npm test
```

The suite uses Node's built-in test runner and `fake-indexeddb`. Representative areas include:

- ZIP import, staged writes, WAV conversion, and asset inventory
- KST parsing and arranger transitions
- Mixer state and band mixer snapshots
- CRKD mapping, guitar note routing, and MIDI routing
- Band sessions, asset sync, and external audio frames
- IR cabinet behavior
- PPT state and presentation storage
- MoQ metadata and listener behavior
- Offline cache lifecycle
