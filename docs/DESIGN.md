# Loom panel: design direction

This is the direction the panel is built against. `docs/CONTRACTS.md` §9 holds
the rules; this file holds the reasons behind them.

## What it is

One **board**, not a tab strip. The repository's graph is the subject, so the
graph is the front page: a real WebGL2 point cloud of the indexed nodes, ringed
by the numbers that give it meaning, with the working tools in a drawer behind
one button. The reference is a piece of instrument software — dark surface,
hairline rules, one accent, tabular numerals, micro-labels in wide tracking — not
a settings page.

Three columns, one hero:

```
projects rail │            memory sphere            │ totals
              │                                     │ largest files
add project   │      nodes · edges · labels         │ languages
index run     ├─────────────────────────────────────┤ health
memory        │ graph │ label mix │ architecture   │
edge types    │ terminal          │                 │
```

The board is the map; the drawer is the microscope.

## Design read

A developer tool that someone keeps open beside their code, in a reference
instrument language: **ENERGY 2 / RHYTHM 3 / MOTION 2**.

- **ENERGY 2.** The panel is allowed to look like an instrument: a dark field,
  a sphere with a lit core, one accent used sparingly. It still does not compete
  with the editor: no full-bleed animation, no background video, no accent on
  body text, and no glow — a shadow in this panel is black or it is a bug.
- **RHYTHM 3.** Panels are the rhythm: same head (square chip, tracked title,
  count on the right), same body inset, same 12 px gutter. The break is the
  sphere, and only the sphere.
- **MOTION 2.** The sphere drifts and pulses because it is the subject of the
  panel, not because motion is decoration; everything else moves only to explain
  a state change. All of it collapses under `prefers-reduced-motion`.

## Identity motif

Points and edges. The sphere is the same data as the Graph card and the Label
mix bars, seen at three zooms. Sticky tags float over the sphere in uppercase
mono, and the two orbit rings are the only decorative geometry in the panel.

## One-line reasons

- **Palette:** one cool-grey neutral ramp (`--bg-0`…`--bg-5`, hue 255–268°,
  chroma under .03), four text steps (`--ink-1`…`--ink-4`), one accent with three
  steps (`--accent` for text, `--accent-hi` for focus and hover, `--accent-fill`
  for the only filled button), and three semantic pairs (success, warning,
  danger — each with a text step and a fill step). Surfaces start from the host's
  `--dsw-alias-bg-base`, so the board still sits inside the shell. **Cost:** the
  board is dark-only; a light host theme gets a dark panel. That is a deliberate
  trade for the reference look and is stated in `CONTRACTS.md` §7.
- **Type:** two families only — the UI face for prose, a mono face for every
  identifier, count, label and unit. Mono at 10 px with `letter-spacing` is the
  instrument voice; using it for body copy would be a costume. 10 px is the
  floor: nothing in the panel is smaller.
- **Numerals:** `font-variant-numeric: tabular-nums` everywhere, because columns
  of counts that jitter look broken.
- **Hairlines, not cards:** panels are separated by 1 px rules and a barely
  lighter surface, not by drop shadows. Three shadows exist in the whole panel,
  all black and all for overlays (the drawer scrim, the drawer, the toast).
- **Radius:** 4 px for panels, 3 px for controls, 999 px only for pills. Small
  radius is what makes the board read as dense software.
- **Accents are data:** a node kind owns its colour (function = periwinkle,
  file = blue, class = green…), so the same colour means the same thing in the
  sphere, the label mix and the architecture card. The colour is always next to
  the kind's name or its first letter, never the only carrier.
- **The sphere is real:** positions come from the indexed graph, projection is
  shared between the shader and hit testing, and the Canvas2D path draws the same
  geometry. A screenshot of a table would not make the product's claim.

## Palette

One cool-grey axis, one accent, three semantic pairs, seven node kinds. Every
number below is the WCAG 2.x contrast ratio computed from the sRGB values in
`src/client/05-tokens.js`; `tests/board.mjs` recomputes the panel column and
fails the build if any of it drifts.

### Surfaces

Six steps on a single hue axis (OKLCH hue 255–268°, chroma under .03). The panel
surface is `--bg-1`; the sphere sits on `--bg-0`, one step darker, so the hero
reads as a well rather than a card.

