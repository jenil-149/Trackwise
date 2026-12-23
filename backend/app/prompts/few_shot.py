"""Task-specific, token-bounded few-shot example library for Trackwise LLM workflows.

Examples demonstrate evidence grounding, prerequisite reasoning, causal restraint,
and hint-level compliance. They are NEVER user evidence and must never be cited.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Literal

FewShotTask = Literal["submission_analysis", "mentor_hint", "rag_qa"]

DEFAULT_MAX_FEW_SHOT_CHARS = 1200


@dataclass(frozen=True)
class FewShotExample:
    id: str
    task: FewShotTask
    concept_keys: tuple[str, ...]
    hint_level: int | None
    compact_input: str
    compact_output_json: str

    @property
    def char_cost(self) -> int:
        return len(self.compact_input) + len(self.compact_output_json) + 24


FEW_SHOT_LIBRARY: tuple[FewShotExample, ...] = (
    # --- Submission Analysis (correctness & root cause before style) ---
    FewShotExample(
        id="sub-off-by-one-cpp",
        task="submission_analysis",
        concept_keys=("arrays_hashing", "two_pointers", "binary_search"),
        hint_level=None,
        compact_input=(
            "outcome=Wrong Answer; finding=off_by_one L5-L5 "
            "observed='i <= nums.size()' risk='out-of-bounds read'"
        ),
        compact_output_json=(
            '{"prerequisite_check":"0-based container bounds require indices in [0, size-1].",'
            '"root_cause_hypothesis":"Loop condition at L5 allows index == size, risking UB/WA.",'
            '"issues":[{"line_start":5,"line_end":5,"category":"correctness",'
            '"severity":"high","confidence":0.9,'
            '"evidence_refs":["off_by_one","L5-L5"],'
            '"title":"Inclusive upper bound on 0-based container",'
            '"explanation":"Iterating with <= accesses one past the last valid element.",'
            '"causal_explanation":"Past-the-end read directly explains invalid comparison/WA.",'
            '"suggestion":"Verify loop termination invariant against size == 0 and size == 1."}]}'
        ),
    ),
    FewShotExample(
        id="sub-nested-scan-tle",
        task="submission_analysis",
        concept_keys=("arrays_hashing", "sliding_window", "hash_map"),
        hint_level=None,
        compact_input=(
            "outcome=Time Limit Exceeded; finding=inefficient_lookup L4-L8 "
            "observed='linear search inside loop' max_loop_depth=2"
        ),
        compact_output_json=(
            '{"prerequisite_check":"Check whether membership lookup can be O(1) via hash map.",'
            '"root_cause_hypothesis":"Nested linear scan produces O(n^2) growth under large n.",'
            '"issues":[{"line_start":4,"line_end":8,"category":"complexity",'
            '"severity":"high","confidence":0.85,'
            '"evidence_refs":["inefficient_lookup","L4-L8"],'
            '"title":"Quadratic lookup inside outer loop",'
            '"explanation":"Repeated linear scan scales poorly as input size grows.",'
            '"causal_explanation":"Quadratic time likely triggers TLE when n >= 10^4.",'
            '"suggestion":"Pre-index seen values in a structure with faster lookup."}]}'
        ),
    ),
    FewShotExample(
        id="sub-accepted-no-speculation",
        task="submission_analysis",
        concept_keys=(),
        hint_level=None,
        compact_input=("outcome=Accepted; findings=[]; lines=12; max_loop_depth=1"),
        compact_output_json=(
            '{"prerequisite_check":"No static prerequisite violation observed in AST.",'
            '"root_cause_hypothesis":"No correctness bug evidenced; passing tests do not prove '
            'edge-case optimality.",'
            '"issues":[]}'
        ),
    ),
    # --- Progressive Mentor Hints (zero solution leakage at L1-L3) ---
    FewShotExample(
        id="hint-l1-arrays",
        task="mentor_hint",
        concept_keys=("arrays_hashing", "two_pointers"),
        hint_level=1,
        compact_input="level=1; problem=Two Sum; outcome=Wrong Answer; mistake=none",
        compact_output_json=(
            '{"summary":"Identify what information lets you verify pairs in one pass.",'
            '"hint":"- Think about the relationship between the current value and its target '
            'complement.\\n- Ask whether you need to rescan earlier elements each step.",'
            '"cited_chunk_ids":[],"uncertainties":["Exact failing test case not provided."],'
            '"next_step_question":"What value would you want to check for quickly at index i?",'
            '"solution_revealed":false}'
        ),
    ),
    FewShotExample(
        id="hint-l2-boundary",
        task="mentor_hint",
        concept_keys=("binary_search", "sliding_window", "arrays_hashing"),
        hint_level=2,
        compact_input=("level=2; finding=off_by_one L6; history=SINGLE_SIGHTING_NOT_RECURRING"),
        compact_output_json=(
            '{"summary":"Check search-space boundaries before adjusting pointer updates.",'
            '"hint":"- First confirm whether your interval is closed [l, r] or half-open [l, r).\\n'
            "- Trace a 1-element input to spot an off-by-one stop condition.\\n"
            '- Note: one prior boundary sighting is not yet a recurring weakness.",'
            '"cited_chunk_ids":[],"uncertainties":["Full failing input is unavailable."],'
            '"next_step_question":"For [5], what happens to your bounds after one iteration?",'
            '"solution_revealed":false}'
        ),
    ),
    FewShotExample(
        id="hint-l3-dp",
        task="mentor_hint",
        concept_keys=("dynamic_programming",),
        hint_level=3,
        compact_input="level=3; concept=dynamic_programming; outcome=Wrong Answer",
        compact_output_json=(
            '{"summary":"Verify subproblem state definition and base-case initialization first.",'
            '"hint":"- State in plain English what each table entry represents before updating.\\n'
            "- Confirm base cases cover empty/zero capacity independently of the loop.\\n"
            '- Check update order so you do not reuse the same item twice unintentionally.",'
            '"cited_chunk_ids":[],"uncertainties":["Target problem constraints not supplied."],'
            '"next_step_question":"Does your state depend only on strictly smaller subproblems?",'
            '"solution_revealed":false}'
        ),
    ),
    # --- Grounded RAG Q&A (distinguishing evidence, history, inference, unsupported) ---
    FewShotExample(
        id="rag-single-vs-recurring",
        task="rag_qa",
        concept_keys=(),
        hint_level=None,
        compact_input=(
            "question=Is off_by_one a recurring weakness? "
            "mistake=off_by_one status=observing distinct_submissions=1"
        ),
        compact_output_json=(
            '{"answer":"Not yet: observed evidence shows only 1 submission with off_by_one '
            '(observing), so it cannot be classified as a recurring weakness.",'
            '"key_points":["Observed: 1 sighting in history (status=observing).",'
            '"Unsupported: claiming a habit from a single attempt."],'
            '"cited_chunk_ids":[],'
            '"uncertainties":["Additional attempts are needed to confirm recurrence."],'
            '"follow_up_question":"Would you like a boundary-check drill on your latest attempt?"}'
        ),
    ),
    FewShotExample(
        id="rag-unsupported-claim",
        task="rag_qa",
        concept_keys=("graphs", "trees"),
        hint_level=None,
        compact_input="question=How strong am I at graphs? mastery=insufficient_evidence",
        compact_output_json=(
            '{"answer":"There is insufficient stored evidence to judge graph mastery yet; '
            'no verified graph reflections exist in your current history.",'
            '"key_points":["Observed: graph mastery is insufficient_evidence.",'
            '"Hypothesis: none warranted without attempts and reflections."],'
            '"cited_chunk_ids":[],'
            '"uncertainties":["No verified graph submissions or reflections available."],'
            '"follow_up_question":"Want to log a reflection after trying one BFS/DFS problem?"}'
        ),
    ),
)


def select_few_shot_examples(
    *,
    task: FewShotTask,
    concept_keys: Sequence[str] = (),
    hint_level: int | None = None,
    max_examples: int = 2,
    max_chars: int = DEFAULT_MAX_FEW_SHOT_CHARS,
) -> tuple[FewShotExample, ...]:
    """Deterministically select compact, relevant few-shot examples within a char budget."""
    if max_examples <= 0 or max_chars <= 0:
        return ()

    wanted_concepts = {c.strip().lower() for c in concept_keys if c and c.strip()}
    candidates: list[tuple[int, int, str, FewShotExample]] = []

    for ex in FEW_SHOT_LIBRARY:
        if ex.task != task:
            continue
        score = 1
        if task == "mentor_hint" and hint_level is not None:
            if ex.hint_level == hint_level:
                score += 10
            elif ex.hint_level is not None and abs(ex.hint_level - hint_level) == 1:
                score += 4
        if ex.concept_keys and wanted_concepts:
            overlap = len(wanted_concepts.intersection(ex.concept_keys))
            score += overlap * 5
        elif not ex.concept_keys:
            # General examples act as clean fallback without dominating exact matches.
            score += 2
        candidates.append((-score, ex.char_cost, ex.id, ex))

    candidates.sort()

    selected: list[FewShotExample] = []
    used_chars = 0
    for _neg_score, cost, _eid, ex in candidates:
        if len(selected) >= max_examples:
            break
        if selected and used_chars + cost > max_chars:
            continue
        if not selected and cost > max_chars:
            continue
        selected.append(ex)
        used_chars += cost

    return tuple(selected)


def format_few_shot_block(examples: Sequence[FewShotExample]) -> str:
    """Format selected examples as non-evidential reasoning/output demonstrations."""
    if not examples:
        return ""
    lines = [
        "<FEW_SHOT_DEMONSTRATIONS>",
        "Follow reasoning rigor and JSON style below. Do NOT cite or copy these as user facts:",
    ]
    for ex in examples:
        lines.append(f"Example ({ex.id}):")
        lines.append(f"  Input: {ex.compact_input}")
        lines.append(f"  Output: {ex.compact_output_json}")
    lines.append("</FEW_SHOT_DEMONSTRATIONS>")
    return "\n".join(lines)
