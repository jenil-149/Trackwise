# Trackwise Design System & UI/UX Architecture

Canonical visual language, color palette, typography, elevation, shape system, layout patterns, and component blueprints for Trackwise (`frontend/` and `extension/`). All UI work should implement against these tokens and [frontend/AGENTS.md](../frontend/AGENTS.md), with machine-readable values defined in [tokens.css](../frontend/src/app/tokens.css) and mirrored in [styles.css](../extension/src/sidepanel/styles.css).

---

## 1. Visual Direction & Principles

Trackwise uses a **Sky & Canvas** product-shell language built for calm focus and clarity:

1. **Single primary left sidebar:** A collapsible `264px` pure-white left rail (`--sidebar`, collapsing to a `72px` icon rail) sits beside a fluid warm off-white main canvas (`--canvas`) with no additional desktop top navbar, footer notices, or redundant chrome.
2. **Tonal separation, not hairlines:** Surfaces separate by subtle tone (`#ffffff` over `#faf9f9`) and soft elevation shadows instead of box borders or dividers.
3. **One pale primary fill with black ink:** Sky blue (`#9dd2ff`) is reserved strictly for primary action pills (`Sign in`, `Start workout`, `Complete`, `Save & assess`, `Ask Mentor`), always paired with black (`#000000`) labels. Deep blue (`#0b57d0`) is kept for text links, dotted inline links, and active iconography.
4. **Full-pill controls and generous card radii:** Every interactive button, chip, nav row, badge, tab, and search input is a full pill (`9999px`). Content cards, showcase panels, and containers use `20px` to `40px` radii.
5. **Atmospheric glow backdrop:** Centered hero and prompt canvases sit over a soft radial sky-blue halo (`.bg-sky-glow`) that peaks at `--glow` (`#c2e2fd`) and fades smoothly into `--canvas` (`#faf9f9`). The halo never sits behind the left rail.
6. **Responsive bottom navigation on mobile:** Below `1024px`, the desktop rail collapses into a fixed bottom navigation bar with crisp icons, concise labels, safe-area inset padding, and a slide-up **More** sheet for secondary routes.
7. **Dual-mode parity:** Native `color-scheme: light dark` using `light-dark()` tokens with automatic OS detection plus explicit `System / Light / Dark` override in Settings.

---

## 2. Color Palette & WCAG 2.1 AA Contrast Matrix

All foreground/background pairings meet WCAG 2.1 AA (`>= 4.5:1` for normal text, `>= 3.0:1` for large text and UI controls).

### Brand & Accent

| Token | Light | Dark | Role |
|---|---|---|---|
| `--primary` (`--accent`) | `#9dd2ff` | `#9dd2ff` | Fill of primary action pills |
| `--on-primary` (`--accent-fg`) | `#000000` | `#000000` | Black labels on every sky-blue pill |
| `--primary-hover` | `#83c4fb` | `#b4ddff` | Hover state for primary pills |
| `--link` (`--info`) | `#0b57d0` | `#a8c7fa` | Text links, top-bar links, active icons |
| `--glow` | `#c2e2fd` | `rgba(157, 210, 255, 0.16)` | Peak of blurred radial halo behind hero/prompt |
| `--glow-mid` | `#f6f9fc` | `rgba(157, 210, 255, 0.05)` | Mid-fade stop into canvas |

### Surfaces

| Token | Light | Dark | Role |
|---|---|---|---|
| `--canvas` (`--bg`) | `#faf9f9` | `#131314` | Main area to the right of the rail |
| `--sidebar` | `#ffffff` | `#1a1b1e` | Left navigation rail |
| `--surface` | `#ffffff` | `#1e1f22` | Floating cards, prompt pills, panels |
| `--surface-elevated` | `#ffffff` | `#26282c` | Dialogs, composer pills, popovers |
| `--surface-chip` (`--surface-muted`) | `#f2f0f0` | `#2c2e33` | Secondary pills, active rail item, inputs |
| `--surface-hover` | `#eae7e7` | `#35373d` | Hover tint for chip controls |

