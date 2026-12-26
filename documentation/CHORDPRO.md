# ChordPro presenter and sequencer

Jamin reads extended ChordPro from the **presenter notes** of each slide in a
PowerPoint `.pptx`. The notes are the source for slide rendering, live arranger
playback, and MIDI export. Live playback compiles the notes directly into a
timeline; it does not play the exported MIDI file.

## Workflow

1. Select an arranger style and turn audio **ON**. Open **PPT**, load a `.pptx`
   or choose **New Deck**, and enter notes in **SLIDE CHORDPRO / PRESENTER NOTES**
   for each slide. Use **Next** on the last slide to add another slide.
2. Choose **Lyrics + Chords** or **Lyrics Only** and use **Save Notes** to save
   the notes and regenerate the slide content. Regeneration replaces the
   content of slides with nonempty notes, so keep a copy of an original
   presentation if its slide design must be preserved. Changing the global
   **Arranger key** control immediately transposes the chords rendered on both
   the presenter slide and the synchronized **2nd Screen** audience view
   without altering the underlying presenter notes. **Export** downloads the
   presentation with the currently active transposition rendered onto the
   slides while keeping the embedded notes in their original key.
3. **Play Song** starts the sequence from its start marker (or the beginning).
   **Play Slide** starts at the current slide but continues through the rest of
   the song; enable **Loop: On** to repeat the current slide instead. Press
   the active play button again to stop. Slides advance when their first
   scheduled event is executed, not at a fixed time per lyric line. Live
   playback automatically transposes the arranger accompaniment and voices
   according to the global **Arranger key** setting and displays the transposed
   chord symbol in the bar/beat status readout.
4. **Export MIDI** downloads a `.mid` built from the current notes, including
   unsaved edits. Save Notes or export the PPTX separately to persist notes.
   **Chord PDF** downloads chords above lyrics from all slides. **Lead PDF**
   shows up to two measures per line on a beat-proportional timeline, with
   bar lines, beat numbers, chord durations in parentheses, and lyrics below.
   It contains no melody notation. Both omit arranger control annotations, use
   the original, untransposed notes, and include unsaved edits. The PDFs are
   image-based, not selectable text.

## Example

Slide 0 notes:

```text
{title: Morning Song}
{artist: Example}
{key: C}
{tempo: 120}
{time: 4/4}
{stylecode: 123}
{start_accomp}
[*IA][C:2]Sing [G7:2]along
```

Slide 1 notes:

```text
{comment: Chorus}
{start_of_chorus}
[*MB][Am]A new [F]day
{end_of_chorus}
[*EA]
{stop_accomp}
```

The first two chords last two beats each. The two chorus chords each last a
full bar. The command at the end occurs at the current cursor; place an ending
command before the last chord if it should execute during that chord rather
than at the stop boundary.

## Syntax

- `[C]`, `[G7]`, `[Am]`, `[F#m7]`, and `[C/E]` are chord tokens. Roots and
  optional slash basses use uppercase A–G with an optional `#` or `b`.
  Supported qualities include major, minor, sixth, seventh, ninth, diminished,
  augmented, suspended, power, and several altered sevenths. Unrecognized
  suffixes fall back to major; malformed roots are ignored by the timeline.
- `[C:2]` gives the chord a duration of two beats; fractions such as `0.5`
  are accepted, with a minimum of `0.25`. Without a duration, a chord lasts one
  full measure, irrespective of how much lyric text follows. A zero or
  nonnumeric duration falls back to one measure.
- `[*IA]`, `[*MB]`, etc. are arranger commands, case-insensitive in playback
  and export. Put commands **before** the chord they should accompany: tokens
  are processed left to right, and a chord advances the cursor by its duration.
  An annotation alone creates a zero-duration event. Unknown commands are
  ignored by the arranger and MIDI exporter.
- `{t: ...}` / `{title: ...}`, `{artist: ...}`, `{key: ...}`,
  `{tempo: ...}`, `{time: 4/4}`, and `{stylecode: ...}` set metadata.
  The first nonempty title, artist, key, tempo and style code encountered in
  the deck are used for the timeline; the last valid time signature wins.
  Time signatures also affect chord defaults and slide padding as they are
  encountered, so put one at the start of the deck and keep it consistent.
  Tempo controls live playback. Key and style code are MIDI metadata, not
  automatic live style or key selection. If `{key: ...}` is set, changing the
  global **Arranger key** control transposes the displayed key header on the
  slide and uses the target key's signature to choose sharp or flat chord
  spellings.
- `{soc}` / `{start_of_chorus}` and `{eoc}` / `{end_of_chorus}` mark chorus
  lines for rendering and MIDI lyric page breaks. `{start_of_instrumental}` and
  `{end_of_instrumental}` mark instrumental lines. `{c: ...}` / `{comment: ...}`
  displays a section label. Lines beginning with `#` are comments.
- `{start_accomp}` sets the first live song start position;
  `{stop_accomp}` sets the first live stop position. They mark the current
  chord cursor and do not themselves create events. If absent, the beginning
  and end of the timeline are used. See MIDI differences below.

Each slide is padded to the next whole bar after its last event. Slides without
events have no start position and are not automatically visited by playback.
Lyric text alone does not advance time. Use chord tokens to schedule a slide
change; line breaks, comments and lyric syllables do not set timing.

### Arranger commands

| Tokens | Live action | MIDI section |
| --- | --- | --- |
| `IA`, `IB`, `IC`, `ID` | Intro A, B, C, C | Intro A–D |
| `MA`–`MH` | Main variations A–H | A–D only |
| `FA`–`FD` | Fill A–D | Fill A–D |
| `BR` | Break | Break |
| `EA`, `EB`, `EC`, `ED` | Ending A, B, C, C; schedule ending if playing | Ending A–D |

If playback reaches a slide after the first without a previous or simultaneous
main-variation command, it selects Main A automatically. Actual available
sections depend on the selected style.

## MIDI export

Export creates a single-track Standard MIDI File (format 1, 1920 ticks per
quarter note), with tempo, time/key signatures, Yamaha XF chord and section
SysEx, optional style code, and lyric meta events. A setup bar precedes the
sequence. Chord-associated text is exported as lyrics with line/page markers;
text without a chord is not independently timed. Instrumental chords use
placeholder lyric text. The file contains accompaniment control messages, not
a rendered audio performance or guide-note MIDI track, and requires a
compatible player/arranger to interpret the Yamaha messages.

Export uses the first tempo/key in the notes or the current UI tempo/key as
fallback. Exported MIDI files always retain the original untransposed concert
pitches from the presenter notes (ignoring the live **Arranger key** shift) so
external hardware arrangers can apply their own transposition on demand. Unlike
live playback, it always emits accompaniment start after the setup bar and
includes all compiled chord events, even those before `{start_accomp}` or
after `{stop_accomp}`. Its stop message is placed one bar after the timeline's
stop position; events after that position can therefore still appear in the
file. The end-of-track marker is scheduled at that same stop time. Use markers
at actual song boundaries and avoid later events.
