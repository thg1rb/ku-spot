from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .common import (
    DEFAULT_DEPARTMENT_MIN_CONFIDENCE,
    DEFAULT_MAX_RECOMMENDED_DEPARTMENTS,
    DOMAIN_PATTERN,
    LANGUAGE_PATTERN,
    MAX_RECOMMENDED_DEPARTMENTS_LIMIT,
    CategoryOption,
    ClassificationResult,
    DepartmentOption,
    DepartmentRecommendation,
    EmbeddingIdentity,
    EmbeddingResult,
    NonBlankCodeItem,
    ProviderClassification,
    ProviderDepartmentRecommendation,
    ProviderSeverity,
    SeverityFactorGuideInput,
    SeverityLevel,
    SeverityResult,
    SeverityThresholdsInput,
    SeverityWeightsInput,
    _normalize_optional_text,
    _require_non_blank,
    _unique_category_codes,
    _unique_department_codes,
    _validate_embedding_blend,
)
from .examples import CAMPUS_TAXONOMY_EXAMPLE


class TicketReportSource(BaseModel):
    report_id: str | None = Field(default=None, max_length=128)
    title: str = Field(min_length=1, max_length=200)
    description: str = Field(min_length=1, max_length=4000)
    location_name: str | None = Field(default=None, max_length=200)
    observed_severity: SeverityLevel | None = None

    @field_validator("title")
    @classmethod
    def check_title(cls, value: str) -> str:
        return _require_non_blank(value, "title")

    @field_validator("description")
    @classmethod
    def check_description(cls, value: str) -> str:
        return _require_non_blank(value, "description")


