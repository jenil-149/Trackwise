# Trackwise Design System & UI/UX Architecture

Canonical visual language, color palette, typography, layout patterns, and component blueprints for Trackwise (`frontend/` and `extension/`). All frontend PRs should implement against these tokens and [frontend/AGENTS.md](../frontend/AGENTS.md), with machine-readable values mirrored in [tokens.json](../frontend/src/app/tokens.css).

---

## 1. Visual Direction & Architectural Principles

Trackwise is an adaptive coding intelligence workspace. Its visual language is built for **high signal-to-noise clarity**:

1. **Tonal Surface Layering (No Heavy Shadows):** Depth comes from subtle tonal steps between canvas (`--bg`), primary surface (`--surface`), and recessed/code surfaces (`--surface-muted`), framed by crisp `1px` hairline borders (`--border`).
2. **Hairline Structural Rhythm:** Use `border-t`, `divide-y`, and `1px` architectural grid lines to organize metrics, submission tables, and bento feature grids instead of wrapping every individual stat in shadowed cards.
3. **Balanced Multi-Tone Developer Palette:** Anchor crisp neutral surfaces (`#FFFFFF` / `#F8FAFC` light; `#131926` / `#0B0F17` dark) with **Ink Slate** (`#0F172A`), **Burnt Orange** primary CTAs (`#EA580C` / `#FB923C`), **Emerald** mastery indicators (`#047857` / `#34D399`), and **Cobalt** diagnostic hints (`#1D4ED8` / `#60A5FA`). Avoid noisy full-page color gradients.
4. **Evidence-First Semantics:** Every score, status, and suggestion separates observed facts from potential risks and pairs colour with an explicit text label and `@phosphor-icons/react` glyph.
5. **Dual-Mode Parity:** Support `color-scheme: light dark` natively on `:root` using `light-dark()` tokens with automatic OS matching and an explicit `System / Light / Dark` override in Settings. Never invert themes mid-page.

---

## 2. Color Palette & WCAG 2.1 AA Contrast Matrix

All foreground/background pairs exceed WCAG 2.1 AA (`>= 4.5:1` for normal text, `>= 3.0:1` for large text and UI borders).

### Light Mode (Crisp Slate + Multi-Tone Semantic Accents)

| Token | Hex / Value | Role |
|---|---|---|
| `--bg` | `#f8fafc` | Flat crisp page canvas |
| `--sidebar` | `#f1f5f9` | Left workspace navigation rail |
| `--surface` | `#ffffff` | Panels, tables, forms |
| `--surface-elevated` | `#ffffff` | Raised popovers & dialogs |
| `--surface-muted` | `#f1f5f9` | Code blocks, table headers, recessed wells |
| `--border` | `#e2e8f0` | `1px` hairline dividers |
| `--border-strong` | `#cbd5e1` | Interactive control borders & focus frames |
| `--text` | `#0f172a` | Primary headings & body copy |
| `--text-secondary` | `#334155` | Body copy & table metadata |
| `--text-muted` | `#64748b` | Secondary labels, timestamps, helper copy |
| `--accent` | `#ea580c` | Primary CTAs, active focus |
| `--accent-hover` | `#c2410c` | Primary CTA hover |
| `--accent-fg` | `#ffffff` | Text/icons inside `--accent` buttons |
| `--info` | `#1d4ed8` | Diagnostic notes & interactive links |
| `--ok` | `#047857` | `Mastered`, `Accepted`, `Strong` |
| `--warn` | `#b45309` | `Attempted`, `Developing`, `TLE` |
| `--danger` | `#dc2626` | `Weak`, `Wrong Answer`, validation errors |

### Dark Mode (Obsidian Slate + Balanced Semantic Accents)

