# Trackwise Design System & UI/UX Architecture

Canonical visual language, color palette, typography, layout patterns, and component blueprints for Trackwise (`frontend/` and `extension/`). All frontend PRs should implement against these tokens and [frontend/AGENTS.md](../../frontend/AGENTS.md), with machine-readable values mirrored in [tokens.json](./tokens.json).

---

## 1. Visual Direction & Architectural Principles

Trackwise is an adaptive coding intelligence workspace. Its visual language is built for **high signal-to-noise clarity**:

1. **Tonal Surface Layering (No Heavy Shadows):** Depth comes from subtle tonal steps between canvas (`--bg`), primary surface (`--surface`), and recessed/code surfaces (`--surface-muted`), framed by crisp `1px` hairline borders (`--border`).
2. **Hairline Structural Rhythm:** Use `border-t`, `divide-y`, and `1px` architectural grid lines to organize metrics, submission tables, and bento feature grids instead of wrapping every individual stat in shadowed cards.
3. **One Desaturated Precision Accent:** Pair cool obsidian/alabaster neutrals with a single technical cerulean/glacier-cyan accent (`#0369a1` in light mode, `#38bdf8` in dark mode). Never introduce AI-purple gradients, fluorescent glow blurs, or multi-accent clutter.
4. **Evidence-First Semantics:** Every score, status, and AI suggestion separates observed facts from hypotheses and pairs colour with an explicit text label and `@phosphor-icons/react` glyph.
5. **Dual-Mode Parity:** Support `color-scheme: light dark` natively on `:root` using `light-dark()` tokens with automatic OS matching and an explicit `System / Light / Dark` override in Settings. Never invert themes mid-page.

---

## 2. Color Palette & WCAG 2.1 AA Contrast Matrix

All primary foreground/background pairs exceed WCAG 2.1 AA (`>= 4.5:1` for normal text, `>= 3.0:1` for large text and UI borders).

### Light Mode (`Alabaster Slate` + `Precision Cerulean`)

| Token | Hex / Value | Role | Verified Contrast |
|---|---|---|---|
| `--bg` | `#f8fafc` | Page canvas | — |
| `--surface` | `#ffffff` | Panels, tables, forms | — |
| `--surface-muted` | `#f1f5f9` | Code blocks, table headers, recessed wells | — |
| `--border` | `#e2e8f0` | `1px` hairline dividers | — |
| `--border-strong` | `#cbd5e1` | Interactive control borders & focus frames | — |
| `--text` | `#0c0f14` | Primary headings & body copy | `18.35:1` on `--bg`, `19.19:1` on `--surface` |
| `--text-muted` | `#475569` | Secondary labels, timestamps, helper copy | `7.24:1` on `--bg`, `7.58:1` on `--surface` |
| `--accent` | `#0369a1` | Primary CTAs, active nav, links, focus ring | `5.93:1` text on `--surface` |
| `--accent-fg` | `#ffffff` | Text/icons inside `--accent` buttons | `5.93:1` on `--accent` |
| `--accent-soft` | `rgba(3, 105, 161, 0.08)` | Subtle active row / focal cell wash | — |
| `--ok` | `#047857` | `Mastered`, `Accepted`, `Strong` | `5.48:1` on `--surface` |
| `--warn` | `#92400e` | `Attempted`, `Developing`, `TLE`, `Uncertain` | `7.09:1` on `--surface` |
| `--danger` | `#b91c1c` | `Weak`, `Wrong Answer`, validation errors | `6.47:1` on `--surface` |

### Dark Mode (`Obsidian Slate` + `Glacier Cyan`)

| Token | Hex / Value | Role | Verified Contrast |
|---|---|---|---|
| `--bg` | `#090b10` | Deep obsidian-slate canvas (never harsh `#000000`) | — |
| `--surface` | `#10141d` | Elevated panels, tables, forms | — |
| `--surface-muted` | `#171d29` | Code/AST panels, recessed wells, table headers | — |
| `--border` | `#1f2636` | `1px` hairline dividers | — |
| `--border-strong` | `#2d374c` | Interactive control borders & hover frames | — |
| `--text` | `#f1f5f9` | Primary headings & body copy | `17.97:1` on `--bg`, `16.82:1` on `--surface` |
| `--text-muted` | `#94a3b8` | Secondary labels, metadata, helper copy | `7.68:1` on `--bg`, `7.19:1` on `--surface` |
| `--accent` | `#38bdf8` | Primary CTAs, active focus, interactive highlights | `8.60:1` text on `--surface` |
| `--accent-fg` | `#04131c` | Text/icons inside `--accent` buttons | `8.79:1` on `--accent` |
| `--accent-soft` | `rgba(56, 189, 248, 0.10)` | Subtle active row / focal cell wash | — |
| `--ok` | `#6ee7b7` | `Mastered`, `Accepted`, `Strong` | `12.09:1` on `--surface` |
| `--warn` | `#fcd34d` | `Attempted`, `Developing`, `TLE`, `Uncertain` | `12.78:1` on `--surface` |
| `--danger` | `#fca5a5` | `Weak`, `Wrong Answer`, validation errors | `9.71:1` on `--surface` |

> **Status Color Discipline:** Never convey status with red, amber, or green alone. Every status pill or row must include an explicit label and a `@phosphor-icons/react` icon (`Circle`, `CircleHalf`, `CheckCircle`, `SealCheck`, `WarningCircle`, `Clock`, `XCircle`).

---

## 3. Typography & Spatial Scale

### Font Pairing (`next/font/google`)
- **UI & Headings:** `Geist` (`--font-geist-sans`)
- **Code, AST Line Anchors, Complexity & Metrics:** `Geist Mono` (`--font-geist-mono`) with `.tabular-nums` (`font-variant-numeric: tabular-nums`) so numeric tables, confidence ratings, and counts align vertically without layout jitter.

### Type Hierarchy (One `h1` Per Page, Never Skip Levels)

| Role | Size | Line Height | Tracking | Weight | Usage |
|---|---|---|---|---|---|
| Display | `3rem` (`48px`) | `1.06` | `-0.03em` | `600` | Landing hero headline (max 2 lines) |
| `h1` | `1.5rem–2rem` | `1.12` | `-0.025em` | `600` | Page title (`Problem catalogue`, `Workout`) |
| `h2` | `1.25rem` (`20px`) | `1.30` | `-0.015em` | `600` | Section titles |
| `h3` | `1rem` (`16px`) | `1.40` | `-0.01em` | `600` | Subsection / panel headers |
| Body | `0.9375rem` (`15px`) | `1.60` | `0` | `400` | Prose & descriptions (`max-w-[65ch]`) |
| Small | `0.8125rem` (`13px`) | `1.50` | `0` | `400` | Table cells, helper descriptions |
| Micro / Mono | `0.75rem` (`12px`) | `1.40` | `0.01em` | `500` | Badges, line numbers, timestamps, `tabular-nums` |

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

**Live Specimen:** Preview all tokens, contrast ratios, typography, hairline bento cells, badges, and interactive states locally at `/design-system` ([frontend/src/app/design-system/page.tsx](../../frontend/src/app/design-system/page.tsx)).
