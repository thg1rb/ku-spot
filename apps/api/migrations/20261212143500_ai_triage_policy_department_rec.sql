-- +goose Up
ALTER TABLE ai_triage_policies
    ADD COLUMN department_min_confidence DOUBLE PRECISION NOT NULL DEFAULT 0.45
        CHECK (department_min_confidence >= 0 AND department_min_confidence <= 1),
    ADD COLUMN max_recommended_departments INTEGER NOT NULL DEFAULT 3
        CHECK (max_recommended_departments >= 1 AND max_recommended_departments <= 10);

-- +goose Down
ALTER TABLE ai_triage_policies
    DROP COLUMN IF EXISTS max_recommended_departments,
    DROP COLUMN IF EXISTS department_min_confidence;
