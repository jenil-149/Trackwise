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


def test_cpp_adapter_detects_incomplete_body_missing_return_and_stalled_while_loop() -> None:
    empty_fn = b"class Solution { public: int solve(vector<int>& nums) { /* todo */ } };"
    empty_res = get_language_adapter("cpp").analyse(empty_fn)
    assert "incomplete_function_body" in {f.pattern_code for f in empty_res.findings}

    stalled = b"""
class Solution {
public:
    int twoPointer(vector<int>& nums, int target) {
        int left = 0, right = nums.size() - 1;
        while (left < right) {
            if (nums[left] + nums[right] == target) {
                return left;
            }
        }
    }
};
"""
    stalled_res = get_language_adapter("cpp").analyse(stalled)
    stalled_codes = {f.pattern_code for f in stalled_res.findings}
    assert "loop_progress_missing" in stalled_codes
    assert "missing_return_statement" in stalled_codes

    valid_while = b"""
class Solution {
public:
    int twoPointerOk(vector<int>& nums, int target) {
        int left = 0, right = static_cast<int>(nums.size()) - 1;
        while (left < right) {
            int sum = nums[left] + nums[right];
            if (sum == target) return left;
            if (sum < target) ++left;
            else --right;
        }
        return -1;
    }
};
"""
    ok_res = get_language_adapter("cpp").analyse(valid_while)
    assert "loop_progress_missing" not in {f.pattern_code for f in ok_res.findings}
    assert "missing_return_statement" not in {f.pattern_code for f in ok_res.findings}


def test_deeply_nested_cpp_does_not_raise_recursion_error() -> None:
    nested_if = b"int f() { " + b"if (1) " * 1100 + b"return 1; }"
    assert len(nested_if) < 65_536
    res = get_language_adapter("cpp").analyse(nested_if)
    assert res.line_count >= 1
    assert res.features.max_branch_depth >= 1000

    nested_blocks = b"int g() { " + b"{ " * 2000 + b"return 0;" + b" }" * 2000 + b" }"
    assert len(nested_blocks) < 65_536
    res2 = get_language_adapter("cpp").analyse(nested_blocks)
    assert res2.line_count >= 1
