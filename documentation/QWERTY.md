### QWERTY controller

Select **Keyboard Off** to enable the computer keyboard instead of the guitar. **Keyboard On** disables it. It uses the same voices, modes, arranger-key transposition and guitar role in band sessions. Chord keys stage a chord; Up strums up and Down strums down. Releasing both strum keys releases the sound unless Auto-Hold is on.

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
| Shift+Up / Down | Raise / lower Voice 1 octave (−2 to +2) |
| Delete, Home, End, Page Up, Page Down | StrumSeq, Boom-Chick, yellow/blue/orange arpeggio |
| Backspace | Fill |

Right/Left cycle variations forward/backward within the active 1–4 or 5–8 bank; Insert switches banks. Enter starts/ends; Escape stops immediately and silences guitar notes. Keyboard input is ignored in editable fields and while Meta is held. Losing window focus silences the keyboard; turn it off when typing elsewhere.

Press the modifier before the number or arrow key. Modified number keys do not select a bass chord; unmodified keys retain the chord mapping. Shift+Up/Down does not strum. Ctrl+Alt combinations are not assigned. Browser or operating system shortcuts may intercept some combinations; available shortcuts vary by device.

#### Dynamic Velocity & Hall Effect (WebHID) Support

Because standard mechanical and membrane computer keyboards only send binary on/off key events, Jamin shapes strum dynamics according to the **Velocity mode** selected in **Settings → Keyboard**:

* **Auto (Style & Voice)** *(default)*: Simulates musical dynamics (`1–127`) from the active `.KST` section energy (`ARRA`–`ARRD`, `FILA`–`FILD` crescendos, breaks, intros, and endings), the current 16th-note bar-phase groove (straight, backbeat, swing, or Latin inferred from the style name), and the selected Voice 1 SoundFont instrument category.
* **Fixed (100)**: Outputs a consistent strum velocity (`100` down / `92` up) regardless of style section or beat position.
* **HE Keyboard (WebHID)**: Connects directly to compatible magnetic Hall effect keyboards (such as Wooting, MADLIONS HE, or QMK/Redragon HE boards) over Chromium's WebHID API (`Chrome` / `Edge` on `HTTPS` or `localhost`). Click **Connect HE Keyboard (WebHID)** in **Settings → Keyboard** to measure real physical key travel speed (`Δdepth / Δtime`) on strum presses for true touch-sensitive velocity. Computed strum velocities are synchronized automatically with peers in Band Mode.

