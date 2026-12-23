# Frontend Agent Instructions (`frontend/`)

Domain-specific rules for the Trackwise Next.js + TypeScript web application. Inherit all universal rules from root [AGENTS.md](../AGENTS.md) and visual/token rules from [DESIGN_SYSTEM.md](../docs/DESIGN_SYSTEM.md) ([tokens.css](./src/app/tokens.css)).

## 1. Locked Frontend Stack

- **Framework:** Next.js (App Router, Server Components by default) + TypeScript (strict mode).
- **Package manager:** `npm` with committed `package-lock.json`.
- **Styling:** Tailwind CSS v4 (`@tailwindcss/postcss`).
- **Component foundation:** Customized `shadcn/ui` (Radix primitives) — customize radii, tokens, and states to Trackwise's design system; never ship unstyled/default templates.
- **Motion:** `motion/react` (isolated inside `'use client'` leaf components; always honor `useReducedMotion()`).
- **Icons:** Phosphor Icons (`@phosphor-icons/react`) exclusively, with standardized `strokeWidth` / weight. Do not mix icon families, do not install `lucide-react`, and do not hand-roll SVG icons.
- **Typography:** `Geist` (sans) + `Geist Mono` (code, line anchors, metrics with `tabular-nums`) loaded via `next/font`. Enforce tight heading hierarchy, `max-w-[60ch]` prose width, and crisp button typography; never use serif fonts for application UI.

## 2. Required Skills

- **`modern-web-guidance`:** Execute `npx -y modern-web-guidance@latest search "<query>"` before building modals/dialogs (`<dialog>`), popovers, forms, validation, tables, dark mode, or view transitions. Disclose applied guides per the skill instructions.
- **`design-taste-frontend`:** Mandatory for landing, marketing, onboarding, and auth pages. Follow its Brief Inference, 3-dial calibration, Pre-Flight Check, and bans (zero em-dashes `—`, no AI-purple gradients, no 3-column generic feature cards, no `h-screen` — use `min-h-[100dvh]`, no div-based fake product screenshots, no excessive eyebrows).
- **`redesign-existing-projects`:** Use when auditing or refining existing UI screens (typography hierarchy, surface depth, dual-mode light/dark parity, loading skeletons, empty/error states, WCAG AA contrast).
- **Mobbin UI decisions & `/redesign-screen` (`mobbin` plugin):**
  - Read `best-practices` **first** before any other Mobbin skill or `mobbin_mobbin` MCP tool (`search_screens`, `search_flows`, `search_sections`, `list_collections`, `get_collection_contents`).
  - Read `search` before calling Mobbin search tools to research real-product patterns for a specific screen, flow, or marketing section.
  - Use `redesign-screen` (or `/redesign-screen`) when improving, restyling, or exploring structural directions for a specific screen, section, or component using Mobbin screens or saved collections (paired with `plain-writing` for reports).
- **`ponytail` & `supabase`:** Keep state local when possible; use `@supabase/ssr` patterns properly and never expose server-only secrets via `NEXT_PUBLIC_*`.

### Mobbin Decision Policy

- **Target one screen, flow, or section at a time:** Query Mobbin for concrete UI decisions (e.g., workout queue layout, problem catalogue filters, reflection form, empty/error states), never for "an entire app" in one call.
- **Borrow structure, preserve Trackwise's system:** Ground layout and interaction decisions in verified Mobbin precedents (always cite inspected screens and `mobbin_url`; never fabricate precedent from memory). Keep Trackwise's own Tailwind v4 + customized `shadcn/ui` tokens, `Geist` / `Geist Mono`, `@phosphor-icons/react`, dual-mode theme, and Trackwise copy.
- **Respect MCP boundaries:** If `mobbin_mobbin` is disconnected or refuses a call in a session, report the block directly instead of guessing references from memory or falling back to generic web clones.

## 3. UI/UX Engineering, Accessibility & Trackwise Guardrails

- **Component architecture:**
  - Keep components focused and under ~200 lines; split larger components and colocate tests, custom hooks, and component-specific types when a component grows beyond one file.
  - Prefer composition over over-configured mega-props, and separate data fetching (Server Components / container hooks) from presentation components.
