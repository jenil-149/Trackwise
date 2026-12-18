"""Deterministic Interview Readiness rubric engine (PRD Section 7.11, FR-100..FR-102).

Non-negotiable invariants:
1. Never equate Accepted submission count with interview readiness or explanation mastery.
2. Never emit a single unexplained composite hiring score.
3. Return separate dimension-level feedback across all 8 PRD 7.11 dimensions, keeping
   untested dimensions explicitly at `insufficient_evidence` (`score=None`).
4. Never persist or log raw source code; optional code input is analysed transiently via Option C.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

from app.analysis.types import AnalysisArtifact
from app.schemas import (
    ConceptMasterySummary,
    DetectedMistakeResponse,
    IndependenceStatus,
    MasteryState,
    MentorSessionResponse,
    PracticeEventResponse,
    ReadinessAssessmentRecord,
    ReadinessAssessRequest,
    ReadinessDimensionFeedback,
    ReadinessDimensionKey,
    ReadinessOverviewResponse,
    ReadinessStatus,
    SubmissionAnalysisResponse,
)

READINESS_RUBRIC_VERSION = "readiness-0.1.0"
READINESS_DISCLAIMER = (
    "Rubric-based skill assessment derived from your stored evidence and explanations, "
    "not a hiring prediction. Accepted submissions alone never satisfy explanation dimensions."
)

_DIMENSION_META: dict[ReadinessDimensionKey, tuple[str, str]] = {
    ReadinessDimensionKey.APPROACH_SELECTION: (
        "Approach selection",
        "Identifies a fitting strategy and explains why it solves the problem.",
    ),
    ReadinessDimensionKey.CORRECTNESS_REASONING: (
        "Correctness reasoning",
        "States why the algorithm works using invariants, transitions, or base cases.",
    ),
    ReadinessDimensionKey.COMPLEXITY_REASONING: (
        "Complexity reasoning",
        "Justifies time and space complexity clearly using Big-O tradeoffs.",
    ),
    ReadinessDimensionKey.EDGE_CASE_HANDLING: (
        "Edge-case handling",
        "Anticipates empty, single-element, boundary, and degenerate cases.",
    ),
    ReadinessDimensionKey.CODE_READABILITY: (
        "Code readability",
        "Maintains clear naming, shallow branching, and understandable control flow.",
    ),
    ReadinessDimensionKey.DECOMPOSITION: (
        "Decomposition",
        "Structures responsibilities cleanly into bounded functions and shallow loops.",
    ),
    ReadinessDimensionKey.INDEPENDENCE: (
        "Independence",
        "Measures reliance on hints, editorials, or external solutions during practice.",
    ),
    ReadinessDimensionKey.COMMUNICATION: (
        "Communication",
        "Explains problem reasoning in a coherent, multi-part sequence.",
    ),
}

_APPROACH_REASON_RE = re.compile(
    r"\b(because|since|so that|allows|reduces|avoids|instead of|tradeoff|using|via|maintain|"
    r"hash|map|set|two pointers?|sliding window|binary search|dfs|bfs|dp|dynamic|greedy|heap|"
    r"stack|queue|graph|tree|sort)\b",
    re.IGNORECASE,
)
_INVARIANT_RE = re.compile(
    r"\b(invariant|base case|terminat|guarantees|always holds|preserves|induct|subproblem|"
    r"monotonic|sorted|visited|loop|before|after|state|correct)\b",
    re.IGNORECASE,
)
_BIG_O_RE = re.compile(r"\bo\s*\([^)]{1,40}\)", re.IGNORECASE)
_READABILITY_PATTERNS = {"naming_clarity", "magic_number", "uninitialized_state"}
_DECOMPOSITION_PATTERNS = {"deep_nesting", "long_function", "mixed_responsibilities"}
_EDGE_PATTERNS = {"off_by_one", "boundary_condition", "missing_edge_case", "overflow_risk"}
_LOGIC_PATTERNS = {
    "off_by_one",
    "missing_base_case",
    "state_transition_error",
    "incorrect_sorting_comparator",
    "wrong_traversal_order",
}
_COMPLEXITY_PATTERNS = {"inefficient_lookup", "redundant_nested_scan"}


@dataclass(frozen=True)
class ReadinessEvaluationResult:
    dimensions: list[ReadinessDimensionFeedback]
    dimension_scores: dict[str, dict[str, Any]]
    explanation_summary: dict[str, Any]
    strengths: list[str]
    gaps: list[str]
    recommended_actions: list[str]


def _clamp_score(value: int) -> int:
    return max(0, min(4, value))


def _status_from_score(score: int) -> ReadinessStatus:
    if score >= 4:
        return ReadinessStatus.READY
    if score >= 2:
        return ReadinessStatus.DEVELOPING
    return ReadinessStatus.NEEDS_WORK


def _make_feedback(
    *,
    key: ReadinessDimensionKey,
    status: ReadinessStatus,
    score: int | None,
    evidence_count: int,
    strengths: list[str],
    gaps: list[str],
    next_action: str,
    evidence_refs: list[str],
) -> ReadinessDimensionFeedback:
    label, rubric = _DIMENSION_META[key]
    return ReadinessDimensionFeedback(
        dimension=key,
        label=label,
        rubric_description=rubric,
        status=status,
        score=score,
        evidence_count=evidence_count,
        strengths=strengths[:4],
        gaps=gaps[:4],
        recommended_next_action=next_action,
        evidence_refs=evidence_refs[:8],
    )


def evaluate_readiness_dimensions(
    *,
    practice_events: list[PracticeEventResponse],
    analyses: list[SubmissionAnalysisResponse],
    mistakes: list[DetectedMistakeResponse],
    concept_masteries: list[ConceptMasterySummary],
    mentor_sessions: list[MentorSessionResponse],
    prior_assessments: list[ReadinessAssessmentRecord],
    current_request: ReadinessAssessRequest | None = None,
    transient_artifact: AnalysisArtifact | None = None,
) -> ReadinessEvaluationResult:
    """Deterministically evaluate all 8 interview readiness dimensions from stored evidence."""
    open_mistakes = [m for m in mistakes if m.status in {"open", "reopened"}]
    open_pattern_codes = {m.pattern_code for m in open_mistakes}

    # Combine historical structured explanation summaries + current submission (if any).
    recorded_explanations: list[dict[str, Any]] = [
        dict(rec.explanation_summary)
        for rec in prior_assessments
        if isinstance(rec.explanation_summary, dict) and rec.explanation_summary
    ]
    current_summary: dict[str, Any] = {}
    if current_request is not None:
        clean_edges = [e.strip()[:160] for e in current_request.edge_cases if e and e.strip()]
        current_summary = {
            "approach_summary": (current_request.approach_summary or "").strip()[:800] or None,
            "correctness_invariant": (current_request.correctness_invariant or "").strip()[:800]
            or None,
            "time_complexity": (current_request.time_complexity or "").strip()[:160] or None,
            "space_complexity": (current_request.space_complexity or "").strip()[:160] or None,
            "edge_cases": clean_edges[:12],
            "communication_notes": (current_request.communication_notes or "").strip()[:800]
            or None,
            "code_sha256": transient_artifact.code_sha256 if transient_artifact else None,
        }
        recorded_explanations.insert(0, current_summary)

    # 1. Approach selection
    approach_texts = [
        str(ex["approach_summary"]).strip()
        for ex in recorded_explanations
        if ex.get("approach_summary")
    ]
    approach_yes = sum(1 for pe in practice_events if pe.can_explain_approach is True)
    approach_no = sum(1 for pe in practice_events if pe.can_explain_approach is False)
    proficient_concepts = sum(
        1
        for cm in concept_masteries
        if cm.mastery_state in {MasteryState.PROFICIENT, MasteryState.STRONG}
    )
    weak_concepts = sum(1 for cm in concept_masteries if cm.mastery_state == MasteryState.WEAK)
    approach_evidence_count = len(approach_texts) + approach_yes + approach_no

    if approach_evidence_count == 0:
        d_approach = _make_feedback(
            key=ReadinessDimensionKey.APPROACH_SELECTION,
            status=ReadinessStatus.INSUFFICIENT_EVIDENCE,
            score=None,
            evidence_count=0,
            strengths=[],
            gaps=["No approach explanations or reflection signals logged yet."],
            next_action="Submit an approach explanation covering why your data structure fits.",
            evidence_refs=[],
        )
    else:
        detailed_approaches = sum(
            1 for txt in approach_texts if len(txt) >= 25 and _APPROACH_REASON_RE.search(txt)
        )
        score = 2
        if detailed_approaches >= 1 or approach_yes >= 2:
            score = 3
        if (
            (detailed_approaches >= 2 or (detailed_approaches >= 1 and approach_yes >= 1))
            and approach_no == 0
            and proficient_concepts >= weak_concepts
        ):
            score = 4
        if approach_no > approach_yes or (approach_texts and detailed_approaches == 0):
            score = min(score, 1)
        score = _clamp_score(score)
        strengths = []
        gaps = []
        if detailed_approaches > 0:
            strengths.append(f"{detailed_approaches} explanation(s) justify pattern choice.")
        if approach_yes > 0:
            strengths.append(f"{approach_yes} reflection(s) confirm clear approach recall.")
        if approach_no > 0:
            gaps.append(f"{approach_no} reflection(s) marked difficulty explaining approach.")
        if approach_texts and detailed_approaches == 0:
            gaps.append("Approach summary was brief or lacked tradeoff reasoning ('why').")
        d_approach = _make_feedback(
            key=ReadinessDimensionKey.APPROACH_SELECTION,
            status=_status_from_score(score),
            score=score,
            evidence_count=approach_evidence_count,
            strengths=strengths,
            gaps=gaps,
            next_action=(
                "Explain why alternatives are slower or break constraints."
                if score < 4
                else "Keep justifying approach selection on harder transfer problems."
            ),
            evidence_refs=[
                f"explanations:{len(approach_texts)}",
                f"reflections_approach_yes:{approach_yes}",
            ],
        )

    # 2. Correctness reasoning
    invariant_texts = [
        str(ex["correctness_invariant"]).strip()
        for ex in recorded_explanations
        if ex.get("correctness_invariant")
    ]
    logic_mistakes = [m for m in open_mistakes if m.pattern_code in _LOGIC_PATTERNS]
    if not invariant_texts and not logic_mistakes:
        d_correctness = _make_feedback(
            key=ReadinessDimensionKey.CORRECTNESS_REASONING,
            status=ReadinessStatus.INSUFFICIENT_EVIDENCE,
            score=None,
            evidence_count=0,
            strengths=[],
            gaps=["No invariant or correctness proof notes recorded yet."],
            next_action=(
                "Explain what invariant holds before and after each loop or recursion step."
            ),
            evidence_refs=[],
        )
    else:
        strong_invariants = sum(
            1 for txt in invariant_texts if len(txt) >= 20 and _INVARIANT_RE.search(txt)
        )
        score = 1 if logic_mistakes or (invariant_texts and strong_invariants == 0) else 3
        if strong_invariants >= 2 and not logic_mistakes:
            score = 4
        elif not invariant_texts and logic_mistakes:
            score = 1
        score = _clamp_score(score)
        strengths = (
            [f"{strong_invariants} explanation(s) state explicit correctness invariants."]
            if strong_invariants > 0
            else []
        )
        gaps = [f"Active logic mistake pattern: {m.pattern_code}" for m in logic_mistakes[:3]]
        if invariant_texts and strong_invariants == 0:
            gaps.append("Correctness note did not articulate a clear invariant or base case.")
        if not invariant_texts:
            gaps.append("No written correctness invariant recorded yet.")
        d_correctness = _make_feedback(
            key=ReadinessDimensionKey.CORRECTNESS_REASONING,
            status=_status_from_score(score),
            score=score,
            evidence_count=len(invariant_texts) + len(logic_mistakes),
            strengths=strengths,
            gaps=gaps,
            next_action=(
                "Write a 1-sentence loop invariant or recursion base-case proof."
                if score < 4
                else "Continue verifying invariants before coding."
            ),
            evidence_refs=[
                f"invariants:{len(invariant_texts)}",
                f"open_logic_mistakes:{len(logic_mistakes)}",
            ],
        )

    # 3. Complexity reasoning
    complexity_entries = [
        (ex.get("time_complexity"), ex.get("space_complexity"))
        for ex in recorded_explanations
        if ex.get("time_complexity") or ex.get("space_complexity")
    ]
    comp_yes = sum(1 for pe in practice_events if pe.can_explain_complexity is True)
    comp_no = sum(1 for pe in practice_events if pe.can_explain_complexity is False)
    comp_mistakes = [m for m in open_mistakes if m.pattern_code in _COMPLEXITY_PATTERNS]
    comp_evidence = len(complexity_entries) + comp_yes + comp_no + len(comp_mistakes)

    if comp_evidence == 0:
        d_complexity = _make_feedback(
            key=ReadinessDimensionKey.COMPLEXITY_REASONING,
            status=ReadinessStatus.INSUFFICIENT_EVIDENCE,
            score=None,
            evidence_count=0,
            strengths=[],
            gaps=["No time or space complexity justifications logged yet."],
            next_action="State Big-O time and auxiliary space with the dominant cost factor.",
            evidence_refs=[],
        )
    else:
        complete_big_o = sum(
            1
            for t, s in complexity_entries
            if t and s and _BIG_O_RE.search(str(t)) and _BIG_O_RE.search(str(s))
        )
        score = 2
        if complete_big_o >= 1 or comp_yes >= 2:
            score = 3
        if (
            (complete_big_o >= 2 or (complete_big_o >= 1 and comp_yes >= 1))
            and not comp_mistakes
            and comp_no == 0
        ):
            score = 4
        if comp_no > comp_yes or comp_mistakes or (complexity_entries and complete_big_o == 0):
            score = min(score, 1)
        score = _clamp_score(score)
        strengths = (
            [f"{complete_big_o} explanation(s) include both O(...) time and space bounds."]
            if complete_big_o > 0
            else []
        )
        if comp_yes > 0:
            strengths.append(f"{comp_yes} reflection(s) verified complexity confidence.")
        gaps = [f"Active complexity mistake: {m.pattern_code}" for m in comp_mistakes[:2]]
        if comp_no > 0:
            gaps.append(f"{comp_no} reflection(s) flagged uncertainty in complexity analysis.")
        if complexity_entries and complete_big_o == 0:
            gaps.append("Include explicit Big-O expressions for both time and auxiliary space.")
        d_complexity = _make_feedback(
            key=ReadinessDimensionKey.COMPLEXITY_REASONING,
            status=_status_from_score(score),
            score=score,
            evidence_count=comp_evidence,
            strengths=strengths,
            gaps=gaps,
            next_action=(
                "Separate input size, auxiliary memory, and call-stack space in O(...) terms."
                if score < 4
                else "Keep checking tight upper bounds on nested iterations."
            ),
            evidence_refs=[
                f"complexity_notes:{len(complexity_entries)}",
                f"open_complexity_mistakes:{len(comp_mistakes)}",
            ],
        )

    # 4. Edge-case handling
    edge_lists = [
        ex.get("edge_cases") or [] for ex in recorded_explanations if ex.get("edge_cases")
    ]
    edge_yes = sum(1 for pe in practice_events if pe.can_explain_edge_cases is True)
    edge_no = sum(1 for pe in practice_events if pe.can_explain_edge_cases is False)
    edge_mistakes = [m for m in open_mistakes if m.pattern_code in _EDGE_PATTERNS]
    edge_evidence = len(edge_lists) + edge_yes + edge_no + len(edge_mistakes)

    if edge_evidence == 0:
        d_edge = _make_feedback(
            key=ReadinessDimensionKey.EDGE_CASE_HANDLING,
            status=ReadinessStatus.INSUFFICIENT_EVIDENCE,
            score=None,
            evidence_count=0,
            strengths=[],
            gaps=["No boundary or edge-case checks recorded yet."],
            next_action=(
                "List at least 2 boundary inputs (empty, single-element, duplicates, limits)."
            ),
            evidence_refs=[],
        )
    else:
        multi_edge = sum(1 for items in edge_lists if len(items) >= 2)
        score = 2
        if multi_edge >= 1 or edge_yes >= 2:
            score = 3
        if (
            (multi_edge >= 2 or (multi_edge >= 1 and edge_yes >= 1))
            and not edge_mistakes
            and edge_no == 0
        ):
            score = 4
        if edge_mistakes or edge_no > edge_yes or (edge_lists and multi_edge == 0):
            score = min(score, 1)
        score = _clamp_score(score)
        strengths = (
            [f"{multi_edge} submission(s) enumerate multiple boundary cases."]
            if multi_edge > 0
            else []
        )
        if edge_yes > 0:
            strengths.append(f"{edge_yes} reflection(s) confirm edge-case verification.")
        gaps = [f"Active boundary mistake: {m.pattern_code}" for m in edge_mistakes[:3]]
        if edge_no > 0:
            gaps.append(f"{edge_no} reflection(s) flagged missed edge cases.")
        if edge_lists and multi_edge == 0:
            gaps.append("Enumerate at least two distinct edge cases per problem.")
        d_edge = _make_feedback(
            key=ReadinessDimensionKey.EDGE_CASE_HANDLING,
            status=_status_from_score(score),
            score=score,
            evidence_count=edge_evidence,
            strengths=strengths,
            gaps=gaps,
            next_action=(
                "Dry-run your code on empty, 1-item, and max-constraint inputs before submitting."
                if score < 4
                else "Keep verifying index bounds and overflow constraints."
            ),
            evidence_refs=[
                f"edge_case_entries:{len(edge_lists)}",
                f"open_edge_mistakes:{len(edge_mistakes)}",
            ],
        )

    # Combine stored analyses + optional current transient AST features.
    all_parsed_features: list[tuple[Any, list[str]]] = []
    if transient_artifact is not None and transient_artifact.parse_status == "parsed":
        all_parsed_features.append(
            (
                transient_artifact.features,
                [f.pattern_code for f in transient_artifact.findings],
            )
        )
    for ana in analyses:
        if ana.parse_status == "parsed":
            all_parsed_features.append((ana.features, [f.pattern_code for f in ana.findings]))

    # 5. Code readability
    readability_mistakes = [m for m in open_mistakes if m.pattern_code in _READABILITY_PATTERNS]
    if not all_parsed_features and not readability_mistakes:
        d_readability = _make_feedback(
            key=ReadinessDimensionKey.CODE_READABILITY,
            status=ReadinessStatus.INSUFFICIENT_EVIDENCE,
            score=None,
            evidence_count=0,
            strengths=[],
            gaps=["No parsed C++ AST analyses available yet to measure naming or branch clarity."],
            next_action="Run transient AST analysis on a C++ submission or via the extension.",
            evidence_refs=[],
        )
    else:
        clean_runs = 0
        noisy_runs = 0
        for feat, f_codes in all_parsed_features:
            vague_names = len(getattr(feat, "single_letter_non_loop_identifiers", []))
            branch_depth = int(getattr(feat, "max_branch_depth", 0))
            has_finding = any(c in _READABILITY_PATTERNS for c in f_codes)
            if vague_names >= 2 or branch_depth >= 5 or has_finding:
                noisy_runs += 1
            else:
                clean_runs += 1
        score = 2
        if clean_runs >= 1 and noisy_runs == 0 and not readability_mistakes:
            score = 4 if clean_runs >= 2 else 3
        elif noisy_runs > 0 or readability_mistakes:
            score = 1
        score = _clamp_score(score)
        strengths = (
            [f"{clean_runs} AST-parsed run(s) had clear naming and shallow branching."]
            if clean_runs > 0
            else []
        )
        gaps = [f"Open readability pattern: {m.pattern_code}" for m in readability_mistakes[:3]]
        if noisy_runs > 0:
            gaps.append(
                f"{noisy_runs} analysed submission(s) had deep branches or vague variable names."
            )
        d_readability = _make_feedback(
            key=ReadinessDimensionKey.CODE_READABILITY,
            status=_status_from_score(score),
            score=score,
            evidence_count=len(all_parsed_features) + len(readability_mistakes),
            strengths=strengths,
            gaps=gaps,
            next_action=(
                "Replace non-loop single-letter variables and flatten deeply nested if/else blocks."
                if score < 4
                else "Naming clarity and control flow are clean across parsed attempts."
            ),
            evidence_refs=[
                f"parsed_analyses:{len(all_parsed_features)}",
                f"open_readability_mistakes:{len(readability_mistakes)}",
            ],
        )

    # 6. Decomposition
    decomp_mistakes = [m for m in open_mistakes if m.pattern_code in _DECOMPOSITION_PATTERNS]
    if not all_parsed_features and not decomp_mistakes:
        d_decomp = _make_feedback(
            key=ReadinessDimensionKey.DECOMPOSITION,
            status=ReadinessStatus.INSUFFICIENT_EVIDENCE,
            score=None,
            evidence_count=0,
            strengths=[],
            gaps=["No parsed AST analyses available yet to measure function size and nesting."],
            next_action="Analyse a solution to evaluate function length and loop nesting.",
            evidence_refs=[],
        )
    else:
        clean_decomp = 0
        monolithic = 0
        for feat, f_codes in all_parsed_features:
            max_lines = int(getattr(feat, "max_function_lines", 0))
            max_loop = int(getattr(feat, "max_loop_depth", 0))
            has_finding = any(c in _DECOMPOSITION_PATTERNS for c in f_codes)
            if max_lines > 45 or max_loop >= 3 or has_finding:
                monolithic += 1
            else:
                clean_decomp += 1
        score = 2
        if clean_decomp >= 1 and monolithic == 0 and not decomp_mistakes:
            score = 4 if clean_decomp >= 2 else 3
        elif monolithic > 0 or decomp_mistakes:
            score = 1
        score = _clamp_score(score)
        strengths = (
            [f"{clean_decomp} parsed solution(s) kept functions compact and nesting shallow."]
            if clean_decomp > 0
            else []
        )
        gaps = [f"Open structural pattern: {m.pattern_code}" for m in decomp_mistakes[:3]]
        if monolithic > 0:
            gaps.append(f"{monolithic} analysed run(s) exceeded 45 lines/function or depth >= 3.")
        d_decomp = _make_feedback(
            key=ReadinessDimensionKey.DECOMPOSITION,
            status=_status_from_score(score),
            score=score,
            evidence_count=len(all_parsed_features) + len(decomp_mistakes),
            strengths=strengths,
            gaps=gaps,
            next_action=(
                "Extract cohesive helper functions (e.g. validation or DFS step) to simplify loops."
                if score < 4
                else "Keep helper responsibilities focused and compact."
            ),
            evidence_refs=[
                f"parsed_analyses:{len(all_parsed_features)}",
                f"open_decomposition_mistakes:{len(decomp_mistakes)}",
            ],
        )

    # 7. Independence
    deep_mentor_sessions = [s for s in mentor_sessions if s.current_hint_level >= 4]
    indep_evidence = len(practice_events) + len(mentor_sessions)
    if indep_evidence == 0:
        d_indep = _make_feedback(
            key=ReadinessDimensionKey.INDEPENDENCE,
            status=ReadinessStatus.INSUFFICIENT_EVIDENCE,
            score=None,
            evidence_count=0,
            strengths=[],
            gaps=["No practice reflections or mentor assistance logs recorded yet."],
            next_action="Log a practice reflection indicating hints/editorial reliance.",
            evidence_refs=[],
        )
    else:
        clean_indep_count = sum(
            1
            for pe in practice_events
            if pe.independence_status == IndependenceStatus.INDEPENDENT
            and pe.hints_used_count == 0
            and not pe.editorial_viewed
            and not pe.solution_viewed
            and not pe.external_help_used
        )
        assisted_count = len(practice_events) - clean_indep_count
        total_pe = len(practice_events)
        if (total_pe == 0 and deep_mentor_sessions) or (
            total_pe > 0 and clean_indep_count == 0 and (assisted_count > 0 or deep_mentor_sessions)
        ):
            score = 1
        elif total_pe >= 2 and (clean_indep_count / total_pe) >= 0.7 and not deep_mentor_sessions:
            score = 4
        elif clean_indep_count >= 1:
            score = 3
        else:
            score = 2
        score = _clamp_score(score)
        strengths = (
            [f"{clean_indep_count} problem(s) solved completely independently."]
            if clean_indep_count > 0
            else []
        )
        gaps = []
        if assisted_count > 0:
            gaps.append(
                f"{assisted_count} problem(s) relied on hints, editorial, or external help."
            )
        if deep_mentor_sessions:
            gaps.append(
                f"{len(deep_mentor_sessions)} mentor session(s) reached Level 4–5 walkthroughs."
            )
        d_indep = _make_feedback(
            key=ReadinessDimensionKey.INDEPENDENCE,
            status=_status_from_score(score),
            score=score,
            evidence_count=indep_evidence,
            strengths=strengths,
            gaps=gaps,
            next_action=(
                "Attempt a fresh transfer problem without opening hints or editorials first."
                if score < 4
                else "Strong unassisted solve ratio; test under interview time limits."
            ),
            evidence_refs=[
                f"independent_reflections:{clean_indep_count}",
                f"mentor_sessions:{len(mentor_sessions)}",
            ],
        )

    # 8. Communication
    comm_notes = [
        str(ex["communication_notes"]).strip()
        for ex in recorded_explanations
        if ex.get("communication_notes")
    ]
    pe_notes = [pe.notes.strip() for pe in practice_events if pe.notes and pe.notes.strip()]
    structured_complete_count = sum(
        1
        for ex in recorded_explanations
        if ex.get("approach_summary")
        and ex.get("correctness_invariant")
        and ex.get("time_complexity")
        and ex.get("edge_cases")
    )
    three_part_reflections = sum(
        1
        for pe in practice_events
        if pe.can_explain_approach is True
        and pe.can_explain_complexity is True
        and pe.can_explain_edge_cases is True
    )
    comm_evidence = len(recorded_explanations) + len(pe_notes) + three_part_reflections
    if comm_evidence == 0:
        d_comm = _make_feedback(
            key=ReadinessDimensionKey.COMMUNICATION,
            status=ReadinessStatus.INSUFFICIENT_EVIDENCE,
            score=None,
            evidence_count=0,
            strengths=[],
            gaps=["No structured walkthrough or multi-part explanation logged yet."],
            next_action=(
                "Use 'Explain My Approach' to walk through strategy, invariant, "
                "complexity, and edge cases."
            ),
            evidence_refs=[],
        )
    else:
        score = 2
        if (
            structured_complete_count >= 1
            or three_part_reflections >= 2
            or (comm_notes and pe_notes)
        ):
            score = 3
        if structured_complete_count >= 2 or (
            structured_complete_count >= 1 and three_part_reflections >= 1
        ):
            score = 4
        elif not comm_notes and not pe_notes and structured_complete_count == 0:
            score = 1
        score = _clamp_score(score)
        strengths = []
        gaps = []
        if structured_complete_count > 0:
            strengths.append(
                f"{structured_complete_count} complete end-to-end explanation(s) recorded."
            )
        if three_part_reflections > 0:
            strengths.append(
                f"{three_part_reflections} practice event(s) passed all 3 explanation checks."
            )
        if structured_complete_count == 0:
            gaps.append(
                "Missing a complete 4-part walkthrough (approach + invariant + O() + edge cases)."
            )
        if open_pattern_codes:
            gaps.append("Address recurring mistakes aloud during walkthrough dry runs.")
        d_comm = _make_feedback(
            key=ReadinessDimensionKey.COMMUNICATION,
            status=_status_from_score(score),
            score=score,
            evidence_count=comm_evidence,
            strengths=strengths,
            gaps=gaps,
            next_action=(
                "Practice summarizing approach -> invariant -> complexity -> edge cases cleanly."
                if score < 4
                else "Clear structured walkthroughs recorded."
            ),
            evidence_refs=[
                f"complete_walkthroughs:{structured_complete_count}",
                f"notes_logged:{len(comm_notes) + len(pe_notes)}",
            ],
        )

    dimensions = [
        d_approach,
        d_correctness,
        d_complexity,
        d_edge,
        d_readability,
        d_decomp,
        d_indep,
        d_comm,
    ]
    dim_map = {
        d.dimension.value: {
            "status": d.status.value,
            "score": d.score,
            "evidence_count": d.evidence_count,
            "strengths": d.strengths,
            "gaps": d.gaps,
            "recommended_next_action": d.recommended_next_action,
            "evidence_refs": d.evidence_refs,
        }
        for d in dimensions
    }
    top_strengths = [s for d in dimensions for s in d.strengths[:1]][:5]
    top_gaps = [g for d in dimensions for g in d.gaps[:1]][:5]
    actions = [
        f"{d.label}: {d.recommended_next_action}"
        for d in dimensions
        if d.status in {ReadinessStatus.NEEDS_WORK, ReadinessStatus.INSUFFICIENT_EVIDENCE}
    ][:5]
    if not actions:
        actions = [d.recommended_next_action for d in dimensions[:3]]

    return ReadinessEvaluationResult(
        dimensions=dimensions,
        dimension_scores=dim_map,
        explanation_summary=current_summary,
        strengths=top_strengths,
        gaps=top_gaps,
        recommended_actions=actions,
    )


def build_readiness_overview(
    *,
    dimensions: list[ReadinessDimensionFeedback],
    assessments: list[ReadinessAssessmentRecord],
) -> ReadinessOverviewResponse:
    ready_count = sum(1 for d in dimensions if d.status == ReadinessStatus.READY)
    developing_count = sum(1 for d in dimensions if d.status == ReadinessStatus.DEVELOPING)
    needs_work_count = sum(1 for d in dimensions if d.status == ReadinessStatus.NEEDS_WORK)
    insufficient_count = sum(
        1 for d in dimensions if d.status == ReadinessStatus.INSUFFICIENT_EVIDENCE
    )
    return ReadinessOverviewResponse(
        rubric_version=READINESS_RUBRIC_VERSION,
        disclaimer=READINESS_DISCLAIMER,
        ready_count=ready_count,
        developing_count=developing_count,
        needs_work_count=needs_work_count,
        insufficient_evidence_count=insufficient_count,
        dimensions=dimensions,
        recent_assessments=assessments[:10],
        latest_assessment=assessments[0] if assessments else None,
    )
