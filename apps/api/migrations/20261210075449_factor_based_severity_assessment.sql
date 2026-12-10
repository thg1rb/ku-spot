-- +goose Up
ALTER TABLE tickets
    ADD COLUMN safety_risk SMALLINT NOT NULL CHECK (safety_risk BETWEEN 0 AND 3),
    ADD COLUMN operational_impact SMALLINT NOT NULL CHECK (operational_impact BETWEEN 0 AND 3),
    ADD COLUMN affected_scope SMALLINT NOT NULL CHECK (affected_scope BETWEEN 0 AND 3),
    ADD COLUMN urgency SMALLINT NOT NULL CHECK (urgency BETWEEN 0 AND 3),
    ADD COLUMN risk_score DOUBLE PRECISION NOT NULL CHECK (risk_score BETWEEN 0 AND 3),
    ADD COLUMN safety_override_triggered BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN severity_policy_snapshot JSONB NOT NULL;

ALTER TABLE ticket_ai_reevaluations
    ADD COLUMN suggested_safety_risk SMALLINT CHECK (suggested_safety_risk BETWEEN 0 AND 3),
    ADD COLUMN suggested_operational_impact SMALLINT CHECK (suggested_operational_impact BETWEEN 0 AND 3),
    ADD COLUMN suggested_affected_scope SMALLINT CHECK (suggested_affected_scope BETWEEN 0 AND 3),
    ADD COLUMN suggested_urgency SMALLINT CHECK (suggested_urgency BETWEEN 0 AND 3),
    ADD COLUMN suggested_risk_score DOUBLE PRECISION CHECK (suggested_risk_score BETWEEN 0 AND 3),
    ADD COLUMN suggested_safety_override_triggered BOOLEAN,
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
