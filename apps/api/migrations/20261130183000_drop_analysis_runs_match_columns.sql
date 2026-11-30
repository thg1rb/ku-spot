-- +goose Up
ALTER TABLE ai_analysis_runs
    DROP CONSTRAINT IF EXISTS ai_analysis_runs_match_decision_check;

ALTER TABLE ai_analysis_runs
    DROP COLUMN IF EXISTS match_decision,
    DROP COLUMN IF EXISTS candidate_ticket_id,
    DROP COLUMN IF EXISTS candidate_similarity,
    DROP COLUMN IF EXISTS similar_candidates;

-- +goose Down
ALTER TABLE ai_analysis_runs
    ADD COLUMN IF NOT EXISTS match_decision text NULL CHECK (match_decision IN ('MATCHED','NO_MATCH')),
    ADD COLUMN IF NOT EXISTS candidate_ticket_id uuid NULL,
    ADD COLUMN IF NOT EXISTS candidate_similarity smallint NULL CHECK (candidate_similarity BETWEEN 0 AND 100),
    ADD COLUMN IF NOT EXISTS similar_candidates jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(similar_candidates) = 'array');

ALTER TABLE ai_analysis_runs
    DROP CONSTRAINT IF EXISTS ai_analysis_runs_match_decision_check;

ALTER TABLE ai_analysis_runs
    ADD CONSTRAINT ai_analysis_runs_match_decision_check CHECK (
        (match_decision IS NULL AND candidate_ticket_id IS NULL AND candidate_similarity IS NULL)
        OR (match_decision = 'NO_MATCH' AND candidate_ticket_id IS NULL AND candidate_similarity IS NULL)
        OR (match_decision = 'MATCHED' AND candidate_ticket_id IS NOT NULL AND candidate_similarity IS NOT NULL)
    );