### Text & Ink

| Token | Light | Dark | Role |
|---|---|---|---|
| `--ink` (`--text`) | `#1f1f1f` | `#e8eaed` | Display greeting, headings, body copy |
| `--ink-black` | `#000000` | `#f8f9fa` | Rail labels, chip pill labels |
| `--ink-muted` (`--text-secondary`) | `#444746` | `#c4c7c5` | Subtitles, pickers, footer links |
| `--ink-icon` | `#727676` | `#9aa0a6` | Leading control icons |
| `--ink-quiet` (`--text-muted`) | `#5f6368` | `#9aa0a6` | Secondary metadata & timestamps |

### Semantic Status (Reserved strictly for verdicts, mastery, and errors)

| Token | Light | Dark | Role |
|---|---|---|---|
| `--ok` | `#0f764a` | `#6dd58c` | `Accepted`, `Solved`, `Proficient`, `Resolved` |
| `--warn` | `#9a5a00` | `#fdd663` | `Attempted`, `Developing`, `TLE` |
| `--danger` | `#b3261e` | `#f28b82` | `Weak`, `Wrong Answer`, `Open` mistakes, errors |

> **Status Color Discipline:** Never rely on color alone. Pair every status badge with an explicit text label and a `@phosphor-icons/react` glyph.

---

## 3. Typography & Hierarchy

- **Primary UI Font:** `Google Sans Flex` (variable font supporting intermediate weights `320`, `350`, `370`, `400`, `500`, `540`), falling back cleanly to `Geist` (`next/font/google`) and system sans-serif.
- **Code & Metrics Font:** `Geist Mono` (`--font-geist-mono`) with `.tabular-nums` on counts, timestamps, and percentages.

| Role | Size | Weight | Line Height | Tracking |
|---|---|---|---|---|
| Display (`.tw-display`) | `36px` | `320` | `44px` | `0` |
| Heading (`.tw-heading`) | `28px` | `350` | `36px` | `0` |
| Body Large | `17px` | `400` | `24px` | `0` |
| Body | `15px` | `400` | `20px` | `0` |
| Card Title (`.tw-card-title`) | `15px` | `540` | `20px` | `0` |
| Button / Control | `14px` | `500` | `20px` | `0` |
| Label / Rail / Footer | `13px` | `400` | `17px` | `0` |
| Active Rail Item | `13px` | `540` | `17px` | `0` |

**Principles:** Size steps stay calm and modest while variable weights carry hierarchy. Avoid uppercase, negative letter-spacing, and italics in headings and display copy.

---

## 4. Shape Scale, Elevation & Spacing

### Spacing Scale (8px base with 4px half steps)
- `4px` (`--space-xxs`): inside icon buttons
- `8px` (`--space-xs`): rail gutters, tight inline gaps
- `12px` (`--space-sm`): pill padding, control gaps
- `16px` (`--space-md`): compact card padding
- `24px` (`--space-lg`): main-area gutter, standard card padding
- `32px` (`--space-xl`) & `40px` (`--space-xxl`): section separation

### Border Radius Scale

| Token | Value | Use |
|---|---|---|
| `--radius-none` | `0px` | Rail edge, page frame |
| `--radius-sm` | `20px` | Nested tiles, inset wells, code snippets |
| `--radius-md` | `28px` | Standard cards, dialogs, table wrappers |
| `--radius-lg` | `32px` | Prompt/composer pills, elevated containers |
| `--radius-xl` | `40px` | Feature panels, showcase cards |
| `--radius-full` | `9999px` | Every button, chip, nav item, tab, badge, input pill |

### Elevation Scale

| Level | Treatment | Use |
|---|---|---|
| Level 0 | Flat, no border | Rail, canvas, chip pills, rail rows |
| Level 1 | `0 0 20px rgba(0, 0, 0, 0.04)` | Cards (`.tw-card`), panels, table containers |
| Level 2 | `0 2px 8px -2px rgba(0, 0, 0, 0.16)` | Prompt/search pills (`.tw-prompt-pill`), floating drawers & dialogs |