| token | hex | on `--bg-1` | use |
| --- | --- | --- | --- |
| `--bg-0` | `#07080a` | 1.03 | sphere field, inputs, drawer |
| `--bg-1` | `#0b0d12` | 1.00 | the panel surface |
| `--bg-2` | `#0f1114` | 1.03 | panel head, table head |
| `--bg-3` | `#14171b` | 1.08 | raised row |
| `--bg-4` | `#1a1f26` | 1.17 | hover fill |
| `--bg-5` | `#232a33` | 1.34 | scrollbar thumb |

### Rules

| token | hex | on `--bg-1` | use |
| --- | --- | --- | --- |
| `--line-1` | `#1a1f26` | 1.17 | row separators |
| `--line-2` | `#2e3641` | 1.59 | control borders |
| `--line-3` | `#5a6573` | 3.28 | the only border allowed to carry state (WCAG 1.4.11 needs 3:1) |

### Text

Four steps, and `--ink-4` is the floor — there is no fifth grey. Ratios are
against each surface, `bg-0` through `bg-5`.

| token | hex | bg-0 | bg-1 | bg-2 | bg-3 | bg-4 | bg-5 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `--ink-1` | `#e8ebef` | 16.75 | **16.25** | 15.81 | 15.03 | 13.85 | 12.11 |
| `--ink-2` | `#a8b0ba` | 9.14 | **8.87** | 8.63 | 8.20 | 7.56 | 6.61 |
| `--ink-3` | `#8b939e` | 6.45 | **6.26** | 6.09 | 5.79 | 5.34 | 4.66 |
| `--ink-4` | `#7c848f` | 5.30 | **5.14** | 5.00 | 4.75 | 4.38 | 3.83 |

`--ink-4` clears 4.5:1 on `bg-0`…`bg-3` and fails on `bg-4`/`bg-5`, so it is
only used for placeholder text and secondary metadata on the darker surfaces.
`--ink-3` is the quietest step that passes everywhere.

### Accent

One hue, three steps, each with exactly one job. `#5E6AD2` is 4.14:1 on the
panel — that is a fill, not a word, and it is never used as text.

| token | hex | on `--bg-1` | white on it | use |
| --- | --- | --- | --- | --- |
| `--accent` | `#7170FF` | 5.06 | 3.84 | accent text, the headline KPI, links |
| `--accent-hi` | `#828fff` | 6.78 | 3.21 | focus rings, hover borders, selection stroke |
| `--accent-fill` | `#5E6AD2` | 4.14 | **4.70** | the only filled button, white label |

### Semantic pairs

Each has a text step (legible on the panel) and a fill step (legible under a
white label). The two are not interchangeable.

| meaning | text | on `--bg-1` | fill | white on fill |
| --- | --- | --- | --- | --- |
| success | `#46A758` | 6.41 | `#08872B` | 4.66 |
| warning | `#FFB224` | 10.78 | `#A06100` | 4.99 |
| danger | `#E5484D` | 4.97 | `#AE0B29` | 7.29 |

### Node kinds

Seven hues, every one clearing 4.5:1 on the panel, and the six chromatic kinds
sitting at least 43° apart in hue. Contrast ratio is not a distinguishability
measure between two hues — two colours can share a luminance and still read
apart — so hue separation is what `tests/board.mjs` guards, at a 30° floor.
Colour reinforces a label that is always present — the sphere's legend names
each kind, and every table prints the kind's first letter in its chip — so a
reader who cannot separate two hues loses nothing. Under deuteranopia the
Function/File pair and the Class/Route pair both flatten; that is why the label,
not the hue, is the contract.

| kind | hex | on `--bg-1` |
| --- | --- | --- |
| Function / Method | `#8f7ce8` | 5.75 |
| Interface / Type | `#e06c9f` | 6.31 |
| Module | `#d19a66` | 7.89 |
| Class | `#98c379` | 9.64 |
| Route | `#4ec9a8` | 9.48 |
| File / Folder | `#61afef` | 8.22 |
| Variable (unclassified) | `#8b939e` | 6.26 |

### What is banned, and why

The neon look was not a colour choice, it was a set of habits. Each one is now a
test in `tests/board.mjs`, so it cannot come back quietly:

