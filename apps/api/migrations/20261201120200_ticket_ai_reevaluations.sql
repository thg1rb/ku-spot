-- +goose Up
CREATE TABLE ticket_ai_reevaluations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_id uuid NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
    triggered_by_report_id uuid NOT NULL REFERENCES reports(id),
    ticket_revision integer NOT NULL CHECK (ticket_revision >= 1),
    status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'COMPLETED', 'FAILED')),
    is_outdated boolean NOT NULL DEFAULT false,
    suggested_title text NULL,
    suggested_summary text NULL,
    suggested_severity text NULL CHECK (suggested_severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
    recommended_department_ids jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(recommended_department_ids) = 'array'),
    rationale text NULL,
    model_version text NULL,
    error_message text NULL,
    is_reviewed boolean NOT NULL DEFAULT false,
    reviewed_by uuid NULL REFERENCES users(id),
    reviewed_at timestamptz NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (status <> 'FAILED' OR (error_message IS NOT NULL AND btrim(error_message) <> '')),
    CHECK (status = 'FAILED' OR error_message IS NULL)
);

CREATE INDEX ticket_ai_reevaluations_ticket_rev_idx
    ON ticket_ai_reevaluations (ticket_id, ticket_revision DESC, created_at DESC, id DESC);

CREATE INDEX ticket_ai_reevaluations_pending_created_idx
    ON ticket_ai_reevaluations (status, created_at DESC) WHERE status = 'PENDING';

-- +goose Down
DROP TABLE IF EXISTS ticket_ai_reevaluations;