---

## 5. Responsive Layout & Navigation

| Breakpoint | Behavior |
|---|---|
| Wide (`>= 1280px`) | Collapsible 288px white left rail + fluid canvas with centered content |
| Desktop (`1024px–1279px`) | Rail open or collapsed; compact top links |
| Tablet (`768px–1023px`) | Rail hidden; top logo bar + fixed bottom navigation bar with icons |
| Phone (`<= 767px`) | Full-width prompt pills, stacked cards, fixed bottom navigation bar + **More** slide-up sheet |

- **Desktop Rail Collapse:** State persists in `localStorage` (`trackwise:rail-collapsed`). When collapsed, an expand button appears cleanly beside the Trackwise mark in the top bar.
- **Mobile Bottom Navigation:** Displays primary routes (`Home`, `Workout`, `Problems`, `Mentor`, `More`) with `env(safe-area-inset-bottom)` padding and active sky-tint pill indicators.
- **Main Area Padding:** Every route reserves `pb-24 lg:pb-6` (or `pb-[76px]` on full-height `/mentor`) so content never hides behind the bottom navigation bar.

---

## 6. Core Reusable Primitives

- **`.tw-pill-primary`:** Sky-blue `#9dd2ff` fill, `#000000` label, `rounded-full`, smooth hover tint & press scale (`0.98`).
- **`.tw-pill-chip`:** Warm grey `#f2f0f0` fill, `#000000` label, `rounded-full`, flat with tonal hover shift.
- **`.tw-card`:** Pure white surface, `rounded-[28px]`, Level 1 soft shadow, subtle hover lift where interactive.
- **`.tw-prompt-pill`:** Elevated white input/composer pill, `rounded-[32px]`, Level 2 soft shadow, smooth blue focus halo.
- **`.bg-sky-glow` / `.bg-sky-glow-top`:** Confined radial atmospheric glow backdrop behind centered hero and prompt views.
- **`.tw-link-dotted`:** Deep blue `#0b57d0` inline links with dotted underline transitioning to solid on hover.

---

## 7. Do's and Don'ts

### Do
- Keep the white left rail and warm off-white `--canvas` consistent across workspace and landing views.
- Always pair `--primary` (`#9dd2ff`) with black `--on-primary` (`#000000`) labels.
- Use `--surface-chip` (`#f2f0f0`) for secondary buttons and active rail rows instead of outlined boxes.
- Keep headings light (`320` display, `350` section) with fixed tight line heights and zero uppercase tracking.
- Ensure every interactive surface exposes clear hover, press (`scale(0.98)`), and `:focus-visible` states.
- Respect `prefers-reduced-motion` and `@media (forced-colors: active)`.

### Don't
- Never place white text on `#9dd2ff`.
- Never add hard 1px borders between the left rail, canvas, and floating cards.
- Never use square or slightly rounded buttons below `20px` (controls stay `rounded-full`).
- Never extend the sky-blue glow behind the white left rail.
- Never rely on color alone for judge verdicts, concept mastery, or mistake statuses.

---

## 8. Chrome Extension Side Panel (`extension/`)

The side panel mirrors the exact Sky & Canvas system in pure CSS (`extension/src/sidepanel/styles.css`) with zero external runtime font/network dependencies:
- Radial sky-blue header glow blending into the `#faf9f9` canvas (`#131314` dark).
- Rounded floating cards (`24px`) with Level 1 soft shadows and zero outer borders.
- Pill segmented tabs (`Get Hint`, `Analyse Code`, `Explain`), pill buttons (`.sp-btn-primary` sky blue with black ink, `.sp-btn-secondary` chip grey), and pill status badges.

---

## 9. Live Specimen

Inspect all tokens, variable typography steps, status pills, tonal cards, glow surfaces, and interactive states locally at `/design-system` ([frontend/src/app/design-system/page.tsx](../frontend/src/app/design-system/page.tsx)).
