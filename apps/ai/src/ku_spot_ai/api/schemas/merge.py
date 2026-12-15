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
    NonBlankCodeItem,
    SeverityFactorGuideInput,
    SeverityLevel,
    SeverityResult,
    SeverityThresholdsInput,
    SeverityWeightsInput,
    _normalize_optional_text,
    _require_non_blank,
    _unique_category_codes,
    _unique_department_codes,
)
from .examples import CAMPUS_TAXONOMY_EXAMPLE


class MergeTicketSource(BaseModel):
    ticket_id: str | None = Field(default=None, max_length=128)
    title: str = Field(min_length=1, max_length=200)
    description: str = Field(min_length=1, max_length=4000)
    location_name: str | None = Field(default=None, max_length=200)
    category_name: str | None = Field(default=None, max_length=120)
    severity: SeverityLevel | None = None
    department_codes: list[NonBlankCodeItem] = Field(default_factory=list, max_length=20)

    @field_validator("ticket_id", "location_name", "category_name")
    @classmethod
    def normalize_optional_fields(cls, value: str | None) -> str | None:
        return _normalize_optional_text(value)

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


class MergeTicketsRequest(BaseModel):
    model_config = ConfigDict(
        allow_inf_nan=False,
        json_schema_extra={
            "example": {
                "campus_name": "วิทยาเขตบางเขน",
                "domain": "campus_facilities",
                "language": "th",
                "model": "gemini-3.5-flash-lite",
                "target_ticket": {
                    "ticket_id": "TKT-2026-0041",
                    "title": "ตู้ไฟหน้าลิฟต์ ศร.3 ชั้น 2 มีกลิ่นไหม้",
                    "description": "เดินผ่านหน้าลิฟต์ชั้น 2 ได้กลิ่นเหม็นไหม้และมีเสียงช็อตเบา ๆ เป็นระยะ",
                    "location_name": "อาคารศูนย์เรียนรวม 3 (ศร.3) ชั้น 2",
                    "category_name": "ไฟฟ้าและแสงสว่าง",
                    "severity": "HIGH",
                    "department_codes": ["BUILDINGS_UTILITIES"],
                },
                "source_ticket": {
                    "ticket_id": "TKT-2026-0042",
                    "title": "ตู้เบรกเกอร์โถงลิฟต์ ศร.3 ชั้น 2 ร้อนผิดปกติและมีประกายไฟ",
                    "description": "พบตู้เบรกเกอร์ข้างลิฟต์ชั้น 2 ร้อนจัด มีกลิ่นไหม้แรง และเห็นประกายไฟเล็กน้อย",
                    "location_name": "อาคารศูนย์เรียนรวม 3 (ศร.3) โถงลิฟต์ชั้น 2",
                    "category_name": "ความปลอดภัยและการจราจร",
                    "severity": "CRITICAL",
                    "department_codes": ["SAFETY_SECURITY"],
                },
                **CAMPUS_TAXONOMY_EXAMPLE,
                "safety_override": True,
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
    target_ticket: MergeTicketSource
    source_ticket: MergeTicketSource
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

    _check_categories = field_validator("categories")(_unique_category_codes)
    _check_departments = field_validator("departments")(_unique_department_codes)

    @model_validator(mode="after")
    def validate_distinct_tickets(self) -> MergeTicketsRequest:
        if (
            self.target_ticket.ticket_id is not None
            and self.source_ticket.ticket_id is not None
            and self.target_ticket.ticket_id.lower() == self.source_ticket.ticket_id.lower()
        ):
            raise ValueError("target_ticket.ticket_id and source_ticket.ticket_id must be distinct")
        return self


class MergeTicketsResponse(BaseModel):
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
