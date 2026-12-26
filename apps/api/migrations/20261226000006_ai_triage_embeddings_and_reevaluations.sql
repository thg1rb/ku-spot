-- +goose Up
CREATE TABLE ai_analysis_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    report_id uuid NOT NULL,
    report_version integer NOT NULL,
    status text DEFAULT 'PENDING'::text NOT NULL,
    is_outdated boolean DEFAULT false NOT NULL,
    suggested_category_id uuid,
    category_confidence smallint,
    category_reason text,
    alternative_category_id uuid,
    suggested_severity text,
    severity_rationale text,
    keywords text[] DEFAULT '{}'::text[] NOT NULL,
    embedding_model text,
    embedding_dimensions smallint,
    embedding_text_version text,
    embedding_values double precision[],
    request_id text,
    model_version text,
    latency_ms integer,
    error_message text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ai_analysis_runs_category_confidence_check CHECK (((category_confidence >= 0) AND (category_confidence <= 100))),
    CONSTRAINT ai_analysis_runs_check CHECK (((status <> 'FAILED'::text) OR ((error_message IS NOT NULL) AND (btrim(error_message) <> ''::text)))),
    CONSTRAINT ai_analysis_runs_check1 CHECK (((status = 'FAILED'::text) OR (error_message IS NULL))),
    CONSTRAINT ai_analysis_runs_check2 CHECK ((((embedding_values IS NULL) AND (embedding_model IS NULL) AND (embedding_dimensions IS NULL) AND (embedding_text_version IS NULL)) OR ((embedding_values IS NOT NULL) AND (embedding_model IS NOT NULL) AND (embedding_dimensions IS NOT NULL) AND (embedding_text_version IS NOT NULL) AND (array_length(embedding_values, 1) = embedding_dimensions)))),
    CONSTRAINT ai_analysis_runs_embedding_dimensions_check CHECK ((embedding_dimensions > 0)),
    CONSTRAINT ai_analysis_runs_latency_ms_check CHECK ((latency_ms >= 0)),
    CONSTRAINT ai_analysis_runs_report_version_check CHECK ((report_version >= 1)),
    CONSTRAINT ai_analysis_runs_status_check CHECK ((status = ANY (ARRAY['PENDING'::text, 'COMPLETED'::text, 'FAILED'::text]))),
    CONSTRAINT ai_analysis_runs_suggested_severity_check CHECK ((suggested_severity = ANY (ARRAY['LOW'::text, 'MEDIUM'::text, 'HIGH'::text, 'CRITICAL'::text]))),
    CONSTRAINT ai_analysis_runs_pkey PRIMARY KEY (id),
    CONSTRAINT ai_analysis_runs_alternative_category_id_fkey FOREIGN KEY (alternative_category_id) REFERENCES categories(id) ON DELETE SET NULL,
    CONSTRAINT ai_analysis_runs_report_id_fkey FOREIGN KEY (report_id) REFERENCES reports(id) ON DELETE CASCADE,
    CONSTRAINT ai_analysis_runs_suggested_category_id_fkey FOREIGN KEY (suggested_category_id) REFERENCES categories(id) ON DELETE SET NULL
);

CREATE INDEX ai_analysis_runs_keywords_idx ON ai_analysis_runs USING gin (keywords);

CREATE INDEX ai_analysis_runs_report_active_idx ON ai_analysis_runs USING btree (report_id) WHERE (NOT is_outdated);

CREATE INDEX ai_analysis_runs_report_latest_idx ON ai_analysis_runs USING btree (report_id, report_version DESC, created_at DESC, id DESC);

CREATE INDEX ai_analysis_runs_status_created_idx ON ai_analysis_runs USING btree (status, created_at DESC) WHERE (status = ANY (ARRAY['PENDING'::text, 'FAILED'::text]));

