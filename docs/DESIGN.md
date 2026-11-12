# Loom panel: design direction

This is the direction the panel is built against. `docs/CONTRACTS.md` §9 holds
the rules; this file holds the reasons behind them.

## What it is

One **board**, not a tab strip. The repository's graph is the subject, so the
graph is the front page: a real WebGL2 point cloud of the indexed nodes, ringed
by the numbers that give it meaning, with the working tools in a drawer behind
one button. The reference is a piece of instrument software — dark surface,
hairline rules, per-channel accents, tabular numerals, micro-labels in wide
tracking — not a settings page.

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
  a glowing sphere, two accent families (magenta for the subject, cyan for the
  edges). It still does not compete with the editor: no full-bleed animation, no
  background video, no accent on body text.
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

- **Palette:** a fixed dark instrument scale (`--ink`, `--ink-2`, `--ink-3`,
  `--panel`, `--line`) plus one accent per channel (magenta = subject, cyan =
  connections, violet = composition, green = healthy, amber = caution). Surfaces
  start from the host's `--dsw-alias-bg-base`, so the board still sits inside the
  shell. **Cost:** the board is dark-only; a light host theme gets a dark panel.
  That is a deliberate trade for the reference look and is stated in
  `CONTRACTS.md` §7.
- **Type:** two families only — the UI face for prose, a mono face for every
  identifier, count, label and unit. Mono at 9–10 px with `letter-spacing` is the
  instrument voice; using it for body copy would be a costume.
- **Numerals:** `font-variant-numeric: tabular-nums` everywhere, because columns
  of counts that jitter look broken.
- **Hairlines, not cards:** panels are separated by 1 px rules and a barely
  lighter surface, not by drop shadows. Two shadows exist in the whole panel,
  both for overlays (the drawer scrim and the toast).
- **Radius:** 4 px for panels, 3 px for controls, 999 px only for pills. Small
  radius is what makes the board read as dense software.
- **Accents are data:** a node kind owns its colour (function = magenta,
  file = cyan, class = violet…), so the same colour means the same thing in the
  sphere, the label mix and the architecture card.
- **The sphere is real:** positions come from the indexed graph, projection is
  shared between the shader and hit testing, and the Canvas2D path draws the same
  geometry. A screenshot of a table would not make the product's claim.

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
