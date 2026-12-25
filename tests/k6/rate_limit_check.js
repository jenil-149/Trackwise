import http from "k6/http";
import { check } from "k6";

// Opt-in rate-limit verification script against an isolated/test target.
// Uses unauthenticated pairing/claim (no Gemini cost) by default.
const BACKEND_URL = (__ENV.BACKEND_URL || "http://localhost:8000").replace(/\/+$/, "");
const BURST_COUNT = Number(__ENV.BURST_COUNT || "15");

export const options = {
  vus: 1,
  iterations: 1,
};

export default function () {
  let saw429 = false;
  let validHeaders = false;

  for (let i = 0; i < BURST_COUNT; i++) {
    const res = http.post(
      `${BACKEND_URL}/api/v1/extension/pairing/claim`,
      JSON.stringify({ code_id: `k6-probe-code-id-${i}` }),
      { headers: { "Content-Type": "application/json" } },
    );

    if (res.status === 429) {
      saw429 = true;
      const retryAfter = res.headers["Retry-After"] || res.headers["retry-after"];
      const limit = res.headers["X-RateLimit-Limit"] || res.headers["x-ratelimit-limit"];
      let body = {};
      try {
        body = res.json();
      } catch (_e) {
        body = {};
      }
      validHeaders =
        Boolean(retryAfter) &&
        Boolean(limit) &&
        body.error_code === "rate_limit_exceeded" &&
        typeof body.retry_after === "number";
      break;
    }
  }

  check(null, {
    "rate limit returned 429": () => saw429,
    "429 included Retry-After, X-RateLimit-Limit, and error_code": () => validHeaders,
  });
}