- **No glow.** A shadow may be black (elevation) or it may not exist. The old
  sheet had a magenta `text-shadow` on every KPI, a `drop-shadow` on the
  wordmark, and a coloured `box-shadow` on the panel chip, the meter, the live
  dot and the primary button. All gone; the test greps for any `box-shadow`
  whose colour is not black, and for `text-shadow` and `drop-shadow` at all.
- **No radial gradient.** The page-wide magenta and cyan washes behind the board
  and the sphere's magenta halo were the loudest thing on screen. The board is
  flat `--bg-1`; the sphere's core is a neutral white at 10% alpha.
- **No two-hue gradient.** A gradient may move lightness inside one hue. The
  wordmark's magenta→cyan sweep is now flat `--ink-1`.
- **No fifth grey, no sixth accent.** If a new state needs a colour, it borrows
  one of the three semantic pairs; it does not invent a hue.
- **No colour as the only carrier.** Every kind chip carries a letter, every
  status dot sits beside its word, every legend swatch is labelled.

## What the panel deliberately does not have

- No logo or illustration: the wordmark is type, the sphere is data.
- No marketing copy, testimonials, or numbers that are not in the payload.
- No theme switcher: the board is its own dark instrument, and it says so.
- No onboarding tour: the empty states say what to do next, and the add-project
  panel previews a folder before anything is indexed.

## Quality of life

The board remembers what you were doing and rewards the hands you already have.

**Preferences** live under one versioned key, `loom.prefs.v1`, and are read
best-effort — a blocked or full `localStorage` means "no preference", never a
failure:

| key | meaning |
| --- | --- |
| `selectedId` | the project open when you left |
| `dossierTab` | the drawer tab you were using |
| `heroKind` | the sphere filter (all / functions / files / types) |
| `heroSpin` | whether the sphere keeps turning |

**Keyboard** (ignored while a field has focus):

| key | action |
| --- | --- |
| `d` | open or close the dossier |
| `1` – `5` | switch dossier tab |
| `r` | re-read the store |
| `?` | the shortcut sheet |
| `Esc` | close the dossier or the sheet |
| `←` / `→` | cycle dossier tabs while it is open |

**Copy** is one click and confirms in place: the project root (footer), the
selected node's qualified name (inspector), a largest file's path, a package's
directory, or the store root — the clipboard is written as-is, with a selection
fallback when the async clipboard API is unavailable.

**The sphere** offers four filters that narrow both nodes *and* edges (a hidden
selection clears itself), a spin pause, and a reset to the opening pose. Clicking
the active filter clears it.

**Times** refresh on a 30 s ticker, so "12m ago" cannot freeze at the value it
had when the page loaded.

**Focus** moves into the dossier when it opens and returns to the control that
opened it when it closes; the drawer is `aria-modal` and the sheet traps the
same contract.

## Motion

The hero's beat is measured from the reference recording, not tuned by eye. Its
core and the shell's lit fraction were sampled over 310 frames at 30 fps and
analysed:

| measurement | value |
| --- | --- |
| fundamental | 0.58 Hz (1.72 s) |
| close second frequency | 0.48 Hz (2.07 s) |
| shell swell | 0.29 Hz (3.44 s) |
| second harmonic | 0.75 of the fundamental |

Two close frequencies plus a strong harmonic are what make the reference's cycles
unequal and its attack sharp; a single sine at 1.7 s reads as even and lifeless
beside it. `src/client/25-hero-pulse.js` holds that model:

- **Resting** — a phase-modulated 0.58 Hz beat with a 0.48 Hz drift and a
  0.29 Hz swell, ±3% scale travel, and a glow swing of 0.55–1.0.
- **Indexing** — the sphere collapses to 42% over 0.9 s while three
  incommensurate oscillations (11.7 / 17.3 / 23.9 rad/s) shake its scale and
  brightness; each dot also flickers on its own phase.
- **Recovering** — one overshoot to about 1.04, settling by 1.4 s, then the
  resting beat resumes on its own.
- **Reduced motion** — the beat is slower (×0.55) and its travel softer (×0.72),
  never frozen.
- **Timing** — the beat and the collapse read the frame timestamp, so a
  throttled tab still finishes the collapse on schedule instead of inching
  forward a frame at a time.

`tests/hero-pulse.mjs` asserts the frequencies, the unequal cycles, the skewed
attack, the collapse depth and shake, the overshoot and the reduced variant;
`tests/sphere-motion.mjs` measures the live canvas in Chromium, including a
page that reports a run in flight.
