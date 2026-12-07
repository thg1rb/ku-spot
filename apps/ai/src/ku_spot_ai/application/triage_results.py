from __future__ import annotations

import math
from collections.abc import Callable

from ku_spot_ai.api.schemas import (
    DEFAULT_DEPARTMENT_MIN_CONFIDENCE,
    DEFAULT_MAX_RECOMMENDED_DEPARTMENTS,
    AlternativeCategory,
    CategoryOption,
    ClassificationResult,
    DepartmentOption,
    DepartmentRecommendation,
    EmbeddingResult,
    ProviderAnalyzeOutput,
    ProviderClassification,
    ProviderDepartmentRecommendation,
    ProviderSeverity,
    ProviderSummarizeTicketOutput,
    SeverityFactorsResult,
    SeverityResult,
    SeverityThresholdsInput,
    SeverityWeightsInput,
    TriageAnalyzeRequest,
    TriageAnalyzeResponse,
)
from ku_spot_ai.providers.base import (
    EmbeddingProviderResult,
    ProviderUpstreamError,
)
from ku_spot_ai.scoring.severity import (
    SeverityFactors,
    SeverityThresholds,
    SeverityWeights,
    compute_severity,
)


def _clamp_confidence(value: float, *, field_name: str) -> float:
    numeric = float(value)
    if not math.isfinite(numeric):
        raise ProviderUpstreamError(f"AI provider returned a non-finite {field_name}")
    return round(max(0.0, min(1.0, numeric)), 4)


def _clean_keywords(raw_keywords: list[str], *, limit: int = 8) -> list[str]:
    cleaned: list[str] = []
    seen: set[str] = set()
    for item in raw_keywords:
        token = item.strip()
        if not token:
            continue
        key = token.lower()
        if key in seen:
            continue
        seen.add(key)
        cleaned.append(token)
        if len(cleaned) >= limit:
            break
    return cleaned


def _resolve_category(
    code_or_name: str,
    categories: list[CategoryOption],
) -> CategoryOption | None:
    needle = code_or_name.strip().lower()
    for cat in categories:
        if cat.code.strip().lower() == needle:
            return cat
    for cat in categories:
        if cat.name.strip().lower() == needle:
            return cat
    return None


def _build_classification_result(
    raw_classification: ProviderClassification | None,
    categories: list[CategoryOption],
) -> ClassificationResult:
    if raw_classification is None:
        raise ProviderUpstreamError("AI provider omitted required classification output")
    matched = _resolve_category(raw_classification.category_code, categories)
    if matched is None:
        raise ProviderUpstreamError("AI provider returned an unrecognized category code")
    confidence = _clamp_confidence(
        raw_classification.confidence, field_name="classification.confidence"
    )
    reason = raw_classification.reason.strip()
    if not reason:
        raise ProviderUpstreamError("AI provider returned an empty classification reason")
    alternatives: list[AlternativeCategory] = []
    seen_codes = {matched.code}
    for alt in raw_classification.alternatives:
        resolved_alt = _resolve_category(alt.category_code, categories)
        if resolved_alt is None or resolved_alt.code in seen_codes:
            continue
        seen_codes.add(resolved_alt.code)
        alternatives.append(
            AlternativeCategory(
                category_code=resolved_alt.code,
                category_name=resolved_alt.name,
                confidence=_clamp_confidence(
                    alt.confidence, field_name="classification.alternative.confidence"
                ),
            )
        )
    return ClassificationResult(
        category_code=matched.code,
        category_name=matched.name,
        confidence=confidence,
        alternatives=alternatives[:2],
        reason=reason,
    )


def _resolve_department(
    code_or_name: str,
    departments: list[DepartmentOption],
) -> DepartmentOption | None:
    needle = code_or_name.strip().lower()
    for dept in departments:
        if dept.code.strip().lower() == needle:
            return dept
    for dept in departments:
        if dept.name.strip().lower() == needle:
            return dept
    return None


def _build_department_recommendations(
    raw_recommendations: list[ProviderDepartmentRecommendation],
    departments: list[DepartmentOption],
    *,
    min_confidence: float = DEFAULT_DEPARTMENT_MIN_CONFIDENCE,
    max_departments: int = DEFAULT_MAX_RECOMMENDED_DEPARTMENTS,
) -> list[DepartmentRecommendation]:
    resolved_by_code: dict[str, DepartmentRecommendation] = {}
    for item in raw_recommendations:
        matched = _resolve_department(item.department_code, departments)
        if matched is None:
            continue
        confidence = _clamp_confidence(
            item.confidence, field_name="recommended_departments.confidence"
        )
        reason = item.reason.strip()
        candidate = DepartmentRecommendation(
            department_code=matched.code,
            department_name=matched.name,
            confidence=confidence,
            reason=reason,
        )
        existing = resolved_by_code.get(matched.code)
        if (
            existing is None
            or candidate.confidence > existing.confidence
            or (
                candidate.confidence == existing.confidence
                and bool(candidate.reason)
                and not existing.reason
            )
        ):
            resolved_by_code[matched.code] = candidate

    if not resolved_by_code:
        raise ProviderUpstreamError("AI provider omitted required department recommendations")

    ranked = sorted(
        resolved_by_code.values(),
        key=lambda rec: (-rec.confidence, rec.department_code),
    )
    above_threshold = [rec for rec in ranked if rec.confidence >= min_confidence]
    selected = (above_threshold if above_threshold else ranked[:1])[:max_departments]
    for rec in selected:
        if not rec.reason:
            raise ProviderUpstreamError(
                "AI provider returned an empty department recommendation reason"
            )
    return selected


