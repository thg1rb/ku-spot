-- +goose Up
ALTER TABLE reports
    ADD COLUMN title text NOT NULL DEFAULT '' CHECK (char_length(title) <= 200);

UPDATE reports
SET title = left(btrim(COALESCE(NULLIF(btrim(ai_generated_title), ''), description)), 200)
WHERE status <> 'DRAFT' AND btrim(title) = '';

ALTER TABLE reports
    ADD CONSTRAINT reports_non_draft_title_check
    CHECK (status = 'DRAFT' OR btrim(title) <> '');

-- +goose Down
ALTER TABLE reports DROP CONSTRAINT reports_non_draft_title_check;
ALTER TABLE reports DROP COLUMN title;
