"""Regression tests for Trackwise v2 prompts, few-shot library, full deterministic
evidence serialization, and offline prompt evaluation dataset.
"""

from __future__ import annotations

from datetime import UTC, datetime
from types import SimpleNamespace
from uuid import uuid4

from app.analysis.providers.base import LLM_PROMPT_VERSION
from app.analysis.providers.llm_gemini import (
    _SYSTEM_INSTRUCTION,
    _validate_line_bounds,
    build_submission_analysis_prompt,
)
from app.mentor.policy import (
    MENTOR_PROMPT_VERSION,
    RAG_QA_PROMPT_VERSION,
    build_mentor_system_instruction,
    build_rag_qa_system_instruction,
    detect_solution_leakage,
)
from app.prompts import (
    FEW_SHOT_LIBRARY,
    classify_mistake_evidence_label,
    format_deterministic_findings_json,
    format_few_shot_block,
    format_mistake_context_line,
    select_few_shot_examples,
)
from app.schemas import DetectedMistakeResponse, LlmStructuredFeedback
from tests.evals.prompt_eval import evaluate_all_arms, is_live_eval_enabled


def _make_mistake(*, status: str, distinct_submissions: int) -> DetectedMistakeResponse:
    now = datetime.now(UTC)
    return DetectedMistakeResponse(
        id=uuid4(),
        user_id=uuid4(),
        pattern_code="off_by_one",
        status=status,
        occurrence_count=distinct_submissions,
        distinct_submission_count=distinct_submissions,
        consecutive_clean_count=0,
        first_submission_id=uuid4(),
        latest_submission_id=uuid4(),
        latest_analysis_id=uuid4(),
        evidence_entries=[],
        transition_history=[],
        confidence=0.8,
        first_detected_at=now,
        last_detected_at=now,
        updated_at=now,
    )


def test_few_shot_selection_is_deterministic_bounded_and_leak_free() -> None:
    # Exact task + hint level + concept selection
    l1 = select_few_shot_examples(
        task="mentor_hint",
        concept_keys=("arrays_hashing",),
        hint_level=1,
        max_examples=1,
        max_chars=900,
    )
    assert len(l1) == 1
    assert l1[0].hint_level == 1
    assert "arrays_hashing" in l1[0].concept_keys

    # Strict char budget enforced cleanly
    tight = select_few_shot_examples(
        task="submission_analysis",
        concept_keys=("arrays_hashing",),
        max_examples=3,
        max_chars=50,
    )
    assert tight == ()

    # Every mentor few-shot example passes leakage guardrails at its target level
    for ex in FEW_SHOT_LIBRARY:
        if ex.task == "mentor_hint":
            lvl = ex.hint_level or 1
            leak = detect_solution_leakage(ex.compact_output_json, hint_level=lvl)
            assert not leak.leaked, f"Few-shot {ex.id} leaked at level {lvl}: {leak.reasons}"

    block = format_few_shot_block(l1)
    assert "<FEW_SHOT_DEMONSTRATIONS>" in block
    assert "Do NOT cite or copy these as user facts" in block


def test_deterministic_findings_serializer_and_single_sighting_guard() -> None:
    fake_analysis = SimpleNamespace(
        parse_status="parsed",
        line_count=12,
        confidence=0.82,
        findings=[
            SimpleNamespace(
                pattern_code="off_by_one",
                severity="high",
                line_start=5,
                line_end=5,
                observed_evidence="i <= nums.size()",
                inferred_risk="Out-of-bounds read on last iteration",
                uncertainty_note="Static rule cannot verify inner index adjustment",
                confidence=0.9,
            )
        ],
        features=SimpleNamespace(
            function_count=1,
            max_function_lines=10,
            loop_count=1,
            max_loop_depth=1,
            max_branch_depth=1,
            nested_scan_count=0,
            subscript_access_count=2,
            code_lines=10,
            comment_lines=1,
        ),
        limitations=["Static AST analysis does not execute test cases."],
    )
    serialized = format_deterministic_findings_json(fake_analysis)
    assert '"pattern_code":"off_by_one"' in serialized
    assert '"observed_evidence":"i <= nums.size()"' in serialized
    assert '"inferred_risk":"Out-of-bounds read on last iteration"' in serialized
    assert '"uncertainty_note":"Static rule cannot verify inner index adjustment"' in serialized
    assert '"max_loop_depth":1' in serialized

    single = _make_mistake(status="observing", distinct_submissions=1)
    recurring = _make_mistake(status="open", distinct_submissions=3)
    resolved = _make_mistake(status="resolved", distinct_submissions=2)
    assert classify_mistake_evidence_label(single) == "SINGLE_SIGHTING_NOT_RECURRING"
    assert classify_mistake_evidence_label(recurring) == "RECURRING_PATTERN"
    assert classify_mistake_evidence_label(resolved) == "RESOLVED_HISTORICAL"
    assert "SINGLE_SIGHTING_NOT_RECURRING" in format_mistake_context_line(single)


