"""Deterministic rule evaluation mapping C++ AST signals to uncertainty-framed findings."""

from __future__ import annotations

from typing import TYPE_CHECKING

from app.analysis.types import AnalysisFinding, ExtractedFeatures

if TYPE_CHECKING:
    from app.analysis.cpp_adapter import CppSignals


def evaluate_cpp_rules(
    *,
    signals: CppSignals,
    features: ExtractedFeatures,
    has_parse_errors: bool,
) -> tuple[list[AnalysisFinding], list[str], float]:
    """Evaluate AST signals into evidence-backed findings without claiming runtime correctness."""
    findings: list[AnalysisFinding] = []
    limitations: list[str] = [
        "Static AST inspection does not execute code or verify outputs against hidden test cases.",
    ]
    confidence_scale = 0.72 if has_parse_errors else 1.0

    if has_parse_errors:
        first_err = signals.parse_errors[0]
        findings.append(
            AnalysisFinding(
                finding_key=f"syntax_parse_issue:L{first_err.line}",
                pattern_code="syntax_parse_issue",
                severity="info",
                line_start=first_err.line,
                line_end=first_err.end_line,
                observed_evidence=(
                    f"Tree-sitter C++ reported {len(signals.parse_errors)} syntax diagnostic(s), "
                    f"starting at line {first_err.line}, column {first_err.column}."
                ),
                inferred_risk=(
                    "Incomplete or unclosed C++ syntax prevented full inspection below line "
                    f"{first_err.line}; code before it may still be structurally sound."
                ),
                uncertainty_note=(
                    "Check for missing braces, semicolons, or unfinished expressions near line "
                    f"{first_err.line} and re-run analysis."
                ),
                confidence=round(0.90, 3),
            )
        )
        limitations.append(
            "Partial syntax errors were detected; structural counts and risk flags "
            "have reduced confidence."
        )

    for line_start, line_end, cond_text in signals.inclusive_size_loops:
        findings.append(
            AnalysisFinding(
                finding_key=f"off_by_one:L{line_start}",
                pattern_code="off_by_one",
                severity="high",
                line_start=line_start,
                line_end=line_end,
                observed_evidence=(
                    f"Lines {line_start}-{line_end}: for-loop condition '{cond_text}' "
                    "uses '<=' against a '.size()' or '.length()' upper bound."
                ),
                inferred_risk=(
                    "Potential out-of-bounds read or write on the final iteration when "
                    "indexing a 0-based container at index equal to its size."
                ),
                uncertainty_note=(
                    "Static AST rules cannot prove whether loop body indexing adjusts by -1 "
                    "or uses a 1-indexed DP table."
                ),
                confidence=round(0.80 * confidence_scale, 3),
            )
        )

    for line_start, line_end, cond_text in signals.unsigned_size_sub_loops:
        findings.append(
            AnalysisFinding(
                finding_key=f"boundary_condition:L{line_start}",
                pattern_code="boundary_condition",
                severity="warning",
                line_start=line_start,
                line_end=line_end,
                observed_evidence=(
                    f"Lines {line_start}-{line_end}: loop condition '{cond_text}' subtracts "
                    "from '.size()' or '.length()' without an explicit signed cast."
                ),
                inferred_risk=(
                    "Possible unsigned integer underflow risk if the container is empty (size 0), "
                    "wrapping 'size() - 1' to a large positive value."
                ),
                uncertainty_note=(
                    "Cannot prove from AST alone whether an earlier empty-input guard prevents "
                    "reaching this loop when size is 0."
                ),
                confidence=round(0.76 * confidence_scale, 3),
            )
        )

    for line_start, line_end, cond_text, idents in signals.unupdated_while_loops:
        names = ", ".join(idents)
        findings.append(
            AnalysisFinding(
                finding_key=f"loop_progress_missing:L{line_start}",
                pattern_code="loop_progress_missing",
                severity="warning",
                line_start=line_start,
                line_end=line_end,
                observed_evidence=(
                    f"Lines {line_start}-{line_end}: while condition '{cond_text}' depends on "
                    f"({names}), but no update to those variables was found inside the loop body."
                ),
                inferred_risk=(
                    "Loop condition may never become false (infinite loop / TLE) or pointer/state "
                    "updates may not be written yet."
                ),
                uncertainty_note=(
                    "Updates inside helper calls or references are not tracked by static AST rules."
                ),
                confidence=round(0.75 * confidence_scale, 3),
            )
        )

    for fn in signals.functions:
        if fn.is_empty_body:
            findings.append(
                AnalysisFinding(
                    finding_key=f"incomplete_function_body:{fn.name}:L{fn.line_start}",
                    pattern_code="incomplete_function_body",
                    severity="info",
                    line_start=fn.line_start,
                    line_end=fn.line_end,
                    observed_evidence=(
                        f"Line {fn.line_start}: function '{fn.name}' signature is valid, "
                        "but its body has no executable statements yet."
                    ),
                    inferred_risk="Implementation is unfinished; logic cannot be evaluated yet.",
                    uncertainty_note=(
                        "Add the core data structure or loop invariant step, then re-analyse."
                    ),
                    confidence=round(0.92 * confidence_scale, 3),
                )
            )
            continue

        is_non_void = bool(
            fn.return_type
            and fn.return_type != "void"
            and fn.name != "main"
            and not fn.name.startswith("~")
        )
        if is_non_void and not fn.has_return_statement and not has_parse_errors:
            findings.append(
                AnalysisFinding(
                    finding_key=f"missing_return_statement:{fn.name}:L{fn.line_start}",
                    pattern_code="missing_return_statement",
                    severity="warning",
                    line_start=fn.line_start,
                    line_end=fn.line_end,
                    observed_evidence=(
                        f"Lines {fn.line_start}-{fn.line_end}: non-void function '{fn.name}' "
                        f"(returns '{fn.return_type}') has no 'return' statement."
                    ),
                    inferred_risk=(
                        "Missing return causes undefined behavior or compilation failure once "
                        "all branches are completed."
                    ),
                    uncertainty_note=(
                        "This is expected if you are still drafting the loop before writing "
                        "the final return value."
                    ),
                    confidence=round(0.84 * confidence_scale, 3),
                )
            )

        if fn.constant_subscript_lines and not fn.has_emptiness_guard:
            first_line, expr = fn.constant_subscript_lines[0]
            findings.append(
                AnalysisFinding(
                    finding_key=f"missing_edge_case:{fn.name}:L{first_line}",
                    pattern_code="missing_edge_case",
                    severity="warning",
                    line_start=first_line,
                    line_end=first_line,
                    observed_evidence=(
                        f"Line {first_line} in '{fn.name}': fixed-index access '{expr}' appears "
                        "without an observed '.empty()', '.size() == 0', or '< ' size guard "
                        "in function body."
                    ),
                    inferred_risk=(
                        "Potential out-of-bounds access on empty or singleton inputs if "
                        "constraints do not guarantee minimum input size."
                    ),
                    uncertainty_note=(
                        "Problem constraints may guarantee non-empty input, which AST-only parsing "
                        "does not verify."
                    ),
                    confidence=round(0.66 * confidence_scale, 3),
                )
            )

        if fn.is_recursive and not fn.has_early_base_return:
            findings.append(
                AnalysisFinding(
                    finding_key=f"recursion_base_case:{fn.name}:L{fn.line_start}",
                    pattern_code="recursion_base_case",
                    severity="high",
                    line_start=fn.line_start,
                    line_end=fn.line_end,
                    observed_evidence=(
                        f"Lines {fn.line_start}-{fn.line_end}: function '{fn.name}' invokes itself "
                        "recursively without an observed top-level 'if (...) return ...' guard."
                    ),
                    inferred_risk=(
                        "Possible missing or unreachable recursion termination path that could "
                        "cause stack overflow or infinite recursion."
                    ),
                    uncertainty_note=(
                        "A base guard nested inside deeper branches or loop exit conditions may "
                        "exist and not match top-level early-return detection."
                    ),
                    confidence=round(0.70 * confidence_scale, 3),
                )
            )

        if fn.line_count > 55 or fn.max_nesting >= 4 or len(fn.non_loop_single_char_vars) >= 2:
            reasons: list[str] = []
            if fn.line_count > 55:
                reasons.append(f"spans {fn.line_count} lines")
            if fn.max_nesting >= 4:
                reasons.append(f"reaches control-flow nesting depth {fn.max_nesting}")
            if len(fn.non_loop_single_char_vars) >= 2:
                sample = ", ".join(name for _, name in fn.non_loop_single_char_vars[:4])
                reasons.append(f"uses multiple single-character non-loop locals ({sample})")
            findings.append(
                AnalysisFinding(
                    finding_key=f"readability_structure:{fn.name}:L{fn.line_start}",
                    pattern_code="readability_structure",
                    severity="info",
                    line_start=fn.line_start,
                    line_end=fn.line_end,
                    observed_evidence=(
                        f"Lines {fn.line_start}-{fn.line_end} in '{fn.name}': "
                        + "; ".join(reasons)
                        + "."
                    ),
                    inferred_risk=(
                        "Reduced readability or decomposition clarity may make edge-case "
                        "walkthroughs harder during interviews."
                    ),
                    uncertainty_note=(
                        "Short helper variables can be appropriate in concise math formulas; "
                        "standard loop indices (i, j, k, n, m) are intentionally ignored."
                    ),
                    confidence=round(0.62 * confidence_scale, 3),
                )
            )

    if signals.nested_scan_spots:
        first_l, end_l, detail = signals.nested_scan_spots[0]
        findings.append(
            AnalysisFinding(
                finding_key=f"inefficient_lookup:L{first_l}",
                pattern_code="inefficient_lookup",
                severity="warning",
                line_start=first_l,
                line_end=end_l,
                observed_evidence=(
                    f"Lines {first_l}-{end_l}: observed {len(signals.nested_scan_spots)} nested "
                    f"iteration or linear scan pattern(s) ({detail})."
                ),
                inferred_risk=(
                    "Possible quadratic time complexity where a hash map/set, sorting, or "
                    "two-pointer precomputation might reduce time."
                ),
                uncertainty_note=(
                    "Nested loops are expected and optimal for 2D grid, matrix, or O(n^2) DP "
                    "problems depending on problem constraints."
                ),
                confidence=round(0.64 * confidence_scale, 3),
            )
        )

    for line_start, line_end, expr in signals.repeated_loop_call_spots:
        findings.append(
            AnalysisFinding(
                finding_key=f"repeated_computation:L{line_start}",
                pattern_code="repeated_computation",
                severity="info",
                line_start=line_start,
                line_end=line_end,
                observed_evidence=(
                    f"Line {line_start}: loop condition invokes '{expr}', which scans to null "
                    "terminator on each iteration."
                ),
                inferred_risk=(
                    "Calling linear-time length checks in loop headers can degrade O(n) loops "
                    "to O(n^2)."
                ),
                uncertainty_note=(
                    "Compiler optimization or invariant length caching may mitigate cost when "
                    "the buffer is not mutated."
                ),
                confidence=round(0.82 * confidence_scale, 3),
            )
        )

    if features.function_count == 0 and not has_parse_errors:
        limitations.append(
            "No C++ function definitions were found; snippet-level structural checks had "
            "limited context."
        )

    overall_confidence = 0.78 if not has_parse_errors else 0.48
    if features.function_count == 0 and not has_parse_errors:
        overall_confidence = 0.42
    elif findings:
        avg = sum(item.confidence for item in findings) / len(findings)
        overall_confidence = round(min(max(avg, 0.35), 0.90), 3)

    return findings, limitations, overall_confidence
