-- +goose Up
UPDATE thread_message_images
SET thread_message_id = NULL, expires_at = now()
WHERE thread_message_id IN (SELECT id FROM thread_messages WHERE author_role = 'REVIEWER');

DELETE FROM thread_messages WHERE author_role = 'REVIEWER';

ALTER TABLE thread_messages
    DROP CONSTRAINT thread_messages_author_role_check,
    ADD CONSTRAINT thread_messages_author_role_check CHECK (author_role IN ('DEPARTMENT_STAFF', 'REPORTER'));

-- +goose Down
ALTER TABLE thread_messages
    DROP CONSTRAINT thread_messages_author_role_check,
    ADD CONSTRAINT thread_messages_author_role_check CHECK (author_role IN ('REVIEWER', 'DEPARTMENT_STAFF', 'REPORTER'));
