"""C++ Tree-sitter AST parser and deterministic feature/signal extractor."""

from __future__ import annotations

import hashlib
from dataclasses import dataclass, field

import tree_sitter
import tree_sitter_cpp

from app.analysis.rules import evaluate_cpp_rules
from app.analysis.types import (
    ANALYSER_VERSION,
    RULE_SET_VERSION,
    AnalysisArtifact,
    ExtractedFeatures,
    ParseDiagnostic,
)

_CPP_LANGUAGE = tree_sitter.Language(tree_sitter_cpp.language())

_LOOP_NODES = frozenset({"for_statement", "for_range_loop", "while_statement", "do_statement"})
_NESTING_NODES = _LOOP_NODES | frozenset({"if_statement", "switch_statement"})
_IGNORED_SINGLE_CHAR_NAMES = frozenset({"i", "j", "k", "n", "m", "x", "y"})
_SCAN_FUNCTIONS = frozenset({"find", "count", "count_if", "find_if"})
_EXPENSIVE_LOOP_CALLS = frozenset({"strlen"})


@dataclass
class CppFunctionSignal:
    name: str
    line_start: int
    line_end: int
    line_count: int
    max_nesting: int
    return_type: str = ""
    has_return_statement: bool = False
    is_empty_body: bool = False
    is_recursive: bool = False
    has_early_base_return: bool = False
    constant_subscript_lines: list[tuple[int, str]] = field(default_factory=list)
    has_emptiness_guard: bool = False
    non_loop_single_char_vars: list[tuple[int, str]] = field(default_factory=list)


@dataclass
class CppSignals:
    parse_errors: list[ParseDiagnostic] = field(default_factory=list)
    functions: list[CppFunctionSignal] = field(default_factory=list)
    inclusive_size_loops: list[tuple[int, int, str]] = field(default_factory=list)
    unsigned_size_sub_loops: list[tuple[int, int, str]] = field(default_factory=list)
    unupdated_while_loops: list[tuple[int, int, str, list[str]]] = field(default_factory=list)
    nested_scan_spots: list[tuple[int, int, str]] = field(default_factory=list)
    repeated_loop_call_spots: list[tuple[int, int, str]] = field(default_factory=list)
    max_loop_depth: int = 0
    loop_count: int = 0
    max_branch_depth: int = 0
    subscript_access_count: int = 0
    comment_lines: int = 0
    code_lines: int = 0


def _node_text(node: tree_sitter.Node) -> str:
    return node.text.decode("utf-8", errors="replace").strip() if node.text else ""


def _extract_function_name(func_node: tree_sitter.Node) -> str:
    declarator = func_node.child_by_field_name("declarator")
    stack = [declarator] if declarator is not None else []
    while stack:
        cur = stack.pop()
        if cur.type == "function_declarator":
            inner = cur.child_by_field_name("declarator")
            if inner is not None:
                text = _node_text(inner)
                if text:
                    return text.split("::")[-1]
        for child in reversed(cur.children):
            stack.append(child)
    return "anonymous_function"


def _is_size_call(node: tree_sitter.Node) -> bool:
    if node.type != "call_expression":
        return False
    fn = node.child_by_field_name("function")
    if fn is None:
        return False
    if fn.type == "field_expression":
        field_node = fn.child_by_field_name("field")
        return _node_text(field_node) in {"size", "length"} if field_node else False
    return False


def _subtree_has_size_call(node: tree_sitter.Node) -> bool:
    stack = [node]
    while stack:
        current = stack.pop()
        if _is_size_call(current):
            return True
        stack.extend(current.children)
    return False


def _subtree_has_cast_to_signed(node: tree_sitter.Node) -> bool:
    text = _node_text(node)
    return "(int)" in text or "static_cast<int>" in text or "static_cast<long" in text


def _call_function_name(node: tree_sitter.Node) -> str | None:
    if node.type != "call_expression":
        return None
    fn = node.child_by_field_name("function")
    if fn is None:
        return None
    if fn.type in {"identifier", "field_identifier"}:
        return _node_text(fn)
    if fn.type == "qualified_identifier":
        return _node_text(fn).split("::")[-1]
    if fn.type == "field_expression":
        field_node = fn.child_by_field_name("field")
        return _node_text(field_node) if field_node else None
    return None


def _has_emptiness_guard(func_body: tree_sitter.Node) -> bool:
    text = _node_text(func_body)
    return (
        ".empty()" in text
        or ".size() == 0" in text
        or ".size() < " in text
        or ".length() == 0" in text
        or "nullptr" in text
    )


