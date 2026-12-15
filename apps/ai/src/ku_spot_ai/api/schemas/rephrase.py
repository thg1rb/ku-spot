from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field, field_validator

from .common import (
    DOMAIN_PATTERN,
    LANGUAGE_PATTERN,
    DepartmentOption,
    LocationInput,
    _require_non_blank,
)


class RephraseRequest(BaseModel):
    model_config = ConfigDict(
        allow_inf_nan=False,
        json_schema_extra={
            "example": {
                "campus_name": "วิทยาเขตบางเขน",
                "departments": [],
                "domain": "campus_facilities",
                "language": "th",
                "model": "gemini-3.5-flash-lite",
                "title": "ตู้ไฟ ศร3 ชั้น2 เหม็นไหม้",
                "description": "เดินผ่านหน้าลิฟต์ชั้น 2 ตึก ศร.3 ได้กลิ่นเหม็นไหม้ออกมาจากตู้ควบคุมไฟ มีเสียงช็อตเป็นระยะ",
                "location": {
                    "name": "อาคารศูนย์เรียนรวม 3 (ศร.3)",
                    "latitude": 13.8476,
                    "longitude": 100.5696,
                },
            }
        },
    )

    campus_name: str | None = Field(default=None, min_length=1, max_length=200)
    departments: list[DepartmentOption] = Field(default_factory=list, max_length=50)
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
    title: str = Field(min_length=1, max_length=200)
    description: str = Field(min_length=1, max_length=4000)
    location: LocationInput | None = None

    @field_validator("title")
    @classmethod
    def check_title(cls, value: str) -> str:
        return _require_non_blank(value, "title")

    @field_validator("description")
    @classmethod
    def check_description(cls, value: str) -> str:
        return _require_non_blank(value, "description")


class ProviderRephraseOutput(BaseModel):
    rephrased_title: str
    rephrased_description: str


class RephraseResponse(BaseModel):
    request_id: str
    provider: str
    model: str
    latency_ms: int = Field(ge=0)
    rephrased_title: str
    rephrased_description: str