| Token | Hex / Value | Role |
|---|---|---|
| `--bg` | `#0b0f17` | Clean obsidian canvas |
| `--sidebar` | `#0f141f` | Left workspace navigation rail |
| `--surface` | `#131926` | Panels, tables, forms |
| `--surface-elevated` | `#1a2233` | Elevated surfaces & dialogs |
| `--surface-muted` | `#1a2233` | Code panels, recessed wells, table headers |
| `--border` | `#232d42` | `1px` hairline dividers |
| `--border-strong` | `#33415c` | Interactive control borders & hover frames |
| `--text` | `#f8fafc` | Primary headings & body copy |
| `--text-secondary` | `#cbd5e1` | Body copy & table metadata |
| `--text-muted` | `#94a3b8` | Secondary labels, timestamps |
| `--accent` | `#fb923c` | Primary CTAs, active highlights |
| `--accent-hover` | `#f97316` | Primary CTA hover |
| `--accent-fg` | `#180b03` | Text/icons inside `--accent` buttons |
| `--info` | `#60a5fa` | Diagnostic notes & interactive links |
| `--ok` | `#34d399` | `Mastered`, `Accepted`, `Strong` |
| `--warn` | `#fbbf24` | `Attempted`, `Developing`, `TLE` |
| `--danger` | `#f87171` | `Weak`, `Wrong Answer`, validation errors |

> **Status Color Discipline:** Never convey status with red, amber, or green alone. Every status pill or row must include an explicit label and a `@phosphor-icons/react` icon (`Circle`, `CircleHalf`, `CheckCircle`, `SealCheck`, `WarningCircle`, `Clock`, `XCircle`).

---

## 3. Typography & Spatial Scale

### Font Pairing (`next/font/google`)
- **UI & Headings:** `Geist` (`--font-geist-sans`)
- **Code, Line Anchors & Metrics:** `Geist Mono` (`--font-geist-mono`) paired with `.tabular-nums`.

### Type Hierarchy, Weights, Measure & Controls
- **Display / Hero `h1`:** `2.5rem–3.125rem`, `line-height: 1.06`, `letter-spacing: -0.03em`, `font-weight: 700`
- **Page `h1`:** `1.5rem–1.75rem`, `line-height: 1.18`, `letter-spacing: -0.025em`, `font-weight: 700`
- **Section `h2`:** `1.25rem–1.5rem`, `line-height: 1.25`, `letter-spacing: -0.02em`, `font-weight: 600`
- **Subsection `h3`:** `1.0625rem`, `line-height: 1.38`, `letter-spacing: -0.01em`, `font-weight: 600`
- **Body copy:** `0.9375rem–1rem`, `line-height: 1.62`, constrained to `--measure-prose: 60ch`
- **Buttons:** `font-weight: 600` (primary) / `500` (secondary), `line-height: 1`, `letter-spacing: -0.005em`, `white-space: nowrap`
- **Numbers:** Apply `.tabular-nums` (`font-variant-numeric: tabular-nums`) on all metrics, percentages, counts, and timestamps.

### Spacing, Radii & Breakpoints
- **Spacing scale:** Strict `0.25rem` (`4px`) increments (`4px`, `8px`, `12px`, `16px`, `24px`, `32px`, `48px`, `64px`).
- **Corner-radius lock:**
  - `6px` (`0.375rem`) for status badges and inline code tags
  - `8px` (`0.5rem`) for buttons, form inputs, and select controls (`min-h-[44px]` touch target)
  - `12px` (`0.75rem`) for primary panels, data table wrappers, and drawers
  - `0px` for full-bleed hairline grid dividers
- **Responsive breakpoints:** Explicitly verify every screen at `320px`, `768px`, `1024px`, and `1440px`. Never use `h-screen`; always use `min-h-[100dvh]`.

---

## 4. Layout Archetypes & Component Patterns

### A. Marketing & Auth Entry
- **Asymmetric 7 / 5 split** on desktop (`lg:grid-cols-12`), collapsing to a single vertical stack `< 768px`.
- **Single-line top bar** (`h-16`, max 1 primary CTA).
- **Subtle architectural grid backdrop (`.bg-hairline-grid`)** masked softly toward viewport edges (`radial-gradient`) so structural lines frame content without competing for contrast.
- **Interactive component previews** rather than static mocked rectangles (e.g., live 1–5 confidence rubric preview, live status badge specimen).
- **Zero em-dashes** in UI copy; maximum 1 eyebrow per 3 sections.

### B. Hairline Bento Sections
- Use CSS Grid (`grid-cols-1 md:grid-cols-12`) with shared `1px` `var(--border)` dividers and exact cell counts matching the content (never leave blank filler cells).
- Mix visual types across cells: one metric/trend strip, one monospace AST-rule specimen, and one workflow preview.

