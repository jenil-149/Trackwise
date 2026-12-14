"use client";

import { Code, Eye, EyeSlash } from "@phosphor-icons/react";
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
        router.push("/problems");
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
          router.push("/problems");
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
    <div className="flex min-h-[100dvh] flex-col justify-center bg-[var(--bg)] px-4 py-12 text-[var(--text)]">
      <div className="mx-auto w-full max-w-md space-y-6 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6 sm:p-8">
        <div className="space-y-2">
          <Link href="/" className="inline-flex items-center gap-2 text-sm font-semibold">
            <Code size={18} weight="bold" className="text-[var(--accent)]" aria-hidden="true" />
            <span>Trackwise</span>
          </Link>
          <h1 className="text-2xl font-semibold tracking-tight">
            {mode === "signin"
              ? "Sign in to Trackwise"
              : mode === "signup"
                ? "Create your Trackwise account"
                : "Reset your password"}
          </h1>
          <p className="text-xs text-[var(--text-muted)]">
            Your problem history and practice reflections stay isolated to your account.
          </p>
        </div>

        {!isConfigured ? (
          <div
            role="alert"
            className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300"
          >
            Supabase environment variables are not configured in{" "}
            <code className="font-mono">.env</code> (Docker) or{" "}
            <code className="font-mono">frontend/.env.local</code> (host dev). Add{" "}
            <code className="font-mono">NEXT_PUBLIC_SUPABASE_URL</code> and{" "}
            <code className="font-mono">NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</code> and restart
            the server.
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="auth-email" className="block text-sm font-medium">
              Email address
            </label>
            <input
              id="auth-email"
              name="email"
              type="email"
              autoComplete="email"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="min-h-[44px] w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)]"
            />
          </div>

          {mode !== "reset" ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor="auth-password" className="block text-sm font-medium">
                  Password
                </label>
                <button
                  type="button"
                  aria-pressed={showPassword}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="inline-flex items-center gap-1 text-xs text-[var(--text-muted)] hover:text-[var(--text)]"
                >
                  {showPassword ? <EyeSlash size={15} /> : <Eye size={15} />}
                  <span>{showPassword ? "Hide" : "Show"}</span>
                </button>
              </div>
              <input
                id="auth-password"
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete={mode === "signin" ? "current-password" : "new-password"}
                minLength={8}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="min-h-[44px] w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)]"
              />
              <p className="text-xs text-[var(--text-muted)]">Minimum 8 characters.</p>
            </div>
          ) : null}

          {error ? (
            <p role="alert" aria-live="polite" className="text-sm font-medium text-[var(--danger)]">
              {error}
            </p>
          ) : null}
          {notice ? (
            <p role="status" aria-live="polite" className="text-sm font-medium text-[var(--ok)]">
              {notice}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={busy}
            className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg bg-[var(--accent)] px-4 py-2.5 text-sm font-medium text-[var(--accent-fg)] transition hover:opacity-90 active:scale-[0.98] disabled:opacity-50"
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

        <div className="flex flex-wrap items-center justify-center gap-4 border-t border-[var(--border)] pt-4 text-center text-xs text-[var(--text-muted)]">
          {mode !== "signup" ? (
            <button
              type="button"
              onClick={() => {
                setMode("signup");
                setError(null);
                setNotice(null);
              }}
              className="font-medium text-[var(--text)] underline-offset-4 hover:underline"
            >
              Need an account? Create one
            </button>
          ) : null}
          {mode !== "signin" ? (
            <button
              type="button"
              onClick={() => {
                setMode("signin");
                setError(null);
                setNotice(null);
              }}
              className="font-medium text-[var(--text)] underline-offset-4 hover:underline"
            >
              Already have an account? Sign in
            </button>
          ) : null}
          {mode !== "reset" ? (
            <button
              type="button"
              onClick={() => {
                setMode("reset");
                setError(null);
                setNotice(null);
              }}
              className="font-medium text-[var(--text)] underline-offset-4 hover:underline"
            >
              Forgot password?
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
