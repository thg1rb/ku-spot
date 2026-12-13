from __future__ import annotations

from typing import TypeVar

from fastapi.testclient import TestClient
from pydantic import BaseModel

from ku_spot_ai.api.schemas import ImageInput
from ku_spot_ai.bootstrap import create_app
from ku_spot_ai.config import Settings
from ku_spot_ai.providers.base import EmbeddingProviderResult, StructuredProviderResult

SchemaT = TypeVar("SchemaT", bound=BaseModel)


class _RecordingProvider:
    def __init__(self) -> None:
        self.recorded_models: list[str | None] = []

    @property
    def name(self) -> str:
        return "gemini"

    @property
    def model(self) -> str:
        return "gemini-3.5-flash-lite"

    @property
    def embedding_model(self) -> str:
        return "gemini-embedding-2"

    @property
    def embedding_dimensions(self) -> int:
        return 4

    async def generate_structured(
        self,
        *,
        system_instruction: str,
        user_text: str,
        response_schema: type[SchemaT],
        images: list[ImageInput] | None = None,
        model: str | None = None,
    ) -> StructuredProviderResult[SchemaT]:
        del system_instruction, user_text, images
        self.recorded_models.append(model)
        active_model = model or self.model
        if response_schema.__name__ == "ProviderRephraseOutput":
            output = response_schema.model_validate(
                {
                    "rephrased_title": "หัวข้อที่ปรับแล้ว",
                    "rephrased_description": "รายละเอียดที่ปรับแล้ว",
                }
            )
        elif response_schema.__name__ == "ProviderSummarizeTicketOutput":
            output = response_schema.model_validate(
                {
                    "ticket_title": "สรุปปัญหาไฟฟ้า",
                    "ticket_description": "รายละเอียดสรุปปัญหาไฟฟ้า",
                    "classification": {
                        "category_code": "ELECTRICAL",
                        "confidence": 0.9,
                        "reason": "เกี่ยวข้องกับระบบไฟฟ้า",
                        "alternatives": [],
                    },
                    "severity": {
                        "safety_risk": 2,
                        "operational_impact": 2,
                        "affected_scope": 1,
                        "urgency": 2,
                        "confidence": 0.9,
                        "reason": "มีความเสี่ยงด้านไฟฟ้า",
                    },
                    "recommended_departments": [],
                    "keywords": ["ไฟฟ้า"],
                }
            )
        else:
            output = response_schema.model_validate(
                {
                    "classification": {
                        "category_code": "ELECTRICAL",
                        "confidence": 0.9,
                        "reason": "เกี่ยวข้องกับระบบไฟฟ้า",
                        "alternatives": [],
                    },
                    "severity": {
                        "safety_risk": 2,
                        "operational_impact": 2,
                        "affected_scope": 1,
                        "urgency": 2,
                        "confidence": 0.9,
                        "reason": "มีความเสี่ยงด้านไฟฟ้า",
                    },
                    "recommended_departments": [],
                    "keywords": ["ไฟฟ้า"],
                }
            )
        return StructuredProviderResult(
            provider=self.name,
            model=active_model,
            output=output,
        )

    async def embed(
        self,
        *,
        text: str,
        images: list[ImageInput] | None = None,
    ) -> EmbeddingProviderResult:
        del text, images
        return EmbeddingProviderResult(
            provider=self.name,
            model=self.embedding_model,
            values=[1.0, 0.0, 0.0, 0.0],
        )


def _make_client() -> tuple[TestClient, _RecordingProvider]:
    provider = _RecordingProvider()
    settings = Settings(
        port=8000,
        gemini_model="gemini-3.5-flash-lite",
        allowed_triage_models=("gemini-3.5-flash-lite", "gemini-3.5-flash", "gemini-3.5-pro"),
        allow_anonymous=True,
    )
    app = create_app(settings, provider=provider)
    return TestClient(app), provider


def test_settings_load_includes_gemini_model_in_allowed_models(monkeypatch) -> None:
    monkeypatch.setenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
    monkeypatch.setenv("AI_ALLOWED_MODELS", "gemini-3.5-flash,gemini-3.5-pro")
    settings = Settings.load()
    assert settings.allowed_triage_models == (
        "gemini-3.5-flash-lite",
        "gemini-3.5-flash",
        "gemini-3.5-pro",
    )


