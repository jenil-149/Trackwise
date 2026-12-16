"use client";

import { Code, Eye, EyeSlash, ShieldCheck } from "@phosphor-icons/react";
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
    <div className="min-h-[100dvh] text-[var(--text)] lg:grid lg:grid-cols-12">
      {/* Left context panel on subtle hairline grid */}
      <aside className="bg-hero-gradient flex flex-col justify-between border-b border-[var(--border)] px-6 py-8 lg:col-span-6 lg:border-b-0 lg:border-r lg:px-14 lg:py-12">
        <Link
          href="/"
          className="inline-flex items-center gap-2 text-[length:var(--text-lg)] font-bold tracking-tight text-[var(--text)]"
        >
          <Code size={22} weight="bold" className="text-[var(--accent)]" aria-hidden="true" />
          <span>Trackwise</span>
        </Link>

        <div className="my-10 max-w-md space-y-6">
          <div className="space-y-2">
            <h1 className="text-3xl font-bold tracking-tight leading-tight sm:text-4xl">
              Continue your coding practice
            </h1>
            <p className="text-[length:var(--text-base)] text-[var(--text-secondary)]">
              Review concept mastery separately from solved counts, inspect code patterns, and
              work through today&apos;s recommended queue.
            </p>
          </div>

          <div className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--surface)] shadow-sm">
            <div className="h-1 w-full bg-[var(--accent)]" aria-hidden="true" />
            <div className="space-y-2 p-5">
              <p className="flex items-center gap-1.5 text-[length:var(--text-xs)] font-semibold uppercase tracking-wide text-[var(--ok)]">
                <ShieldCheck size={16} weight="bold" aria-hidden="true" />
                <span>Private code analysis</span>
              </p>
              <p className="text-[length:var(--text-sm)] text-[var(--text-secondary)]">
                Your code is checked in memory during analysis and never saved. All practice
                records and reflections stay private to your account.
              </p>
            </div>
          </div>
        </div>

        <p className="text-[length:var(--text-xs)] text-[var(--text-muted)]">
          Evidence-backed mastery tracking for coding interview preparation.
        </p>
      </aside>

      {/* Right auth card */}
      <main className="flex items-center justify-center bg-[var(--surface)] px-4 py-12 sm:px-8 lg:col-span-6">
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
                    className="text-[length:var(--text-xs)] font-medium text-[var(--info)] hover:underline"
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
                  className="font-semibold text-[var(--info)] hover:underline"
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
                className="font-semibold text-[var(--info)] hover:underline"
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
