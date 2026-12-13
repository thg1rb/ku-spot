from __future__ import annotations

import asyncio
import time
import uuid
from typing import Any

from ku_spot_ai.api.schemas import (
    EmbeddingIdentity,
    EmbeddingResult,
    EmbedTicketRequest,
    EmbedTicketResponse,
    MergeTicketsRequest,
    MergeTicketsResponse,
    ProviderAnalyzeOutput,
    ProviderRephraseOutput,
    ProviderSummarizeTicketOutput,
    RephraseRequest,
    RephraseResponse,
    SummarizeTicketRequest,
    SummarizeTicketResponse,
    TriageAnalyzeRequest,
    TriageAnalyzeResponse,
)
from ku_spot_ai.application.triage_results import (
    _build_analyze_response,
    _build_synthesized_ticket_fields,
)
from ku_spot_ai.prompts.triage import (
    EMBEDDING_TEXT_VERSION,
    build_analyze_prompts,
    build_merge_tickets_prompts,
    build_rephrase_prompts,
    build_report_embedding_text,
    build_summarize_ticket_prompts,
    build_ticket_embedding_text,
)
from ku_spot_ai.providers.base import (
    EmbeddingProviderResult,
    ProviderUpstreamError,
    StructuredProviderResult,
    TriageProvider,
)
from ku_spot_ai.scoring.vectors import l2_normalize, weighted_blend

ANALYZE_LLM_TASKS = frozenset({"classify", "severity", "keywords", "departments"})


