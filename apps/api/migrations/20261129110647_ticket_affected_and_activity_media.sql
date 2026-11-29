-- +goose Up
CREATE TABLE ticket_affected_users (
    ticket_id uuid NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (ticket_id, user_id)
);
CREATE INDEX ticket_affected_user_created_idx ON ticket_affected_users (user_id, created_at DESC);

CREATE TABLE activity_evidence_images (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    activity_event_id uuid REFERENCES public_activity_events(id) ON DELETE CASCADE,
    uploaded_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    storage_key text NOT NULL UNIQUE,
    file_name text NOT NULL,
    mime_type text NOT NULL CHECK (mime_type IN ('image/png', 'image/jpeg')),
    size_bytes integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10485760),
    sort_order smallint NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
    exif_stripped boolean NOT NULL DEFAULT true,
    expires_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((activity_event_id IS NULL) = (expires_at IS NOT NULL))
);
CREATE INDEX activity_evidence_event_order_idx ON activity_evidence_images (activity_event_id, sort_order) WHERE activity_event_id IS NOT NULL;
CREATE INDEX activity_evidence_expiry_idx ON activity_evidence_images (expires_at) WHERE activity_event_id IS NULL;
CREATE INDEX activity_evidence_uploader_idx ON activity_evidence_images (uploaded_by, created_at DESC);

-- +goose Down
DROP TABLE activity_evidence_images;
DROP TABLE ticket_affected_users;
