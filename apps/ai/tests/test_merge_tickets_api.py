from __future__ import annotations

from dataclasses import dataclass
from typing import Any, TypeVar

from fastapi.testclient import TestClient
from pydantic import BaseModel

from ku_spot_ai.api.schemas import (
    ImageInput,
    ProviderAlternativeCategory,
    ProviderClassification,
    ProviderDepartmentRecommendation,
    ProviderSeverity,
    ProviderSummarizeTicketOutput,
)
from ku_spot_ai.bootstrap import create_app
from ku_spot_ai.config import Settings
from ku_spot_ai.providers.base import (
    EmbeddingProviderResult,
    ProviderError,
    ProviderTimeoutError,
    StructuredProviderResult,
)

SchemaT = TypeVar("SchemaT", bound=BaseModel)


@dataclass
class _StubMergeProvider:
    output: ProviderSummarizeTicketOutput | None = None
    error: ProviderError | None = None
    generate_calls: int = 0
    embed_calls: int = 0
    last_system: str = ""
    last_user: str = ""

    @property
    def name(self) -> str:
        return "fake"

    @property
    def model(self) -> str:
        return "fake-llm-v1"

    @property
    def embedding_model(self) -> str:
        return "fake-embed-v1"

    @property
    def embedding_dimensions(self) -> int:
        return 3

    async def aclose(self) -> None:
        return None

    async def generate_structured(
        self,
        *,
        system_instruction: str,
        user_text: str,
        response_schema: type[SchemaT],
        images: list[ImageInput] | None = None,  # noqa: ARG002 — provider keyword
        model: str | None = None,  # noqa: ARG002 — provider keyword
    ) -> StructuredProviderResult[SchemaT]:
        self.generate_calls += 1
        self.last_system = system_instruction
        self.last_user = user_text
        if self.error is not None:
            raise self.error
        assert self.output is not None
        assert isinstance(self.output, response_schema)
        return StructuredProviderResult(provider=self.name, model=self.model, output=self.output)

    async def embed(
        self,
        *,
        text: str,  # noqa: ARG002 — provider keyword
        images: list[ImageInput] | None = None,  # noqa: ARG002 — provider keyword
    ) -> EmbeddingProviderResult:
        self.embed_calls += 1
        return EmbeddingProviderResult(provider=self.name, model=self.embedding_model, values=[1.0])


SAMPLE_CATEGORIES: list[dict[str, Any]] = [
    {"code": "ELECTRICAL", "name": "ไฟฟ้าและแสงสว่าง"},
    {"code": "SAFETY", "name": "ความปลอดภัยและการจราจร"},
    {"code": "BUILDING", "name": "อาคารและสถานที่"},
]

SAMPLE_DEPARTMENTS: list[dict[str, Any]] = [
    {
        "code": "BUILDINGS_UTILITIES",
        "name": "กองอาคารสถานที่และสาธารณูปโภค",
        "responsibility_scope": "ซ่อมบำรุงระบบไฟฟ้า ตู้ควบคุมไฟ แสงสว่าง และโครงสร้างอาคาร",
        "supported_categories": ["ELECTRICAL", "BUILDING"],
        "location_scope": "อาคารและพื้นที่ส่วนกลาง",
    },
    {
        "code": "SAFETY_SECURITY",
        "name": "งานรักษาความปลอดภัยและจราจร",
        "responsibility_scope": "กั้นพื้นที่อันตราย ระงับเหตุฉุกเฉิน และอัคคีภัย",
        "supported_categories": ["SAFETY", "ELECTRICAL"],
        "location_scope": "ทุกพื้นที่ภายในวิทยาเขต",
    },
    {
        "code": "OCS_NETWORK",
        "name": "สำนักบริการคอมพิวเตอร์ (เครือข่าย)",
        "responsibility_scope": "ดูแลระบบอินเทอร์เน็ต Wi-Fi KUWIN และสาย LAN",
        "supported_categories": ["INTERNET"],
    },
]


def _anon_settings() -> Settings:
    return Settings(port=8000, allow_anonymous=True)


