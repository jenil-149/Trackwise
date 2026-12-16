"use client";

import { useSyncExternalStore } from "react";

const emptySubscribe = () => () => {};

function useIsHydrated(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );
}

export function formatUtcTimestamp(iso: string, mode: "datetime" | "date" = "datetime"): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return iso;
  }
  if (mode === "date") {
    return new Intl.DateTimeFormat("en-US", {
      dateStyle: "medium",
      timeZone: "UTC",
    }).format(parsed);
  }
  return `${new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(parsed)} UTC`;
}

export function FormattedTimestamp({
  iso,
  mode = "datetime",
}: {
  iso: string;
  mode?: "datetime" | "date";
}) {
  const isHydrated = useIsHydrated();
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return <time dateTime={iso}>{iso}</time>;
  }

  const label = isHydrated
    ? mode === "date"
      ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(parsed)
      : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(
          parsed,
        )
    : formatUtcTimestamp(iso, mode);

  return <time dateTime={iso}>{label}</time>;
}
