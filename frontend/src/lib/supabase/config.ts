const PLACEHOLDER_VALUES = new Set([
  "https://your-project-ref.supabase.co",
  "sb_publishable_replace_me",
]);

export function getSupabasePublicConfig(): { url: string; publishableKey: string } | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url || !publishableKey) {
    return null;
  }
  if (PLACEHOLDER_VALUES.has(url) || PLACEHOLDER_VALUES.has(publishableKey)) {
    return null;
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
  } catch {
    return null;
  }
  return { url, publishableKey };
}
