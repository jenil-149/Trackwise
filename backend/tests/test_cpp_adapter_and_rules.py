"""Unit tests for the Tree-sitter C++ adapter and deterministic rule evaluator."""

from __future__ import annotations

from app.analysis import get_language_adapter, normalize_language


def test_normalize_language_aliases() -> None:
    assert normalize_language("C++") == "cpp"
    assert normalize_language("cpp20") == "cpp"
    assert normalize_language("python3") == "python"


def test_cpp_adapter_extracts_ast_features_and_detects_risks() -> None:
    code = b"""
class Solution {
public:
    int solve(vector<int>& nums, int target) {
        int a = 0;
        int b = 1;
        int first = nums[0];
        for (int i = 0; i <= nums.size(); ++i) {
            for (int j = 0; j < nums.size() - 1; ++j) {
                if (find(nums.begin(), nums.end(), target) != nums.end()) {
                    return nums[i] + a + b + first;
                }
            }
        }
        return 0;
    }

    int recurseBad(int n) {
        return recurseBad(n - 1);
    }
};
"""
    adapter = get_language_adapter("cpp")
    result = adapter.analyse(code)

    assert result.parse_status == "parsed"
    assert result.parse_errors == []
    assert result.features.function_count == 2
    assert result.features.max_loop_depth == 2
    assert result.features.loop_count == 2
    assert result.features.recursive_functions == ["recurseBad"]
    assert result.features.has_recursion_base_case_guard is False
    assert set(result.features.single_letter_non_loop_identifiers) == {"a", "b"}

    codes = {finding.pattern_code for finding in result.findings}
    assert "off_by_one" in codes
    assert "boundary_condition" in codes
    assert "missing_edge_case" in codes
    assert "inefficient_lookup" in codes
    assert "recursion_base_case" in codes
    assert "readability_structure" in codes

    for finding in result.findings:
        assert finding.observed_evidence
        assert finding.inferred_risk
        assert finding.uncertainty_note
        assert 0.0 <= finding.confidence <= 1.0


def test_cpp_adapter_ignores_normal_loop_indices_and_valid_base_case() -> None:
    code = b"""
class Solution {
public:
    int sumPositive(const vector<int>& nums) {
        if (nums.empty()) {
            return 0;
        }
        int total = nums[0];
        for (size_t i = 1; i < nums.size(); ++i) {
            total += nums[i];
        }
        return total;
    }

    int fib(int n) {
        if (n <= 1) {
            return n;
        }
        return fib(n - 1) + fib(n - 2);
    }
};
"""
    result = get_language_adapter("c++").analyse(code)

    assert result.parse_status == "parsed"
    assert result.features.has_recursion_base_case_guard is True
    assert result.features.single_letter_non_loop_identifiers == []
    assert result.findings == []


def test_cpp_adapter_reports_syntax_errors_explicitly() -> None:
    broken = b"class Solution { public: int f(int x) { if (x > 0) { return x; } ;"
    result = get_language_adapter("cpp").analyse(broken)

    assert result.parse_status == "partial_syntax_error"
    assert len(result.parse_errors) >= 1
    codes = [f.pattern_code for f in result.findings]
    assert "syntax_parse_issue" in codes


def test_unsupported_language_returns_explicit_limitation() -> None:
    result = get_language_adapter("python").analyse(b"def solve(nums):\n    return sum(nums)\n")

    assert result.parse_status == "unsupported_language"
    assert result.findings == []
    assert any("C++" in msg for msg in result.limitations)
    assert result.confidence < 0.25
