-- +goose Up
ALTER TABLE tickets
    ADD COLUMN safety_risk SMALLINT CHECK (safety_risk BETWEEN 0 AND 3),
    ADD COLUMN operational_impact SMALLINT CHECK (operational_impact BETWEEN 0 AND 3),
    ADD COLUMN affected_scope SMALLINT CHECK (affected_scope BETWEEN 0 AND 3),
    ADD COLUMN urgency SMALLINT CHECK (urgency BETWEEN 0 AND 3),
    ADD COLUMN risk_score DOUBLE PRECISION CHECK (risk_score BETWEEN 0 AND 3),
    ADD COLUMN safety_override_triggered BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN severity_policy_snapshot JSONB;

-- Equal factor levels reproduce each stored severity under Campus Default.
WITH legacy_scores AS (
    SELECT id, CASE severity
        WHEN 'CRITICAL' THEN 3
        WHEN 'HIGH' THEN 2
        WHEN 'MEDIUM' THEN 1
        ELSE 0
    END AS score
    FROM tickets
)
UPDATE tickets AS t
SET safety_risk = s.score,
    operational_impact = s.score,
    affected_scope = s.score,
    urgency = s.score,
    risk_score = s.score,
    safety_override_triggered = (t.severity = 'CRITICAL'),
    severity_policy_snapshot = '{
        "weights":{"safetyRisk":0.4,"operationalImpact":0.25,"affectedScope":0.2,"urgency":0.15},
        "thresholds":{"medium":0.8,"high":1.6,"critical":2.35},
        "safetyOverride":true
    }'::jsonb
FROM legacy_scores AS s
WHERE t.id = s.id;

ALTER TABLE tickets
    ALTER COLUMN safety_risk SET NOT NULL,
    ALTER COLUMN operational_impact SET NOT NULL,
    ALTER COLUMN affected_scope SET NOT NULL,
    ALTER COLUMN urgency SET NOT NULL,
    ALTER COLUMN risk_score SET NOT NULL,
    ALTER COLUMN severity_policy_snapshot SET NOT NULL;

ALTER TABLE ticket_ai_reevaluations
    ADD COLUMN suggested_safety_risk SMALLINT CHECK (suggested_safety_risk BETWEEN 0 AND 3),
    ADD COLUMN suggested_operational_impact SMALLINT CHECK (suggested_operational_impact BETWEEN 0 AND 3),
    ADD COLUMN suggested_affected_scope SMALLINT CHECK (suggested_affected_scope BETWEEN 0 AND 3),
    ADD COLUMN suggested_urgency SMALLINT CHECK (suggested_urgency BETWEEN 0 AND 3),
    ADD COLUMN suggested_risk_score DOUBLE PRECISION CHECK (suggested_risk_score BETWEEN 0 AND 3),
    ADD COLUMN suggested_safety_override_triggered BOOLEAN;

WITH legacy_scores AS (
    SELECT id, CASE suggested_severity
        WHEN 'CRITICAL' THEN 3
        WHEN 'HIGH' THEN 2
        WHEN 'MEDIUM' THEN 1
        ELSE 0
    END AS score
    FROM ticket_ai_reevaluations
    WHERE status = 'COMPLETED'
)
UPDATE ticket_ai_reevaluations AS r
SET suggested_safety_risk = s.score,
    suggested_operational_impact = s.score,
    suggested_affected_scope = s.score,
    suggested_urgency = s.score,
    suggested_risk_score = s.score,
    suggested_safety_override_triggered = COALESCE(r.suggested_severity = 'CRITICAL', FALSE)
FROM legacy_scores AS s
WHERE r.id = s.id;

ALTER TABLE ticket_ai_reevaluations
    ADD CONSTRAINT ticket_ai_reevaluations_severity_details_check CHECK (
        CASE WHEN status = 'COMPLETED' THEN
            num_nonnulls(suggested_safety_risk, suggested_operational_impact, suggested_affected_scope,
                suggested_urgency, suggested_risk_score, suggested_safety_override_triggered) = 6
        ELSE
            num_nonnulls(suggested_safety_risk, suggested_operational_impact, suggested_affected_scope,
                suggested_urgency, suggested_risk_score, suggested_safety_override_triggered) = 0
        END
    );

-- +goose Down
ALTER TABLE ticket_ai_reevaluations
    DROP CONSTRAINT ticket_ai_reevaluations_severity_details_check,
    DROP COLUMN suggested_safety_risk,
    DROP COLUMN suggested_operational_impact,
    DROP COLUMN suggested_affected_scope,
    DROP COLUMN suggested_urgency,
    DROP COLUMN suggested_risk_score,
    DROP COLUMN suggested_safety_override_triggered;

ALTER TABLE tickets
    DROP COLUMN safety_risk,
    DROP COLUMN operational_impact,
    DROP COLUMN affected_scope,
    DROP COLUMN urgency,
    DROP COLUMN risk_score,
    DROP COLUMN safety_override_triggered,
    DROP COLUMN severity_policy_snapshot;