class CurrentTicketInput(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    description: str = Field(min_length=1, max_length=4000)
    severity: SeverityLevel | None = None
    department_codes: list[NonBlankCodeItem] = Field(default_factory=list, max_length=20)

    @field_validator("title")
    @classmethod
    def check_title(cls, value: str) -> str:
        return _require_non_blank(value, "title")

    @field_validator("description")
    @classmethod
    def check_description(cls, value: str) -> str:
        return _require_non_blank(value, "description")

    @field_validator("department_codes")
    @classmethod
    def check_department_codes(cls, values: list[str]) -> list[str]:
        return [_require_non_blank(item, "department_codes") for item in values]


class SummarizeTicketRequest(BaseModel):
    model_config = ConfigDict(
        allow_inf_nan=False,
        json_schema_extra={
            "example": {
                "campus_name": "วิทยาเขตบางเขน",
                "domain": "campus_facilities",
                "language": "th",
                "model": "gemini-3.5-flash-lite",
                "location_name": "อาคารศูนย์เรียนรวม 3 (ศร.3)",
                "category_name": "ไฟฟ้าและแสงสว่าง",
                "current_ticket": {
                    "title": "ตู้ไฟหน้าลิฟต์ ศร.3 ชั้น 2 มีกลิ่นไหม้",
                    "description": "เดินผ่านหน้าลิฟต์ชั้น 2 ได้กลิ่นเหม็นไหม้และมีเสียงช็อตเบา ๆ เป็นระยะ",
                    "severity": "HIGH",
                    "department_codes": ["BUILDINGS_UTILITIES"],
                },
                "reports": [
                    {
                        "report_id": "R-001",
                        "title": "ตู้ไฟหน้าลิฟต์ ศร.3 ชั้น 2 มีกลิ่นไหม้",
                        "description": "เดินผ่านหน้าลิฟต์ชั้น 2 ได้กลิ่นเหม็นไหม้และมีเสียงช็อตเบา ๆ เป็นระยะ",
                        "location_name": "อาคารศูนย์เรียนรวม 3 (ศร.3) ชั้น 2",
                        "observed_severity": "HIGH",
                    },
                    {
                        "report_id": "R-002",
                        "title": "ตู้เบรกเกอร์ ศร.3 ชั้น 2 ร้อนผิดปกติและมีประกายไฟ",
                        "description": "เพิ่งขึ้นลิฟต์มาชั้น 2 ตู้เบรกเกอร์ไฟข้างลิฟต์ร้อนมาก มีกลิ่นไหม้แรง และเห็นประกายไฟเล็กน้อย",
                        "location_name": "อาคารศูนย์เรียนรวม 3 (ศร.3) โถงลิฟต์ชั้น 2",
                        "observed_severity": "CRITICAL",
                    },
                ],
                **CAMPUS_TAXONOMY_EXAMPLE,
                "safety_override": True,
                "include_embedding": True,
                "report_embeddings": [],
                "report_embedding_meta": {
                    "model": "gemini-embedding-2",
                    "dimensions": 768,
                    "text_version": "v1",
                },
                "summary_weight": 0.6,
                "reports_weight": 0.4,
            }
        },
    )

    campus_name: str | None = Field(default=None, min_length=1, max_length=200)
    domain: str = Field(
        default="campus_facilities",
        min_length=1,
        max_length=80,
        pattern=DOMAIN_PATTERN,
    )
    language: str = Field(
        default="th",
        min_length=2,
        max_length=16,
        pattern=LANGUAGE_PATTERN,
    )
    model: str | None = Field(default=None, min_length=1, max_length=120)
    location_name: str | None = Field(default=None, max_length=200)
    category_name: str | None = Field(default=None, max_length=120)
    current_ticket: CurrentTicketInput | None = None
    reports: list[TicketReportSource] = Field(min_length=1, max_length=50)
    categories: list[CategoryOption] = Field(default_factory=list, max_length=50)
    departments: list[DepartmentOption] = Field(default_factory=list, max_length=50)
    department_min_confidence: float = Field(
        default=DEFAULT_DEPARTMENT_MIN_CONFIDENCE, ge=0.0, le=1.0
    )
    max_recommended_departments: int = Field(
        default=DEFAULT_MAX_RECOMMENDED_DEPARTMENTS,
        ge=1,
        le=MAX_RECOMMENDED_DEPARTMENTS_LIMIT,
    )
    severity_factor_guide: SeverityFactorGuideInput = Field(
        default_factory=SeverityFactorGuideInput
    )
    severity_weights: SeverityWeightsInput = Field(default_factory=SeverityWeightsInput)
    severity_thresholds: SeverityThresholdsInput = Field(default_factory=SeverityThresholdsInput)
    safety_override: bool = True
    include_embedding: bool = True
    report_embeddings: list[list[float]] = Field(default_factory=list, max_length=50)
    report_embedding_meta: EmbeddingIdentity | None = None
    summary_weight: float = Field(default=0.6, ge=0.0, le=1.0)
    reports_weight: float = Field(default=0.4, ge=0.0, le=1.0)

    _check_categories = field_validator("categories")(_unique_category_codes)
    _check_departments = field_validator("departments")(_unique_department_codes)

    @field_validator("location_name", "category_name")
    @classmethod
    def normalize_optional_names(cls, value: str | None) -> str | None:
        return _normalize_optional_text(value)

    @model_validator(mode="after")
    def validate_weights_and_vectors(self) -> SummarizeTicketRequest:
        _validate_embedding_blend(
            self.summary_weight,
            self.reports_weight,
            self.report_embeddings,
            self.report_embedding_meta,
        )
        return self


class ProviderSummarizeTicketOutput(BaseModel):
    ticket_title: str
    ticket_description: str
    classification: ProviderClassification | None = None
    severity: ProviderSeverity
    recommended_departments: list[ProviderDepartmentRecommendation] = Field(default_factory=list)
    keywords: list[str] = Field(default_factory=list)


class SummarizeTicketResponse(BaseModel):
    request_id: str
    provider: str
    model: str
    latency_ms: int = Field(ge=0)
    ticket_title: str
    ticket_description: str
    classification: ClassificationResult | None = None
    severity: SeverityResult
    recommended_departments: list[DepartmentRecommendation] = Field(default_factory=list)
    keywords: list[str] = Field(default_factory=list)
    blended_embedding: EmbeddingResult | None = None


class EmbedTicketRequest(BaseModel):
    model_config = ConfigDict(
        allow_inf_nan=False,
        json_schema_extra={
            "example": {
                "domain": "campus_facilities",
                "title": "ตู้ควบคุมไฟฟ้าหน้าลิฟต์ชั้น 2 อาคาร ศร.3 มีกลิ่นไหม้และเสียงช็อต",
                "description": "พบกลิ่นเหม็นไหม้ เสียงช็อต และความร้อนผิดปกติจากตู้ควบคุมไฟโถงลิฟต์ชั้น 2 อาคาร ศร.3",
                "location_name": "อาคารศูนย์เรียนรวม 3 (ศร.3)",
                "category_name": "ไฟฟ้าและแสงสว่าง",
                "report_embeddings": [],
                "report_embedding_meta": {
                    "model": "gemini-embedding-2",
                    "dimensions": 768,
                    "text_version": "v1",
                },
                "summary_weight": 0.6,
                "reports_weight": 0.4,
            }
        },
    )

    domain: str = Field(
        default="campus_facilities",
        min_length=1,
        max_length=80,
        pattern=DOMAIN_PATTERN,
    )
    title: str = Field(min_length=1, max_length=200)
    description: str = Field(min_length=1, max_length=4000)
    location_name: str | None = Field(default=None, max_length=200)
    category_name: str | None = Field(default=None, max_length=120)
    report_embeddings: list[list[float]] = Field(default_factory=list, max_length=50)
    report_embedding_meta: EmbeddingIdentity | None = None
    summary_weight: float = Field(default=0.6, ge=0.0, le=1.0)
    reports_weight: float = Field(default=0.4, ge=0.0, le=1.0)

    @field_validator("title")
    @classmethod
    def check_title(cls, value: str) -> str:
        return _require_non_blank(value, "title")

    @field_validator("description")
    @classmethod
    def check_description(cls, value: str) -> str:
        return _require_non_blank(value, "description")

    @field_validator("location_name", "category_name")
    @classmethod
    def normalize_optional_names(cls, value: str | None) -> str | None:
        return _normalize_optional_text(value)

    @model_validator(mode="after")
    def validate_weights_and_vectors(self) -> EmbedTicketRequest:
        _validate_embedding_blend(
            self.summary_weight,
            self.reports_weight,
            self.report_embeddings,
            self.report_embedding_meta,
        )
        return self


class EmbedTicketResponse(BaseModel):
    request_id: str
    provider: str
    latency_ms: int = Field(ge=0)
    blended_embedding: EmbeddingResult
