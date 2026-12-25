"use client";

import {
  Brain,
  ChartBar,
  Code,
  Eye,
  EyeSlash,
  Flame,
  ShieldCheck,
  WarningCircle,
} from "@phosphor-icons/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { getSupabasePublicConfig } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/client";

const PLATFORM_HIGHLIGHTS = [
  {
    icon: ChartBar,
    title: "Track real mastery",
    description:
      "Sync your LeetCode history and measure concept mastery separately from solved counts.",
  },
  {
    icon: WarningCircle,
    title: "Spot recurring mistakes",
    description:
      "Check solutions for repeating bugs like off-by-one or boundary errors before they stick.",
  },
  {
    icon: Flame,
    title: "Follow a daily workout",
    description:
      "Get a focused practice queue ranked by weak concepts, overdue reviews, and recent mistakes.",
  },
  {
    icon: Brain,
    title: "Get guided AI hints",
    description:
      "Step through progressive hints (Levels 1–5) and readiness checks without spoiling the solution.",
  },
] as const;

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"signin" | "signup" | "reset">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const isConfigured = Boolean(getSupabasePublicConfig());
  const [setupMissingFromQuery, setSetupMissingFromQuery] = useState(false);

  useEffect(() => {
    setSetupMissingFromQuery(
      new URLSearchParams(window.location.search).get("setup") === "missing_env",
    );
  }, []);

  function getPostLoginPath(): string {
    if (typeof window === "undefined") return "/dashboard";
    const params = new URLSearchParams(window.location.search);
    const rawNext = params.get("next")?.trim();
    if (
      rawNext &&
      rawNext.startsWith("/") &&
      !rawNext.startsWith("//") &&
      !rawNext.startsWith("/\\") &&
      !rawNext.includes("\\")
    ) {
      return rawNext;
    }
    return "/dashboard";
  }

  const setupMissing = !isConfigured || setupMissingFromQuery;

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);

    try {
      const supabase = createClient();
      if (mode === "signin") {
        const { error: signInErr } = await supabase.auth.signInWithPassword({
          email,
          password,
        });
        if (signInErr) throw signInErr;
        router.push(getPostLoginPath());
        router.refresh();
      } else if (mode === "signup") {
        const { data, error: signUpErr } = await supabase.auth.signUp({
          email,
          password,
          options: {
            emailRedirectTo: `${window.location.origin}/auth/callback`,
          },
        });
        if (signUpErr) throw signUpErr;
        if (data.session) {
          router.push(getPostLoginPath());
          router.refresh();
        } else if (data.user && (!data.user.identities || data.user.identities.length === 0)) {
          setError("An account with this email already exists. Switch to Sign in or reset your password.");
        } else {
          setNotice("Check your email to confirm your account, then sign in.");
        }
      } else {
        const { error: resetErr } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: `${window.location.origin}/auth/callback?next=/settings`,
        });
        if (resetErr) throw resetErr;
        setNotice("If an account exists for that email, a password reset link has been sent.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-dvh bg-[var(--canvas)] text-[var(--ink)] lg:grid lg:grid-cols-12">
      {/* Left white context rail */}
      <aside className="flex flex-col justify-between bg-[var(--sidebar)] px-6 py-7 lg:col-span-6 lg:min-h-dvh lg:px-14 lg:py-10">
        <Link
          href="/"
          className="inline-flex w-fit items-center gap-2.5 text-[18px] font-[500] tracking-tight text-[var(--ink)]"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--brand-soft)] text-[var(--link)]">
            <Code size={18} weight="bold" aria-hidden="true" />
          </span>
          <span>Trackwise</span>
        </Link>

        <div className="my-8 max-w-lg space-y-6 lg:my-0">
          <div className="space-y-3">
            <h1 className="tw-display text-[var(--ink)]">
              Know what you&apos;ve mastered and what to fix next
            </h1>
            <p className="text-[17px] leading-[24px] text-[var(--ink-muted)]">
              Trackwise turns your coding submissions into a clear picture of what you know, what
              keeps tripping you up, and what to solve next.
            </p>
          </div>

          <ul className="space-y-2.5">
            {PLATFORM_HIGHLIGHTS.map(({ icon: Icon, title, description }) => (
              <li
                key={title}
                className="flex items-start gap-3.5 rounded-[var(--radius-sm)] bg-[var(--canvas)] p-3.5 transition hover:bg-[var(--surface-chip)]/70"
              >
                <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--brand-soft)] text-[var(--link)]">
                  <Icon size={18} weight="fill" aria-hidden="true" />
                </span>
                <div className="space-y-0.5">
                  <p className="tw-card-title text-[var(--ink)]">{title}</p>
                  <p className="text-[13px] leading-[18px] text-[var(--ink-muted)]">
                    {description}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <p className="flex items-center gap-2 text-[13px] text-[var(--ink-muted)]">
          <ShieldCheck
            size={17}
            weight="fill"
            className="shrink-0 text-[var(--link)]"
            aria-hidden="true"
          />
          <span>Your code is analyzed in memory and never saved.</span>
        </p>
      </aside>

      {/* Right centered auth task over atmospheric sky glow */}
      <main className="bg-sky-glow flex items-center justify-center px-4 py-10 sm:px-8 lg:col-span-6 lg:min-h-dvh">
        <div className="tw-card w-full max-w-md space-y-6 rounded-[var(--radius-lg)] bg-[var(--surface)] p-7 shadow-[var(--shadow-elevated)] sm:p-9">
          {mode !== "reset" ? (
            <div
              role="tablist"
              aria-label="Authentication mode"
              className="grid grid-cols-2 gap-1 rounded-full bg-[var(--surface-chip)] p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === "signin"}
                onClick={() => {
                  setMode("signin");
                  setError(null);
                  setNotice(null);
                }}
                className={`min-h-[38px] rounded-full text-[14px] font-[500] transition ${
                  mode === "signin"
                    ? "bg-[var(--surface)] text-[var(--ink-black)] shadow-[var(--shadow-card)]"
                    : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                }`}
              >
                Sign in
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === "signup"}
                onClick={() => {
                  setMode("signup");
                  setError(null);
                  setNotice(null);
                }}
                className={`min-h-[38px] rounded-full text-[14px] font-[500] transition ${
                  mode === "signup"
                    ? "bg-[var(--surface)] text-[var(--ink-black)] shadow-[var(--shadow-card)]"
                    : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                }`}
              >
                Create account
              </button>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <h2 className="tw-heading text-[var(--ink)]">
              {mode === "signin"
                ? "Welcome back"
                : mode === "signup"
                  ? "Create your account"
                  : "Reset your password"}
            </h2>
            <p className="text-[14px] leading-[20px] text-[var(--ink-muted)]">
              {mode === "signin"
                ? "Sign in to continue practising."
                : mode === "signup"
                  ? "Link your LeetCode ID and daily workload limit in Settings after joining."
                  : "Enter your email address to receive a password reset link."}
            </p>
          </div>

          {setupMissing ? (
            <div
              role="alert"
              className="rounded-[var(--radius-sm)] bg-[var(--warn-soft)] p-3.5 text-[13px] text-[var(--warn)]"
            >
              Authentication environment variables are missing. Check your local configuration and
              restart the app.
            </div>
          ) : null}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="auth-email"
                className="block text-[14px] font-[500] text-[var(--ink)]"
              >
                Email
              </label>
              <input
                id="auth-email"
                name="email"
                type="email"
                placeholder="you@example.com"
                autoComplete="email"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="tw-input min-h-[48px] text-[15px]"
              />
            </div>

            {mode !== "reset" ? (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="auth-password"
                    className="block text-[14px] font-[500] text-[var(--ink)]"
                  >
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setMode("reset");
                      setError(null);
                      setNotice(null);
                    }}
                    className="tw-link-dotted text-[13px] font-[500]"
                  >
                    Forgot password?
                  </button>
                </div>
                <div className="relative">
                  <input
                    id="auth-password"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete={mode === "signin" ? "current-password" : "new-password"}
                    minLength={8}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="tw-input min-h-[48px] pr-12 text-[15px]"
                  />
                  <button
                    type="button"
                    aria-pressed={showPassword}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink-icon)] transition hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]"
                  >
                    {showPassword ? <EyeSlash size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>
            ) : null}

            {error ? (
              <p
                role="alert"
                aria-live="polite"
                className="text-[14px] font-medium text-[var(--danger)]"
              >
                {error}
              </p>
            ) : null}
            {notice ? (
              <p
                role="status"
                aria-live="polite"
                className="text-[14px] font-medium text-[var(--ok)]"
              >
                {notice}
              </p>
            ) : null}

            <button
              type="submit"
              disabled={busy}
              className="tw-pill-primary inline-flex h-12 w-full items-center justify-center px-5 text-[15px] disabled:opacity-50"
            >
              {busy
                ? "Working..."
                : mode === "signin"
                  ? "Sign in"
                  : mode === "signup"
                    ? "Create account"
                    : "Send reset link"}
            </button>
          </form>

          <p className="pt-2 text-center text-[13px] text-[var(--ink-muted)]">
            {mode === "signin" ? (
              <>
                Don&apos;t have an account?{" "}
                <button
                  type="button"
                  onClick={() => {
                    setMode("signup");
                    setError(null);
                    setNotice(null);
                  }}
                  className="tw-link-dotted font-[500]"
                >
                  Create one
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setMode("signin");
                  setError(null);
                  setNotice(null);
                }}
                className="tw-link-dotted font-[500]"
              >
                Back to Sign in
              </button>
            )}
          </p>
        </div>
      </main>
    </div>
  );
}
