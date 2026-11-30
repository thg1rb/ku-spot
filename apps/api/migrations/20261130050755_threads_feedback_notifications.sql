-- +goose Up
CREATE TABLE thread_messages (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_id uuid NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
    author_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    author_role text NOT NULL CHECK (author_role IN ('REVIEWER', 'DEPARTMENT_STAFF', 'REPORTER')),
    author_department_id uuid REFERENCES departments(id) ON DELETE RESTRICT,
    body text NOT NULL CHECK (btrim(body) <> '' AND char_length(body) <= 5000),
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((author_role = 'DEPARTMENT_STAFF') = (author_department_id IS NOT NULL))
);
CREATE INDEX thread_messages_ticket_order_idx ON thread_messages (ticket_id, created_at, id);
CREATE INDEX thread_messages_author_idx ON thread_messages (author_id);

CREATE TABLE feedback_submissions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_id uuid NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
    reporter_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    speed_rating smallint NOT NULL CHECK (speed_rating BETWEEN 1 AND 5),
    quality_rating smallint NOT NULL CHECK (quality_rating BETWEEN 1 AND 5),
    communication_rating smallint NOT NULL CHECK (communication_rating BETWEEN 1 AND 5),
    overall_rating smallint NOT NULL CHECK (overall_rating BETWEEN 1 AND 5),
    comment text CHECK (char_length(comment) <= 2000),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (ticket_id, reporter_id)
);
CREATE INDEX feedback_submissions_ticket_idx ON feedback_submissions (ticket_id);

CREATE TABLE email_notification_logs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    event_type text NOT NULL CHECK (event_type IN ('CONFIRMED_NEW_TICKET', 'CONFIRMED_EXISTING_TICKET', 'WAITING_INFORMATION', 'RESOLVED')),
    ticket_id uuid NOT NULL REFERENCES tickets(id) ON DELETE RESTRICT,
    report_id uuid REFERENCES reports(id) ON DELETE SET NULL,
    recipient_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    recipient_email text NOT NULL,
    subject text NOT NULL,
    body_preview text NOT NULL,
    status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SENT', 'FAILED')),
    retry_count smallint NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
    last_error text,
    last_attempt_at timestamptz,
    sent_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((status = 'SENT') = (sent_at IS NOT NULL))
);
CREATE INDEX email_notification_status_idx ON email_notification_logs (status, created_at);
CREATE INDEX email_notification_ticket_idx ON email_notification_logs (ticket_id, created_at DESC);
CREATE INDEX email_notification_recipient_idx ON email_notification_logs (recipient_user_id, created_at DESC);

-- +goose Down
DROP TABLE email_notification_logs, feedback_submissions, thread_messages;
