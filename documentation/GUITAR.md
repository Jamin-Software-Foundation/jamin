# Guitar Controllers in Jamin

Jamin supports three dedicated guitar hardware controllers alongside the computer QWERTY keyboard:

1. **CRKD Guitar** (USB / 2.4 GHz Standard Gamepad)
2. **Sonicake NeoUke** (Web Bluetooth BLE-MIDI)
3. **LiberLive C1** (Web Bluetooth Custom GATT)

Select your hardware device in **Settings → Guitar → Guitar device**, then press **Guitar Off** in the main toolbar to connect and activate it. All chord mappings are relative to the active **Arranger Key** (`#ctrl-key`).

---

## 1. CRKD Guitar (`crkd-gamepad.js`, `crkd-strummer-engine.js` & `strummer-playback.js`)

Connect a CRKD Les Paul-style controller in PC / standard gamepad mode (or iOS gamepad layout, detected automatically).

### Chord Selection (Fret Masks)
Hold any combination of the five neck frets—**Green (G)**, **Red (R)**, **Yellow (Y)**, **Blue (B)**, and **Orange (O)**—and commit with the strum bar. All fret combinations can be customized under **Settings → Guitar → Fret chord mappings**.

#### Basic Diatonic Chords

| Fret Combination | Mask | Chord (Key of C) |
| :--- | :---: | :--- |
| **Yellow** | `4` | **1** (`C`) |
| **Blue** | `8` | **2m** (`Dm`) |
| **Green + Blue** | `9` | **3m** (`Em`) |
| **Orange** | `16` | **4** (`F`) |
| **Green** | `1` | **5** (`G`) |
| **Red** | `2` | **6m** (`Am`) |

#### Advanced Chords (Sus4, Slash Bass & Borrowed/Altered)

| Fret Combination | Mask | Chord (Key of C) |
| :--- | :---: | :--- |
| **Yellow + Orange** | `20` | **1sus4** (`Csus4`) |
| **Yellow + Blue** | `12` | **1/3** (`C/E`) |
| **Red + Blue** | `10` | **2** (`D`) |
| **Red + Blue + Orange** | `26` | **3b** (`Eb`) |
| **Green + Yellow + Blue** | `13` | **3** (`E`) |
| **Red + Yellow + Blue + Orange** | `30` | **4m** (`Fm`) |
| **Yellow + Blue + Orange** | `28` | **4/5** (`F/G`) |
| **Blue + Orange** | `24` | **4/6** (`F/A`) |
| **Green + Yellow** | `5` | **5sus4** (`Gsus4`) |
| **Green + Orange** | `17` | **5m** (`Gm`) |
| **Green + Red** | `3` | **5/7** (`G/B`) |
| **Green + Red + Yellow** | `7` | **5b** (`F#`) |
| **Red + Yellow + Blue** | `14` | **6** (`A`) |
| **Red + Yellow** | `6` | **7b** (`Bb`) |

### Strum Control & Play Modes
* **Strum Down / Up (`Buttons 12 / 13`)**:
  * **STRUMSEQ**: Starts or syncs the `.strumseq` rhythm engine (`Auto-Strum` on) or strums full chord down / treble up (`Auto-Strum` off).
  * **BOOM-CHICK**: Down alternates bass strings; Up strums treble strings.
  * **ARP_YELLOW / BLUE / ORANGE**: Down plucks the chord bass root; Up advances through the 8 variation-linked arpeggio patterns.
  * **No Frets Held**: Plays muted fretboard noise (or advances/reverses PPTX slides when the presenter is active).
  * **Strum Velocity**: Hardware guitar controllers use fixed expressive strum velocities (`105` down / `92` up in manual StrumSeq, `102` / `88` in Boom-Chick, and `100` / `86` in Arpeggio modes), while the QWERTY controller supports dynamic velocity curves (`Auto`, `Fixed`, or `HE Keyboard` via WebHID) configurable under **Settings → Keyboard**.
* **Release Strum Bar**: Mutes Voice 1 strings and Voice 2 pad chords immediately unless **Auto-Hold** is enabled.

### Arranger, Mixer & Rig Control

| Control | Action |
| :--- | :--- |
| **Logo (`Btn 16`)** (no frets) | Start / Quantized End arranger |
| **Logo (`Btn 16`) + Any Fret** | Immediate Stop |
| **Star (`Btn 14`)** (no frets) | Next variation (`1 → 8`) |
| **Star + Orange** | Previous variation |
| **Star + G / R / Y / B** | Direct select **Variations 1 / 2 / 3 / 4** |
| **Star + G+R / R+Y / Y+B / B+O** | Direct select **Variations 5 / 6 / 7 / 8** |
| **Fill/Break (`Btn 11`)** (no frets) | Trigger **Break** |
| **Fill/Break + G / R / Y / B** | Trigger **Fill A / B / C / D** |
| **Recall (`Btn 8`) + Fret Mask `1–20`** | Recall **Registration 1–20** |
| **Transpose Up / Down (`Btn 15 / 10`)** | Shift Arranger Key `+1` / `-1` semitone |
| **Whammy (`Btn 6`) + Red + Yellow + Strum Down** | **Tap Tempo** |
| **Whammy + Red + Blue** / **Whammy + Yellow + Orange** | Raise / lower Voice 1 octave (−2 to +2), on whammy release |

