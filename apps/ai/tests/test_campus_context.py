from collections.abc import Callable
from typing import Any

import pytest
from pydantic import BaseModel, ValidationError

from ku_spot_ai.api.schemas import (
    MergeTicketsRequest,
    RephraseRequest,
    SummarizeTicketRequest,
    TriageAnalyzeRequest,
)
from ku_spot_ai.prompts.triage import (
    BuiltPrompt,
    build_analyze_prompts,
    build_merge_tickets_prompts,
    build_rephrase_prompts,
    build_summarize_ticket_prompts,
)


@pytest.mark.parametrize(
    ("schema", "build_prompt"),
    [
        (RephraseRequest, build_rephrase_prompts),
        (TriageAnalyzeRequest, build_analyze_prompts),
        (SummarizeTicketRequest, build_summarize_ticket_prompts),
        (MergeTicketsRequest, build_merge_tickets_prompts),
    ],
)
def test_campus_is_optional_and_passed_as_untrusted_prompt_data(
    schema: type[BaseModel], build_prompt: Callable[[Any], BuiltPrompt]
) -> None:
    example = dict(schema.model_json_schema()["example"])
    del example["campus_name"]

    legacy = build_prompt(schema.model_validate(example))
    assert '"campus_name"' not in legacy.user_text

    campus = "วิทยาเขตศรีราชา"
    prompt = build_prompt(schema.model_validate({**example, "campus_name": campus}))
    assert f'"campus_name": "{campus}"' in prompt.user_text
    assert campus not in prompt.system_instruction

    with pytest.raises(ValidationError, match="campus_name"):
        schema.model_validate({**example, "campus_name": ""})