def test_merge_tickets_synthesizes_summary_evaluates_fields_and_skips_embedding() -> None:
    provider = _StubMergeProvider(
        output=ProviderSummarizeTicketOutput(
            ticket_title="ตู้ควบคุมไฟโถงลิฟต์ ศร.3 ชั้น 2 ร้อนจัด มีกลิ่นไหม้และประกายไฟ",
            ticket_description=(
                "พบตู้ควบคุมไฟและเบรกเกอร์บริเวณหน้าลิฟต์ชั้น 2 อาคาร ศร.3 ร้อนผิดปกติ "
                "มีกลิ่นเหม็นไหม้ เสียงช็อตเป็นระยะ และประกายไฟเล็กน้อย"
            ),
            classification=ProviderClassification(
                category_code="electrical",
                confidence=1.15,
                alternatives=[
                    ProviderAlternativeCategory(category_code="SAFETY", confidence=0.4),
                    ProviderAlternativeCategory(category_code="UNKNOWN", confidence=0.5),
                ],
                reason="ต้นเหตุหลักเกิดจากตู้ควบคุมไฟฟ้าลัดวงจร",
            ),
            severity=ProviderSeverity(
                safety_risk=3,
                operational_impact=2,
                affected_scope=2,
                urgency=3,
                confidence=0.93,
                reason="มีประกายไฟและกลิ่นไหม้บริเวณตู้ควบคุมไฟหน้าลิฟต์ เสี่ยงอัคคีภัย",
            ),
            recommended_departments=[
                ProviderDepartmentRecommendation(
                    department_code="SAFETY_SECURITY",
                    confidence=0.82,
                    reason="กั้นพื้นที่อันตรายและเฝ้าระวังเหตุอัคคีภัยเบื้องต้น",
                ),
                ProviderDepartmentRecommendation(
                    department_code="BUILDINGS_UTILITIES",
                    confidence=0.82,
                    reason="ตรวจสอบและซ่อมแซมตู้ควบคุมไฟและระบบไฟฟ้า",
                ),
                ProviderDepartmentRecommendation(
                    department_code="OCS_NETWORK",
                    confidence=0.1,
                    reason="",
                ),
            ],
            keywords=["ตู้ควบคุมไฟ", "กลิ่นไหม้", "  ตู้ควบคุมไฟ ", "ประกายไฟ", "ศร.3 ชั้น 2"],
        )
    )
    client = TestClient(create_app(_anon_settings(), provider=provider))

    res = client.post(
        "/v1/triage/merge-tickets",
        json={
            "target_ticket": {
                "ticket_id": "TKT-2026-0041",
                "title": "ตู้ไฟหน้าลิฟต์ ศร.3 ชั้น 2 มีกลิ่นไหม้",
                "description": "ได้กลิ่นเหม็นไหม้และเสียงช็อตเป็นระยะจากตู้ไฟหน้าลิฟต์ชั้น 2",
                "location_name": "อาคาร ศร.3 ชั้น 2",
                "category_name": "ไฟฟ้าและแสงสว่าง",
                "severity": "HIGH",
                "department_codes": ["BUILDINGS_UTILITIES"],
            },
            "source_ticket": {
                "ticket_id": "TKT-2026-0042",
                "title": "เบรกเกอร์โถงลิฟต์ ศร.3 ชั้น 2 ร้อนและมีประกายไฟ",
                "description": "ตู้เบรกเกอร์ข้างลิฟต์ชั้น 2 ร้อนมากและเห็นประกายไฟเล็กน้อย",
                "location_name": "อาคาร ศร.3 โถงลิฟต์ชั้น 2",
                "category_name": "ความปลอดภัยและการจราจร",
                "severity": "CRITICAL",
                "department_codes": ["SAFETY_SECURITY"],
            },
            "categories": SAMPLE_CATEGORIES,
            "departments": SAMPLE_DEPARTMENTS,
            "severity_factor_guide": {"safety_risk": {"3": "CUSTOM_MERGE_SAFETY_3"}},
            "severity_weights": {
                "safety_risk": 0.4,
                "operational_impact": 0.25,
                "affected_scope": 0.2,
                "urgency": 0.15,
            },
            "severity_thresholds": {"medium": 0.8, "high": 1.6, "critical": 2.35},
            "safety_override": True,
        },
    )

    assert res.status_code == 200
    body = res.json()
    assert body["request_id"].startswith("merge_")
    assert body["provider"] == "fake"
    assert body["model"] == "fake-llm-v1"
    assert "blended_embedding" not in body
    assert provider.generate_calls == 1
    assert provider.embed_calls == 0

    assert "TKT-2026-0041" in provider.last_user
    assert "TKT-2026-0042" in provider.last_user
    assert "CUSTOM_MERGE_SAFETY_3" in provider.last_user
    assert "BR-AI-013" in provider.last_system

    assert body["classification"] == {
        "category_code": "ELECTRICAL",
        "category_name": "ไฟฟ้าและแสงสว่าง",
        "confidence": 1.0,
        "alternatives": [
            {
                "category_code": "SAFETY",
                "category_name": "ความปลอดภัยและการจราจร",
                "confidence": 0.4,
            }
        ],
        "reason": "ต้นเหตุหลักเกิดจากตู้ควบคุมไฟฟ้าลัดวงจร",
    }
    assert body["severity"] == {
        "level": "CRITICAL",
        "risk_score": 2.55,
        "factors": {
            "safety_risk": 3,
            "operational_impact": 2,
            "affected_scope": 2,
            "urgency": 3,
        },
        "safety_override_triggered": True,
        "confidence": 0.93,
        "reason": "มีประกายไฟและกลิ่นไหม้บริเวณตู้ควบคุมไฟหน้าลิฟต์ เสี่ยงอัคคีภัย",
    }
    assert [d["department_code"] for d in body["recommended_departments"]] == [
        "BUILDINGS_UTILITIES",
        "SAFETY_SECURITY",
    ]
    assert body["keywords"] == ["ตู้ควบคุมไฟ", "กลิ่นไหม้", "ประกายไฟ", "ศร.3 ชั้น 2"]