def _build_severity_result(
    raw_severity: ProviderSeverity | None,
    *,
    weights_input: SeverityWeightsInput,
    thresholds_input: SeverityThresholdsInput,
    safety_override: bool,
) -> SeverityResult:
    if raw_severity is None:
        raise ProviderUpstreamError("AI provider omitted required severity output")
    severity_confidence = _clamp_confidence(
        raw_severity.confidence, field_name="severity.confidence"
    )
    severity_reason = raw_severity.reason.strip()
    if not severity_reason:
        raise ProviderUpstreamError("AI provider returned an empty severity reason")
    computed = compute_severity(
        SeverityFactors(
            safety_risk=raw_severity.safety_risk,
            operational_impact=raw_severity.operational_impact,
            affected_scope=raw_severity.affected_scope,
            urgency=raw_severity.urgency,
        ),
        weights=SeverityWeights(
            safety_risk=weights_input.safety_risk,
            operational_impact=weights_input.operational_impact,
            affected_scope=weights_input.affected_scope,
            urgency=weights_input.urgency,
        ),
        thresholds=SeverityThresholds(
            medium=thresholds_input.medium,
            high=thresholds_input.high,
            critical=thresholds_input.critical,
        ),
        safety_override=safety_override,
    )
    return SeverityResult(
        level=computed.level,
        risk_score=computed.risk_score,
        factors=SeverityFactorsResult(
            safety_risk=computed.factors.safety_risk,
            operational_impact=computed.factors.operational_impact,
            affected_scope=computed.factors.affected_scope,
            urgency=computed.factors.urgency,
        ),
        safety_override_triggered=computed.safety_override_triggered,
        confidence=severity_confidence,
        reason=severity_reason,
    )


def _build_synthesized_ticket_fields(
    raw: ProviderSummarizeTicketOutput,
    *,
    categories: list[CategoryOption],
    departments: list[DepartmentOption],
    department_min_confidence: float,
    max_recommended_departments: int,
    severity_weights: SeverityWeightsInput,
    severity_thresholds: SeverityThresholdsInput,
    safety_override: bool,
    incomplete_message: str,
) -> tuple[
    str,
    str,
    ClassificationResult | None,
    SeverityResult,
    list[DepartmentRecommendation],
    list[str],
]:
    ticket_title = raw.ticket_title.strip()
    ticket_description = raw.ticket_description.strip()
    if not ticket_title or not ticket_description:
        raise ProviderUpstreamError(incomplete_message)
    classification: ClassificationResult | None = None
    if categories:
        classification = _build_classification_result(
            raw.classification,
            categories,
        )
    severity = _build_severity_result(
        raw.severity,
        weights_input=severity_weights,
        thresholds_input=severity_thresholds,
        safety_override=safety_override,
    )
    recommended_departments: list[DepartmentRecommendation] = []
    if departments:
        recommended_departments = _build_department_recommendations(
            raw.recommended_departments,
            departments,
            min_confidence=department_min_confidence,
            max_departments=max_recommended_departments,
        )
    keywords = _clean_keywords(raw.keywords)
    return (
        ticket_title,
        ticket_description,
        classification,
        severity,
        recommended_departments,
        keywords,
    )


def _build_analyze_response(
    *,
    request_id: str,
    provider: str,
    model: str | None,
    latency_ms: int,
    request: TriageAnalyzeRequest,
    raw: ProviderAnalyzeOutput | None,
    embed_result: EmbeddingProviderResult | None,
    normalize_embedding: Callable[[EmbeddingProviderResult], EmbeddingResult],
) -> TriageAnalyzeResponse:
    requested = set(request.tasks)

    classification: ClassificationResult | None = None
    if "classify" in requested:
        classification = _build_classification_result(
            raw.classification if raw is not None else None,
            request.taxonomy.categories,
        )

    severity: SeverityResult | None = None
    if "severity" in requested:
        severity = _build_severity_result(
            raw.severity if raw is not None else None,
            weights_input=request.taxonomy.severity_weights,
            thresholds_input=request.taxonomy.severity_thresholds,
            safety_override=request.taxonomy.safety_override,
        )

    recommended_departments: list[DepartmentRecommendation] = []
    if "departments" in requested:
        if raw is None:
            raise ProviderUpstreamError("AI provider omitted required department recommendations")
        recommended_departments = _build_department_recommendations(
            raw.recommended_departments,
            request.taxonomy.departments,
            min_confidence=request.taxonomy.department_min_confidence,
            max_departments=request.taxonomy.max_recommended_departments,
        )

    keywords: list[str] = []
    if "keywords" in requested:
        if raw is None:
            raise ProviderUpstreamError("AI provider omitted required keywords output")
        keywords = _clean_keywords(raw.keywords)

    embedding: EmbeddingResult | None = None
    if "embed" in requested:
        if embed_result is None:
            raise ProviderUpstreamError("AI provider omitted required embedding output")
        embedding = normalize_embedding(embed_result)

    return TriageAnalyzeResponse(
        request_id=request_id,
        provider=provider,
        model=model,
        latency_ms=latency_ms,
        classification=classification,
        severity=severity,
        recommended_departments=recommended_departments,
        keywords=keywords,
        embedding=embedding,
    )