def _has_early_base_return(func_body: tree_sitter.Node, func_name: str) -> bool:
    """Detect an early conditional return that does not invoke the recursive function."""
    for stmt in func_body.children:
        if stmt.type != "if_statement":
            continue
        consequence = stmt.child_by_field_name("consequence")
        if consequence is None:
            continue
        conseq_text = _node_text(consequence)
        if "return" in conseq_text and f"{func_name}(" not in conseq_text:
            return True
    return False


def _collect_declared_names(decl_node: tree_sitter.Node) -> list[str]:
    names: list[str] = []
    for child in decl_node.children:
        if child.type == "init_declarator":
            ident = child.child_by_field_name("declarator")
            if ident is not None and ident.type == "identifier":
                names.append(_node_text(ident))
        elif child.type == "identifier":
            names.append(_node_text(child))
    return names


_IGNORED_COND_IDENTS = frozenset({"true", "false", "nullptr", "NULL", "size", "length", "empty"})


def _has_fallback_return(body: tree_sitter.Node) -> bool:
    """Return True if the function body has a top-level return or covering if/else return."""
    for child in body.children:
        if child.type == "return_statement":
            return True
        if child.type == "if_statement":
            cons = child.child_by_field_name("consequence")
            alt = child.child_by_field_name("alternative")
            if (
                cons is not None
                and alt is not None
                and _subtree_has_return(cons)
                and _subtree_has_return(alt)
            ):
                return True
    return False


def _subtree_has_return(node: tree_sitter.Node) -> bool:
    stack = [node]
    while stack:
        current = stack.pop()
        if current.type == "return_statement":
            return True
        stack.extend(current.children)
    return False


def _body_is_empty(body: tree_sitter.Node | None) -> bool:
    if body is None:
        return True
    return not any(c.type not in {"{", "}", "comment"} for c in body.children)


def _inspect_while_loop_progress(loop_node: tree_sitter.Node, signals: CppSignals) -> None:
    """Flag while(cond) loops where none of the condition identifiers are mutated in the body."""
    if loop_node.type != "while_statement":
        return
    cond = loop_node.child_by_field_name("condition")
    body = loop_node.child_by_field_name("body")
    if cond is None or body is None:
        return

    cond_idents: list[str] = []
    seen: set[str] = set()
    stack = [cond]
    while stack:
        cur = stack.pop()
        if cur.type == "identifier":
            name = _node_text(cur)
            if name and name not in _IGNORED_COND_IDENTS and name not in seen:
                seen.add(name)
                cond_idents.append(name)
        elif cur.type == "field_expression":
            arg = cur.child_by_field_name("argument")
            if arg is not None:
                stack.append(arg)
        else:
            stack.extend(cur.children)

    if not cond_idents:
        return

    # Consider an identifier progressed if mutated via =/+=/-=/++/-- or method call (e.g. q.pop()).
    mutated = False
    body_stack = [body]
    while body_stack and not mutated:
        cur = body_stack.pop()
        if cur.type in {"update_expression", "assignment_expression"}:
            target = (
                cur.child_by_field_name("left")
                if cur.type == "assignment_expression"
                else cur.child_by_field_name("argument")
            )
            if target is not None:
                target_text = _node_text(target)
                if any(
                    target_text == name or target_text.startswith((f"{name}.", f"{name}->"))
                    for name in cond_idents
                ):
                    mutated = True
                    break
        elif cur.type == "call_expression":
            fn_node = cur.child_by_field_name("function")
            if fn_node is not None and fn_node.type == "field_expression":
                recv = fn_node.child_by_field_name("argument")
                if recv is not None and _node_text(recv) in seen:
                    mutated = True
                    break
        elif cur.type == "return_statement" and len(cond_idents) == 1:
            # Skip simple single-guard loops that only return? No, still check mutation.
            pass
        body_stack.extend(cur.children)

    if not mutated:
        signals.unupdated_while_loops.append(
            (
                loop_node.start_point.row + 1,
                loop_node.end_point.row + 1,
                _node_text(cond)[:120],
                cond_idents[:4],
            )
        )


