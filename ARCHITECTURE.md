# Architecture

Jamin is a static browser application with no application server, bundler, or compile step. Its runtime is composed by `index.js`; `index.html` supplies the DOM and import map, `console-layout.js` restructures the original controls into the performance console, and ES modules communicate through callbacks and shared browser APIs.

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
        Arranger["arranger-player.js"]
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
| Page and composition | `index.html`, `console-layout.js`, `index.js` | Static DOM, console layout, mixer state, feature wiring, and application lifecycle |
| Asset persistence | `imported-assets.js`, `asset-manager.js`, `manifest.json`, `assets/` | Manifest merging, ZIP staging/commit, WAV conversion, IndexedDB inventory, and cleanup/export |
| Styles and arranger | `kshp-loader.js`, `arranger-player.js` | KST parsing, loop discovery/decoding, bar scheduling, variations, fills, breaks, and endings |
| SoundFonts | `voices.js`, `voice-ui.js`, `sf2-bank-scanner.js`, `spessasynth/`, `spessaWorklet.js` | SoundFont discovery/loading, patch UI, synth effects, and Web Audio worklet synthesis |
| Guitar input | `crkd-bridge.js`, `crkd-gamepad.js`, `crkd-strummer-engine.js`, `guitar-voicing.js`, `dual-guitar-voice.js` | Gamepad polling, controller mapping, voicing, strumming, and dual-voice note routing |
| Strum sequences | `strumseq-parser.js`, `strum-clock-runner.js`, `strumseq-browser.js` | XML pattern parsing, tempo/bar scheduling, and pattern selection |
| Other input | `midi-keyboard.js`, `neouke-ble.js` | Web MIDI/virtual keys and Bluetooth NeoUke input |
| Guitar rig | `rig-bridge.js`, `guitar-rig-ui.js`, `xg-effects.js`, `ir-cabinet.js`, `registrations.js` | Pedals, impulse cabinets, SoundFont attachment, and local registration persistence |
| Band | `band-session.js`, `band-ui.js`, `band-protocol.js`, `band-performance.js`, `band-mixer.js`, `band-assets.js`, `band-asset-sync.js` | Room lifecycle, roles, snapshots, chat, control/state replication, mixer state, and missing asset discovery |
| Band audio | `band-audio-io.js`, `band-audio-capture.js`, `band-audio-remotes.js` | External instrument capture, PCM transport, remote slots, jitter playback, and RTT timing |
| MoQ broadcast | `moq-broadcaster.js`, `vendor/moq/`, `listen/` | Post-limiter Opus publishing, companion metadata, audience subscription, and canvas rendering |
| Presentations | `ppt-presenter.js`, `audience.js`, `audience.html`, `vendor/pptx-viewer.bundle.js` | PPTX rendering and synchronized second-screen navigation |
| Offline | `offline.js`, `service-worker.js`, `manifest.json` | Secure-context registration and app-shell/bundled-asset caching |
| Utilities | `generate-manifest.html`, `sf2-splitter.html`, `convert-wav-to-flac.ps1`, `create-moq-bundles.ps1` | Asset generation and vendored bundle preparation |
| Tests | `test/*.test.js`, `package.json` | Node test runner coverage with fake IndexedDB and module stubs |

The browser loads vendored SpessaSynth modules and `fflate` through the import map in `index.html`. `package.json` does not drive application startup.

## Composition root

`index.js` is the integration hub. It creates the:

- `ArrangerPlayer`
- Two-voice synth controller
- CRKD bridge and strummer
- MIDI/NeoUke adapters
- Guitar rig and registration manager
- Band session
- PPT presenter
- Asset manager
- MoQ broadcaster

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

    User->>Page: Press OFF/ON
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

The manifest describes the bundled `assets/` tree. `mergeImportedAssets()` adds or replaces entries in that in-memory tree. Built-in entries are read by fetch; imported entries are read from IndexedDB.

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
    participant Strum as strum-clock-runner.js
    participant Mixer as Web Audio mixer

    User->>App: Select style
    App->>Assets: Read KST
    Assets-->>App: KST bytes
    App->>Loader: parseAndLoadKst()
    Loader->>Assets: Read referenced audio loops
    Assets-->>Loader: FLAC/OGG/decoded data
    Loader-->>App: Tempo and loop buffers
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

`kshp-loader.js` extracts style metadata and live-drum, real-bass, and real-chord folder references. `arranger-player.js` schedules one source per track and fades loop transitions. Tempo shift changes playback rate; key changes select the matching bass/chord loop names.

The arranger and strummer share bar timing. Starting the arranger with an active `.strumseq` clock snaps into the next bar downbeat. Controller and MIDI chord changes feed the same accompaniment state.

## Live input and synthesis

```mermaid
flowchart LR
    Keyboard["Web MIDI / on-screen keyboard"] --> MIDI["midi-keyboard.js"]
    MIDI -->|"note messages"| Voices["voices.js"]
    MIDI -->|"detected chord"| Arranger["arranger-player.js"]
    CRKD["CRKD Gamepad API"] --> Bridge["crkd-bridge.js"]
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
```

The synth is backed by vendored SpessaSynth modules and an AudioWorklet. `voices.js` owns two selectable voices and routes them to separate mixer channels. Voice 1 can additionally pass through the pedalboard and impulse cabinet owned by `rig-bridge.js` and `guitar-rig-ui.js`.

Registrations are JSON data in `localStorage`; they include style selection and performance state but are independent of asset file contents.

## Band workflow

Band sessions are temporarily disabled at application startup. The following
diagram and protocol description document the retained implementation, not an
available workflow; voice state, ChordPro and Bluetooth guitar synchronization
need compatibility work before it can be re-enabled.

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
- Guitar rig and pedal state
- Mixer tracks and mutes
- Band role assignments

Asset synchronization discovers missing styles, SoundFonts, loops, and IRs, streams files in chunks, and writes accepted files to member IndexedDB. Unavailable, oversized, or failed transfers are reported.

### External audio latency

`band-audio-capture.js` captures a selected input through an AudioWorklet and frames mono PCM. `band-audio-io.js` sends frames over an unreliable, unordered WebRTC data channel and schedules lightweight RTT pings. `band-audio-remotes.js` maintains up to three jitter-buffered remote tracks and exposes RTT and mixer controls.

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
    Shell --> Ready["Activate and report ready"]
    Assets --> Ready
    Page["Same-origin GET"] --> CacheFirst{"Cache hit?"}
    CacheFirst -->|Yes| Cached["Return cached response"]
    CacheFirst -->|No| Network["Fetch network"]
    Update["Updated worker installed"] --> Wait["Wait for all Jamin tabs to close"]
    Wait --> Cleanup["Remove old jamin-offline-* caches"]
```

The cache and IndexedDB stores are independent. `CACHE_NAME` must change when app-shell or bundled assets change, and `manifest.json` must match deployed files.

## Testing

Run:

```sh
npm install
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
