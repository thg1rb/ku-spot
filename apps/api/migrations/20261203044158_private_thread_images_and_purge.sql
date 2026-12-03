-- +goose Up
ALTER TABLE thread_messages
    ADD COLUMN message_type text NOT NULL DEFAULT 'USER_MESSAGE'
        CHECK (message_type IN ('USER_MESSAGE', 'SESSION_OPENED', 'SESSION_CLOSED')),
    DROP CONSTRAINT thread_messages_body_check,
    ADD CONSTRAINT thread_messages_body_check CHECK (char_length(body) <= 5000),
    ADD CONSTRAINT thread_messages_marker_body_check CHECK (message_type = 'USER_MESSAGE' OR body = '');

CREATE TABLE thread_message_images (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_id uuid NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
    thread_message_id uuid REFERENCES thread_messages(id) ON DELETE CASCADE,
    uploaded_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    storage_key text NOT NULL UNIQUE,
    file_name text NOT NULL,
    mime_type text NOT NULL CHECK (mime_type IN ('image/png', 'image/jpeg')),
    size_bytes integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 5242880),
    sort_order smallint NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
    exif_stripped boolean NOT NULL DEFAULT true,
    expires_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((thread_message_id IS NULL) = (expires_at IS NOT NULL))
);
CREATE INDEX thread_message_images_message_order_idx
    ON thread_message_images (thread_message_id, sort_order, id) WHERE thread_message_id IS NOT NULL;
CREATE INDEX thread_message_images_ticket_idx ON thread_message_images (ticket_id);
CREATE INDEX thread_message_images_expiry_idx
    ON thread_message_images (expires_at) WHERE thread_message_id IS NULL;
UPDATE email_notification_logs
SET payload = payload - 'excerpt'
WHERE event_type = 'WAITING_INFORMATION' AND payload ? 'excerpt';

-- +goose Down
-- +goose StatementBegin
DO $$
BEGIN
    LOCK TABLE thread_message_images IN ACCESS EXCLUSIVE MODE;
    IF EXISTS (SELECT 1 FROM thread_message_images) THEN
        RAISE EXCEPTION 'Clean up private thread objects and rows before downgrading';
    END IF;
END;
$$;
-- +goose StatementEnd
DROP TABLE thread_message_images;
DELETE FROM thread_messages WHERE message_type <> 'USER_MESSAGE' OR btrim(body) = '';
ALTER TABLE thread_messages
    DROP CONSTRAINT thread_messages_marker_body_check,
    DROP CONSTRAINT thread_messages_body_check,
    DROP COLUMN message_type,
    ADD CONSTRAINT thread_messages_body_check CHECK (btrim(body) <> '' AND char_length(body) <= 5000);
