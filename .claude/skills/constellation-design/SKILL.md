---
name: constellation-design
description: Use when designing, building, or reviewing the Constellation page (`site/index.html`, `site/style.css`, `site/app.js`) or anything made to match it. Ties the look to the repo's own tokens and removes the patterns that read as AI-generated. The `design-reviewer` agent reviews against this file.
---

Skill research performed by the Founder, Cheryl. IP owned 100% by XYZ Agents LLC.

# Start from this repo's own tokens
There is no Tailwind, theme file or component library. The look lives in three places. Read them before designing; if they have changed, the files win over this page.
- `site/style.css` `:root`: `--bg: #060912`, `--ink: #e6ecf5`, `--dim: #8896ab`, `--feed-w: 320px`. The body backdrop is a dark radial gradient (`#0f1830` to `#080d1c` to `#04060d`) behind the full-screen `#sky` canvas.
- `site/app.js`: `PALETTE` (`#38d9f5`, `#ffb347`, `#a78bfa`, `#f472b6`, `#5eead4`) is for repos in announced projects only. `MUTED` (eight desaturated colors) is for every other planet, picked from the repo name so it says nothing about grouping. `NEUTRAL` is `#9db0cc`.
- Font is the system stack `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`. Header is 22px, letter-spaced caps, weight 600.

Rules:
1. Text and surfaces use `--bg`, `--ink`, `--dim`. A new color is added to `:root` (or to `PALETTE` / `MUTED`), not written inline. Several hex values and `rgba(...)` greys are already inline in `style.css` and `app.js`; don't add more.
2. Color on a planet is data (project, or a name-derived muted tone). Don't use planet colors for buttons, headings or decoration.
3. The page is one scene: sky, header top left, key bottom left, feed on the right (bottom strip under 768px). Don't add cards, panels or sections around it.
4. Controls are small and quiet: the full-screen button uses a 1px translucent border, 8px radius and `--dim` icon. New controls match it.
5. Only the three pulse shapes mean activity: dot is a commit, ring is a pull request, diamond is an issue. Don't reuse them as decoration.

# Type
- The system font stack is an existing decision. Don't swap it in a review, and don't add a second family without Cheryl's say.
- Existing sizes are 30px totals, 22px title, 14px base, 13px sub and feed text, 11px small caps labels. Canvas labels are 13px (10.5px on phones).
- Aim for no text under 12px. Short labels in plain sentence case, caps only for the small labels that already use it.

# What not to use (AI-look tells)
This page is a night-sky scene, so its dark ground, starfield and glowing planets are the subject, not decoration. Everything else follows the usual tells.
- Emoji as icons, headings or buttons. Use inline SVG outline (`currentColor`), as the full-screen button does.
- Sparkle characters and decorative symbols.
- Gradient or glow on any UI chrome (buttons, text, cards, borders). Glow belongs to planets and pulses on the canvas only.
- Purple-to-blue gradient washes, backdrop blur, decorative shadows.
- `transition: all`.
- `href="#"`. Use a real link or a button.
- Looping motion with no job. Anything that moves on its own needs a still state under `prefers-reduced-motion` (the replay, drift and feed scroll already have one).
- Dot separators, decorative numbering, colored left-border blocks, stat banner rows beyond the existing three totals.
- Em dashes in UI copy. Use a period or a comma.

# Claims and numbers
- Every number on the page comes from `data.json` (`totals`, per-repo counts). Never type a figure into the HTML or JS. The sample data is for localhost only and must never read as real.
- Copy must stay true to the privacy model: private repos show star names and generic summaries only. Don't promise or imply more detail than `data.json` carries (it has no dates, times, hashes or links).
- Mark anything you can't confirm from the repo as "needs confirmation".

# Phone and accessibility
- Lay out at 390px first. The breakpoint is 767px (`app.js` uses `W < 768`). No horizontal scroll, and the header, key, feed and full-screen button must not overlap planets or each other.
- Tap targets large enough to hit; semantic HTML, real buttons, visible focus (the full-screen button has a `:focus-visible` state), contrast that holds on `--bg`. The canvas carries an `aria-label`; keep the totals and feed as real text.
- Honor `prefers-reduced-motion`: one still frame, feed scrolls by hand.

# Existing breaks to know about (not changed by this skill)
- Text under 12px: `.win`, `.totals dt`, `.fresh`, `.note`, `#feed h2` are 11px in `style.css`; canvas labels are 10.5px.
- `#full` is 34px square, below a comfortable tap target.
- Dot separators: `&middot;` in `.sub` in `index.html`, and the `·` in the replay text in `app.js`.
- Glow on UI text: `.totals dd.bump` uses a `text-shadow` glow.
- Gradients outside the canvas: the body backdrop, the `#feed` fade and the `#feed-scroll` mask.
- Raw hex and `rgba(...)` inline in `style.css` and `app.js` instead of `:root` tokens.
- `index.html` `<noscript>` message uses inline `color:#cbd5e1`.
- The key swatches in `index.html` are hard-coded white (`#fff`) SVG.

# Review gate (ten checks)
1. Colors come from `--bg`, `--ink`, `--dim`, `PALETTE` and `MUTED`; no new inline hex.
2. Planet colors carry data only, never UI styling.
3. No emoji, sparkles, or glow and gradient on UI chrome.
4. No `transition: all`.
5. No `href="#"`, and all controls are real buttons or links.
6. Motion has a job and a reduced-motion still state.
7. No typed-in numbers; every figure comes from `data.json` and every claim holds.
8. Works at 390px with no overlap and no horizontal scroll.
9. Text is 12px or larger where it is UI text, and tap targets are comfortable.
10. Copy is plain: short sentences, no dot separators, no em dashes, no slogans in two beats.
