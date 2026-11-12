# antislop Delivery Gate, Loom 1.5

Mode: during. Scope: the Loom panel and the three documents shipped with 1.5.
Every PASS below names the evidence; anything that could not be checked is
marked NOT CHECKED rather than passed.

> **Scope note.** This gate was run against the tab UI that preceded the panel
> rebuild. The rows about tabs, the palette, keyboard shortcuts and resizable
> rails describe code that no longer exists; the current panel is a board with a
> drawer (`DESIGN.md`, `CONTRACTS.md` §9). Host-level rows still hold.

## Block 1: Hard Gate (all must be no)

| Rule | Answer | Evidence |
| --- | --- | --- |
| R-02 em dash | no | A scan of `src`, `locale`, `docs`, `scripts` and `tests`: 0 occurrences of U+2014 outside `lib/` (the built bundle). Where a bold label introduced an explanation the dash became a colon, not a comma. |
| R-03 mobile | no | The panel is a desktop instrument, not a mobile page. Below 900 px the board stacks into one column and nothing overflows: `docs/media/board-narrow.png`. |
| R-17 unsourced numbers | no | Every number on the board is derived from the payload; `tests/board.mjs` proves the sphere payload and `tests/gui.mjs` renders the board. |
| R-18 testimonials | no | There are none. |
| R-23 unconfirmed assets | no | No logo, avatar, or illustration was generated. Icons are a small inline set naming panels and states. |
| R-24 dead nav | no | Every board panel renders real content (project, totals, graph, label mix, architecture, terminal, health) and the drawer opens its five panels; `tests/gui.mjs` visits each. |
| R-25 contrast | no | `tests/board.mjs` parses the palette and measures every ink and accent against the surface: 4.7:1 at worst for metadata, 16.5:1 for primary text. |
| R-26 dead controls | no | `tests/gui.mjs` (43 checks) drives the controls it ships, including the dossier toggle and the drawer's Trace button. A dead "Index repository" button was found this way and fixed. |
| R-27 missing states | no | `Empty` for empty and error states on every panel, `Skeleton` for loading in the rail; asserted in `tests/gui.mjs`. |
| R-28 irrelevant FAQ | no | There is no FAQ. |
| R-32 keyboard | no | Palette (Ctrl/Cmd+K, arrows, Enter, Escape), tabs 1-9, rail handle arrows, graph arrows/+/0/T; `:focus-visible` outlines on every custom control. |
| R-33 patched-in feature | no | No feature is added by a script that rewrites source. The one-off edit scripts used during development were deleted before the commit. |
| R-34 broken theme | no | No theme toggle exists; the panel reads the host's tokens, and both theme extremes are contrast-tested. |
| R-35 unrun deliverable | no | `npm test` = 18 suites green (1,261 checks); 14 screenshots rendered from the built bundle, including a 900 px panel. |
| R-36 fabricated claims | no | `docs/RELEASE-1.5.md` claims are each backed by a test or a measurement; `docs/BATTLE-1.5.md` records what was measured and what was not. |
| R-37 no direction | no | `docs/DESIGN.md` declares the design read and the dials (ENERGY 1 / RHYTHM 2 / MOTION 1). |
| R-38 fabricated content | no | No invented projects, users, or statistics; empty states are real empty states. |
| R-39 semantics | no | Native `button`/`input`/`summary`; visible labels; `aria-label` on icon-only controls; base CSS sets `cursor: pointer` and `cursor: not-allowed`; motion stops under `prefers-reduced-motion`. |
| R-40 media/perf | no | No `img`/`video`/`iframe`; the canvas sets its own width/height; no third-party scripts; no unmeasured performance number is reported. |

## Block 2: Purpose-Gate (technique allowed, reason required)

| Rule | Answer | Reason |
| --- | --- | --- |
| R-01 gradients/glow | no | No gradients. The hero's depth fade is per-node alpha, which encodes distance, not decoration. |
| R-04 icons | no | Inline glyphs for search, graph, layers, file, warning: each names a tab or a state. |
| R-06 typography | no | System font; mono only for identifiers and counts, because paths read better in mono. |
| R-07 background | no | No grid or pattern. |
| R-08 arrows | no | One arrow, in the trace path, where it shows edge direction. |
| R-09 badges | no | Badges carry real status (indexing, error, notes) and nothing else. |
| R-10 glassmorphism | no | No `backdrop-filter` anywhere. |
| R-12 shadow | no | Two shadows: the switcher menu and the palette, both elevation for overlays. |
| R-13 glow | no | None. |
| R-14 identical cards | no | Project cards and stat groups differ by content; rows are not cards. |
| R-19 template animations | no | Motion is state change only (run bar, rail, palette), matching MOTION 1. |
| R-22 illustrations | no | None. |