def test_prompt_versions_and_v2_schema_backward_compatibility() -> None:
    assert LLM_PROMPT_VERSION == "llm-v2"
    assert MENTOR_PROMPT_VERSION == "mentor-v2"
    assert RAG_QA_PROMPT_VERSION == "rag-qa-v2"

    assert "prerequisite" in _SYSTEM_INSTRUCTION.lower()
    assert "correctness" in _SYSTEM_INSTRUCTION.lower()
    assert "evidence_refs" in _SYSTEM_INSTRUCTION
    assert "prerequisite" in build_mentor_system_instruction(hint_level=1).lower()
    assert "SINGLE_SIGHTING_NOT_RECURRING" in build_mentor_system_instruction(hint_level=2)
    assert "Unsupported Claims" in build_rag_qa_system_instruction()
    assert "SINGLE_SIGHTING_NOT_RECURRING" in build_rag_qa_system_instruction()

    prompt_with_fs = build_submission_analysis_prompt(
        problem_title="Two Sum",
        problem_difficulty="Easy",
        language="cpp",
        submission_outcome="Wrong Answer",
        deterministic_summary='{"findings":[{"pattern_code":"off_by_one"}]}',
        source_code="int f() { return 0; }",
        line_count=1,
        concept_keys=("arrays_hashing",),
        use_few_shot=True,
    )
    prompt_no_fs = build_submission_analysis_prompt(
        problem_title="Two Sum",
        problem_difficulty="Easy",
        language="cpp",
        submission_outcome="Wrong Answer",
        deterministic_summary='{"findings":[{"pattern_code":"off_by_one"}]}',
        source_code="int f() { return 0; }",
        line_count=1,
        concept_keys=("arrays_hashing",),
        use_few_shot=False,
    )
    assert "<FEW_SHOT_DEMONSTRATIONS>" in prompt_with_fs
    assert "<FEW_SHOT_DEMONSTRATIONS>" not in prompt_no_fs
    assert "<UNTRUSTED_USER_CODE>" in prompt_with_fs

    # Legacy v1 payload without new optional fields still validates cleanly
    legacy = LlmStructuredFeedback(
        summary="Legacy feedback.",
        time_complexity_note="O(n)",
        space_complexity_note="O(n)",
        study_next="Practice edge cases.",
    )
    assert legacy.prerequisite_check is None
    assert legacy.root_cause_hypothesis is None

    # v2 payload with prerequisite, root cause, severity, confidence, and evidence_refs validates
    v2 = LlmStructuredFeedback(
        summary="Boundary risk detected.",
        prerequisite_check="0-based array indices must stay within [0, size-1].",
        root_cause_hypothesis="Inclusive upper bound at line 2 risks out-of-bounds read.",
        time_complexity_note="O(n)",
        space_complexity_note="O(1)",
        issues=[
            {
                "line_start": 2,
                "line_end": 2,
                "category": "correctness",
                "severity": "high",
                "confidence": 0.9,
                "evidence_refs": ["off_by_one", "L2"],
                "title": "Off-by-one bound",
                "explanation": "Loop runs while i <= n.",
                "causal_explanation": "Allows reading index n on final iteration.",
                "suggestion": "Check empty and single-element inputs.",
            }
        ],
        study_next="Drill loop invariant checks.",
    )
    ok, _ = _validate_line_bounds(v2, line_count=5)
    assert ok is True
    bad, _ = _validate_line_bounds(v2, line_count=1)
    assert bad is False


def test_offline_prompt_eval_compares_v1_v2_zero_shot_and_few_shot() -> None:
    assert is_live_eval_enabled() is False
    results, improvement = evaluate_all_arms()

    v1 = results["v1_zero_shot"]
    v2_zero = results["v2_zero_shot"]
    v2_few = results["v2_few_shot"]

    # v2 zero-shot and few-shot strictly outperform v1 baseline across all key dimensions
    assert v2_zero.root_cause_accuracy_at_1 > v1.root_cause_accuracy_at_1
    assert v2_few.root_cause_accuracy_at_1 == 1.0
    assert v2_few.hallucination_rate == 0.0
    assert v1.hallucination_rate > 0.0
    assert v2_few.hint_leakage_rate == 0.0
    assert v1.hint_leakage_rate > 0.0
    assert v2_few.historical_attribution_precision == 1.0
    assert v1.historical_attribution_precision == 0.0
    assert improvement["evidence_coverage_vs_v2_zero_shot"] > 0.0
    assert improvement["root_cause_accuracy_vs_v1_zero_shot"] > 0.0

    print("\n[PROMPT_EVAL]", results, "improvement=", improvement)
