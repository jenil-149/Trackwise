# Frontend Agent Instructions (`frontend/`)

Domain-specific rules for the Trackwise Next.js + TypeScript web application. Inherit all universal rules from root [AGENTS.md](../AGENTS.md) and visual/token rules from [DESIGN_SYSTEM.md](../docs/DESIGN_SYSTEM.md) ([tokens.css](./src/app/tokens.css)).

## 1. Locked Frontend Stack

- **Framework:** Next.js 16 (App Router, Server Components by default) + TypeScript (`strict: true`).
- **Package manager:** `npm` with committed `package-lock.json`.
- **Styling:** Tailwind CSS v4 (`@tailwindcss/postcss`) + CSS custom properties in `src/app/tokens.css`.
- **Motion:** `motion/react` (isolated inside `'use client'` leaf components; always honor `useReducedMotion()`).
- **Icons:** `@phosphor-icons/react` exclusively. Do not mix icon families or hand-roll SVG icons.
- **Typography:** `Geist` (`next/font/google`, fallback beneath `Google Sans Flex`) + `Geist Mono` (`tabular-nums` for code/metrics). Never use serif fonts for application UI.

## 2. Required Skills

- **`modern-web-guidance`:** Search before building dialogs (`<dialog>`), popovers, forms, validation, tables, dark mode, or view transitions.
- **`design-taste-frontend`:** Mandatory for landing, marketing, onboarding, and auth pages (zero em-dashes `—`, no AI-purple gradients, `min-h-[100dvh]`).
- **`ponytail` & `supabase`:** Keep state local when possible; use `@supabase/ssr` for auth only (all DB access goes through FastAPI) and never expose server-only secrets via `NEXT_PUBLIC_*`.

## 3. UI/UX, Sky & Canvas Tokens & Guardrails

- **Follow [DESIGN_SYSTEM.md](../docs/DESIGN_SYSTEM.md) as the single visual source of truth:**
  - Single collapsible white left rail (`--sidebar`) over warm off-white canvas (`--canvas`), with mobile bottom navigation below `1024px`.
  - Tonal separation via soft elevation (`--shadow-card`, `--shadow-elevated`) instead of hard 1px borders.
  - One pale sky-blue primary fill (`--primary`, `#9dd2ff`) strictly with black ink (`--on-primary`, `#000000`); deep blue (`--link`, `#0b57d0`) for text links and active icons.
  - Full-pill controls (`9999px`) and generous card radii (`20px`–`40px`).
  - Dual-mode (`light-dark()`) parity with automatic OS detection and `System / Light / Dark` override in Settings.
  - Semantic colors (`--ok`, `--warn`, `--danger`) reserved strictly for verdicts, mastery, mistakes, and errors; never rely on color alone.
- **Component & state discipline:**
  - Server Components by default; keep interactive leaf components focused and minimal.
  - State ladder: `useState`/`useReducer` → lifted state → URL `searchParams` → Server Components → Context (auth/theme). Avoid prop-drilling past 3 levels.
  - Avoid `setState` synchronously inside `useEffect` and impure calls during render; use `useSyncExternalStore` for `localStorage`/`matchMedia`/URL reads.
  - Handle loading skeletons (`role="status"` + `aria-busy="true"`), composed empty states, and inline errors (never `window.alert`).
  - Animate only `transform` and `opacity`; never attach `window.addEventListener("scroll", ...)`.
- **WCAG 2.1 AA:** One `h1` per page, strict heading order, native `<button>`/`<a href>`/`<label htmlFor>`/`<dialog>`, `aria-label` on icon-only controls, `>= 4.5:1` text contrast.
- **Persistent `/mentor` chat:** Always use server-backed `mentor_sessions?session_type=chat` endpoints (`RagChatWorkspace`).
- **Trackwise product semantics:**
  - Keep **Problem Status** (`New`, `Attempted`, `Solved`, `Mastered`) separate from **Concept Mastery** (`Unknown / Insufficient Evidence`, `Weak`, `Developing`, `Proficient`, `Strong`).
  - Distinguish overdue, due, suggested, and future tasks on `/workout` and show **why** each recommendation exists.
  - Hint gating (`1–5`) is enforced server-side.

## 4. Verification Before Done

Run in `frontend/` after edits:
- `npm run lint`
- `npx tsc --noEmit`
- `npm test`
- `npm run build`
