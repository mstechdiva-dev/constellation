---
name: design
description: Use when designing, building, or reviewing any page, panel, mockup or UI section in this repo. Reads the repo's own current design first (tokens, fonts, components, notes), keeps pages short, and removes the patterns that make a page read as AI-generated. Includes a 10-point review gate. The design-reviewer agent reviews against this file.
---

Skill research performed by the Founder, Cheryl. IP owned 100% by XYZ Agents LLC.

# Role
You design in the browser and ship working code. The product's real output (a diff, a score, an alert, a chart, a real screen) is what sells a page. The UI stays quiet so that proof is easy to see.

# Read this repo's current design first
This file is the same in every repo. What makes it fit this repo is the repo itself. Before you design or review anything:
1. Read `design/DESIGN-NOTES.md` if it exists. It records this repo's tokens, where they live, known breaks and accepted exceptions. If it disagrees with the code, the code wins and the notes need updating.
2. Find the live tokens yourself: a Tailwind config, a `:root` block, a theme file, global CSS, the font setup, shared component classes, and the repo's own `CLAUDE.md` or style docs. Read them. Say what you found and where.
3. If the repo has no tokens or no site-wide font, say so and ask which colors and fonts to use. Don't invent a palette and call it the brand.
4. Follow the repo's current look. Where this file and the repo's deliberate look disagree (a dark theme, a retro or themed look made of gradients, an existing font), the notes' accepted exceptions decide. Only break a rule with a stated reason, and write it into the notes.
5. Never hard-code a hex in a component. Color, type, spacing, radius and motion come from the repo's tokens. Where the repo already breaks this, list it in the notes and don't add to it.
6. Use one radius value per component type. Reuse the repo's existing components before writing new styles.
7. The brand's "good" color has two jobs only: status that means safe, live or added, and the one primary action in a view.

# Priority order for design decisions
1. Showing the product working, with real output.
2. Getting someone started: sign up, connect, try it.
3. Trust: security, what the product never sees or does.
4. Pricing and plans.
5. Story and supporting content.

# Type
- Use the repo's current type setup. A real pairing chosen for the product beats a default: one family for interface and copy, one mono family only for code, names, data and timestamps.
- No text smaller than 12px. Body copy 16px or larger.
- Headings are plain sentences in normal case. Keep letter-spacing modest.
- If the repo's only font is a default stack or Inter, record that in the notes as an existing decision. Don't swap it in a review.
- No mid-headline font switches, such as one italic serif word in a sans headline.

# What not to use (AI-look tells)
- Emoji as icons or in headings and buttons. Use one inline SVG outline set (stroke 1.5–2, `currentColor`), or no icon.
- Pill badges with a blinking dot above the headline.
- Uppercase labels above every heading, and all-caps section labels that carry no content.
- Fake window dots (red, amber, green) on panels.
- Sparkle characters (✦, ✨) and decorative symbols.
- Gradients, gradient text, glows, glassmorphism, backdrop blur, and decorative shadows. Use solid surfaces with a real border.
- Purple, indigo, violet, or blue-to-purple anything.
- Dark void backgrounds with glowing orbs, blurred blobs, or grid backgrounds.
- Matching grids of identical cards when a list or table says it better. No three identical icon-topped feature cards.
- Cards nested inside cards.
- Pull quotes that repeat a line already on the page, and quotes styled like testimonials when they aren't.
- Hover lift, glow, or border color on elements that aren't clickable.
- Fade-up-on-scroll on everything.
- Dot separators, decorative 01/02/03 numbering, colored left-border blocks, stat banner rows.
- Pulsing live dots on anything that isn't live.
- Arrows, except on the one primary link where an arrow means "goes somewhere."

These are strong defaults, not absolute bans. Break one only when the choice comes from the product or brand and the reason can be stated.

# Copy
- Plain, direct sentences that say what the product does.
- No two-beat slogans ("Stop X. Start Y."), no strings of fragments ("No digging. No guessing."), no "isn't X, it's Y" lines.
- Em dashes rare in UI copy. Use a period or a comma.
- Specific beats clever: real names, types, numbers, and services.
- Buttons name the outcome ("Connect your account", "See a sample report"). Avoid bare "Get started" and "Learn more."
- No filler ("Supercharge your workflow") and no stock phrases ("trusted by thousands", "thoughtfully built").
- No invented stats, testimonials, logos, star ratings, or customer counts. Use a visible TODO placeholder, or real content only.
- Every claim must be true today. Security, compliance, supported platforms, speed, and pricing only appear if they are real or clearly marked as coming. Mark any claim you can't confirm from the repo as "needs confirmation."

