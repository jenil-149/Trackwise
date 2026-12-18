import type { PageMetaResult } from "./types";

const LEETCODE_PROBLEM_RE = /^\/problems\/([a-z0-9-]+)(?:\/|$)/i;

export function parseLeetCodeTabUrl(rawUrl: string | undefined, rawTitle?: string): PageMetaResult {
  if (!rawUrl) {
    return { slug: null, title: null, url: null, supported: false };
  }
  try {
    const parsed = new URL(rawUrl);
    const hostOk =
      parsed.hostname === "leetcode.com" || parsed.hostname.endsWith(".leetcode.com");
    if (parsed.protocol !== "https:" || !hostOk) {
      return { slug: null, title: null, url: rawUrl, supported: false };
    }
    const match = parsed.pathname.match(LEETCODE_PROBLEM_RE);
    if (!match) {
      return { slug: null, title: null, url: rawUrl, supported: false };
    }
    const slug = match[1].toLowerCase();
    const cleanedTitle = resolveTitleForSlug(rawTitle, slug);
    return {
      slug,
      title: cleanedTitle,
      url: parsed.toString(),
      supported: true,
    };
  } catch {
    return { slug: null, title: null, url: null, supported: false };
  }
}

export function slugToTitle(slug: string): string {
  return slug
    .split("-")
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : ""))
    .join(" ");
}

function titleTokensMatchSlug(candidateTitle: string, slug: string): boolean {
  const normTitle = candidateTitle.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const normSlug = slug.toLowerCase().replace(/[^a-z0-9]+/g, "");
  if (!normTitle || !normSlug) return false;
  if (normTitle.includes(normSlug) || normSlug.includes(normTitle)) {
    return true;
  }
  const slugWords = slug
    .toLowerCase()
    .split("-")
    .filter((w) => w.length >= 2);
  if (slugWords.length === 0) return false;
  const matchedWords = slugWords.filter((w) => normTitle.includes(w));
  return matchedWords.length >= Math.max(1, Math.ceil(slugWords.length * 0.5));
}

export function resolveTitleForSlug(rawTitle: string | undefined, slug: string): string {
  if (rawTitle && rawTitle.trim()) {
    const stripped = rawTitle
      .replace(/\s*[-|]\s*LeetCode.*$/i, "")
      .replace(/^\d+\.\s*/, "")
      .trim();
    // Guard against stale document.title left over from an earlier SPA route.
    if (stripped && titleTokensMatchSlug(stripped, slug)) {
      return stripped;
    }
  }
  return slugToTitle(slug);
}

export function cleanProblemTitle(rawTitle: string | undefined, slug: string): string {
  return resolveTitleForSlug(rawTitle, slug);
}

export function normalizeEditorLanguage(rawLang: string | undefined): string {
  const cleaned = (rawLang ?? "").trim().toLowerCase();
  if (!cleaned) return "cpp";
  if (cleaned === "c++" || cleaned === "cpp" || cleaned === "cxx") return "cpp";
  if (cleaned === "python3" || cleaned === "python") return "python";
  if (cleaned === "typescript") return "typescript";
  if (cleaned === "javascript") return "javascript";
  if (cleaned === "java") return "java";
  return cleaned.slice(0, 32);
}

export function validateApiBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/$/, "");
  const parsed = new URL(trimmed);
  const isLocal = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLocal)) {
    throw new Error("API URL must use HTTPS (HTTP is allowed only for localhost/127.0.0.1).");
  }
  return parsed.toString().replace(/\/$/, "");
}

export function isAllowedPageOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    return (
      parsed.protocol === "https:" &&
      (parsed.hostname === "leetcode.com" || parsed.hostname.endsWith(".leetcode.com"))
    );
  } catch {
    return false;
  }
}
