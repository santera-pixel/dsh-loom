# Palette and picker research for Loom 1.6

Research brief for the 1.6 visual pass. Three questions: what professional developer tools
actually ship in 2025–2026, what makes a dark UI read as an AI product instead of an
instrument, and how a browser panel picks a folder without a native dialog. Ends with a
concrete palette for Loom and the measured contrast of every pair in it.

**How the numbers were produced.** Every contrast ratio below is computed, not quoted, with
the WCAG 2.x relative-luminance formula: linearise each sRGB channel `c/255` as
`c ≤ 0.03928 ? c/12.92 : ((c+0.055)/1.055)^2.4`, then
`L = 0.2126R + 0.7152G + 0.0722B`, then `(L_light + 0.05) / (L_dark + 0.05)`
([WCAG 2.2, relative luminance](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html#dfn-relative-luminance)).
OKLCH values use Björn Ottosson's matrices ([bottosson.github.io/posts/oklab](https://bottosson.github.io/posts/oklab/)).
Hex values are read from the cited page or repository file — none are invented. Where a
vendor publishes a token but not its background, the background used is the one the vendor's
own theme file declares, and it is named in the row.

**Line numbers** in the "current Loom" citations are as of commit `f655715`. The 1.6 work is
landing in parallel, so some have already moved in the working tree — `KIND_COLOURS` is at
`src/client/40-panels.js:311` at that commit and at `:453` in the tree as this was written.
Grep for the symbol, not the line.

---

## 1. What professional developer tools actually ship

### 1.1 The measured tokens

| Tool | Token | Hex | Background | Contrast |
|---|---|---|---|---|
| **Linear** | text primary | `#F7F8F8` | `#08090A` | 18.73 |
| | text secondary | `#D0D6E0` | `#08090A` | 13.64 |
| | text tertiary | `#8A8F98` | `#08090A` | 6.13 |
| | text quaternary | `#62666D` | `#08090A` | 3.45 |
| | brand indigo | `#5E6AD2` | `#08090A` | 4.24 |
| | accent | `#7170FF` | `#08090A` | 5.18 |
| | border primary | `#23252A` | `#08090A` | 1.30 |
| | border secondary | `#34343A` | `#08090A` | 1.61 |
| | panel (level 1) | `#0F1011` | `#08090A` | 1.05 |
| | surface 2 | `#1C1C1F` | `#08090A` | 1.17 |
| **Vercel Geist** | text primary | `#EDEDED` | `#0A0A0A` | 16.91 |
| | gray 700 (labelled "muted text") | `#262626` | `#0A0A0A` | 1.31 |
| | gray 900 (secondary text) | `#A1A1A1` | `#0A0A0A` | 7.66 |
| | border default (gray 400) | `#737373` | `#0A0A0A` | 4.18 |
| | blue 700 | `#0070F3` | `#0A0A0A` | 4.35 |
| | blue 600 (text blue) | `#52A8FF` | `#0A0A0A` | 7.92 |
| | success | `#46A758` | `#0A0A0A` | 6.53 |
| | error | `#E5484D` | `#0A0A0A` | 5.06 |
| | warning | `#FFB224` | `#0A0A0A` | 10.98 |
| **GitHub (dark)** | fg default | `#e6edf3` | `#0d1117` | 16.02 |
| | fg muted | `#7d8590` | `#0d1117` | 5.07 |
| | accent fg | `#2f81f7` | `#0d1117` | 5.05 |
| **Raycast** | text | `#ffffff` | `#07080a` | 20.04 |
| | text muted | `#9c9c9d` | `#07080a` | 7.30 |
| | surface | `#1e1e1e` | `#07080a` | 1.20 |
| **Zed (One Dark)** | text | `#dce0e5` | `#282c33` | 10.57 |
| | text muted | `#a9afbc` | `#282c33` | 6.37 |
| | text accent | `#74ade8` | `#282c33` | 5.93 |
| **JetBrains** | foreground | `#bcbec4` | `#1e1f22` | 8.87 |
| | muted | `#4b5059` | `#1e1f22` | 2.03 |
| **Sentry** | secondary | `#9ecbff` | `#1f1633` | 10.19 |
| **Warp** (Dark City) | foreground | `#ffffff` | `#0c252d` | 15.93 |
| | accent | `#e9072d` | `#0c252d` | 3.44 |
| | ANSI black | `#616161` | `#0c252d` | 2.57 |
| **Warp** (Dracula) | foreground | `#f8f8f2` | `#282a36` | 13.36 |
| | accent | `#ff79c6` | `#282a36` | 5.97 |
| | ANSI white | `#bbbbbb` | `#282a36` | 7.42 |

Sources: Linear tokens from [brands.nickharty.com/linear](https://brands.nickharty.com/linear)
(values stated there as lifted from linear.app's CSS custom properties; a second capture at
[duply.ai/linear/design-md](https://duply.ai/linear/design-md) agrees on `#5e6ad2` brand,
`#7170ff` accent, `#08090a` canvas, `#1c1c1f` surface, `#0f1011` panel). Vercel hex from the
Geist colour reference file
[geist-colors.md](https://raw.githubusercontent.com/vercel-labs/skill-remotion-geist/main/skills/create-remotion-geist/references/geist-colors.md);
the role model (Background 1/2, Colors 1–3 component backgrounds, 4–6 borders, 7–8 high
contrast, 9–10 text) is from [vercel.com/geist/colors](https://vercel.com/geist/colors).
GitHub dark overrides from
[primer/github-vscode-theme `src/colors.js`](https://raw.githubusercontent.com/primer/github-vscode-theme/main/src/colors.js)
(`darkColors.fg.default = "#e6edf3"`, `fg.muted = "#7d8590"`, `accent.fg = "#2f81f7"`), on
the `#0d1117` canvas that file's primitives use. Raycast from a captured token file
[design.brooksnewmedia.com/styles/raycast/tokens.json](https://design.brooksnewmedia.com/styles/raycast/tokens.json)
(captured 2026-10-05 from raycast.com; it also records `accentIsChromatic: false` and
`accent: #e6e6e6`). Zed from the shipped theme
[`assets/themes/one/one.json`](https://raw.githubusercontent.com/zed-industries/zed/main/assets/themes/one/one.json).
JetBrains from the JetBrains Dark palette at
[editorthemes.com/themes/jetbrains](https://editorthemes.com/themes/jetbrains) and the
SourceGit port ([gist](https://gist.github.com/MelonHell/a8c00cd0d6d8df4ebcbe3b92edd37de6)).
Sentry from a measured capture at
[designlang.app/design-system/sentry](https://designlang.app/design-system/sentry) — that is
sentry.io's marketing page, not the product UI, so treat it as brand direction only. Warp from
its shipped theme files,
[`warp_bundled/dark_city.yaml`](https://raw.githubusercontent.com/warpdotdev/themes/main/warp_bundled/dark_city.yaml)
and [`warp_bundled/dracula.yaml`](https://raw.githubusercontent.com/warpdotdev/themes/main/warp_bundled/dracula.yaml).

### 1.2 The raw scales, for reference

GitHub Primer's brand primitives publish full 10-step scales per hue
([primer.github.io/brand/primitives/color](https://primer.github.io/brand/primitives/color/)).
The dark-relevant ends:

- gray: `.0 #F2F5F3` `.1 #E4EBE6` `.2 #D2D9D4` `.3 #C4CCC6` `.4 #B6BFB8` `.5 #96A199` `.6 #77827A` `.7 #58635B` `.8 #353D37` `.9 #191F1B`
- blue: `.2 #8DD6FF` `.3 #5FB9FF` `.4 #3094FF` `.5 #0377FF` `.6 #0055D5` `.7 #0040A7` `.8 #002F7A` `.9 #001C4D`
- green: `.3 #5FED83` `.4 #23EA57` `.5 #0FBF3E` `.6 #08872B` `.7 #0D6731` `.8 #0E4A2E`
- yellow: `.2 #FFD743` `.3 #FABF21` `.4 #DB9D00` `.5 #BE7D00` `.6 #A06100`
- red: `.3 #FF8182` `.4 #FA4549` `.5 #CF2230` `.6 #AE0B29` `.7 #860620`
- purple: `.3 #B870FF` `.4 #9F51FA` `.5 #8534F3` `.6 #6619E1`
- teal: `.2 #6EE5DC` `.3 #39DAD2` `.4 #23B1AE` `.5 #197B7B`
- indigo: `.3 #8E9DF7` `.4 #6B7BEF` `.5 #4956E5` `.6 #2D3DD7`

Primer's own guidance is that the product ships nine themes across two modes
([primer.style colour usage](https://www.primer.style/product/getting-started/foundations/color-usage/)),
and the dark theme's semantic tints are *subtle* fills, not glows:
`danger.subtle = rgba(248,81,73,.1)`, `done.subtle = rgba(163,113,247,.1)`,
`severe.subtle = rgba(219,109,40,.1)` (same `colors.js`).

Vercel's gray scale in dark, from the same reference file: `100 #1A1A1A`, `200 #1F1F1F`,
`300 #292929`, `400 #737373`, `500 #525252`, `600 #404040`, `700 #262626`, `800 #171717`,
`900 #A1A1A1`, `1000 #EDEDED`; backgrounds `background-100 #0A0A0A`, `background-200 #000000`;
blue `100 #F0F7FF`, `500 #99CAFF`, `600 #52A8FF`, `700 #0070F3`, `800 #005FCC`, `1000 #002040`.

### 1.3 What the numbers say, across all eight

Four patterns hold in every one of these products, and they are the load-bearing findings:

1. **Body text sits at 8:1 or better; secondary text at 5:1 or better.** Linear 18.7 / 13.6,
   Vercel 16.9, GitHub 16.0 / 5.1, Raycast 20.0 / 7.3, Zed 10.6 / 6.4, JetBrains 8.9. None of
   these eight ships body copy at 4.5:1. The 4.5:1 floor is a compliance floor, not a design
   target.
2. **The dimmest steps are reserved for text nobody has to read.** Linear's quaternary
   `#62666D` measures 3.45 and is used for disabled and decorative labels; JetBrains' muted
   `#4b5059` measures 2.03 and is a divider/disabled tone, not a label. Vercel's gray 700
   `#262626` measures 1.31 and is a *background* step — its actual secondary text is gray 900
   `#A1A1A1` at 7.66. The rule that follows: a token under 4.5:1 may exist, but it must never
   carry information a user needs.
3. **Borders are 1.2–1.6:1 and carry no state.** Linear 1.30 / 1.61, Raycast surface 1.20,
   Vercel panel 1.05. State is carried by fill and by text, never by a border becoming
   brighter. This is legal: WCAG 1.4.11 requires 3:1 only for "visual information required to
   identify UI components and states", and explicitly does not require a boundary when the
   control has visible content of its own
   ([Understanding 1.4.11](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html)).
4. **A brand hue is a fill colour, not a text colour.** Linear's brand indigo `#5E6AD2`
   measures 4.24 on its own canvas — under 4.5 — which is why Linear's *accent* token is the
   lighter `#7170FF` (5.18). Vercel's `#0070F3` measures 4.35 on `#0A0A0A`, and its scale
   carries a lighter step for the same job: blue 600 `#52A8FF` at 7.92. Every one of these
   systems keeps two steps per hue: a light step for text on dark, a dark step for fills that
   carry white text.

### 1.4 The 2025–2026 direction: less chrome, fewer hues

JetBrains shipped the **Islands** theme in 2025.2.3, replacing the Darcula-era look in both
modes. The announcement states the goals as "clearer separation between the editor and tool
windows, more prominent navigation, better tab visibility", and says the design was chosen
from mockup surveys, in-product A/B tests, interviews and usage statistics
([blog.jetbrains.com, 2025-09-22](https://blog.jetbrains.com/platform/2025/09/islands-theme-the-new-look-coming-to-jetbrains-ides/)).
The direction is *structural* separation — surfaces at slightly different luminance — rather
than colour and glow. The user quote they chose to publish is "the dark theme colors give a
good contrast and it is easy to look at for a number of hours", which is the actual success
criterion for a tool someone stares at all day.

Warp's theme format is the same story from the terminal side: a theme is `background` (a single
hex, or a `top`/`bottom` pair), `foreground`, `accent`, `cursor`, a `details: darker|lighter`
flag and the 16 ANSI colours — no glow anywhere, and the only decorative option is a background
image with an opacity slider
([docs.warp.dev custom themes](https://docs.warp.dev/terminal/appearance/custom-themes/)).
Its bundled Dark City theme is the interesting case: the background is a two-stop gradient
`#0c252d → #0c2c35` — a 1.03:1 luminance difference, i.e. a gradient you cannot see as a
gradient — with a red accent `#e9072d` that measures 3.44 on it, too low to carry text and
therefore only usable as a cursor or a 2px mark
([dark_city.yaml](https://raw.githubusercontent.com/warpdotdev/themes/main/warp_bundled/dark_city.yaml)).
Raycast goes further: its accent is `#e6e6e6`, a near-white, with `accentIsChromatic: false`
in the captured token file. Raycast ships **no chromatic accent at all** and still reads as a
product.

---

## 2. What makes a dark UI read as "AI product" instead of "professional instrument"

### 2.1 The tells, with the mechanism

The most useful write-up is a 2026 guide that turns the aesthetic complaint into measurable
rules ([strictthemes.com/guides/ai-slop-ui-tells](https://strictthemes.com/guides/ai-slop-ui-tells/)).
Its ten tells, of which six apply directly to a dark panel:

1. A purple-to-pink gradient on the heading, the buttons or the hero.
2. Emoji used as icons.
3. Cards inside cards.
4. **Glowing coloured shadows** — "a soft violet blur under the main button".
5. Everything fully round.
6. **A new grey per element.**
7. Text sizes that nearly match (13, 14, 15, 16, 17 px on one screen).
8. Centred everything.
9. Off-scale spacing.
10. Low-contrast grey text.

The mechanism it names is the part worth quoting, because it explains why the look is so
consistent across products:

> "The tells are defaults, not choices… Each element is decided alone. The agent picks a grey
> for this caption without checking what grey the last caption got. That is how one page ends
> up with seven of them."

It also gives testable definitions, which is what makes this usable as a review gate rather
than a matter of taste:

- **tell-gradient** fires on a gradient whose stops include hue 280°–330° in OKLCH, or whose
  stops are more than 40° apart (stops with chroma below 0.04 are ignored).
- **tell-glow** fires on any box-shadow or text-shadow whose colour has chroma above 0.04.
  "A grey shadow is not a glow."
- **color-off-token / type-off-scale / spacing-off-scale / radius-off-scale** fire when a value
  is not on the declared scale.

The 280°–330° band is not arbitrary. Measured in OKLCH, the Tailwind violets and fuchsias that
show up in every generated landing page sit at hue 293°–322°: `#8b5cf6` H 293, `#a855f7` H 304,
`#c084fc` H 306, `#d946ef` H 322, `#e879f9` H 322. The professional indigos sit just below the
band: Linear's `#7170FF` H 279, `#5E6AD2` H 275, Tailwind indigo `#6366f1` H 277. So the
difference between "AI purple" and "instrument indigo" is roughly 15–45° of hue, and it is
visible.

**Loom's own palette fails this test today.** Measured from `src/client/05-tokens.js:10-16`:
`#ff2d95` H 357 C .249, `#ff7ab8` H 353 C .174, `#a78bfa` **H 294** C .159, `#22d3ee` H 212,
`#34d399` H 163, `#f59e0b` H 70, `#a3e635` H 129, `#f43f5e` H 16. The violet accent sits
squarely inside the 280–330° band, the magenta is the highest-chroma colour in the palette at
C .249, and the wordmark gradient runs 357°→212° — a 145° sweep. Two of the ten tells in §2.1
fire on the current token file alone — the gradient and the glow — and the violet accent lands
inside the purple band.

Worse, six of the eight accents are **verbatim Tailwind defaults**: `#22d3ee` is `cyan-400`,
`#a78bfa` is `violet-400`, `#34d399` is `emerald-400`, `#f59e0b` is `amber-500`, `#a3e635` is
`lime-400`, `#f43f5e` is `rose-500` — and the `#94a3b8` fallback in `40-panels.js:314` is
`slate-400` ([tailwindcss v3.4.17 `src/public/colors.js`](https://raw.githubusercontent.com/tailwindlabs/tailwindcss/v3.4.17/src/public/colors.js)).
Only `#ff2d95` and `#ff7ab8` are bespoke. That is the strictthemes mechanism in its purest
form: the palette was assembled from whatever scale step looked right at the moment, not
chosen as a system. A 1.6 palette that is *derived* — one hue axis for neutrals, one accent,
three semantic pairs — cannot drift back into that state, because every value has a stated job.

A second, longer catalogue from a design studio lists 21 patterns
([paralect.com/blog/signs-of-ai-slop-in-design](https://www.paralect.com/blog/signs-of-ai-slop-in-design)).
On dark pages specifically it names: "AI adds a glow behind the hero, neon edges on cards and
a faint grid in the background. **Glow is a way to point at something.**" It also flags a
coloured left stripe on every card, a border around every block, badges and dots that mean
nothing, monospace labels everywhere, and screens that are overstuffed rather than edited.

### 2.2 Why glow is the specific tell
Glow is a *pointer*. On a dark field, a coloured halo is the strongest available signal that
"this is the thing" — so when every KPI, every dot, every meter and the wordmark all glow,
the signal is spent and the panel reads as decoration. The professional systems above use
exactly one chromatic emphasis per view and get their hierarchy from **luminance steps**
(Linear's five surface levels `#08090A` → `#0F1011` → `#141516` → `#191A1B` → `#1C1C1F`, Vercel's
Background 1/2 plus Colors 1–3) and from **type weight and tracking**, not from light emission.

This is also the honest reading of Dieter Rams' tenth principle, "good design is as little
design as possible" — less, but better, because it concentrates on the essential
([Design Museum](https://designmuseum.org/discover-design/all-stories/what-is-good-design-a-quick-look-at-dieter-rams-ten-principles)).
An instrument is quiet because the reading matters, not because quiet is a style.

### 2.3 The dark-mode trade, stated honestly

NN/g's summary of the evidence: for normal vision, light mode wins on visual acuity and
proofreading performance (citing Piepenbrock et al. 2013), while dark mode helps some people
with cataract and related conditions, and reduces luminance for everyone
([nngroup.com/articles/dark-mode](https://www.nngroup.com/articles/dark-mode/)).
So a dark-only panel is a deliberate trade, not a free win — which is exactly how
`docs/DESIGN.md:52-58` already frames it, and `docs/CONTRACTS.md:172-173` states the cost:
a light host theme gets a dark panel inside a light shell.

### 2.4 Colour must never be the only carrier

Okabe and Ito's colour-universal-design page is the primary source for the numbers everyone
quotes: "One in twelve Caucasian (8%), one in 20 Asian (5%), and one in 25 African (4%) males
are so-called 'red-green' colorblind"
([jfly.uni-koeln.de/color](https://jfly.uni-koeln.de/color/)). Their second principle is the
one that matters for a graph: "Use not only different colors but also a combination of
different shapes, positions, line types and coloring patterns." They also warn that "red does
not appear as bright and vivid color. Avoid using red characters on dark background", and
recommend labelling elements on the graph itself rather than shipping a separate colour key.

I simulated deuteranopia (Machado 2009, severity 1.0,
[inf.ufrgs.br CVD simulation](https://www.inf.ufrgs.br/~oliveira/pubs_files/CVD_Simulation/CVD_Simulation.html))
over Loom's current node-kind colours and over the proposed set. **Both collapse.** Under the
simulation, Loom's `#34d399` (green) becomes `#a6a49d` — chroma 0.010, i.e. grey — and its
`#ff2d95` (magenta) becomes `#626d8f`, chroma 0.055. The proposed set is better but not
sufficient: `#e06c9f` becomes `#8b8f9c` and `#4ec9a8` becomes `#a3a5aa`. Even Okabe-Ito
collapses under the same matrix (its green `#009E73` → `#6e7076`, its purple `#CC79A7` →
`#8d92a5`), which is precisely why Okabe-Ito pairs colour with shape. **Conclusion for Loom:
node kind must be carried by shape and label; colour is redundant reinforcement only.**

---

## 3. Picking a directory in a browser panel

### 3.1 The native option exists, and it cannot do the job

`window.showDirectoryPicker()` is the only browser API that opens a real folder dialog
([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Window/showDirectoryPicker)). It is
marked "Limited availability… not Baseline because it does not work in some of the most
widely-used browsers", it is experimental, it requires a secure context and transient user
activation, it takes `id`, `mode` (`read`/`readwrite`) and `startIn` (a handle or one of
`desktop`/`documents`/`downloads`/`music`/`pictures`/`videos`), and it throws `AbortError` on
dismiss and `SecurityError` when not called from a user gesture.

Support is Chromium-only in practice: Chrome/Edge 86+, Opera 72+, Samsung Internet 29+,
Chrome Android 132+; Firefox and Safari do not implement it
([caniuse](https://caniuse.com/mdn-api_window_showdirectorypicker)). Chrome's own docs add
that it works on Windows, macOS, ChromeOS, Linux and Android, with "a notable exception
[being] Brave where it is currently only available behind a flag", and recommend feature
detection via `'showOpenFilePicker' in self`
([developer.chrome.com file system access](https://developer.chrome.com/docs/capabilities/web-apis/file-system-access)).

**The disqualifying limit:** the returned handle never exposes an absolute path. The accepted
answer on the canonical question states it plainly: "For security reasons the full path will
not be revealed to web applications. You can only learn the relative paths by walking through
a directory"
([stackoverflow.com/questions/69236490](https://stackoverflow.com/questions/69236490/how-to-get-the-full-path-of-a-directory-in-the-file-system-access-api)).
The request to change this is still open
([WICG/file-system-access#145](https://github.com/WICG/file-system-access/issues/145)).

Loom indexes by absolute path — `store.startIndex({ root })` posts `{ root, name }` to the
host (`src/client/10-store.js:153`), and the host validates that string as a real directory
(`src/host/85-routes.js:174-180` → `describeRoot` at `:122` → `inspectRoot` at
`src/host/40-walk.js:270`). A `FileSystemDirectoryHandle` cannot fill that field. Using the
picker would mean either re-architecting indexing around handles (no absolute paths anywhere,
no UNC, no server-side walk) or asking the user to type the path anyway — which is the
current UI.

### 3.2 What products with the same constraint actually do

Every tool that must know a real filesystem path puts the browser **on the server side**:

- **Jupyter / JupyterLab.** The Contents API lists directories as models with `name`, `path`,
  `type`, and a directory model carries a list of content-free child models. Paths are
  "API-style… always forward-slash (`/`) delimited, even on Windows. Leading and trailing
  slashes are stripped… The empty string (`""`) represents the root directory"
  ([jupyter-server contents docs](https://jupyter-server.readthedocs.io/en/stable/developers/contents.html)).
  The browser is deliberately scoped to a server root: "The file path is deliberately scoped
  for security reasons. The base path of the server can be set by overriding
  `NotebookApp.notebook_dir`"
  ([jupyterlab#2532](https://github.com/jupyterlab/jupyterlab/issues/2532)).
- **VS Code.** "Open Folder" plus a breadcrumb bar for navigation
  ([user interface docs](https://code.visualstudio.com/docs/editing/getting-started/userinterface)),
  and Remote-SSH opens a folder anywhere on the *remote* filesystem
  ([remote SSH docs](https://code.visualstudio.com/docs/remote/ssh)) — the picker is a
  server-side tree, not a native dialog.
- **Phoenix Code** (browser IDE) documents the same wall from the product side: "The Open
  Folder feature is not supported in Firefox browser due to local folder access restrictions",
  and ships a Start Project dialog with Open Folder / Recent Projects / Get from Git
  ([docs.phcode.dev](https://docs.phcode.dev/docs/quick-start-project)).

### 3.3 The pattern to build

1. **Host route.** `GET /dsh-loom/fs/list?path=<abs>` returns
   `{ path, name, parent, entries: [{ name, path, hidden }], folders, files, skipped,
   total, truncated, roots, markers, code, reason }` — one level, folders only, no file
   reads. An empty `path` returns `roots` so the panel can open on a sensible starting
   point instead of an empty list. Reuse the existing validation in `inspectRoot`
   (`src/host/40-walk.js:270`) so the picker and the indexer agree on what a valid root is,
   and refuse Loom's own store as a target (`store_guard`) so the picker cannot browse it.
   Every failure is a `code` + human `reason` pair, not a silent empty list.
   *(This is the contract the 1.6 picker actually shipped — `src/host/40-walk.js:436`
   `listDirectory`, `src/host/85-routes.js:185`. It differs from the sketch in the first
   draft of this brief only in naming: `entries` rather than `dirs`, and `markers` rather
   than a per-entry `isRepo` flag.)*
2. **Panel UI.** Breadcrumb of clickable segments, then a listbox of child directories with
   a repo marker, then a primary "Use this folder" action that shows the resolved absolute
   path before indexing. Keyboard contract from the ARIA APG listbox pattern: Up/Down move
   focus, Home/End are "strongly recommended for lists with more than five options",
   type-ahead is "recommended for all listboxes, especially those with more than seven
   options", and a listbox must not contain interactive elements inside its options
   ([APG listbox](https://www.w3.org/WAI/ARIA/apg/patterns/listbox/)).
   As shipped in 1.6 (`src/client/45-picker.js:143-169`) the picker is a `combobox` with
   `aria-autocomplete="list"` and `aria-activedescendant`, so type-ahead is the filter field
   itself; Up/Down/Enter/Escape/Backspace are handled. **Home/End are not** — the APG calls
   them "strongly recommended" for lists over five options, and a folder with 200 children is
   exactly that case. That is the one gap to close.
3. **Keep the paste field.** It is the escape hatch for UNC paths, network shares and
   anything the browser route cannot reach. It is already built
   (`src/client/50-rail.js:90-118`) and should stay, demoted below the picker.
4. **Optional native assist.** Where `showDirectoryPicker` exists, offer it as a *shortcut
   that reveals a name only* — never as the source of the path. Given the Brave/Firefox/Safari
   gaps and the extra code, the honest call for 1.6 is to skip it entirely and ship the
   server-side browser.

---

## 4. Recommended palette for Loom

Constraints that shaped it: the panel keeps its existing background `#0b0d12` (so the change
is a palette swap, not a layout change); one primary accent; three semantic hues; node-kind
colours must survive being the *secondary* carrier; and no glow anywhere.

### 4.1 Neutral ramp

| Token | Hex | Contrast on `#0b0d12` | OKLCH | Use |
|---|---|---|---|---|
| `--bg-0` void | `#07080a` | 1.03 | L .134 C .005 H 262 | hero field, canvas |
| `--bg-1` panel | `#0b0d12` | 1.00 | L .159 C .011 H 268 | panel background (unchanged) |
| `--bg-2` raised | `#0f1114` | 1.03 | L .177 C .007 H 258 | cards, list rows |
| `--bg-3` control | `#14171b` | 1.08 | L .203 C .009 H 256 | inputs, buttons |
| `--bg-4` hover | `#1a1f26` | 1.17 | L .237 C .015 H 257 | hover fill |
| `--bg-5` active | `#232a33` | 1.34 | L .282 C .019 H 255 | pressed / selected fill |
| `--line-1` | `#1a1f26` | 1.17 | L .237 C .015 H 257 | hairline divider |
| `--line-2` | `#2e3641` | 1.59 | L .330 C .022 H 256 | control border |
| `--line-3` | `#5a6573` | 3.28 | L .502 C .026 H 255 | the only border that may carry state |

The ramp is deliberately shallow: six steps spanning 1.00–1.34 is the same range Linear uses
(`#08090A` → `#1C1C1F` = 1.17) and Vercel uses (`#0A0A0A` → `#1F1F1F`). Depth comes from many
small steps, not from one big jump. Note the OKLCH hue column: every step sits at 255°–268°
with chroma under .03, i.e. the ramp is a single cool-grey axis, not a set of independently
chosen greys. That is the mechanical answer to tell #6.

### 4.2 Text

| Token | Hex | on `#0b0d12` | on `#0f1114` | on `#14171b` | OKLCH | Use |
|---|---|---|---|---|---|---|
| `--ink-1` | `#e8ebef` | **16.25** | 15.81 | 15.03 | L .939 C .006 H 255 | primary text, values |
| `--ink-2` | `#a8b0ba` | **8.87** | 8.63 | 8.20 | L .754 C .017 H 254 | secondary text, labels |
| `--ink-3` | `#8b939e` | **6.26** | 6.09 | 5.79 | L .660 C .019 H 256 | tertiary, meta |
| `--ink-4` | `#7c848f` | **5.14** | 5.00 | 4.75 | L .610 C .019 H 256 | minimum for real text |

`--ink-4` is the floor: 5.14 on the panel, 4.75 on the control surface. Anything dimmer than
this must be non-text (a rule, a tick, a disabled glyph). Do not add a fifth ink step.

### 4.3 Primary accent

| Token | Hex | on `#0b0d12` | white on it | `--ink-1` on it | OKLCH |
|---|---|---|---|---|---|
| `--accent` | `#7170FF` | **5.06** | 3.84 | 3.21 | L .623 C .207 H 279 |
| `--accent-hi` | `#828fff` | **6.78** | 2.87 | 2.40 | L .691 C .164 H 276 |
| `--accent-fill` | `#5E6AD2` | 4.14 | **4.70** | 3.93 | L .551 C .176 H 275 |

`#7170FF` is Linear's own accent token, and it is the right choice here for a measured reason:
it clears 4.5:1 as text on near-black (5.06), which Linear's brand indigo `#5E6AD2` does not
(4.14). Use `--accent` for text, icons and 1px indicators. `--accent-hi` is the focus ring and
the hover step; it measures 6.99 / 6.78 / 6.59 / 6.27 / 5.77 / 5.05 against `--bg-0` through
`--bg-5`, so a 2px ring is visible on every surface in the ramp.

The fill is the third step, and it is the same pair Linear ships, each doing the job it can
actually do: `#5E6AD2` is too dark to be text (4.14) and `#7170FF` is too light to carry a
label (white on it is 3.84, `--ink-1` on it is 3.21 — both fail). So a filled primary button
uses `--accent-fill` with **white** text at 4.70, and `--accent` is never a fill. This is the
same two-step pattern as the semantic hues in §4.4, and it is the reason a single "brand
colour" token is not enough for a dark UI.

One accent, used once per view. That is the whole rule.

### 4.4 Three semantic hues

Each hue needs two steps — a light step for text on dark, a dark step for a fill that carries
white text — because no single hex satisfies both. Measured:

| Meaning | Text step | on `#0b0d12` | Fill step | white on fill | `--ink-1` on fill |
|---|---|---|---|---|---|
| success | `#46A758` (L .651 C .147 H 147) | **6.41** | `#08872B` (L .543 C .163 H 146) | **4.66** | 3.89 |
| warning | `#FFB224` (L .817 C .164 H 76) | **10.78** | `#A06100` (L .550 C .122 H 67) | **4.99** | 4.18 |
| danger | `#E5484D` (L .626 C .193 H 23) | **4.97** | `#AE0B29` (L .478 C .187 H 21) | **7.29** | 6.10 |

The text steps are Vercel's semantic values, measured above at 6.53 / 5.06 / 10.98 on
`#0A0A0A` — close enough to Loom's panel that they transfer cleanly. The fill steps are
GitHub Primer's own `green.6 #08872B`, `yellow.6 #A06100` and `red.6 #AE0B29`, taken from the
published scale in §1.2 rather than invented, and each clears 4.5:1 with **white** on top.
White is the only label colour that works there: `--ink-1` on the success fill is 3.89 and on
the warning fill 4.18, so a badge must use white, not the panel's own ink. Danger's text step
at 4.97 is the tightest of the three; it is still above 4.5, and it is the one to re-measure
if the panel background ever moves.

### 4.5 Node-kind hues (secondary carrier only)

| Kind | Hex | on `#0b0d12` | OKLCH |
|---|---|---|---|
| Function / Method | `#7c86e8` | **5.95** | L .656 C .145 H 277 |
| Interface / Type | `#e06c9f` | **6.31** | L .683 C .154 H 354 |
| Module | `#d19a66` | **7.89** | L .727 C .095 H 64 |
| Class | `#98c379` | **9.64** | L .768 C .110 H 133 |
| Route | `#4ec9a8` | **9.48** | L .758 C .120 H 172 |
| File | `#61afef` | **8.22** | L .730 C .121 H 245 |
| Variable | `#8b939e` | **6.26** | L .660 C .019 H 256 |

Minimum pairwise hue separation among the six chromatic kinds is 32° (Function 277° vs File
245°); `Variable` sits at 256° but with chroma .019 it reads as neutral grey, which is the
intent — it is the "unclassified" bucket. Every value clears 5.9:1, and the set is a 60–70%
chroma reduction from the current neon (`#ff2d95` is C .249; `#e06c9f` is C .154). These are
*reinforcement*: shape and label carry kind, per §2.4.

### 4.6 What this replaces

| Current | Where | Replace with |
|---|---|---|
| `#ff2d95` magenta accent | `src/client/05-tokens.js:10` | `--accent #7170FF` |
| `#22d3ee` cyan accent | `src/client/05-tokens.js:11` | `--accent-hi #828fff` |
| `#a78bfa`, `#34d399`, `#f59e0b`, `#a3e635`, `#f43f5e` | `src/client/05-tokens.js:12-16` | the three semantic pairs in §4.4 |
| input background `#07090d` (a seventh near-black) | `src/client/05-tokens.js:116`, `:122` | `--bg-0 #07080a` |
| placeholder `#4b5563` — **2.64 on the input** | `src/client/05-tokens.js:118` | `--ink-4 #7c848f` (5.27) |
| two radial gradients (magenta .10, cyan .06) | `src/client/05-tokens.js:29-30` | flat `--bg-1` |
| gradient wordmark + `drop-shadow(0 0 12px rgba(255,45,149,.45))` | `src/client/05-tokens.js:46-49` | `--ink-1` wordmark, no shadow |
| KPI `text-shadow: 0 0 16px rgba(255,45,149,.5)` | `src/client/05-tokens.js:57-58` | none |
| dot `box-shadow: 0 0 8px` | `src/client/05-tokens.js:137-138` | none |
| meter `box-shadow: 0 0 8px rgba(34,211,238,.6)` | `src/client/05-tokens.js:144` | none |
| panel-head square `box-shadow: 0 0 10px var(--accent)` | `src/client/05-tokens.js:79` | none |
| primary button `box-shadow: 0 0 14px rgba(255,45,149,.18)` | `src/client/05-tokens.js:111` | none |
| input focus cyan glow | `src/client/05-tokens.js:117` | `outline: 2px solid var(--accent-hi)` |
| chip hover glow + dot glow | `src/client/05-tokens.js:172-173` | `--bg-4` fill, no shadow |
| `KIND_COLOURS` neon set | `src/client/40-panels.js:311` | §4.5 |
| `CHIP_ACCENTS` four neons | `src/client/30-hero.js:137` | `--accent` only |
| legend `#ff2d95 / #22d3ee / #a3e635 / #94a3b8` | `src/client/30-hero.js:396` | §4.5 |
| selection stroke `#ffd7ea` | `src/client/30-hero.js:752` | `--accent-hi` |

The wordmark gradient is worth calling out: `#ff2d95` (H 357) → `#ff7ab8` (H 353) → `#22d3ee`
(H 212) sweeps 145° of hue, which trips the >40° hue-spread test in §2.1 even though no stop
lands in the 280–330° band. It is a tell by the spread rule, not by the purple rule.

---

## 5. What not to do

- **Do not glow.** No `box-shadow` or `text-shadow` with chroma above 0.04 anywhere. A grey
  shadow is a shadow; a coloured one is a pointer, and Loom has nothing to point at.
- **Do not keep the radial-gradient background.** Two coloured pools behind a data panel is
  the single most recognisable AI-product tell after the purple gradient.
- **Do not add a fifth ink step or a seventh grey.** The ramp is six backgrounds and four
  inks; a new grey per element is tell #6.
- **Do not use `#5E6AD2` as text.** It measures 4.14 on Loom's panel (4.24 on Linear's own
  `#08090A`) — under 4.5 either way. It is a fill colour.
- **Do not put a label on `#7170FF`.** White measures 3.84 and `--ink-1` measures 3.21 — both
  fail. A filled button uses `--accent-fill #5E6AD2` with white text (4.70).
- **Do not encode node kind in hue alone.** Deuteranopia flattens both the current and the
  proposed sets to grey (§2.4).
- **Do not build the picker on `showDirectoryPicker()`.** It cannot return an absolute path,
  and it is absent in Firefox and Safari.
- **Do not add a light theme in this pass.** It is a second palette with its own measured
  pairs, not an inversion.

---

## 6. Recommended direction

1. Keep `#0b0d12` as the panel; add the six-step neutral ramp and four ink steps in §4.1–4.2.
2. Delete every glow, both background gradients, and the gradient wordmark. Flat surfaces,
   luminance steps, one accent.
3. One accent in three steps: `#7170FF` for text and indicators, `#828fff` for focus and
   hover, `#5E6AD2` as the only fill, with white on it. Once per view.
4. Three semantic hues, two steps each (§4.4). Success `#46A758`, warning `#FFB224`, danger
   `#E5484D` as text; `#08872B` / `#A06100` / `#AE0B29` as fills with white labels.
5. Node kind: the seven hues in §4.5, always paired with shape and a label. Colour is
   reinforcement, never the encoding.
6. Borders stay at 1.2–1.6:1 and carry no state; state moves to fill (`--bg-4`/`--bg-5`) and
   to `--line-3` when a boundary genuinely must be seen.
7. Type: keep the mono micro-label system, but raise the floor from 9px to 10px
   (`src/client/05-tokens.js:55-56`, `:86`, `:166`, `:175` are all 9px) and hold tracking at
   .12em; body stays 12px/1.45. No standard sets a minimum type size, so this is a judgement:
   9px uppercase mono at .14em tracking is the smallest text in the panel and it is carrying
   labels, not decoration.
8. Picker: host-side `GET /dsh-loom/fs/list?path=` + breadcrumb + APG listbox + "Use this
   folder", with the paste field kept below it as the escape hatch.
9. Every pair in this document is measured; re-measure with the same formula if the panel
   background ever changes.
10. Ship the palette as tokens in `src/client/05-tokens.js` and delete the per-component hex
    literals in `40-panels.js` and `30-hero.js` in the same change, so the next drift is
    visible in one file.