#### Whammy + Fret Commands (Hold Whammy + Frets, then Release Whammy)
Default mappings (customizable under **Settings → Guitar → Whammy + fret commands**):
Red + Blue and Yellow + Orange are reserved for octave control, even if assigned to another command.
* **No Frets**: Silence all voices and clear active chord
* **Green (`1`)**: Switch to **StrumSeq** (with Auto-Strum)
* **Red (`2`)**: Switch to **Boom-Chick**
* **Yellow (`4`) / Blue (`8`) / Orange (`16`)**: Switch to **Arpeggio Yellow / Blue / Orange**
* **Green + Red (`3`)**: Toggle **Auto-Hold**
* **Green + Yellow (`5`)**: Toggle **Auto-Strum**
* **Yellow + Blue (`12`)**: Toggle **Guitar Noise** mode (`Synchronized` / `Dedicated MIDI`)
* **Blue + Orange (`24`)**: Toggle **Voice 2 Pad** mute
* **G+R+Y (`7`) / R+Y+B (`14`) / Y+B+O (`28`)**: Mute/Unmute **Drums / Bass / Chords**
* **G+B+O (`25`) / G+R+O (`19`)**: Mute/Unmute **Voice 1 (Guitar) / Voice 2 (Pad)**
* **All 5 Frets (`31`)**: Full **Stop and Reset**

---

## 2. Sonicake NeoUke (`neouke-ble.js`)

Connects over Web Bluetooth using the standard BLE-MIDI service (`03b80e5a-ede8-4b33-a751-6ce34ec4c700`).

### Chord Selection & Strum Control
Pressing a chord button on the NeoUke sends an 11-byte BLE-MIDI Note-On (`status 144`, `velocity 127`), which immediately requests a variation update and commits the chord to the arranger:

| MIDI Note | Chord Degree | Chord (Key of C) |
| :---: | :--- | :--- |
| `1` / `0` / `2` | **1** / **1sus4** / **1/3** | `C` / `Csus4` / `C/E` |
| `3` or `4` / `5` | **2m** / **2** | `Dm` / `D` |
| `6` or `7` / `8` | **3m** / **3** | `Em` / `E` |
| `10` / `11` / `9` | **4** / **4m** / **4/6** | `F` / `Fm` / `F/A` |
| `13` / `12` / `14` | **5** / **5sus4** / **5/7** | `G` / `Gsus4` / `G/B` |
| `18` | **5b** | `F#` |
| `15` or `16` / `17` | **6m** / **6** | `Am` / `A` |
| `127` | **6b** | `Ab` |
| `19` / `20` | **7** / **7b** | `B` / `Bb` |

### Arranger Control (SysEx Messages)

| NeoUke Control | BLE Packet | Arranger Action |
| :--- | :--- | :--- |
| **Start / Stop Button** | 13-byte SysEx (`F0 ... F7`) | Start / Quantized End arranger |
| **Variation Button** | 7-byte SysEx (`cmd 10`, `val 1`) | Next variation |
| **Fill Button** | 7-byte SysEx (`cmd 10`, `val 0`) | Play fill for current variation |
| **Registration Roller** (stopped) | 7-byte SysEx (`cmd 2` / `3`) | Step forward / backward through **Registrations 1–20** |

---

## 3. LiberLive C1 (`liberlive-ble.js`)

Connects over Web Bluetooth using the LiberLive GATT service (`000000ff-0000-1000-8000-00805f9b34fb`).

### Chord Selection (Touch Pad)
Touch a chord pad on the neck and flick **Paddle A** or **Paddle B** to trigger both the arranger chord change and Jamin's **Voice 1 (Guitar)** + **Voice 2 (Pad/Strings)** voices.

#### Basic Diatonic Chords (`byte 4`)

| Degree | Bitmask (`byte 4`) | Chord (Key of C) |
| :--- | :---: | :--- |
| **1** | `16` | `C` |
| **2m** | `64` | `Dm` |
| **3m** | `128` | `Em` |
| **4** | `32` | `F` |
| **5** | `8` | `G` |
| **6m** | `4` | `Am` |

#### Advanced & Borrowed Chords (`bytes 2, 3, 4`)

| Degree | Packet Byte & Mask | Chord (Key of C) |
| :--- | :--- | :--- |
| **1sus4** / **1/3** | `byte 2: 64` / `byte 3: 32` | `Csus4` / `C/E` |
| **2** | `byte 3: 1` | `D` |
| **3b** / **3** | `byte 2: 128` / `byte 3: 2` | `Eb` / `E` |
| **4m** / **4/6** | `byte 3: 128` / `byte 3: 64` | `Fm` / `F/A` |
| **5sus4** / **5m** / **5/7** | `byte 2: 32` / `byte 4: 1` / `byte 3: 16` | `Gsus4` / `Gm` / `G/B` |
| **5b** | `byte 3: 4` | `F#` |
| **6** | `byte 2: 16` or `byte 3: 8` | `A` |
| **7** / **7b** | `byte 2: 8` / `byte 4: 2` | `B` / `Bb` |

### Strum Control (Paddles A & B)
* **Paddle A Down / Paddle B Down (with chord held)**: Triggers a downbeat full strum on Voice 1 + Voice 2 and commits the chord to the arranger.
* **Paddle A Up / Paddle B Up (with chord held)**: Triggers an upbeat treble strum / arpeggio step on Voice 1 + Voice 2 and commits the chord.
* **Paddle Neutral (`byte 5 === 0`)**: Silences Voice 1 and Voice 2 unless **Auto-Hold** is enabled in Jamin.

### Arranger, Registration & Key Control

| LiberLive C1 Gesture | Arranger Action |
| :--- | :--- |
| **Paddle A + B Together** (`byte 5 === 15`) | Start / Quantized End arranger |
| **Paddle A Up / Down** (no chord held) | Previous / Next variation |
| **Paddle B Up / Down** (no chord held) | Trigger **Break** / **Fill** |
| **Tempo Pad (`byte 1 >= 16`) + Pad `1–7`** (stopped) | Recall **Registration 1–7** |
| **Hardware Key / Capo Change** (paddle neutral) | Syncs Jamin's **Arranger Key** (`C` through `B`) automatically |

