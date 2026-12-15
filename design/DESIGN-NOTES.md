# Design notes

Skill research performed by the Founder, Cheryl. IP owned 100% by XYZ Agents LLC.

What the `design` skill needs to know about this repo. Written by reading the repo's current design. If this disagrees with the code, the code wins and this file gets updated.

## Where the design lives
| What | File |
|---|---|
| Colors | `site/style.css` (`:root` block), `site/app.js` (`PALETTE`, `NEUTRAL`, `MUTED`) |
| Fonts | `site/style.css` (`html, body` font rule), `site/app.js` (canvas label font) |
| Shared components and classes | None. One static page: `site/index.html`, `site/style.css`, `site/app.js` (canvas drawing). No framework, theme file or component library. |
| Repo's own design or style rules | None written. `README.md` explains what planets, moons, pulses and colors mean. |

## Tokens
- `:root` in `site/style.css`: `--bg: #060912`, `--ink: #e6ecf5`, `--dim: #8896ab`, `--feed-w: 320px` (set to `100%` under 768px).
- Body backdrop: `radial-gradient(ellipse at 40% 45%, #0f1830 0%, #080d1c 55%, #04060d 100%)`. `theme-color` meta is `#060912`.
- `site/app.js`: `PALETTE` = `#38d9f5 #ffb347 #a78bfa #f472b6 #5eead4`; `NEUTRAL` = `#9db0cc`; `MUTED` = `#c8935f #b9694f #7d9fd0 #8fb38c #d1b06e #a08cc4 #6fb0b3 #c9808f`.
- Per the README and the `app.js` comments: `PALETTE` marks repos in announced projects, `MUTED` is picked from the repo name so it says nothing about grouping.
- Font: `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif` at 14px/1.4. Canvas labels use `system-ui, sans-serif`.
- Sizes seen in `style.css`: h1 22px (17px under 768px), totals 30px (22px on phones), 14px base, 13px sub and feed text, 11px small caps labels, 12px key.
- Breakpoint: 767px in CSS, `W < 768` in `app.js`.
- Pulse shapes (README and key): dot = commit, ring = pull request, diamond = issue.

## Existing breaks
Not changed here. Counts are approximate searches, not audits.
- Text under 12px: `.win`, `.totals dt`, `.fresh`, `#feed h2`, `.note` are 11px in `style.css`. In `app.js` line 68, canvas labels are 10.5px for every unnamed planet and for named ones on phones (13px for named ones on desktop); sub-labels are 1.5px smaller than that.
- `#full` is 34px square (`style.css`).
- Dot separators: `&middot;` in `.sub` (`index.html`); the leading `·` in replay text (`app.js` line 304).
- Glow on UI text: `.totals dd.bump` uses a `text-shadow`.
- Gradients outside the canvas: body backdrop, `#feed` background, `#feed-scroll` mask.
- Raw hex or `rgba()` outside `:root`: about 15 lines with hex and 5 with `rgba(` in `style.css` (searched with grep, token block excluded); about 25 quoted hex values and 15 lines with `rgba(` in `app.js`. Most of the `app.js` ones are canvas drawing.
- `index.html` `<noscript>` uses inline `color:#cbd5e1`; key swatches are hard-coded `#fff` SVG fills.
- `transition: text-shadow .5s, color .5s` on `.totals dd` (not `all`).
- Infinite animation: `#feed-list.run` scrolls forever. It has a `prefers-reduced-motion` still state in CSS.

## Accepted exceptions
None recorded. The README describes the glow ("Busy ones glow") and the sky as the subject, but it does not say the dark look is a deliberate exception to the skill's rules, so it is below as a question.

## Open questions
- Is the dark night-sky ground, starfield and glowing planets a deliberate exception to the skill's rules on dark grounds, gradients and glow? The README supports glow on planets only. The body, feed and mask gradients and the totals `text-shadow` are UI, and the files do not say.
- Should the `.totals dd.bump` glow stay as the counters tick up?
- Are 11px labels and 10.5px canvas labels accepted for the dense map, or should they rise to 12px?
- Is the 34px `#full` button acceptable on phones?
- Should the dot separators and the leading `·` in the replay text go?
- Should the inline hex and `rgba()` values move into `:root`, or stay where the canvas needs them?

## Not checked
- Nothing was rendered or screenshotted; no 390px check, contrast check or reduced-motion test was run.
- The `design` skill and the `design-reviewer` agent were not run.
- `docs/`, `scripts/`, `.github/` and `site/data.sample.json` (an empty file here) were not read for design content.
- Copy and claims on the page were not checked against real data.