def _inspect_for_condition(loop_node: tree_sitter.Node, signals: CppSignals) -> None:
    if loop_node.type != "for_statement":
        return
    cond = loop_node.child_by_field_name("condition")
    if cond is None:
        return

    line_start = loop_node.start_point.row + 1
    line_end = loop_node.end_point.row + 1
    cond_text = _node_text(cond)

    # Walk expressions in loop condition
    stack = [cond]
    while stack:
        node = stack.pop()
        if node.type == "binary_expression":
            op_node = node.child_by_field_name("operator")
            left = node.child_by_field_name("left")
            right = node.child_by_field_name("right")
            op = _node_text(op_node) if op_node else ""
            if op == "<=" and right is not None and _subtree_has_size_call(right):
                signals.inclusive_size_loops.append((line_start, line_end, cond_text[:120]))
            if (
                op in {"<", "<="}
                and right is not None
                and right.type == "binary_expression"
                and _node_text(right.child_by_field_name("operator")) == "-"
                if right.child_by_field_name("operator")
                else False
            ):
                r_left = right.child_by_field_name("left")
                if (
                    r_left is not None
                    and _subtree_has_size_call(r_left)
                    and not _subtree_has_cast_to_signed(cond)
                ):
                    signals.unsigned_size_sub_loops.append((line_start, line_end, cond_text[:120]))
            if left is not None:
                stack.append(left)
            if right is not None:
                stack.append(right)
            continue

        if node.type == "call_expression":
            fn_name = _call_function_name(node)
            if fn_name in _EXPENSIVE_LOOP_CALLS:
                signals.repeated_loop_call_spots.append(
                    (node.start_point.row + 1, line_end, _node_text(node)[:80])
                )

        stack.extend(node.children)


def _walk_tree(root: tree_sitter.Node) -> CppSignals:
    signals = CppSignals()
    # Explicit stack prevents RecursionError on deeply nested C++ under the 64 KiB cap.
    stack: list[tuple[tree_sitter.Node, int, int, bool, CppFunctionSignal | None]] = [
        (root, 0, 0, False, None)
    ]

    while stack:
        node, loop_depth, branch_depth, in_loop_header, current_fn = stack.pop()
        if (node.type == "ERROR" or node.is_missing) and len(signals.parse_errors) < 10:
            line = node.start_point.row + 1
            col = node.start_point.column + 1
            end_line = node.end_point.row + 1
            hint = _node_text(node).splitlines()[0][:80] if _node_text(node) else node.type
            msg = (
                f"Missing syntax token near line {line}, column {col}."
                if node.is_missing
                else f"Syntax parse error near line {line}, column {col}."
            )
            signals.parse_errors.append(
                ParseDiagnostic(
                    line=line,
                    column=col,
                    end_line=max(end_line, line),
                    message=msg,
                    snippet_hint=hint,
                )
            )
            continue

        if node.type == "comment":
            signals.comment_lines += node.end_point.row - node.start_point.row + 1
            continue

        fn_ctx = current_fn
        if node.type == "function_definition":
            fn_name = _extract_function_name(node)
            fn_start = node.start_point.row + 1
            fn_end = node.end_point.row + 1
            body = node.child_by_field_name("body")
            ret_node = node.child_by_field_name("type")
            fn_ctx = CppFunctionSignal(
                name=fn_name,
                line_start=fn_start,
                line_end=fn_end,
                line_count=fn_end - fn_start + 1,
                max_nesting=0,
                return_type=_node_text(ret_node) if ret_node is not None else "",
                has_return_statement=_has_fallback_return(body) if body is not None else False,
                is_empty_body=_body_is_empty(body),
                has_emptiness_guard=_has_emptiness_guard(body) if body is not None else False,
                has_early_base_return=(
                    _has_early_base_return(body, fn_name) if body is not None else False
                ),
            )
            signals.functions.append(fn_ctx)

        next_loop_depth = loop_depth
        next_branch_depth = branch_depth
        if node.type in _LOOP_NODES:
            signals.loop_count += 1
            next_loop_depth = loop_depth + 1
            signals.max_loop_depth = max(signals.max_loop_depth, next_loop_depth)
            _inspect_for_condition(node, signals)
            _inspect_while_loop_progress(node, signals)
            if next_loop_depth == 2:
                signals.nested_scan_spots.append(
                    (
                        node.start_point.row + 1,
                        node.end_point.row + 1,
                        "Nested loop structure (loop depth >= 2).",
                    )
                )
        if node.type in _NESTING_NODES:
            next_branch_depth = branch_depth + 1
            signals.max_branch_depth = max(signals.max_branch_depth, next_branch_depth)
            if fn_ctx is not None:
                fn_ctx.max_nesting = max(fn_ctx.max_nesting, next_branch_depth)

        if node.type == "subscript_expression":
            signals.subscript_access_count += 1
            arg_list = node.child_by_field_name("indices") or node.child_by_field_name("index")
            if arg_list is None:
                for ch in node.children:
                    if ch.type == "subscript_argument_list":
                        arg_list = ch
                        break
            if arg_list is not None and fn_ctx is not None:
                index_text = _node_text(arg_list).strip("[] ")
                if index_text in {"0", "1"}:
                    fn_ctx.constant_subscript_lines.append(
                        (node.start_point.row + 1, _node_text(node)[:80])
                    )

        if node.type == "call_expression":
            fn_name = _call_function_name(node)
            if fn_ctx is not None and fn_name == fn_ctx.name:
                fn_ctx.is_recursive = True
            if loop_depth >= 1 and fn_name in _SCAN_FUNCTIONS and "begin()" in _node_text(node):
                signals.nested_scan_spots.append(
                    (
                        node.start_point.row + 1,
                        node.end_point.row + 1,
                        f"Range scan '{fn_name}(...)' inside loop.",
                    )
                )

        if (
            node.type == "declaration"
            and fn_ctx is not None
            and not in_loop_header
            and loop_depth == 0
        ):
            for var_name in _collect_declared_names(node):
                if len(var_name) == 1 and var_name not in _IGNORED_SINGLE_CHAR_NAMES:
                    fn_ctx.non_loop_single_char_vars.append((node.start_point.row + 1, var_name))

        init_node = (
            node.child_by_field_name("initializer")
            if node.type in {"for_statement", "for_range_loop"}
            else None
        )
        decl_node = (
            node.child_by_field_name("declarator")
            if node.type in {"for_statement", "for_range_loop"}
            else None
        )
        for child in reversed(node.children):
            child_in_loop_header = (init_node is not None and child == init_node) or (
                decl_node is not None and child == decl_node
            )
            stack.append(
                (
                    child,
                    next_loop_depth,
                    next_branch_depth,
                    in_loop_header or child_in_loop_header,
                    fn_ctx,
                )
            )

    return signals


