import json
from pathlib import Path
from typing import TypedDict, cast

import pytest

from ku_spot_ai.scoring.severity import SeverityFactors, SeverityWeights, compute_severity


class FactorFields(TypedDict):
    safetyRisk: int
    operationalImpact: int
    affectedScope: int
    urgency: int


class CampusCase(TypedDict):
    factors: FactorFields
    riskScore: float
    level: str
    safetyOverrideTriggered: bool


def test_campus_severity_matches_shared_fixture() -> None:
    fixture = Path(__file__).resolve().parents[3] / "contracts/testdata/campus-severity.json"
    cases = cast(list[CampusCase], json.loads(fixture.read_text(encoding="utf-8")))
    seen: set[SeverityFactors] = set()
    assert len(cases) == 256
    for case in cases:
        fields = case["factors"]
        factors = SeverityFactors(
            safety_risk=fields["safetyRisk"],
            operational_impact=fields["operationalImpact"],
            affected_scope=fields["affectedScope"],
            urgency=fields["urgency"],
        )
        assert factors not in seen
        seen.add(factors)
        result = compute_severity(factors)
        assert (result.risk_score, result.level, result.safety_override_triggered) == (
            case["riskScore"],
            case["level"],
            case["safetyOverrideTriggered"],
        )


@pytest.mark.parametrize(("factor", "score"), [(1, 0.0312), (3, 0.0938)])
def test_severity_rounds_half_even(factor: int, score: float) -> None:
    weights = SeverityWeights(safety_risk=1, operational_impact=31, affected_scope=0, urgency=0)
    assert compute_severity(SeverityFactors(factor, 0, 0, 0), weights=weights).risk_score == score
