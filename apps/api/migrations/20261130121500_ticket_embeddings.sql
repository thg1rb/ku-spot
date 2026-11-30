-- +goose Up
CREATE TABLE ticket_embeddings (
    ticket_id uuid PRIMARY KEY REFERENCES tickets(id) ON DELETE CASCADE,
    embedding_model text NOT NULL CHECK (btrim(embedding_model) <> ''),
    embedding_dimensions smallint NOT NULL CHECK (embedding_dimensions > 0),
    embedding_text_version text NOT NULL CHECK (btrim(embedding_text_version) <> ''),
    embedding_values double precision[] NOT NULL CHECK (array_length(embedding_values, 1) = embedding_dimensions),
    keywords text[] NOT NULL DEFAULT '{}',
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- +goose Down
DROP TABLE IF EXISTS ticket_embeddings;
