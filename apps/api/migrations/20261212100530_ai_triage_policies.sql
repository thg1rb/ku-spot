-- +goose Up
CREATE TABLE ai_triage_policies (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    version INTEGER NOT NULL UNIQUE CHECK (version >= 1),
    is_active BOOLEAN NOT NULL DEFAULT FALSE,
    weight_safety_risk DOUBLE PRECISION NOT NULL CHECK (weight_safety_risk >= 0),
    weight_operational_impact DOUBLE PRECISION NOT NULL CHECK (weight_operational_impact >= 0),
    weight_affected_scope DOUBLE PRECISION NOT NULL CHECK (weight_affected_scope >= 0),
    weight_urgency DOUBLE PRECISION NOT NULL CHECK (weight_urgency >= 0),
    threshold_medium DOUBLE PRECISION NOT NULL CHECK (threshold_medium > 0),
    threshold_high DOUBLE PRECISION NOT NULL CHECK (threshold_high > threshold_medium),
    threshold_critical DOUBLE PRECISION NOT NULL CHECK (threshold_critical > threshold_high AND threshold_critical <= 3.0),
    safety_override BOOLEAN NOT NULL DEFAULT TRUE,
    note TEXT NULL,
    metrics_snapshot JSONB NULL,
    created_by UUID NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK ((weight_safety_risk + weight_operational_impact + weight_affected_scope + weight_urgency) > 0)
);

CREATE UNIQUE INDEX uq_ai_triage_policies_active ON ai_triage_policies (is_active) WHERE is_active = TRUE;

INSERT INTO ai_triage_policies (
    version, is_active,
    weight_safety_risk, weight_operational_impact, weight_affected_scope, weight_urgency,
    threshold_medium, threshold_high, threshold_critical, safety_override,
    note
) VALUES (
    1, TRUE,
    0.40, 0.25, 0.20, 0.15,
    0.80, 1.60, 2.35, TRUE,
    'Default ADR 0027 severity policy'
);

ALTER TABLE audit_logs DROP CONSTRAINT IF EXISTS audit_logs_entity_type_check;
ALTER TABLE audit_logs ADD CONSTRAINT audit_logs_entity_type_check
    CHECK (entity_type IN ('REPORT','TICKET','AI_RUN','USER','CATEGORY','DEPARTMENT','LOCATION','RETENTION','AI_POLICY'));

-- +goose Down
ALTER TABLE audit_logs DROP CONSTRAINT IF EXISTS audit_logs_entity_type_check;
ALTER TABLE audit_logs ADD CONSTRAINT audit_logs_entity_type_check
    CHECK (entity_type IN ('REPORT','TICKET','AI_RUN','USER','CATEGORY','DEPARTMENT','LOCATION','RETENTION'));
DROP TABLE IF EXISTS ai_triage_policies;
