from __future__ import annotations

import base64
import binascii
import math
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

SeverityLevel = Literal["LOW", "MEDIUM", "HIGH", "CRITICAL"]
AllowedImageMime = Literal["image/jpeg", "image/png"]
NonBlankCodeItem = Annotated[str, Field(min_length=1, max_length=64, pattern=r"\S")]

MAX_IMAGE_BYTES = 10 * 1024 * 1024  # 10 MiB per image (BRD §5.3)
MAX_TOTAL_IMAGE_BYTES = 15 * 1024 * 1024  # 15 MiB aggregate (within Gemini 20 MB inline budget)
MAX_IMAGE_BASE64_CHARS = ((MAX_IMAGE_BYTES + 2) // 3) * 4

MAX_EMBEDDING_DIMENSIONS = 3072
MAX_METADATA_KEYS = 20
MAX_METADATA_KEY_LENGTH = 64
MAX_METADATA_JSON_BYTES = 4096
MAX_SEVERITY_WEIGHT = 1_000_000.0

DEFAULT_DEPARTMENT_MIN_CONFIDENCE = 0.45
DEFAULT_MAX_RECOMMENDED_DEPARTMENTS = 3
MAX_RECOMMENDED_DEPARTMENTS_LIMIT = 10

DOMAIN_PATTERN = r"^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$"
LANGUAGE_PATTERN = r"^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$"

_PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
_JPEG_SIGNATURE = b"\xff\xd8\xff"


def _require_non_blank(value: str, field_name: str) -> str:
    cleaned = value.strip()
    if not cleaned:
        raise ValueError(f"{field_name} cannot be blank")
    return cleaned


def _normalize_optional_text(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = value.strip()
    return cleaned or None


def _require_unique_option_codes(options: list[Any], field_name: str) -> list[Any]:
    seen: set[str] = set()
    for opt in options:
        key = opt.code.strip().lower()
        if key in seen:
            raise ValueError(f"{field_name} must not contain duplicate codes")
        seen.add(key)
    return options


def _validate_image_magic_bytes(data: bytes, mime_type: AllowedImageMime) -> None:
    if mime_type == "image/png" and not data.startswith(_PNG_SIGNATURE):
        raise ValueError("image bytes do not match declared mime_type image/png")
    if mime_type == "image/jpeg" and not data.startswith(_JPEG_SIGNATURE):
        raise ValueError("image bytes do not match declared mime_type image/jpeg")


def _require_finite_nonzero_vector(vector: list[float]) -> None:
    has_nonzero = False
    for value in vector:
        if not math.isfinite(value):
            raise ValueError("report_embeddings values must be finite")
        if value:
            has_nonzero = True
    if not has_nonzero:
        raise ValueError("report_embeddings vectors cannot be zero vectors")


def _validate_report_embeddings(
    report_embeddings: list[list[float]],
    report_embedding_meta: EmbeddingIdentity | None,
) -> None:
    if not report_embeddings:
        return
    if report_embedding_meta is None:
        raise ValueError("report_embedding_meta is required when report_embeddings are provided")
    dim = len(report_embeddings[0])
    if dim == 0:
        raise ValueError("report_embeddings vectors cannot be empty")
    if dim > MAX_EMBEDDING_DIMENSIONS:
        raise ValueError(f"report_embeddings vector dimension exceeds {MAX_EMBEDDING_DIMENSIONS}")
    if dim != report_embedding_meta.dimensions:
        raise ValueError(
            "report_embeddings vector dimension must match report_embedding_meta.dimensions"
        )
    for vec in report_embeddings:
        if len(vec) != dim:
            raise ValueError("all report_embeddings must have the same dimension")
        _require_finite_nonzero_vector(vec)


class HealthResponse(BaseModel):
    status: Literal["ok"] = "ok"


class LocationInput(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)

    name: str | None = Field(default=None, max_length=200)
    latitude: float | None = Field(default=None, ge=-90.0, le=90.0)
    longitude: float | None = Field(default=None, ge=-180.0, le=180.0)


class ImageInput(BaseModel):
    mime_type: AllowedImageMime
    data_base64: str = Field(min_length=1)

    @field_validator("data_base64")
    @classmethod
    def validate_base64_payload(cls, value: str) -> str:
        payload = value.strip()
        if payload.startswith("data:") and "," in payload:
            payload = payload.split(",", 1)[1].strip()
        if not payload:
            raise ValueError("image payload cannot be empty")
        if len(payload) > MAX_IMAGE_BASE64_CHARS:
            raise ValueError("image exceeds 10 MB limit")
        try:
            decoded = base64.b64decode(payload, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise ValueError("data_base64 must be valid base64") from exc
        if not decoded:
            raise ValueError("image payload cannot be empty")
        if len(decoded) > MAX_IMAGE_BYTES:
            raise ValueError("image exceeds 10 MB limit")
        return payload

    @model_validator(mode="after")
    def validate_magic_bytes(self) -> ImageInput:
        decoded = self.decode_bytes()
        _validate_image_magic_bytes(decoded, self.mime_type)
        return self

    def decode_bytes(self) -> bytes:
        return base64.b64decode(self.data_base64, validate=True)


class CategoryOption(BaseModel):
    code: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=400)

    @field_validator("code")
    @classmethod
    def check_code(cls, value: str) -> str:
        return _require_non_blank(value, "code")

    @field_validator("name")
    @classmethod
    def check_name(cls, value: str) -> str:
        return _require_non_blank(value, "name")


class DepartmentOption(BaseModel):
    code: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=120)
    responsibility_scope: str = Field(min_length=1, max_length=600)
    supported_categories: list[NonBlankCodeItem] = Field(default_factory=list, max_length=20)
    location_scope: str | None = Field(default=None, max_length=200)

    @field_validator("code")
    @classmethod
    def check_code(cls, value: str) -> str:
        return _require_non_blank(value, "code")

    @field_validator("name")
    @classmethod
    def check_name(cls, value: str) -> str:
        return _require_non_blank(value, "name")

    @field_validator("responsibility_scope")
    @classmethod
    def check_responsibility_scope(cls, value: str) -> str:
        return _require_non_blank(value, "responsibility_scope")

    @field_validator("supported_categories")
    @classmethod
    def check_supported_categories(cls, values: list[str]) -> list[str]:
        return [_require_non_blank(item, "supported_categories") for item in values]

    @field_validator("location_scope")
    @classmethod
    def check_location_scope(cls, value: str | None) -> str | None:
        return _normalize_optional_text(value)


class FactorScoreGuideInput(BaseModel):
    """Optional custom score descriptions (0..3) for a single severity factor."""

    model_config = ConfigDict(populate_by_name=True)

    score_0: str | None = Field(default=None, max_length=400, alias="0")
    score_1: str | None = Field(default=None, max_length=400, alias="1")
    score_2: str | None = Field(default=None, max_length=400, alias="2")
    score_3: str | None = Field(default=None, max_length=400, alias="3")


class SeverityFactorGuideInput(BaseModel):
    """Optional custom 0..3 scoring guide per objective severity factor."""

    safety_risk: FactorScoreGuideInput | None = None
    operational_impact: FactorScoreGuideInput | None = None
    affected_scope: FactorScoreGuideInput | None = None
    urgency: FactorScoreGuideInput | None = None


class SeverityWeightsInput(BaseModel):
    """Optional weights for deterministic severity scoring (normalized to sum to 1.0)."""

    model_config = ConfigDict(allow_inf_nan=False)

    safety_risk: float = Field(default=0.40, ge=0.0, le=MAX_SEVERITY_WEIGHT)
    operational_impact: float = Field(default=0.25, ge=0.0, le=MAX_SEVERITY_WEIGHT)
    affected_scope: float = Field(default=0.20, ge=0.0, le=MAX_SEVERITY_WEIGHT)
    urgency: float = Field(default=0.15, ge=0.0, le=MAX_SEVERITY_WEIGHT)

    @model_validator(mode="after")
    def validate_positive_sum(self) -> SeverityWeightsInput:
        total = self.safety_risk + self.operational_impact + self.affected_scope + self.urgency
        if not math.isfinite(total) or total <= 0:
            raise ValueError("severity_weights must have a positive finite sum")
        return self


class SeverityThresholdsInput(BaseModel):
    """Optional score thresholds (0 < medium < high < critical <= 3.0)."""

    model_config = ConfigDict(allow_inf_nan=False)

    medium: float = Field(default=0.80, gt=0.0, le=3.0)
    high: float = Field(default=1.60, gt=0.0, le=3.0)
    critical: float = Field(default=2.35, gt=0.0, le=3.0)

    @model_validator(mode="after")
    def validate_strict_order(self) -> SeverityThresholdsInput:
        if not (0.0 < self.medium < self.high < self.critical <= 3.0):
            raise ValueError("severity_thresholds must satisfy 0 < medium < high < critical <= 3.0")
        return self


class ProviderAlternativeCategory(BaseModel):
    category_code: str
    confidence: float


class ProviderClassification(BaseModel):
    category_code: str
    confidence: float
    alternatives: list[ProviderAlternativeCategory] = Field(default_factory=list)
    reason: str


class ProviderSeverity(BaseModel):
    safety_risk: int = Field(ge=0, le=3)
    operational_impact: int = Field(ge=0, le=3)
    affected_scope: int = Field(ge=0, le=3)
    urgency: int = Field(ge=0, le=3)
    confidence: float
    reason: str


class ProviderDepartmentRecommendation(BaseModel):
    department_code: str
    confidence: float
    reason: str


class AlternativeCategory(BaseModel):
    category_code: str
    category_name: str
    confidence: float = Field(ge=0.0, le=1.0)


class ClassificationResult(BaseModel):
    category_code: str
    category_name: str
    confidence: float = Field(ge=0.0, le=1.0)
    alternatives: list[AlternativeCategory] = Field(default_factory=list)
    reason: str


class SeverityFactorsResult(BaseModel):
    safety_risk: int = Field(ge=0, le=3)
    operational_impact: int = Field(ge=0, le=3)
    affected_scope: int = Field(ge=0, le=3)
    urgency: int = Field(ge=0, le=3)


class SeverityResult(BaseModel):
    level: SeverityLevel
    risk_score: float = Field(ge=0.0, le=3.0)
    factors: SeverityFactorsResult
    safety_override_triggered: bool
    confidence: float = Field(ge=0.0, le=1.0)
    reason: str


class DepartmentRecommendation(BaseModel):
    department_code: str
    department_name: str
    confidence: float = Field(ge=0.0, le=1.0)
    reason: str


class EmbeddingIdentity(BaseModel):
    model: str = Field(min_length=1, max_length=120)
    dimensions: int = Field(ge=1, le=MAX_EMBEDDING_DIMENSIONS)
    text_version: str = Field(default="v1", min_length=1, max_length=32)

    @field_validator("model")
    @classmethod
    def check_model(cls, value: str) -> str:
        return _require_non_blank(value, "model")

    @field_validator("text_version")
    @classmethod
    def check_text_version(cls, value: str) -> str:
        return _require_non_blank(value, "text_version")


class EmbeddingResult(BaseModel):
    model: str
    dimensions: int = Field(ge=1)
    text_version: str = "v1"
    values: list[float]


class FieldError(BaseModel):
    loc: str
    message: str
    type: str


class ErrorDetail(BaseModel):
    code: str
    message: str
    details: list[FieldError] | None = None


class ErrorResponse(BaseModel):
    error: ErrorDetail


def _validate_embedding_blend(
    summary_weight: float,
    reports_weight: float,
    report_embeddings: list[list[float]],
    report_embedding_meta: EmbeddingIdentity | None,
) -> None:
    if (summary_weight + reports_weight) == 0:
        raise ValueError("summary_weight and reports_weight cannot both be zero")
    _validate_report_embeddings(report_embeddings, report_embedding_meta)


def _unique_category_codes(options: list[CategoryOption]) -> list[CategoryOption]:
    return _require_unique_option_codes(options, "categories")


def _unique_department_codes(options: list[DepartmentOption]) -> list[DepartmentOption]:
    return _require_unique_option_codes(options, "departments")
