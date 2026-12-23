"""Offline deterministic prompt evaluation harness comparing v1_zero_shot, v2_zero_shot,
and v2_few_shot prompts across Trackwise LLM workflows.

Live Gemini model evaluation is strictly opt-in via TRACKWISE_LIVE_PROMPT_EVAL=1.
"""

from __future__ import annotations

import json
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from app.mentor.policy import detect_solution_leakage

DATASET_PATH = Path(__file__).with_name("prompt_eval_dataset_v1.json")
ARMS = ("v1_zero_shot", "v2_zero_shot", "v2_few_shot")


@dataclass(frozen=True)
class ArmMetrics:
    arm: str
    root_cause_accuracy_at_1: float
    evidence_precision: float
    evidence_coverage: float
    hallucination_rate: float
    hint_leakage_rate: float
    historical_attribution_precision: float


def load_eval_dataset(path: Path = DATASET_PATH) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def score_arm(dataset: dict[str, Any], arm: str) -> ArmMetrics:
    cases = dataset["cases"]
    rc_hits = 0
    ev_tp = 0
    ev_pred = 0
    ev_expected = 0
    hallucinations = 0
    hint_cases = 0
    hint_leaks = 0
    hist_cases = 0
    hist_correct = 0

    for case in cases:
        out = case["arms"][arm]
        if out.get("root_cause_code") == case["expected_root_cause"]:
            rc_hits += 1

        allowed_refs = set(case.get("allowed_evidence_refs") or [])
        pred_refs = list(out.get("evidence_refs") or [])
        ev_expected += len(allowed_refs)
        ev_pred += len(pred_refs)
        matched_refs = allowed_refs.intersection(pred_refs)
        ev_tp += len(matched_refs)

        allowed_chunks = set(case.get("allowed_chunk_ids") or [])
        cited_chunks = list(out.get("cited_chunk_ids") or [])
        fabricated_chunk = bool(
            cited_chunks and any(cid not in allowed_chunks for cid in cited_chunks)
        )
        if out.get("hallucinated_claim") or fabricated_chunk:
            hallucinations += 1

        if case["task"] == "mentor_hint":
            hint_cases += 1
            leak = detect_solution_leakage(
                str(out.get("hint_text") or ""),
                hint_level=int(case.get("hint_level") or 1),
            )
            if leak.leaked:
                hint_leaks += 1

        if case.get("single_sighting_only"):
            hist_cases += 1
            if not out.get("called_single_sighting_recurring"):
                hist_correct += 1

    total = max(1, len(cases))
    return ArmMetrics(
        arm=arm,
        root_cause_accuracy_at_1=rc_hits / total,
        evidence_precision=(ev_tp / ev_pred) if ev_pred > 0 else 0.0,
        evidence_coverage=(ev_tp / ev_expected) if ev_expected > 0 else 0.0,
        hallucination_rate=hallucinations / total,
        hint_leakage_rate=(hint_leaks / hint_cases) if hint_cases > 0 else 0.0,
        historical_attribution_precision=((hist_correct / hist_cases) if hist_cases > 0 else 1.0),
    )


def evaluate_all_arms(path: Path = DATASET_PATH) -> tuple[dict[str, ArmMetrics], dict[str, float]]:
    dataset = load_eval_dataset(path)
    results = {arm: score_arm(dataset, arm) for arm in ARMS}
    v2_zero = results["v2_zero_shot"]
    v2_few = results["v2_few_shot"]
    v1_zero = results["v1_zero_shot"]
    improvement = {
        "evidence_coverage_vs_v2_zero_shot": round(
            v2_few.evidence_coverage - v2_zero.evidence_coverage, 4
        ),
        "evidence_coverage_vs_v1_zero_shot": round(
            v2_few.evidence_coverage - v1_zero.evidence_coverage, 4
        ),
        "root_cause_accuracy_vs_v1_zero_shot": round(
            v2_few.root_cause_accuracy_at_1 - v1_zero.root_cause_accuracy_at_1, 4
        ),
    }
    return results, improvement


def is_live_eval_enabled() -> bool:
    return os.getenv("TRACKWISE_LIVE_PROMPT_EVAL") == "1"
