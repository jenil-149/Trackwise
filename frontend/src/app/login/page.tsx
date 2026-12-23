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
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { getSupabasePublicConfig } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/client";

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
        router.push("/dashboard");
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
          router.push("/dashboard");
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
    <div className="min-h-dvh text-[var(--text)] lg:grid lg:h-dvh lg:grid-cols-12 lg:overflow-hidden">
      {/* Left context panel on subtle hairline grid */}
      <aside className="bg-hero-gradient flex flex-col justify-between border-b border-[var(--border)] px-6 py-6 lg:col-span-6 lg:h-dvh lg:overflow-hidden lg:border-b-0 lg:border-r lg:px-12 lg:py-8">
        <Link
          href="/"
          className="inline-flex items-center gap-2 text-[length:var(--text-lg)] font-bold tracking-tight text-[var(--text)]"
        >
          <Code size={22} weight="bold" className="text-[var(--accent)]" aria-hidden="true" />
          <span>Trackwise</span>
        </Link>

        <div className="my-4 max-w-lg space-y-5 lg:my-0">
          <div className="space-y-2">
            <h1 className="text-2xl font-bold tracking-tight leading-tight sm:text-3xl lg:text-4xl">
              Know what you&apos;ve mastered and what to fix next
            </h1>
            <p className="text-[length:var(--text-sm)] leading-relaxed text-[var(--text-secondary)] sm:text-[length:var(--text-base)]">
              Trackwise turns your coding submissions into a clear picture of what you know, what
              keeps tripping you up, and what to solve next.
            </p>
          </div>

          <ul className="space-y-2.5">
            {PLATFORM_HIGHLIGHTS.map(({ icon: Icon, title, description }) => (
              <li
                key={title}
                className="flex items-start gap-3 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)]/80 p-3 backdrop-blur-sm"
              >
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface-muted)] text-[var(--accent)]">
                  <Icon size={17} weight="bold" aria-hidden="true" />
                </span>
                <div className="space-y-0.5">
                  <p className="text-[length:var(--text-sm)] font-semibold text-[var(--text)]">
                    {title}
                  </p>
                  <p className="text-[length:var(--text-xs)] leading-snug text-[var(--text-secondary)] sm:text-[length:var(--text-sm)]">
                    {description}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <p className="flex items-center gap-2 text-[length:var(--text-xs)] text-[var(--text-muted)]">
          <ShieldCheck
            size={16}
            weight="bold"
            className="shrink-0 text-[var(--text-muted)]"
            aria-hidden="true"
          />
          <span>Your code is analyzed in memory and never saved.</span>
        </p>
      </aside>

      {/* Right auth card */}
      <main className="flex items-center justify-center bg-[var(--surface)] px-4 py-8 sm:px-8 lg:col-span-6 lg:h-dvh lg:overflow-hidden lg:py-6">
        <div className="w-full max-w-md space-y-6 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-[var(--space-6)] sm:p-[var(--space-8)]">
          {mode !== "reset" ? (
            <div
              role="tablist"
              aria-label="Authentication mode"
              className="grid grid-cols-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-muted)] p-1"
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
                className={`min-h-[var(--control-sm)] rounded-[var(--radius-sm)] text-[length:var(--text-sm)] font-medium transition ${
                  mode === "signin"
                    ? "bg-[#0f172a] text-[#f8fafc] shadow-sm"
                    : "text-[var(--text-secondary)] hover:text-[var(--text)]"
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
                className={`min-h-[var(--control-sm)] rounded-[var(--radius-sm)] text-[length:var(--text-sm)] font-medium transition ${
                  mode === "signup"
                    ? "bg-[#0f172a] text-[#f8fafc] shadow-sm"
                    : "text-[var(--text-secondary)] hover:text-[var(--text)]"
                }`}
              >
                Create account
              </button>
            </div>
          ) : null}

          <div className="space-y-1">
            <h2 className="text-[length:var(--text-xl)] font-bold tracking-tight text-[var(--text)]">
              {mode === "signin"
                ? "Welcome back"
                : mode === "signup"
                  ? "Create your account"
                  : "Reset your password"}
            </h2>
            <p className="text-[length:var(--text-sm)] text-[var(--text-muted)]">
              {mode === "signin"
                ? "Sign in to continue practising."
                : mode === "signup"
                  ? "Link your LeetCode ID and daily workload limit in Settings after joining."
                  : "Enter your email address to receive a password reset link."}
            </p>
          </div>

          {!isConfigured ? (
            <div
              role="alert"
              className="rounded-[var(--radius-md)] border border-[var(--warn-border)] bg-[var(--warn-soft)] p-[var(--space-3)] text-[length:var(--text-xs)] text-[var(--warn)]"
            >
              Authentication environment variables are missing. Check your local configuration and
              restart the app.
            </div>
          ) : null}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="auth-email"
                className="block text-[length:var(--text-sm)] font-medium text-[var(--text)]"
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
                className="min-h-[var(--control-lg)] w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface-muted)] px-[var(--space-3)] py-2 text-[length:var(--text-sm)] text-[var(--text)]"
              />
            </div>

            {mode !== "reset" ? (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="auth-password"
                    className="block text-[length:var(--text-sm)] font-medium text-[var(--text)]"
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
                    className="text-[length:var(--text-xs)] font-medium text-[var(--brand-strong)] hover:underline"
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
                    className="min-h-[var(--control-lg)] w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface-muted)] pl-[var(--space-3)] pr-10 py-2 text-[length:var(--text-sm)] text-[var(--text)]"
                  />
                  <button
                    type="button"
                    aria-pressed={showPassword}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[var(--text-muted)] hover:text-[var(--text)]"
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
                className="text-[length:var(--text-sm)] font-medium text-[var(--danger)]"
              >
                {error}
              </p>
            ) : null}
            {notice ? (
              <p
                role="status"
                aria-live="polite"
                className="text-[length:var(--text-sm)] font-medium text-[var(--ok)]"
              >
                {notice}
              </p>
            ) : null}

            <button
              type="submit"
              disabled={busy}
              className="inline-flex min-h-[var(--control-lg)] w-full items-center justify-center rounded-[var(--radius-md)] bg-[var(--accent)] px-[var(--space-4)] py-2.5 text-[length:var(--text-sm)] font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] active:scale-[0.98] disabled:opacity-50"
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

          <p className="border-t border-[var(--border)] pt-4 text-center text-[length:var(--text-xs)] text-[var(--text-muted)]">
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
                  className="font-semibold text-[var(--brand-strong)] hover:underline"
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
                className="font-semibold text-[var(--brand-strong)] hover:underline"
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