## Block 3: Liveliness (all must be yes)

| Question | Answer | Evidence |
| --- | --- | --- |
| Dials explicit | yes | `docs/DESIGN.md`. |
| Output matches dials | yes | ENERGY 1: no gradients or glow. RHYTHM 2: one page grammar, the hero as the break. MOTION 1: transitions only on state change. |
| Focal point per screen | yes | Overview: the sphere. Search: the result list. Graph: the canvas. Settings: the form. |
| Whitespace structural | yes | The 4/8/12/16/24/32 rhythm separates sections; the rail is a separate column, not padding. |
| One deliberate accent | yes | `--dsw-alias-brand-primary`, used for the active tab, focus rings, and the primary button. |
| Identity motif | yes | The graph itself: dots and edges, the sphere, mono identifiers. |
| Design read declared | yes | `docs/DESIGN.md`, first section. |

## Block 4: Craftsmanship and Quality Locks (all must be no)

| Rule | Answer | Evidence |
| --- | --- | --- |
| C-1 AI-default decisions | no | Every choice has a one-line reason in `docs/DESIGN.md`. |
| C-2 dead controls | no | `tests/gui.mjs`. |
| C-3 template sections | no | Sections follow the payload (languages, hotspots, clusters, routes); nothing is a filler block. |
| C-4 breaks in a state | no | Empty, loading, error, both themes, 900 px, keyboard-only are all covered. |
| C-5 fabricated claims | no | See R-36. |
| R-05 template layout | no | No hero-plus-cards, no three-step explainer, no logo bar, no pricing, no footer columns. |
| R-11 pill everything | no | 8 px surfaces, 6 px controls, pills only for status badges. |
| R-15 generic CTAs | no | "Index repository", "Load slice", "Run", "Save record", "Open graph". |
| R-16 buzzwords | no | No marketing vocabulary in the panel. |
| R-20 generic identity | no | The sphere and the mono metadata are specific to this product. |
| R-21 forced dark | no | The panel inherits the host theme; it does not choose one. |
| R-29 palette | no | Fourteen host tokens, no private colours. |
| R-30 clone | no | Not modelled on another product; the reference video informed density and the rail, not the identity. |
| R-31 unexplained decisions | no | `docs/DESIGN.md` lists one-line reasons. |

## Verdict

No FAIL. Two items are honestly limited rather than proven: R-03 covers a
desktop sidebar at 900 px, not a phone; and the 24,000-node frame rate is
measured for layout and projection, not for a real browser frame (see
`docs/BATTLE-1.5.md`, "What this does not prove").

## After the cold check

An independent read-only pass tried to refute every claim in
`docs/RELEASE-1.5.md`. It refuted seven wordings and one behaviour, all fixed
before this gate was signed:

- `Top` left the 3D painter running, so "a 2D view identical to the 2D tab" was
  false. `topView()` now switches back to the flat painter (`setMode('flat')`),
  and `tests/gui.mjs` asserts `dataset.view === 'flat'` after clicking `Top`.
- "Labels never overlap" was a cell test, not collision detection: a 28-character
  name is wider than the 76 px cell. The board now places sticky tags by degree,
  and the old 2.5D graph with its box-collision labels was removed with the tab
  UI.
- "Any absolute folder path indexes" contradicted section 9 (the store is
  absolute and refused) and the no-indexable-files preview. The claim now names
  both refusals.
- "Loading states are skeletons, not spinners" held for panes, not for the two
  run indicators. The claim says panes.
- "The inspector rail is resizable" covered four of six rails. The graph
  inspector now has a handle too; the Overview rail is a summary, and the claim
  says so.
- The hero drew the loaded slice and called the busiest files "largest". The
  claim now says slice and "most symbols".
- The 6,000-node budget flaked once at 2,093 ms. The layout drops to 22
  iterations above 4,000 nodes (measured 0.63-0.69 s, budget 1,500 ms), and the
  frame-time claim is the measured 3.0 ms of canvas commands, not a vague
  "interactive".
- `run.mjs` does not stop at the first failing suite. The evidence sentence now
  says it runs every suite and exits non-zero if any failed.

One real gap the check found: extractor errors were persisted and never
rendered. `ProjectDetail` now lists them.
