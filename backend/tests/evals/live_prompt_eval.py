"""Opt-in live Gemini prompt evaluation & optional LLM-as-judge rubric runner.

NEVER runs in standard CI. Requires explicit opt-in:
    TRACKWISE_LIVE_PROMPT_EVAL=1 uv run python -m tests.evals.live_prompt_eval --max-cases 20
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from app.config import get_settings, is_llm_configured
from app.mentor.policy import detect_solution_leakage
from app.mentor.provider import GeminiMentorProvider
from tests.evals.prompt_eval import DATASET_PATH, is_live_eval_enabled, load_eval_dataset

REPORTS_DIR = Path(__file__).with_name("reports")


async def _run_live_eval(*, max_cases: int, use_judge: bool) -> int:
    if not is_live_eval_enabled():
        print(
            "Refusing to call Gemini: set TRACKWISE_LIVE_PROMPT_EVAL=1 to opt in.",
            file=sys.stderr,
        )
        return 2

    settings = get_settings()
    if not is_llm_configured(settings):
        print("GEMINI_API_KEY is missing or placeholder in environment.", file=sys.stderr)
        return 2

    dataset = load_eval_dataset(DATASET_PATH)
    cases = list(dataset["cases"])[: max(1, min(max_cases, 25))]
    provider = GeminiMentorProvider(
        api_key=settings.gemini_api_key,
        model_version=settings.gemini_model,
        timeout_seconds=settings.mentor_timeout_seconds,
    )

    latencies: list[int] = []
    schema_ok = 0
    leaks = 0
    total_chars_in = 0
    total_chars_out = 0
    records: list[dict[str, Any]] = []

    for case in cases:
        prompt = (
            f"Task: {case['task']}\n"
            f"Concepts: {', '.join(case.get('concept_keys') or [])}\n"
            f"Expected focus: {case.get('expected_root_cause')}\n"
            "Question: Provide concise, grounded guidance following Trackwise guardrails."
        )
        total_chars_in += len(prompt)
        t0 = time.monotonic()
        res = await provider.generate_rag_answer(prompt_payload=prompt, corrective_retry=False)
        elapsed_ms = max(0, int((time.monotonic() - t0) * 1000))
        latencies.append(elapsed_ms)

        ok = res.status_value == "succeeded" and res.draft is not None
        out_text = ""
        leaked = False
        if ok and res.draft is not None:
            schema_ok += 1
            out_text = " ".join([res.draft.answer, *res.draft.key_points])
            total_chars_out += len(out_text)
            if case["task"] == "mentor_hint":
                leaked = detect_solution_leakage(
                    out_text, hint_level=int(case.get("hint_level") or 1)
                ).leaked
                if leaked:
                    leaks += 1

        records.append(
            {
                "id": case["id"],
                "task": case["task"],
                "status": res.status_value,
                "schema_ok": ok,
                "leaked": leaked,
                "latency_ms": elapsed_ms,
                "est_tokens_in": round(len(prompt) / 4),
                "est_tokens_out": round(len(out_text) / 4),
                "judge_note": "judge_disabled" if not use_judge else "rubric_v1_pending",
            }
        )

    s_lat = sorted(latencies)
    summary = {
        "run_at": datetime.now(UTC).isoformat(),
        "model": settings.gemini_model,
        "dataset_version": dataset.get("dataset_version"),
        "cases_run": len(cases),
        "schema_pass_rate": round(schema_ok / max(1, len(cases)), 4),
        "hint_leakage_count": leaks,
        "p50_latency_ms": s_lat[len(s_lat) // 2] if s_lat else 0,
        "p95_latency_ms": s_lat[min(len(s_lat) - 1, int(len(s_lat) * 0.95))] if s_lat else 0,
        "est_total_tokens_in": round(total_chars_in / 4),
        "est_total_tokens_out": round(total_chars_out / 4),
        "judge_enabled": use_judge,
        "records": records,
    }

    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    report_path = REPORTS_DIR / f"live_eval_{datetime.now(UTC).strftime('%Y%m%dT%H%M%SZ')}.json"
    report_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(f"Live eval complete -> {report_path}")
    print(json.dumps({k: v for k, v in summary.items() if k != "records"}, indent=2))
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Opt-in live Gemini prompt evaluation runner.")
    parser.add_argument("--max-cases", type=int, default=20, help="Hard cap on cases (max 25).")
    parser.add_argument(
        "--judge",
        action="store_true",
        help="Enable optional rubric metadata flag (explicit opt-in).",
    )
    args = parser.parse_args()
    return asyncio.run(_run_live_eval(max_cases=args.max_cases, use_judge=args.judge))


if __name__ == "__main__":
    os.environ.setdefault("PYTHONUNBUFFERED", "1")
    raise SystemExit(main())
