"""Deterministic source code analysis and mistake-recurrence package."""

from app.analysis.adapter import get_language_adapter, normalize_language
from app.analysis.pipeline import run_transient_analysis
from app.analysis.recurrence import MistakeStateSnapshot, apply_mistake_recurrence
from app.analysis.types import ANALYSER_VERSION, RULE_SET_VERSION, AnalysisArtifact, AnalysisFinding

__all__ = [
    "ANALYSER_VERSION",
    "RULE_SET_VERSION",
    "AnalysisArtifact",
    "AnalysisFinding",
    "MistakeStateSnapshot",
    "apply_mistake_recurrence",
    "get_language_adapter",
    "normalize_language",
    "run_transient_analysis",
]