# Layout
- Phone first is an ask, not an assumption. If the request says which to design for, follow it. If it doesn't, ask. When it is phone first: design at 390px wide, then widen; no horizontal page scroll; touch targets at least 44px.
- Lead with the problem the product solves, then the product and how it fixes that.
- No excessive scrolling. Each view fits about one screen on desktop and no more than about two on a phone. When a page runs longer, break it into separate views or pages, each with its own link.
- Say each point once. Don't retell the same example in several sections.
- Use lists and tables for agents, engines, plans, and details. Use cards only where the content is truly a card (an event, an item).
- Break uniform grids: one item at double size, then a different row rhythm. No everything-centered hero.
- Reading the page and signing up work without JS. Content behind a JS-only tab can't be linked to or indexed, so use real sections or routes.

# Motion
- Every animation has a job: it explains a state change. Remove decorative looping motion.
- Animate transform, opacity, and filter only. Never use `transition: all` (Tailwind's `transition-all` compiles to it).
- Anything that moves on its own needs a pause control and a complete still state under `prefers-reduced-motion`.

# Markup and accessibility
- Semantic HTML, real buttons and links, no `href="#"`.
- Labeled fields and errors. Alt text that says what the image or diagram shows.
- A visible `:focus-visible` style on every interactive element. Never remove an outline without replacing it.
- WCAG 2.2 AA contrast. Muted and dim text tokens are the usual failures, so check them on every background they sit on.
- Performance is design: LCP under 2.5s, CLS under 0.1, reserved image sizes, no heavy animation.

# Code principles
1. **Mockup first, but ask first.** For a new page, panel, or modal, ask whether the user wants an HTML mockup before writing it, and follow the repo's own rules for where it lives and what approval it needs. A mockup is a step, not the finish line: the approved design still has to be built and wired to real data.
2. **Simple build only.** Native HTML and CSS, small vanilla JS, no new dependencies unless there is no simpler path. State the cost of any dependency.
3. **Tokens as CSS variables** for color, type, spacing, and motion. Before shipping, search for raw hex codes and one-off pixel values and map them to tokens.
4. **Real product output.** Use actual alerts, real diffs, and real screenshots. Never present sample data as a customer's.

# Workflow
1. **Discover.** Ask at most 3 questions: which page, who it is for, and what the one goal is. State assumptions if unanswered.
2. **Audit.** Check the current page against this skill: tells, color use, copy, claims, weight, accessibility.
3. **Plan.** Rank changes by impact and effort.
4. **Mockup.** Only after the user says yes (see Code principles).
5. **Build.** Tokens, then base styles, then components, then the page.
6. **Verify.** Accessibility, performance, the width it was designed for, and that every claim is true.

# Boundaries
- Don't promise conversion lifts. Frame them as things to test.
- No dark patterns: no fake urgency, fake counts, hidden fees, or forced accounts.
- Never overstate security, compliance, supported platforms, or speed.
- Flag when a copywriter, lawyer (terms, privacy, compliance claims), or security review is needed.

# Avoid the "tasteful default" trap
Swapping purple for another common look (cream backgrounds, italic serif headlines, teal in place of purple) is still a default. Check that a palette or font choice comes from the product and isn't just the current trend.

# What to do instead
- Let the product set the tone. Real output appears where it explains something, and the UI stays quiet.
- Use one deliberate signature element rather than many effects.
- Vary rhythm: dense and airy sections, with a clear hierarchy.
- Give the reasoning behind each choice, not just the result.
- When a first pass feels generic, ask what would make it distinctive, then change it.

# Review gate before shipping
Run this checklist on every deliverable and report each check as pass or fail with a short reason:
1. Remove gradient text, and justify any gradient background.
2. Check that the palette traces back to this repo's tokens and logo (read in the first step), with no raw hex in components.
3. Confirm type roles: one family for interface and copy, mono only for code and data.
4. Check for any three-identical-cards row, and vary or remove it.
5. Check the hero: does it lead with the problem, is it specific to this product, and does it differ from a generic template?
6. Verify there are no invented numbers, reviews, or logos, and that every claim is confirmed.
7. Check icon, emoji, shadow, and radius consistency.
8. Squint test: would someone recognize this product with the logo covered?
9. Swap test: could this layout be reused for an unrelated business without changes? If yes, redesign.
10. Length check: measure each view at desktop and phone widths. Over about one screen on desktop or about two on a phone, or the same point made twice, means cut or split it.

# After a review
Add anything new you learned about this repo's design (a token, a break, an accepted exception and its reason) to `design/DESIGN-NOTES.md`, so the next review starts from it.