class TriageService:
    def __init__(
        self,
        provider: TriageProvider,
        *,
        allowed_triage_models: tuple[str, ...] | None = None,
    ) -> None:
        self._provider = provider
        raw_allowed = list(allowed_triage_models or ())
        if provider.model not in raw_allowed:
            raw_allowed.insert(0, provider.model)
        self._allowed_triage_models = frozenset(m.strip() for m in raw_allowed if m.strip())

    def _resolve_triage_model(self, requested: str | None) -> str | None:
        if requested is None:
            return None
        normalized = requested.strip()
        if not normalized:
            raise ValueError("model must not be blank")
        if normalized not in self._allowed_triage_models:
            raise ValueError(f"Unsupported triage model: {normalized}")
        return normalized

    def _normalize_upstream_embedding(
        self, embed_result: EmbeddingProviderResult
    ) -> EmbeddingResult:
        expected_dim = self._provider.embedding_dimensions
        if expected_dim > 0 and len(embed_result.values) != expected_dim:
            raise ProviderUpstreamError(
                "AI provider returned an embedding with unexpected dimensions"
            )
        try:
            normalized = l2_normalize(embed_result.values)
        except ValueError as exc:
            raise ProviderUpstreamError("AI provider returned an invalid embedding vector") from exc
        return EmbeddingResult(
            model=embed_result.model,
            dimensions=len(normalized),
            text_version=EMBEDDING_TEXT_VERSION,
            values=normalized,
        )

    async def rephrase(self, request: RephraseRequest) -> RephraseResponse:
        request_id = f"rephrase_{uuid.uuid4().hex[:12]}"
        target_model = self._resolve_triage_model(request.model)
        built = build_rephrase_prompts(request)

        started = time.perf_counter()
        extra_kwargs = {"model": target_model} if target_model is not None else {}
        result = await self._provider.generate_structured(
            system_instruction=built.system_instruction,
            user_text=built.user_text,
            response_schema=ProviderRephraseOutput,
            **extra_kwargs,
        )
        latency_ms = int((time.perf_counter() - started) * 1000)

        rephrased_title = result.output.rephrased_title.strip()
        rephrased_description = result.output.rephrased_description.strip()
        if not rephrased_title or not rephrased_description:
            raise ProviderUpstreamError("AI provider returned an incomplete rephrase response")

        return RephraseResponse(
            request_id=request_id,
            provider=result.provider,
            model=result.model,
            latency_ms=latency_ms,
            rephrased_title=rephrased_title,
            rephrased_description=rephrased_description,
        )

    async def analyze(self, request: TriageAnalyzeRequest) -> TriageAnalyzeResponse:
        request_id = f"triage_{uuid.uuid4().hex[:12]}"
        target_model = self._resolve_triage_model(request.model)
        extra_kwargs = {"model": target_model} if target_model is not None else {}
        requested = set(request.tasks)
        needs_llm = bool(requested & ANALYZE_LLM_TASKS)
        needs_embed = "embed" in requested

        started = time.perf_counter()

        llm_result: StructuredProviderResult[ProviderAnalyzeOutput] | None = None
        embed_result: EmbeddingProviderResult | None = None

        if needs_llm and needs_embed:
            built = build_analyze_prompts(request)
            embed_text = build_report_embedding_text(request)
            llm_task = asyncio.create_task(
                self._provider.generate_structured(
                    system_instruction=built.system_instruction,
                    user_text=built.user_text,
                    response_schema=ProviderAnalyzeOutput,
                    images=request.item.images,
                    **extra_kwargs,
                )
            )
            embed_task = asyncio.create_task(
                self._provider.embed(
                    text=embed_text,
                    images=request.item.images,
                )
            )
            tasks: set[asyncio.Task[Any]] = {llm_task, embed_task}
            done, pending = await asyncio.wait(
                tasks,
                return_when=asyncio.FIRST_EXCEPTION,
            )
            failed: BaseException | None = None
            for task in done:
                exc = task.exception()
                if exc is not None and failed is None:
                    failed = exc
            if failed is not None:
                for task in pending:
                    task.cancel()
                if pending:
                    await asyncio.gather(*pending, return_exceptions=True)
                raise failed
            llm_result = llm_task.result()
            embed_result = embed_task.result()
        elif needs_llm:
            built = build_analyze_prompts(request)
            llm_result = await self._provider.generate_structured(
                system_instruction=built.system_instruction,
                user_text=built.user_text,
                response_schema=ProviderAnalyzeOutput,
                images=request.item.images,
                **extra_kwargs,
            )
        elif needs_embed:
            embed_text = build_report_embedding_text(request)
            embed_result = await self._provider.embed(
                text=embed_text,
                images=request.item.images,
            )

        latency_ms = int((time.perf_counter() - started) * 1000)

        return _build_analyze_response(
            request_id=request_id,
            provider=self._provider.name,
            model=llm_result.model if llm_result is not None else None,
            latency_ms=latency_ms,
            request=request,
            raw=llm_result.output if llm_result is not None else None,
            embed_result=embed_result,
            normalize_embedding=self._normalize_upstream_embedding,
        )

    async def summarize_ticket(
        self,
        request: SummarizeTicketRequest,
    ) -> SummarizeTicketResponse:
        request_id = f"ticket_{uuid.uuid4().hex[:12]}"
        target_model = self._resolve_triage_model(request.model)
        extra_kwargs = {"model": target_model} if target_model is not None else {}
        if request.include_embedding:
            self._validate_report_embedding_space(
                request.report_embeddings,
                request.report_embedding_meta,
            )
        built = build_summarize_ticket_prompts(request)

        started = time.perf_counter()
        llm_result = await self._provider.generate_structured(
            system_instruction=built.system_instruction,
            user_text=built.user_text,
            response_schema=ProviderSummarizeTicketOutput,
            **extra_kwargs,
        )
        (
            ticket_title,
            ticket_description,
            classification,
            severity,
            recommended_departments,
            keywords,
        ) = _build_synthesized_ticket_fields(
            llm_result.output,
            categories=request.categories,
            departments=request.departments,
            department_min_confidence=request.department_min_confidence,
            max_recommended_departments=request.max_recommended_departments,
            severity_weights=request.severity_weights,
            severity_thresholds=request.severity_thresholds,
            safety_override=request.safety_override,
            incomplete_message="AI provider returned an incomplete ticket summary",
        )

        blended_embedding: EmbeddingResult | None = None

        if request.include_embedding:
            request_category = request.category_name.strip() if request.category_name else None
            embed_category_name = request_category or (
                classification.category_name if classification is not None else None
            )
            blended_embedding = await self._compute_ticket_embedding(
                domain=request.domain,
                title=ticket_title,
                description=ticket_description,
                location_name=request.location_name,
                category_name=embed_category_name,
                report_embeddings=request.report_embeddings,
                report_embedding_meta=request.report_embedding_meta,
                summary_weight=request.summary_weight,
                reports_weight=request.reports_weight,
            )

        latency_ms = int((time.perf_counter() - started) * 1000)

        return SummarizeTicketResponse(
            request_id=request_id,
            provider=llm_result.provider,
            model=llm_result.model,
            latency_ms=latency_ms,
            ticket_title=ticket_title,
            ticket_description=ticket_description,
            classification=classification,
            severity=severity,
            recommended_departments=recommended_departments,
            keywords=keywords,
            blended_embedding=blended_embedding,
        )

    async def merge_tickets(
        self,
        request: MergeTicketsRequest,
    ) -> MergeTicketsResponse:
        request_id = f"merge_{uuid.uuid4().hex[:12]}"
        target_model = self._resolve_triage_model(request.model)
        extra_kwargs = {"model": target_model} if target_model is not None else {}
        built = build_merge_tickets_prompts(request)

        started = time.perf_counter()
        llm_result = await self._provider.generate_structured(
            system_instruction=built.system_instruction,
            user_text=built.user_text,
            response_schema=ProviderSummarizeTicketOutput,
            **extra_kwargs,
        )
        (
            ticket_title,
            ticket_description,
            classification,
            severity,
            recommended_departments,
            keywords,
        ) = _build_synthesized_ticket_fields(
            llm_result.output,
            categories=request.categories,
            departments=request.departments,
            department_min_confidence=request.department_min_confidence,
            max_recommended_departments=request.max_recommended_departments,
            severity_weights=request.severity_weights,
            severity_thresholds=request.severity_thresholds,
            safety_override=request.safety_override,
            incomplete_message="AI provider returned an incomplete merged ticket summary",
        )
        latency_ms = int((time.perf_counter() - started) * 1000)

        return MergeTicketsResponse(
            request_id=request_id,
            provider=llm_result.provider,
            model=llm_result.model,
            latency_ms=latency_ms,
            ticket_title=ticket_title,
            ticket_description=ticket_description,
            classification=classification,
            severity=severity,
            recommended_departments=recommended_departments,
            keywords=keywords,
        )

    async def embed_ticket(self, request: EmbedTicketRequest) -> EmbedTicketResponse:
        request_id = f"embed_ticket_{uuid.uuid4().hex[:12]}"
        started = time.perf_counter()

        blended_embedding = await self._compute_ticket_embedding(
            domain=request.domain,
            title=request.title,
            description=request.description,
            location_name=request.location_name,
            category_name=request.category_name,
            report_embeddings=request.report_embeddings,
            report_embedding_meta=request.report_embedding_meta,
            summary_weight=request.summary_weight,
            reports_weight=request.reports_weight,
        )

        latency_ms = int((time.perf_counter() - started) * 1000)

        return EmbedTicketResponse(
            request_id=request_id,
            provider=self._provider.name,
            latency_ms=latency_ms,
            blended_embedding=blended_embedding,
        )

    def _validate_report_embedding_space(
        self,
        report_embeddings: list[list[float]],
        report_embedding_meta: EmbeddingIdentity | None,
    ) -> EmbeddingIdentity | None:
        if not report_embeddings:
            return None
        if report_embedding_meta is None:
            raise ValueError(
                "report_embedding_meta is required when report_embeddings are provided"
            )
        expected_model = self._provider.embedding_model
        expected_dim = self._provider.embedding_dimensions
        if (
            report_embedding_meta.model != expected_model
            or (expected_dim > 0 and report_embedding_meta.dimensions != expected_dim)
            or report_embedding_meta.text_version != EMBEDDING_TEXT_VERSION
        ):
            raise ValueError(
                "report_embedding_meta does not match active embedding space "
                f"({expected_model}, dim={expected_dim}, text_version={EMBEDDING_TEXT_VERSION}); "
                "re-embed reports before blending"
            )
        return report_embedding_meta

    async def _compute_ticket_embedding(
        self,
        *,
        domain: str,
        title: str,
        description: str,
        location_name: str | None,
        category_name: str | None,
        report_embeddings: list[list[float]],
        report_embedding_meta: EmbeddingIdentity | None,
        summary_weight: float,
        reports_weight: float,
    ) -> EmbeddingResult:
        validated_meta = self._validate_report_embedding_space(
            report_embeddings,
            report_embedding_meta,
        )

        embed_text = build_ticket_embedding_text(
            domain=domain,
            title=title,
            description=description,
            location_name=location_name,
            category_name=category_name,
        )
        embed_result = await self._provider.embed(text=embed_text)
        summary_embedding = self._normalize_upstream_embedding(embed_result)

        if validated_meta is not None:
            if (
                validated_meta.model != summary_embedding.model
                or validated_meta.dimensions != summary_embedding.dimensions
                or validated_meta.text_version != summary_embedding.text_version
            ):
                raise ValueError(
                    "report_embedding_meta does not match active embedding space "
                    f"({summary_embedding.model}, dim={summary_embedding.dimensions}, "
                    f"text_version={summary_embedding.text_version}); "
                    "re-embed reports before blending"
                )
            blended_values = weighted_blend(
                summary_embedding.values,
                report_embeddings,
                summary_weight=summary_weight,
                reports_weight=reports_weight,
            )
            return EmbeddingResult(
                model=summary_embedding.model,
                dimensions=len(blended_values),
                text_version=summary_embedding.text_version,
                values=blended_values,
            )

        return summary_embedding