### C. Data-Dense Product Views (Sprints 1–6 Blueprints)

| Screen / Sprint | Primary Job | Layout & Interaction Contract |
|---|---|---|
| **Problem Catalogue (Sprint 1)** | Search & filter problems, inspect status separately from mastery | `<search>` filter bar -> responsive `<table>` inside `tabIndex={0} role="region"` with `ProblemStatusBadge` (`New`, `Attempted`, `Solved`, `Mastered`). |
| **Submission Analysis (Sprint 2)** | Trigger C++ AST analysis transiently & review findings | Split layout: left shows observed AST structural evidence + line anchors (`Geist Mono`); right separates **Inferred Risks / Uncertainties** with `Useful` / `Incorrect` / `N/A` feedback buttons. Explicitly states raw source code is discarded. |
| **Workout & Mastery (Sprint 3)** | Act on evidence-backed practice queue | Banded list (`Overdue`, `Due Today`, `Suggested`, `Upcoming`) using `border-t` and `divide-y` rows. Every row displays its rationale chip (`why recommended`) and `Start` / `Complete` / `Skip` / `Defer` actions. Separate `Concept Mastery` matrix (`Unknown` through `Strong`). |
| **AI Mentor Drawer (Sprint 5)** | Progressive guidance without solution leaks | Slide-over drawer / side panel showing backend-enforced `Level 1–5` hint stepper, cited `knowledge_chunks` sources, and explicit uncertainty callouts. |
| **Interview Readiness (Sprint 6)** | Inspect 8-dimension rubric | Divided 8-row rubric grid (`Approach`, `Correctness`, `Complexity`, `Edge Cases`, `Readability`, `Decomposition`, `Independence`, `Communication`) with supporting evidence links and no unexplained single hiring score. |

---

## 5. Required States, Motion & Accessibility Checklist

Every new component or route must implement all five states before PR review:
1. **Loading:** Shape-matched skeleton blocks (`role="status" aria-busy="true"`), never generic centered spinners for content lists.
2. **Empty:** Clear explanation + one concrete next action (e.g., `Import JSON batch` or `Log first attempt`).
3. **Error:** Inline `role="alert"` message inside the form or section (never `window.alert`).
4. **Partial / Uncertain:** Explicit flag when external submission fields or concept evidence are incomplete (`Unknown / Insufficient Evidence`, `ingestion_status: partial`).
5. **Permission / Auth:** Redirect unauthenticated routes cleanly to `/login` without leaking private payloads.

**Motion rules:** Animate only `transform` and `opacity` inside `'use client'` leaf components using `motion/react` wrapped with `useReducedMotion()`. Never attach `window.addEventListener("scroll", ...)`.

**Live Specimen:** Preview all tokens, contrast ratios, typography, hairline bento cells, badges, and interactive states locally at `/design-system` ([frontend/src/app/design-system/page.tsx](../frontend/src/app/design-system/page.tsx)).

---

## 6. Open-Source Reference Research & Adopted Patterns

| Repository | Patterns Adopted | Applied Pages / Components | Excluded / Not Copied |
|---|---|---|---|
| `ln-dev7/circle` | Grouped left sidebar rail (`Workspace` vs `Review`), compact single-line `PageHeader`, dense hairline lists and tables | `AppShell`, `PageHeader`, `/problems`, `/workout`, `/mistakes` | Multi-team workspace switchers and Kanban drag state |
| `zerostaticthemes/square-ui` | Compact activity intensity heatmap & real-data trend strips without metric card bloat | `/analytics`, `/dashboard` | Decorative placeholder stats or mock charts |
| `cosscom/ui` | CSS-variable-driven tokenized primitives, consistent control heights (`36px`/`44px`), accessible focus rings | `ui/primitives.tsx`, `SettingsForm`, native `<dialog>` | Additional runtime primitive packages (`@base-ui`) |
| `vercel/chatbot` | Progressive streaming/error states, contextual evidence citations, clear message boundaries | Reserved for Sprint 5 AI Mentor drawer (`DESIGN_SYSTEM.md`) | Unimplemented chatbot screens or generic chat bubbles |
