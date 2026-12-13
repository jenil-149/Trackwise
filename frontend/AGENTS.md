# Frontend Agent Instructions (`frontend/`)

Domain-specific rules for the Trackwise Next.js + TypeScript web application. Inherit all universal rules from root [AGENTS.md](../AGENTS.md).

## 1. Locked Frontend Stack

- **Framework:** Next.js (App Router, Server Components by default) + TypeScript (strict mode).
- **Package manager:** `npm` with committed `package-lock.json`.
- **Styling:** Tailwind CSS v4 (`@tailwindcss/postcss`).
- **Component foundation:** Customized `shadcn/ui` (Radix primitives) — customize radii, tokens, and states to Trackwise's design system; never ship unstyled/default templates.
- **Motion:** `motion/react` (isolated inside `'use client'` leaf components; always honor `useReducedMotion()`).
- **Icons:** Phosphor Icons (`@phosphor-icons/react`) exclusively, with standardized `strokeWidth` / weight. Do not mix icon families, do not install `lucide-react`, and do not hand-roll SVG icons.
- **Typography:** `Geist` (sans) + `Geist Mono` (code, complexity metrics, numeric data with `tabular-nums`) loaded via `next/font`. Do not default to `Inter` or unsolicited display serifs.

## 2. Required Skills

- **`modern-web-guidance`:** Execute `npx -y modern-web-guidance@latest search "<query>"` before building modals/dialogs (`<dialog>`), popovers, forms, validation, tables, dark mode, or view transitions. Disclose applied guides per the skill instructions.
- **`design-taste-frontend`:** Mandatory for landing, marketing, onboarding, and auth pages. Follow its Brief Inference, 3-dial calibration, Pre-Flight Check, and bans (zero em-dashes `—`, no AI-purple gradients, no 3-column generic feature cards, no `h-screen` — use `min-h-[100dvh]`, no div-based fake product screenshots, no excessive eyebrows).
- **`redesign-existing-projects`:** Use when auditing or refining existing UI screens (typography hierarchy, surface depth, dual-mode light/dark parity, loading skeletons, empty/error states, WCAG AA contrast).
- **`ponytail` & `supabase`:** Keep state local when possible; use `@supabase/ssr` patterns properly and never expose server-only secrets via `NEXT_PUBLIC_*`.

## 3. Anti-Slop & Trackwise UX Guardrails

- **One theme system & dual-mode parity:** Support light and dark modes consistently using off-black (`zinc-950` / tinted charcoal) and off-white neutrals with one desaturated primary accent color. Never invert themes mid-page.
- **Data-dense product views (Dashboard, Workout, Catalogue, Analytics):**
  - Use spacing, `border-t`, and `divide-y` instead of wrapping every metric in bordered shadow cards.
  - Display loading skeletons matching final layout shapes, composed empty states, and inline error feedback (never `window.alert`).
  - Animate only `transform` and `opacity`; never attach `window.addEventListener("scroll", ...)`.
- **Trackwise product semantics (PRD Section 18):**
  - Distinguish **Problem Status** (`New`, `Attempted`, `Solved`, `Mastered`) from **Concept Mastery** (`Unknown / Insufficient Evidence`, `Weak`, `Developing`, `Proficient`, `Strong`).
  - Distinguish overdue, due, suggested, and future tasks on the Workout page.
  - Always show **why** a recommendation exists (supporting evidence or exploratory flag) and clearly label AI-generated suggestions and uncertainty.
  - Never communicate status with red/green colour alone (pair with text, icon, or pattern).
  - Never allow client-side hint-level bypasses; hint gating is enforced by the backend.

## 4. Verification Before Done

Run in `frontend/` after edits (once scaffolded):
- Lint (`npm run lint`)
- Type check (`npx tsc --noEmit`)
- Component/unit tests (`npm test`)
- Production build (`npm run build`)
- Visual/a11y check in both light and dark modes and `< 768px` mobile layout.