def test_rephrase_accepts_allowlisted_model_override() -> None:
    client, provider = _make_client()
    response = client.post(
        "/v1/triage/rephrase",
        json={
            "model": "gemini-3.5-pro",
            "title": "ไฟดับ",
            "description": "ไฟดับที่ชั้น 2 อาคาร ศร.3",
        },
    )
    assert response.status_code == 200, response.json()
    assert response.json()["model"] == "gemini-3.5-pro"
    assert provider.recorded_models == ["gemini-3.5-pro"]


def test_rephrase_rejects_unallowlisted_model() -> None:
    client, provider = _make_client()
    response = client.post(
        "/v1/triage/rephrase",
        json={
            "model": "gpt-4o-mini",
            "title": "ไฟดับ",
            "description": "ไฟดับที่ชั้น 2 อาคาร ศร.3",
        },
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "invalid_request"
    assert provider.recorded_models == []


def test_analyze_forwards_model_override_while_embedding_stays_fixed() -> None:
    client, provider = _make_client()
    response = client.post(
        "/v1/triage/analyze",
        json={
            "model": "gemini-3.5-flash",
            "tasks": ["classify", "severity", "keywords", "embed"],
            "item": {
                "title": "ไฟดับชั้น 2",
                "description": "ไฟดับทั้งโถงทางเดินชั้น 2 ศร.3",
            },
            "taxonomy": {
                "categories": [{"code": "ELECTRICAL", "name": "ไฟฟ้าและแสงสว่าง"}],
            },
        },
    )
    assert response.status_code == 200, response.json()
    body = response.json()
    assert body["model"] == "gemini-3.5-flash"
    assert body["embedding"]["model"] == "gemini-embedding-2"
    assert provider.recorded_models == ["gemini-3.5-flash"]


def test_summarize_ticket_forwards_and_validates_model_override() -> None:
    client, provider = _make_client()
    ok = client.post(
        "/v1/triage/summarize-ticket",
        json={
            "model": "gemini-3.5-pro",
            "include_embedding": False,
            "reports": [
                {
                    "report_id": "R-001",
                    "title": "ไฟดับชั้น 2",
                    "description": "ไฟดับทั้งโถงทางเดินชั้น 2 ศร.3",
                }
            ],
            "categories": [{"code": "ELECTRICAL", "name": "ไฟฟ้าและแสงสว่าง"}],
        },
    )
    assert ok.status_code == 200, ok.json()
    assert ok.json()["model"] == "gemini-3.5-pro"
    assert provider.recorded_models == ["gemini-3.5-pro"]

    bad = client.post(
        "/v1/triage/summarize-ticket",
        json={
            "model": "gpt-4o",
            "include_embedding": False,
            "reports": [
                {
                    "report_id": "R-001",
                    "title": "ไฟดับชั้น 2",
                    "description": "ไฟดับทั้งโถงทางเดินชั้น 2 ศร.3",
                }
            ],
        },
    )
    assert bad.status_code == 422
    assert bad.json()["error"]["code"] == "invalid_request"


def test_merge_tickets_forwards_and_validates_model_override() -> None:
    client, provider = _make_client()
    ok = client.post(
        "/v1/triage/merge-tickets",
        json={
            "model": "gemini-3.5-flash",
            "target_ticket": {
                "ticket_id": "T-1",
                "title": "ไฟดับชั้น 2",
                "description": "ไฟดับทั้งโถงทางเดิน",
            },
            "source_ticket": {
                "ticket_id": "T-2",
                "title": "ไฟกระพริบชั้น 2",
                "description": "ไฟกระพริบหน้าลิฟต์",
            },
            "categories": [{"code": "ELECTRICAL", "name": "ไฟฟ้าและแสงสว่าง"}],
        },
    )
    assert ok.status_code == 200, ok.json()
    assert ok.json()["model"] == "gemini-3.5-flash"
    assert provider.recorded_models == ["gemini-3.5-flash"]

    bad = client.post(
        "/v1/triage/merge-tickets",
        json={
            "model": "claude-sonnet",
            "target_ticket": {
                "ticket_id": "T-1",
                "title": "ไฟดับชั้น 2",
                "description": "ไฟดับทั้งโถงทางเดิน",
            },
            "source_ticket": {
                "ticket_id": "T-2",
                "title": "ไฟกระพริบชั้น 2",
                "description": "ไฟกระพริบหน้าลิฟต์",
            },
        },
    )
    assert bad.status_code == 422
    assert bad.json()["error"]["code"] == "invalid_request"