- **State management ladder (pick the simplest level that fits):**
  - `useState` / `useReducer` (local UI) -> lifted state (2–3 siblings) -> URL `searchParams` (filters, pagination, shareable state) -> Server Components / server state -> Context (auth, theme, locale — read-heavy) -> Zustand (only complex app-wide client state). Never prop-drill deeper than 3 levels.
- **Design system, spacing & typography:**
  - Use semantic CSS tokens (`var(--bg)`, `var(--surface)`, `var(--text)`, `var(--border)`, `var(--accent)`), never raw hex values, AI-purple defaults, shadow-heavy cards, uniform stock card grids, or lorem-ipsum placeholder copy.
  - Stick to a `0.25rem` spacing scale and consistent border-radius hierarchy.
  - Keep one `h1` per page and strict `h1 -> h2 -> h3` heading order without skipping levels or using heading styles on non-headings.
- **One theme system & dual-mode parity:** Support light and dark modes consistently using off-black (`zinc-950` / tinted charcoal) and off-white neutrals with one desaturated primary accent color. Never invert themes mid-page.
- **WCAG 2.1 AA accessibility:**
  - Follow [WAI-ARIA APG](https://www.w3.org/WAI/ARIA/apg/patterns/) for menus, dialogs, tabs, listboxes, and comboboxes.
  - Use native `<button>`, `<a href>`, and `<label htmlFor>` (plus `aria-label` on icon-only controls); manage focus cleanly on dialog open/close and trap focus inside open modals (`<dialog>`).
  - Ensure >= 4.5:1 contrast for normal text (>= 3:1 for large text) and never rely on colour alone for status (always pair with icon + text/pattern).
- **Data-dense views & interaction states (Dashboard, Workout, Catalogue, Analytics):**
  - Use spacing, `border-t`, and `divide-y` instead of wrapping every metric in bordered shadow cards.
  - Handle the full state cycle: shape-matched loading skeletons (`role="status"` + `aria-busy="true"`, never generic spinners), composed empty states with next actions, inline error feedback (never `window.alert`), success, and permission states.
  - Animate only `transform` and `opacity`; never attach `window.addEventListener("scroll", ...)`.
- **Brand color restraint:** Use neutral surfaces/ink plus Trackwise's single-hue orange brand ramp (`--brand-soft`, `--brand-muted`, `--brand-mid`, `--brand-strong`, `--accent`). Reserve semantic colors (`--ok`, `--warn`, `--danger`) strictly for judge verdicts, errors, destructive actions, and high-risk patterns.
- **Radius & elevation consistency:** Use `--radius-sm`/`--radius-md`/`--radius-lg` (avoid `rounded-full`/`rounded-3xl` except deliberate icon circles) and `--shadow-card` / `--shadow-elevated` tokens for stacked layers.
- **Persistent `/mentor` chat:** Use server-backed `mentor_sessions?session_type=chat` endpoints (`RagChatWorkspace`), never reverting to `localStorage` as primary storage.
- **Trackwise product semantics (PRD Section 18):**
  - Distinguish **Problem Status** (`New`, `Attempted`, `Solved`, `Mastered`) from **Concept Mastery** (`Unknown / Insufficient Evidence`, `Weak`, `Developing`, `Proficient`, `Strong`).
  - Distinguish overdue, due, suggested, and future tasks on the Workout page.
  - Always show **why** a recommendation exists (supporting evidence or exploratory flag) and clearly label AI-generated suggestions and uncertainty.
  - Never allow client-side hint-level bypasses; hint gating is enforced by the backend.

## 4. Verification Before Done

Run in `frontend/` after edits:
- Lint (`npm run lint`)
- Type check (`npx tsc --noEmit`)
- Component/unit tests (`npm test`)
- Production build (`npm run build`)
- Visual/a11y check in both light and dark modes, keyboard navigation (`Tab` / focus ring / zero console or axe-core warnings), and responsive breakpoints (`320px`, `768px`, `1024px`, `1440px`).
