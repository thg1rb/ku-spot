from __future__ import annotations

import json
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .common import (
    DEFAULT_DEPARTMENT_MIN_CONFIDENCE,
    DEFAULT_MAX_RECOMMENDED_DEPARTMENTS,
    DOMAIN_PATTERN,
    LANGUAGE_PATTERN,
    MAX_METADATA_JSON_BYTES,
    MAX_METADATA_KEY_LENGTH,
    MAX_METADATA_KEYS,
    MAX_RECOMMENDED_DEPARTMENTS_LIMIT,
    MAX_TOTAL_IMAGE_BYTES,
    CategoryOption,
    ClassificationResult,
    DepartmentOption,
    DepartmentRecommendation,
    EmbeddingResult,
    ImageInput,
    LocationInput,
    ProviderClassification,
    ProviderDepartmentRecommendation,
    ProviderSeverity,
    SeverityFactorGuideInput,
    SeverityResult,
    SeverityThresholdsInput,
    SeverityWeightsInput,
    _require_non_blank,
    _unique_category_codes,
    _unique_department_codes,
)
from .examples import CAMPUS_TAXONOMY_EXAMPLE

AnalyzeTask = Literal["classify", "severity", "keywords", "departments", "embed"]


class ReportItemInput(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)

    title: str = Field(min_length=1, max_length=200)
    description: str = Field(min_length=1, max_length=4000)
    location: LocationInput | None = None
    images: list[ImageInput] = Field(default_factory=list, max_length=5)
    metadata: dict[str, Any] = Field(default_factory=dict, examples=[{}])

    @field_validator("title")
    @classmethod
    def check_title(cls, value: str) -> str:
        return _require_non_blank(value, "title")

    @field_validator("description")
    @classmethod
    def check_description(cls, value: str) -> str:
        return _require_non_blank(value, "description")

    @field_validator("metadata")
    @classmethod
    def check_metadata_bounds(cls, value: dict[str, Any]) -> dict[str, Any]:
        if len(value) > MAX_METADATA_KEYS:
            raise ValueError(f"metadata cannot contain more than {MAX_METADATA_KEYS} keys")
        for key in value:
            if not key or len(key) > MAX_METADATA_KEY_LENGTH:
                raise ValueError(f"metadata keys must be 1..{MAX_METADATA_KEY_LENGTH} characters")
        serialized = json.dumps(value, ensure_ascii=False, allow_nan=False).encode("utf-8")
        if len(serialized) > MAX_METADATA_JSON_BYTES:
            raise ValueError(
                f"metadata serialized size cannot exceed {MAX_METADATA_JSON_BYTES} bytes"
            )
        return value

    @model_validator(mode="after")
    def check_total_image_budget(self) -> ReportItemInput:
        total_bytes = sum(len(img.decode_bytes()) for img in self.images)
        if total_bytes > MAX_TOTAL_IMAGE_BYTES:
            raise ValueError(
                f"combined decoded images exceed {MAX_TOTAL_IMAGE_BYTES // (1024 * 1024)} MB inline budget"
            )
        return self


class TaxonomyInput(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)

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


class TriageAnalyzeRequest(BaseModel):
    model_config = ConfigDict(
        allow_inf_nan=False,
        json_schema_extra={
            "example": {
                "campus_name": "วิทยาเขตบางเขน",
                "domain": "campus_facilities",
                "language": "th",
                "model": "gemini-3.5-flash-lite",
                "tasks": ["classify", "severity", "departments", "keywords", "embed"],
                "item": {
                    "title": "ตู้ควบคุมไฟฟ้ามีกลิ่นไหม้และเสียงช็อต ชั้น 2 ศร.3",
                    "description": "พบกลิ่นเหม็นไหม้และเสียงช็อตเป็นระยะจากตู้ควบคุมไฟหน้าลิฟต์ชั้น 2 อาคาร ศร.3",
                    "location": {
                        "name": "อาคารศูนย์เรียนรวม 3 (ศร.3)",
                        "latitude": 13.8476,
                        "longitude": 100.5696,
                    },
                    "images": [],
                    "metadata": {"building_code": "LH3", "floor": 2},
                },
                "taxonomy": {
                    **CAMPUS_TAXONOMY_EXAMPLE,
                    "safety_override": True,
                },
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
    tasks: list[AnalyzeTask] = Field(
        default_factory=lambda: ["classify", "severity", "keywords", "embed"],
        min_length=1,
        max_length=5,
    )
    item: ReportItemInput
    taxonomy: TaxonomyInput = Field(default_factory=TaxonomyInput)

    @field_validator("tasks")
    @classmethod
    def check_unique_tasks(cls, value: list[AnalyzeTask]) -> list[AnalyzeTask]:
        if len(set(value)) != len(value):
            raise ValueError("tasks must not contain duplicates")
        return value

    @model_validator(mode="after")
    def validate_taxonomy_requirements(self) -> TriageAnalyzeRequest:
        if "classify" in self.tasks and not self.taxonomy.categories:
            raise ValueError("taxonomy.categories is required when 'classify' is in tasks")
        if "departments" in self.tasks and not self.taxonomy.departments:
            raise ValueError("taxonomy.departments is required when 'departments' is in tasks")
        return self


class ProviderAnalyzeOutput(BaseModel):
    classification: ProviderClassification | None = None
    severity: ProviderSeverity | None = None
    recommended_departments: list[ProviderDepartmentRecommendation] = Field(default_factory=list)
    keywords: list[str] = Field(default_factory=list)


class TriageAnalyzeResponse(BaseModel):
    request_id: str
    provider: str
    model: str | None = None
    latency_ms: int = Field(ge=0)
    classification: ClassificationResult | None = None
    severity: SeverityResult | None = None
    recommended_departments: list[DepartmentRecommendation] = Field(default_factory=list)
    keywords: list[str] = Field(default_factory=list)
    embedding: EmbeddingResult | None = None