def test_merge_tickets_omits_optional_classification_departments_and_empty_keywords() -> None:
    provider = _StubMergeProvider(
        output=ProviderSummarizeTicketOutput(
            ticket_title="ไฟทางเดินและโถงลิฟต์ชั้น 2 อาคาร ศร.3 ดับ",
            ticket_description="รวมเหตุไฟทางเดินและไฟหน้าลิฟต์ชั้น 2 อาคาร ศร.3 ดับพร้อมกัน",
            classification=None,
            severity=ProviderSeverity(
                safety_risk=1,
                operational_impact=2,
                affected_scope=2,
                urgency=1,
                confidence=0.84,
                reason="กระทบการใช้งานทางเดินชั้น 2",
            ),
            recommended_departments=[],
            keywords=["   ", ""],
        )
    )
    client = TestClient(create_app(_anon_settings(), provider=provider))

    res = client.post(
        "/v1/triage/merge-tickets",
        json={
            "target_ticket": {
                "title": "ไฟทางเดินชั้น 2 ดับ",
                "description": "หลอดไฟทางเดินชั้น 2 อาคาร ศร.3 ดับ 2 จุด",
            },
            "source_ticket": {
                "title": "ไฟหน้าลิฟต์ชั้น 2 ดับ",
                "description": "ไฟบริเวณโถงลิฟต์ชั้น 2 อาคาร ศร.3 มืดทั้งหมด",
            },
        },
    )

    assert res.status_code == 200
    body = res.json()
    assert body["classification"] is None
    assert body["recommended_departments"] == []
    assert body["keywords"] == []
    assert body["severity"]["level"] == "MEDIUM"
    assert provider.embed_calls == 0


def test_merge_tickets_rejects_invalid_inputs_with_422() -> None:
    provider = _StubMergeProvider()
    client = TestClient(create_app(_anon_settings(), provider=provider))

    # Missing source_ticket
    assert (
        client.post(
            "/v1/triage/merge-tickets",
            json={"target_ticket": {"title": "ไฟดับ", "description": "ไฟดับชั้น 2"}},
        ).status_code
        == 422
    )
    # Blank title / description
    assert (
        client.post(
            "/v1/triage/merge-tickets",
            json={
                "target_ticket": {"title": "   ", "description": "ไฟดับชั้น 2"},
                "source_ticket": {"title": "ไฟดับ", "description": "ไฟดับหน้าลิฟต์"},
            },
        ).status_code
        == 422
    )
    # Same ticket_id (case-insensitive / whitespace-trimmed)
    assert (
        client.post(
            "/v1/triage/merge-tickets",
            json={
                "target_ticket": {
                    "ticket_id": " TKT-001 ",
                    "title": "ไฟดับ",
                    "description": "ไฟดับชั้น 2",
                },
                "source_ticket": {
                    "ticket_id": "tkt-001",
                    "title": "ไฟดับ",
                    "description": "ไฟดับหน้าลิฟต์",
                },
            },
        ).status_code
        == 422
    )
    # Duplicate category codes (case-insensitive)
    assert (
        client.post(
            "/v1/triage/merge-tickets",
            json={
                "target_ticket": {"title": "ไฟดับ", "description": "ไฟดับชั้น 2"},
                "source_ticket": {"title": "ไฟดับ", "description": "ไฟดับหน้าลิฟต์"},
                "categories": [
                    {"code": "ELECTRICAL", "name": "ไฟฟ้า"},
                    {"code": "electrical", "name": "ไฟฟ้าซ้ำ"},
                ],
            },
        ).status_code
        == 422
    )
    # Duplicate department codes (case-insensitive)
    assert (
        client.post(
            "/v1/triage/merge-tickets",
            json={
                "target_ticket": {"title": "ไฟดับ", "description": "ไฟดับชั้น 2"},
                "source_ticket": {"title": "ไฟดับ", "description": "ไฟดับหน้าลิฟต์"},
                "departments": [
                    {"code": "D1", "name": "หน่วยงาน 1", "responsibility_scope": "ดูแลไฟฟ้า"},
                    {"code": "d1", "name": "หน่วยงานซ้ำ", "responsibility_scope": "ดูแลน้ำ"},
                ],
            },
        ).status_code
        == 422
    )
    # Padded >64 char department_codes entry
    assert (
        client.post(
            "/v1/triage/merge-tickets",
            json={
                "target_ticket": {
                    "title": "ไฟดับ",
                    "description": "ไฟดับชั้น 2",
                    "department_codes": [" " * 60 + "ELEC" + " " * 10],
                },
                "source_ticket": {"title": "ไฟดับ", "description": "ไฟดับหน้าลิฟต์"},
            },
        ).status_code
        == 422
    )
    assert provider.generate_calls == 0