class CppTreeSitterAdapter:
    """Deterministic Tree-sitter C++ static AST analyser."""

    language = "cpp"
    analyser_version = ANALYSER_VERSION
    rule_set_version = RULE_SET_VERSION

    def analyse(self, source_bytes: bytes) -> AnalysisArtifact:
        parser = tree_sitter.Parser(_CPP_LANGUAGE)
        tree = parser.parse(source_bytes)
        signals = _walk_tree(tree.root_node)

        text = source_bytes.decode("utf-8", errors="replace")
        lines = text.splitlines() or [text]
        non_empty = sum(1 for line in lines if line.strip())
        signals.code_lines = max(non_empty - signals.comment_lines, 0)

        recursive_names = [fn.name for fn in signals.functions if fn.is_recursive]
        any_missing_base = any(
            fn.is_recursive and not fn.has_early_base_return for fn in signals.functions
        )
        single_char_names = sorted(
            {name for fn in signals.functions for _, name in fn.non_loop_single_char_vars}
        )

        features = ExtractedFeatures(
            function_count=len(signals.functions),
            max_function_lines=max((fn.line_count for fn in signals.functions), default=0),
            max_loop_depth=signals.max_loop_depth,
            loop_count=signals.loop_count,
            max_branch_depth=signals.max_branch_depth,
            recursive_functions=recursive_names,
            has_recursion_base_case_guard=(not any_missing_base) if recursive_names else None,
            subscript_access_count=signals.subscript_access_count,
            nested_scan_count=len(signals.nested_scan_spots),
            repeated_call_in_loop_count=len(signals.repeated_loop_call_spots),
            size_subtraction_without_guard_count=len(signals.unsigned_size_sub_loops),
            single_letter_non_loop_identifiers=single_char_names,
            comment_lines=signals.comment_lines,
            code_lines=signals.code_lines,
        )

        parse_status = "partial_syntax_error" if signals.parse_errors else "parsed"
        findings, limitations, confidence = evaluate_cpp_rules(
            signals=signals,
            features=features,
            has_parse_errors=bool(signals.parse_errors),
        )

        return AnalysisArtifact(
            language=self.language,
            analyser_version=self.analyser_version,
            rule_set_version=self.rule_set_version,
            code_sha256=hashlib.sha256(source_bytes).hexdigest(),
            code_bytes=len(source_bytes),
            line_count=max(len(lines), 1),
            parse_status=parse_status,
            parse_errors=signals.parse_errors,
            features=features,
            findings=findings,
            limitations=limitations,
            confidence=confidence,
        )
