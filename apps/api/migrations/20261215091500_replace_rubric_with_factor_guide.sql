-- +goose Up
ALTER TABLE ai_triage_policies
    DROP COLUMN IF EXISTS rubric_critical,
    DROP COLUMN IF EXISTS rubric_high,
    DROP COLUMN IF EXISTS rubric_medium,
    DROP COLUMN IF EXISTS rubric_low,
    ADD COLUMN factor_guide JSONB NULL;

-- +goose Down
ALTER TABLE ai_triage_policies
    DROP COLUMN IF EXISTS factor_guide,
    ADD COLUMN rubric_low TEXT NULL CHECK (rubric_low IS NULL OR char_length(rubric_low) <= 400),
    ADD COLUMN rubric_medium TEXT NULL CHECK (rubric_medium IS NULL OR char_length(rubric_medium) <= 400),
    ADD COLUMN rubric_high TEXT NULL CHECK (rubric_high IS NULL OR char_length(rubric_high) <= 400),
    ADD COLUMN rubric_critical TEXT NULL CHECK (rubric_critical IS NULL OR char_length(rubric_critical) <= 400);