def test_merge_tickets_returns_503_on_incomplete_invalid_or_timed_out_provider_output() -> None:
    base_payload = {
        "target_ticket": {"title": "ไฟดับ", "description": "ไฟทางเดินชั้น 2 ดับ"},
        "source_ticket": {"title": "ไฟหน้าลิฟต์ดับ", "description": "ไฟหน้าลิฟต์ชั้น 2 ดับ"},
    }

    # 1. Blank merged title -> 503
    blank_title_app = create_app(
        _anon_settings(),
        provider=_StubMergeProvider(
            output=ProviderSummarizeTicketOutput(
                ticket_title="   ",
                ticket_description="รายละเอียดรวม",
                severity=ProviderSeverity(
                    safety_risk=1,
                    operational_impact=1,
                    affected_scope=1,
                    urgency=1,
                    confidence=0.8,
                    reason="มีเหตุผล",
                ),
            )
        ),
    )
    res_blank = TestClient(blank_title_app).post("/v1/triage/merge-tickets", json=base_payload)
    assert res_blank.status_code == 503
    assert res_blank.json()["error"]["code"] == "provider_upstream_error"

    # 2. Categories supplied, provider returns unknown category -> 503
    bad_cat_app = create_app(
        _anon_settings(),
        provider=_StubMergeProvider(
            output=ProviderSummarizeTicketOutput(
                ticket_title="ไฟดับรวม",
                ticket_description="ไฟดับชั้น 2",
                classification=ProviderClassification(
                    category_code="NOT_A_REAL_CATEGORY",
                    confidence=0.9,
                    reason="หมวดหมู่ไม่ถูกต้อง",
                ),
                severity=ProviderSeverity(
                    safety_risk=1,
                    operational_impact=1,
                    affected_scope=1,
                    urgency=1,
                    confidence=0.8,
                    reason="มีเหตุผล",
                ),
            )
        ),
    )
    res_bad_cat = TestClient(bad_cat_app).post(
        "/v1/triage/merge-tickets",
        json={**base_payload, "categories": SAMPLE_CATEGORIES},
    )
    assert res_bad_cat.status_code == 503
    assert res_bad_cat.json()["error"]["code"] == "provider_upstream_error"

    # 3. Departments supplied, provider returns empty/unknown departments -> 503
    bad_dept_app = create_app(
        _anon_settings(),
        provider=_StubMergeProvider(
            output=ProviderSummarizeTicketOutput(
                ticket_title="ไฟดับรวม",
                ticket_description="ไฟดับชั้น 2",
                severity=ProviderSeverity(
                    safety_risk=1,
                    operational_impact=1,
                    affected_scope=1,
                    urgency=1,
                    confidence=0.8,
                    reason="มีเหตุผล",
                ),
                recommended_departments=[
                    ProviderDepartmentRecommendation(
                        department_code="UNKNOWN_DEPT",
                        confidence=0.9,
                        reason="หน่วยงานไม่มีจริง",
                    )
                ],
            )
        ),
    )
    res_bad_dept = TestClient(bad_dept_app).post(
        "/v1/triage/merge-tickets",
        json={**base_payload, "departments": SAMPLE_DEPARTMENTS},
    )
    assert res_bad_dept.status_code == 503
    assert res_bad_dept.json()["error"]["code"] == "provider_upstream_error"

    # 4. Provider timeout -> 503 provider_timeout
    timeout_app = create_app(
        _anon_settings(),
        provider=_StubMergeProvider(error=ProviderTimeoutError("AI provider request timed out")),
    )
    res_timeout = TestClient(timeout_app).post("/v1/triage/merge-tickets", json=base_payload)
    assert res_timeout.status_code == 503
    assert res_timeout.json()["error"]["code"] == "provider_timeout"
