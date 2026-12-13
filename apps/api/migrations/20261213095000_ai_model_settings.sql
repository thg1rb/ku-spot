-- +goose Up
CREATE TABLE ai_model_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    triage_model TEXT NOT NULL,
    updated_by UUID NULL REFERENCES users(id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO ai_model_settings (id, triage_model)
VALUES (1, 'gemini-3.5-flash-lite');

-- +goose Down
DROP TABLE IF EXISTS ai_model_settings;