CREATE TABLE ai_analysis_severity_details (
    analysis_run_id uuid NOT NULL,
    risk_score double precision NOT NULL,
    safety_risk smallint NOT NULL,
    operational_impact smallint NOT NULL,
    affected_scope smallint NOT NULL,
    urgency smallint NOT NULL,
    safety_override_triggered boolean DEFAULT false NOT NULL,
    confidence double precision NOT NULL,
    CONSTRAINT ai_analysis_severity_details_affected_scope_check CHECK (((affected_scope >= 0) AND (affected_scope <= 3))),
    CONSTRAINT ai_analysis_severity_details_confidence_check CHECK (((confidence >= (0)::double precision) AND (confidence <= (1)::double precision))),
    CONSTRAINT ai_analysis_severity_details_operational_impact_check CHECK (((operational_impact >= 0) AND (operational_impact <= 3))),
    CONSTRAINT ai_analysis_severity_details_risk_score_check CHECK (((risk_score >= (0)::double precision) AND (risk_score <= (3)::double precision))),
    CONSTRAINT ai_analysis_severity_details_safety_risk_check CHECK (((safety_risk >= 0) AND (safety_risk <= 3))),
    CONSTRAINT ai_analysis_severity_details_urgency_check CHECK (((urgency >= 0) AND (urgency <= 3))),
    CONSTRAINT ai_analysis_severity_details_pkey PRIMARY KEY (analysis_run_id),
    CONSTRAINT ai_analysis_severity_details_analysis_run_id_fkey FOREIGN KEY (analysis_run_id) REFERENCES ai_analysis_runs(id) ON DELETE CASCADE
);

CREATE TABLE ai_analysis_recommended_departments (
    analysis_run_id uuid NOT NULL,
    department_id uuid NOT NULL,
    rank smallint NOT NULL,
    confidence double precision NOT NULL,
    reason text DEFAULT ''::text NOT NULL,
    CONSTRAINT ai_analysis_recommended_departments_confidence_check CHECK (((confidence >= (0)::double precision) AND (confidence <= (1)::double precision))),
    CONSTRAINT ai_analysis_recommended_departments_rank_check CHECK ((rank >= 1)),
    CONSTRAINT ai_analysis_recommended_departments_analysis_run_id_rank_key UNIQUE (analysis_run_id, rank),
    CONSTRAINT ai_analysis_recommended_departments_pkey PRIMARY KEY (analysis_run_id, department_id),
    CONSTRAINT ai_analysis_recommended_departments_analysis_run_id_fkey FOREIGN KEY (analysis_run_id) REFERENCES ai_analysis_runs(id) ON DELETE CASCADE,
    CONSTRAINT ai_analysis_recommended_departments_department_id_fkey FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE CASCADE
);

CREATE INDEX ai_analysis_recommended_departments_dept_idx ON ai_analysis_recommended_departments USING btree (department_id);

CREATE TABLE ticket_embeddings (
    ticket_id uuid NOT NULL,
    embedding_model text NOT NULL,
    embedding_dimensions smallint NOT NULL,
    embedding_text_version text NOT NULL,
    embedding_values double precision[] NOT NULL,
    keywords text[] DEFAULT '{}'::text[] NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ticket_embeddings_check CHECK ((array_length(embedding_values, 1) = embedding_dimensions)),
    CONSTRAINT ticket_embeddings_embedding_dimensions_check CHECK ((embedding_dimensions > 0)),
    CONSTRAINT ticket_embeddings_embedding_model_check CHECK ((btrim(embedding_model) <> ''::text)),
    CONSTRAINT ticket_embeddings_embedding_text_version_check CHECK ((btrim(embedding_text_version) <> ''::text)),
    CONSTRAINT ticket_embeddings_pkey PRIMARY KEY (ticket_id),
    CONSTRAINT ticket_embeddings_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE CASCADE
);

