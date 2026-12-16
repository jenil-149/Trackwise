"use client";

import { useMemo, useState } from "react";
import { apiFetch } from "@/lib/api";
import type { PreferredLanguage, ProfileResponse } from "@/types/api";

const FALLBACK_TIMEZONES = [
  "UTC",
  "Asia/Kolkata",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Berlin",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
];

function isValidTimezone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function SettingsForm({
  initialProfile,
  accessToken,
}: {
  initialProfile: ProfileResponse;
  accessToken: string;
}) {
  const [displayName, setDisplayName] = useState(initialProfile.display_name ?? "");
  const [timezone, setTimezone] = useState(initialProfile.timezone);
  const [dailyLimit, setDailyLimit] = useState(initialProfile.daily_workload_limit);
  const [preferredLanguage, setPreferredLanguage] = useState<PreferredLanguage>(
    initialProfile.preferred_language,
  );
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const availableTimezones = useMemo(() => {
    try {
      const supported = (
        Intl as typeof Intl & { supportedValuesOf?: (key: string) => string[] }
      ).supportedValuesOf?.("timeZone");
      if (Array.isArray(supported) && supported.length > 0) {
        return supported.includes("UTC") ? supported : ["UTC", ...supported];
      }
    } catch {
      // Fallback to curated list when Intl.supportedValuesOf is unavailable.
    }
    return FALLBACK_TIMEZONES;
  }, []);

  async function handleSave(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const cleanTz = timezone.trim() || "UTC";
    if (!isValidTimezone(cleanTz)) {
      setError(`"${cleanTz}" is not a valid IANA timezone (e.g. UTC or Asia/Kolkata).`);
      return;
    }

    setSaving(true);
    setNotice(null);
    setError(null);
    try {
      await apiFetch<ProfileResponse>("/api/v1/me/profile", accessToken, {
        method: "PATCH",
        body: JSON.stringify({
          display_name: displayName.trim() || null,
          timezone: cleanTz,
          daily_workload_limit: dailyLimit,
          preferred_language: preferredLanguage,
        }),
      });
      setNotice("Preferences saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save preferences.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSave} className="space-y-4">
      <div className="space-y-1.5">
        <label htmlFor="display-name" className="block text-sm font-medium text-[var(--text)]">
          Display name
        </label>
        <input
          id="display-name"
          type="text"
          maxLength={100}
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          className="min-h-[var(--control-md)] w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] px-[var(--space-3)] py-2 text-[length:var(--text-sm)] text-[var(--text)]"
        />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="space-y-1.5">
          <label htmlFor="timezone" className="block text-sm font-medium text-[var(--text)]">
            Timezone (IANA)
          </label>
          <input
            id="timezone"
            list="iana-timezone-list"
            type="text"
            value={timezone}
            onChange={(e) => setTimezone(e.target.value)}
            placeholder="UTC or Asia/Kolkata"
            className="min-h-[var(--control-md)] w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] px-[var(--space-3)] py-2 font-mono text-[length:var(--text-sm)] text-[var(--text)]"
          />
          <datalist id="iana-timezone-list">
            {availableTimezones.map((tz) => (
              <option key={tz} value={tz} />
            ))}
          </datalist>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="daily-limit" className="block text-sm font-medium text-[var(--text)]">
            Daily workout cap
          </label>
          <input
            id="daily-limit"
            type="number"
            min={1}
            max={20}
            value={dailyLimit}
            onChange={(e) => setDailyLimit(Math.min(20, Math.max(1, Number(e.target.value) || 1)))}
            className="min-h-[var(--control-md)] w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] px-[var(--space-3)] py-2 font-mono text-[length:var(--text-sm)] text-[var(--text)]"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="pref-lang" className="block text-sm font-medium text-[var(--text)]">
            Primary language
          </label>
          <select
            id="pref-lang"
            value={preferredLanguage}
            onChange={(e) => setPreferredLanguage(e.target.value as PreferredLanguage)}
            className="min-h-[var(--control-md)] w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--surface)] px-[var(--space-3)] py-2 text-[length:var(--text-sm)] text-[var(--text)]"
          >
            <option value="cpp">C++</option>
            <option value="python">Python</option>
            <option value="typescript">TypeScript</option>
            <option value="java">Java</option>
            <option value="other">Other</option>
          </select>
        </div>
      </div>

      {error ? (
        <p role="alert" className="text-sm font-medium text-[var(--danger)]">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="text-sm font-medium text-[var(--ok)]">
          {notice}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={saving}
        className="inline-flex min-h-[var(--control-md)] items-center justify-center rounded-[var(--radius-md)] bg-[var(--accent)] px-5 py-2 text-[length:var(--text-sm)] font-medium text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] active:scale-[0.98] disabled:opacity-50"
      >
        {saving ? "Saving..." : "Save preferences"}
      </button>
    </form>
  );
}
