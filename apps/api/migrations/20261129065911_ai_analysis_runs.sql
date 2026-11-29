-- +goose Up
CREATE TABLE ai_analysis_runs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    report_id uuid NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
    report_version integer NOT NULL CHECK (report_version >= 1),
    status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','COMPLETED','FAILED')),
    is_outdated boolean NOT NULL DEFAULT false,
    suggested_category_id uuid NULL REFERENCES categories(id) ON DELETE SET NULL,
    category_confidence smallint NULL CHECK (category_confidence BETWEEN 0 AND 100),
    category_reason text NULL,
    alternative_category_id uuid NULL REFERENCES categories(id) ON DELETE SET NULL,
    suggested_severity text NULL CHECK (suggested_severity IN ('LOW','MEDIUM','HIGH','CRITICAL')),
    severity_rationale text NULL,
    keywords text[] NOT NULL DEFAULT '{}',
    embedding_model text NULL,
    embedding_dimensions smallint NULL CHECK (embedding_dimensions > 0),
    embedding_text_version text NULL,
    embedding_values double precision[] NULL,
    match_decision text NULL CHECK (match_decision IN ('MATCHED','NO_MATCH')),
    candidate_ticket_id uuid NULL,
    candidate_similarity smallint NULL CHECK (candidate_similarity BETWEEN 0 AND 100),
    similar_candidates jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(similar_candidates) = 'array'),
    request_id text NULL,
    model_version text NULL,
    latency_ms integer NULL CHECK (latency_ms >= 0),
    error_message text NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (status <> 'FAILED' OR (error_message IS NOT NULL AND btrim(error_message) <> '')),
    CHECK (status = 'FAILED' OR error_message IS NULL),
    CHECK (
        (embedding_values IS NULL AND embedding_model IS NULL AND embedding_dimensions IS NULL AND embedding_text_version IS NULL)
        OR (
            embedding_values IS NOT NULL
            AND embedding_model IS NOT NULL
            AND embedding_dimensions IS NOT NULL
            AND embedding_text_version IS NOT NULL
            AND array_length(embedding_values, 1) = embedding_dimensions
        )
    ),
    CHECK (
        (match_decision IS NULL AND candidate_ticket_id IS NULL AND candidate_similarity IS NULL)
        OR (match_decision = 'NO_MATCH' AND candidate_ticket_id IS NULL AND candidate_similarity IS NULL)
        OR (match_decision = 'MATCHED' AND candidate_ticket_id IS NOT NULL AND candidate_similarity IS NOT NULL)
    )
);

CREATE INDEX ai_analysis_runs_report_latest_idx
    ON ai_analysis_runs (report_id, report_version DESC, created_at DESC, id DESC);
CREATE INDEX ai_analysis_runs_report_active_idx
    ON ai_analysis_runs (report_id) WHERE NOT is_outdated;
CREATE INDEX ai_analysis_runs_status_created_idx
    ON ai_analysis_runs (status, created_at DESC) WHERE status IN ('PENDING','FAILED');
CREATE INDEX ai_analysis_runs_keywords_idx
    ON ai_analysis_runs USING GIN (keywords);

CREATE TABLE ai_analysis_severity_details (
    analysis_run_id uuid PRIMARY KEY REFERENCES ai_analysis_runs(id) ON DELETE CASCADE,
    risk_score double precision NOT NULL CHECK (risk_score >= 0 AND risk_score <= 3),
    safety_risk smallint NOT NULL CHECK (safety_risk BETWEEN 0 AND 3),
    operational_impact smallint NOT NULL CHECK (operational_impact BETWEEN 0 AND 3),
    affected_scope smallint NOT NULL CHECK (affected_scope BETWEEN 0 AND 3),
    urgency smallint NOT NULL CHECK (urgency BETWEEN 0 AND 3),
    safety_override_triggered boolean NOT NULL DEFAULT false,
    confidence double precision NOT NULL CHECK (confidence >= 0 AND confidence <= 1)
);

CREATE TABLE ai_analysis_recommended_departments (
    analysis_run_id uuid NOT NULL REFERENCES ai_analysis_runs(id) ON DELETE CASCADE,
    department_id uuid NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
    rank smallint NOT NULL CHECK (rank >= 1),
    confidence double precision NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
    reason text NOT NULL DEFAULT '',
    PRIMARY KEY (analysis_run_id, department_id),
    UNIQUE (analysis_run_id, rank)
);

CREATE INDEX ai_analysis_recommended_departments_dept_idx
    ON ai_analysis_recommended_departments (department_id);

-- +goose Down
DROP TABLE IF EXISTS ai_analysis_recommended_departments;
DROP TABLE IF EXISTS ai_analysis_severity_details;
DROP TABLE IF EXISTS ai_analysis_runs;