CREATE TABLE ticket_ai_reevaluations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    ticket_id uuid NOT NULL,
    triggered_by_report_id uuid NOT NULL,
    ticket_revision integer NOT NULL,
    status text DEFAULT 'PENDING'::text NOT NULL,
    is_outdated boolean DEFAULT false NOT NULL,
    suggested_title text,
    suggested_summary text,
    suggested_severity text,
    recommended_department_ids jsonb DEFAULT '[]'::jsonb NOT NULL,
    rationale text,
    model_version text,
    error_message text,
    is_reviewed boolean DEFAULT false NOT NULL,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    suggested_safety_risk smallint,
    suggested_operational_impact smallint,
    suggested_affected_scope smallint,
    suggested_urgency smallint,
    suggested_risk_score double precision,
    suggested_safety_override_triggered boolean,
    CONSTRAINT ticket_ai_reevaluations_check CHECK (((status <> 'FAILED'::text) OR ((error_message IS NOT NULL) AND (btrim(error_message) <> ''::text)))),
    CONSTRAINT ticket_ai_reevaluations_check1 CHECK (((status = 'FAILED'::text) OR (error_message IS NULL))),
    CONSTRAINT ticket_ai_reevaluations_recommended_department_ids_check CHECK ((jsonb_typeof(recommended_department_ids) = 'array'::text)),
    CONSTRAINT ticket_ai_reevaluations_severity_details_check CHECK (
CASE
    WHEN (status = 'COMPLETED'::text) THEN (num_nonnulls(suggested_safety_risk, suggested_operational_impact, suggested_affected_scope, suggested_urgency, suggested_risk_score, suggested_safety_override_triggered) = 6)
    ELSE (num_nonnulls(suggested_safety_risk, suggested_operational_impact, suggested_affected_scope, suggested_urgency, suggested_risk_score, suggested_safety_override_triggered) = 0)
END),
    CONSTRAINT ticket_ai_reevaluations_status_check CHECK ((status = ANY (ARRAY['PENDING'::text, 'COMPLETED'::text, 'FAILED'::text]))),
    CONSTRAINT ticket_ai_reevaluations_suggested_affected_scope_check CHECK (((suggested_affected_scope >= 0) AND (suggested_affected_scope <= 3))),
    CONSTRAINT ticket_ai_reevaluations_suggested_operational_impact_check CHECK (((suggested_operational_impact >= 0) AND (suggested_operational_impact <= 3))),
    CONSTRAINT ticket_ai_reevaluations_suggested_risk_score_check CHECK (((suggested_risk_score >= (0)::double precision) AND (suggested_risk_score <= (3)::double precision))),
    CONSTRAINT ticket_ai_reevaluations_suggested_safety_risk_check CHECK (((suggested_safety_risk >= 0) AND (suggested_safety_risk <= 3))),
    CONSTRAINT ticket_ai_reevaluations_suggested_severity_check CHECK ((suggested_severity = ANY (ARRAY['LOW'::text, 'MEDIUM'::text, 'HIGH'::text, 'CRITICAL'::text]))),
    CONSTRAINT ticket_ai_reevaluations_suggested_urgency_check CHECK (((suggested_urgency >= 0) AND (suggested_urgency <= 3))),
    CONSTRAINT ticket_ai_reevaluations_ticket_revision_check CHECK ((ticket_revision >= 1)),
    CONSTRAINT ticket_ai_reevaluations_pkey PRIMARY KEY (id),
    CONSTRAINT ticket_ai_reevaluations_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES users(id),
    CONSTRAINT ticket_ai_reevaluations_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE CASCADE,
    CONSTRAINT ticket_ai_reevaluations_triggered_by_report_id_fkey FOREIGN KEY (triggered_by_report_id) REFERENCES reports(id)
);

CREATE INDEX ticket_ai_reevaluations_pending_created_idx ON ticket_ai_reevaluations USING btree (status, created_at DESC) WHERE (status = 'PENDING'::text);

CREATE INDEX ticket_ai_reevaluations_ticket_rev_idx ON ticket_ai_reevaluations USING btree (ticket_id, ticket_revision DESC, created_at DESC, id DESC);

-- +goose Down
DROP TABLE ticket_ai_reevaluations;
DROP TABLE ticket_embeddings;
DROP TABLE ai_analysis_recommended_departments;
DROP TABLE ai_analysis_severity_details;
DROP TABLE ai_analysis_runs;
