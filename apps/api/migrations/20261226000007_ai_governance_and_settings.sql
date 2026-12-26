-- +goose Up
CREATE TABLE ai_triage_policies (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    version integer NOT NULL,
    is_active boolean DEFAULT false NOT NULL,
    weight_safety_risk double precision NOT NULL,
    weight_operational_impact double precision NOT NULL,
    weight_affected_scope double precision NOT NULL,
    weight_urgency double precision NOT NULL,
    threshold_medium double precision NOT NULL,
    threshold_high double precision NOT NULL,
    threshold_critical double precision NOT NULL,
    safety_override boolean DEFAULT true NOT NULL,
    note text,
    metrics_snapshot jsonb,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    department_min_confidence double precision DEFAULT 0.45 NOT NULL,
    max_recommended_departments integer DEFAULT 3 NOT NULL,
    factor_guide jsonb,
    CONSTRAINT ai_triage_policies_check CHECK ((threshold_high > threshold_medium)),
    CONSTRAINT ai_triage_policies_check1 CHECK (((threshold_critical > threshold_high) AND (threshold_critical <= (3.0)::double precision))),
    CONSTRAINT ai_triage_policies_check2 CHECK (((((weight_safety_risk + weight_operational_impact) + weight_affected_scope) + weight_urgency) > (0)::double precision)),
    CONSTRAINT ai_triage_policies_department_min_confidence_check CHECK (((department_min_confidence >= (0)::double precision) AND (department_min_confidence <= (1)::double precision))),
    CONSTRAINT ai_triage_policies_max_recommended_departments_check CHECK (((max_recommended_departments >= 1) AND (max_recommended_departments <= 10))),
    CONSTRAINT ai_triage_policies_threshold_medium_check CHECK ((threshold_medium > (0)::double precision)),
    CONSTRAINT ai_triage_policies_version_check CHECK ((version >= 1)),
    CONSTRAINT ai_triage_policies_weight_affected_scope_check CHECK ((weight_affected_scope >= (0)::double precision)),
    CONSTRAINT ai_triage_policies_weight_operational_impact_check CHECK ((weight_operational_impact >= (0)::double precision)),
    CONSTRAINT ai_triage_policies_weight_safety_risk_check CHECK ((weight_safety_risk >= (0)::double precision)),
    CONSTRAINT ai_triage_policies_weight_urgency_check CHECK ((weight_urgency >= (0)::double precision)),
    CONSTRAINT ai_triage_policies_pkey PRIMARY KEY (id),
    CONSTRAINT ai_triage_policies_version_key UNIQUE (version),
    CONSTRAINT ai_triage_policies_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id)
);

CREATE UNIQUE INDEX uq_ai_triage_policies_active ON ai_triage_policies USING btree (is_active) WHERE (is_active = true);

CREATE TABLE ai_model_settings (
    id integer NOT NULL,
    triage_model text NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ai_model_settings_id_check CHECK ((id = 1)),
    CONSTRAINT ai_model_settings_pkey PRIMARY KEY (id),
    CONSTRAINT ai_model_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES users(id)
);

-- +goose Down
DROP TABLE ai_model_settings;
DROP TABLE ai_triage_policies;
