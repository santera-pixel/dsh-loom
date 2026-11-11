# Loom panel: design direction

This file is the direction the panel is built against. `docs/CONTRACTS.md` §9
holds the rules the tests enforce; this file holds the reasons behind them.

## Design read

Reading this as: a developer tool panel inside the DeepSeek Harness sidebar, for
someone who is already looking at code, in a quiet instrument language, dial
ENERGY 1 / RHYTHM 2 / MOTION 1.

- **ENERGY 1.** The panel sits next to the work, not in front of it. It never
  competes with the editor for attention: no gradients, no glow, no entrance
  animation, one accent used only where the eye must land.
- **RHYTHM 2.** Tabs differ because their content differs (a sphere on Overview,
  a canvas on Graph, a form on Settings), but they share one page grammar: an
  eyebrow, a title, a meta line, then sections. Uniformity is the default; the
  break is the hero.
- **MOTION 1.** Motion exists to explain a state change (a run bar filling, a
  rail resizing, a palette opening), never to decorate. Everything collapses to
  1 ms under `prefers-reduced-motion`.

## Identity motif

The graph is the product, so the graph is the motif: dots and edges, a sphere of
nodes on Overview, the same nodes as a camera on Graph, and monospace only where
the content is an identifier (paths, qualified names, counts). The panel should
be recognisable from a screenshot of the Overview hero alone.

## One-line reasons

- **Colour:** the fourteen `--dsw-alias-*` tokens, because the panel must look
  native in both the light and dark harness themes and a private palette would
  drift from them.
- **Type scale:** five sizes (19/14/13/12/11), because a panel has exactly five
  jobs: page title, section title, body, secondary, and metadata.
- **Spacing:** a 4/8/12/16/24/32 rhythm, because uniform spacing is what makes a
  dense tool scannable.
- **Radius:** 8 px for surfaces, 6 px for controls, 999 px only for status
  badges, because radius is a hierarchy cue, not a style.
- **Cards:** only where a thing is a discrete object (a project, a stat group),
  because wrapping every row in a card is the template look.
- **Icons:** a small inline set (search, graph, layers, file, warning), because
  each one names a tab or a state and nothing else needs an icon.
- **Monospace:** only for identifiers and counts, because proportional text
  reads better for prose and mono reads better for paths.
- **Dark first:** the panel inherits the harness theme rather than choosing one,
  because a dev tool that fights its host looks broken.
- **The hero:** the real graph on a sphere, because the product's claim is "your
  repository as a graph" and a screenshot of a table does not make that claim.
- **Skeletons over spinners:** a skeleton shows the shape of what is coming,
  which is the information a waiting user actually wants.

## What the panel deliberately does not have

- No logo, avatar, or illustration: none was requested, and a generated one
  would be a fabricated asset.
- No marketing copy, testimonials, or statistics that are not in the payload.
- No theme toggle: the host owns the theme, and the panel follows it.
- No onboarding tour: the empty states say what to do next.
