-- +goose Up
CREATE TABLE thread_messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    ticket_id uuid NOT NULL,
    author_id uuid NOT NULL,
    author_role text NOT NULL,
    author_department_id uuid,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    message_type text DEFAULT 'USER_MESSAGE'::text NOT NULL,
    CONSTRAINT thread_messages_author_role_check CHECK ((author_role = ANY (ARRAY['DEPARTMENT_STAFF'::text, 'REPORTER'::text]))),
    CONSTRAINT thread_messages_body_check CHECK ((char_length(body) <= 5000)),
    CONSTRAINT thread_messages_check CHECK (((author_role = 'DEPARTMENT_STAFF'::text) = (author_department_id IS NOT NULL))),
    CONSTRAINT thread_messages_marker_body_check CHECK (((message_type = 'USER_MESSAGE'::text) OR (body = ''::text))),
    CONSTRAINT thread_messages_message_type_check CHECK ((message_type = ANY (ARRAY['USER_MESSAGE'::text, 'SESSION_OPENED'::text, 'SESSION_CLOSED'::text]))),
    CONSTRAINT thread_messages_pkey PRIMARY KEY (id),
    CONSTRAINT thread_messages_author_department_id_fkey FOREIGN KEY (author_department_id) REFERENCES departments(id) ON DELETE RESTRICT,
    CONSTRAINT thread_messages_author_id_fkey FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE RESTRICT,
    CONSTRAINT thread_messages_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE CASCADE
);

CREATE INDEX thread_messages_author_idx ON thread_messages USING btree (author_id);

CREATE INDEX thread_messages_ticket_order_idx ON thread_messages USING btree (ticket_id, created_at, id);

CREATE TABLE thread_message_images (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    ticket_id uuid NOT NULL,
    thread_message_id uuid,
    uploaded_by uuid NOT NULL,
    storage_key text NOT NULL,
    file_name text NOT NULL,
    mime_type text NOT NULL,
    size_bytes integer NOT NULL,
    sort_order smallint DEFAULT 0 NOT NULL,
    exif_stripped boolean DEFAULT true NOT NULL,
    expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT thread_message_images_check CHECK (((thread_message_id IS NULL) = (expires_at IS NOT NULL))),
    CONSTRAINT thread_message_images_mime_type_check CHECK ((mime_type = ANY (ARRAY['image/png'::text, 'image/jpeg'::text]))),
    CONSTRAINT thread_message_images_size_bytes_check CHECK (((size_bytes > 0) AND (size_bytes <= 5242880))),
    CONSTRAINT thread_message_images_sort_order_check CHECK ((sort_order >= 0)),
    CONSTRAINT thread_message_images_pkey PRIMARY KEY (id),
    CONSTRAINT thread_message_images_storage_key_key UNIQUE (storage_key),
    CONSTRAINT thread_message_images_thread_message_id_fkey FOREIGN KEY (thread_message_id) REFERENCES thread_messages(id) ON DELETE CASCADE,
    CONSTRAINT thread_message_images_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE CASCADE,
    CONSTRAINT thread_message_images_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES users(id) ON DELETE RESTRICT
);

CREATE INDEX thread_message_images_expiry_idx ON thread_message_images USING btree (expires_at) WHERE (thread_message_id IS NULL);

CREATE INDEX thread_message_images_message_order_idx ON thread_message_images USING btree (thread_message_id, sort_order, id) WHERE (thread_message_id IS NOT NULL);

CREATE INDEX thread_message_images_ticket_idx ON thread_message_images USING btree (ticket_id);

CREATE TABLE feedback_submissions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    ticket_id uuid NOT NULL,
    reporter_id uuid NOT NULL,
    comment text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    speed_satisfied boolean NOT NULL,
    quality_satisfied boolean NOT NULL,
    communication_satisfied boolean NOT NULL,
    overall_satisfied boolean NOT NULL,
    CONSTRAINT feedback_submissions_comment_check CHECK ((char_length(comment) <= 2000)),
    CONSTRAINT feedback_submissions_pkey PRIMARY KEY (id),
    CONSTRAINT feedback_submissions_ticket_id_reporter_id_key UNIQUE (ticket_id, reporter_id),
    CONSTRAINT feedback_submissions_reporter_id_fkey FOREIGN KEY (reporter_id) REFERENCES users(id) ON DELETE RESTRICT,
    CONSTRAINT feedback_submissions_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE CASCADE
);

CREATE INDEX feedback_submissions_ticket_idx ON feedback_submissions USING btree (ticket_id);

CREATE TABLE feedback_dissatisfaction_reasons (
    feedback_id uuid NOT NULL,
    dimension text NOT NULL,
    reason_code text NOT NULL,
    CONSTRAINT feedback_dissatisfaction_reasons_check CHECK ((((dimension = 'speed'::text) AND (reason_code = ANY (ARRAY['SLOW_REVIEW'::text, 'SLOW_START'::text, 'SLOW_RESOLUTION'::text, 'OTHER'::text]))) OR ((dimension = 'quality'::text) AND (reason_code = ANY (ARRAY['NOT_FIXED'::text, 'UNTIDY_OR_UNSAFE'::text, 'WRONG_LOCATION_OR_SCOPE'::text, 'RECURRING_ISSUE'::text, 'OTHER'::text]))) OR ((dimension = 'communication'::text) AND (reason_code = ANY (ARRAY['LACK_OF_UPDATES'::text, 'UNCLEAR_SUMMARY'::text, 'INSUFFICIENT_EVIDENCE'::text, 'UNCLEAR_THREAD_COMMUNICATION'::text, 'OTHER'::text]))))),
    CONSTRAINT feedback_dissatisfaction_reasons_dimension_check CHECK ((dimension = ANY (ARRAY['speed'::text, 'quality'::text, 'communication'::text]))),
    CONSTRAINT feedback_dissatisfaction_reasons_pkey PRIMARY KEY (feedback_id, dimension, reason_code),
    CONSTRAINT feedback_dissatisfaction_reasons_feedback_id_fkey FOREIGN KEY (feedback_id) REFERENCES feedback_submissions(id) ON DELETE CASCADE
);

CREATE INDEX feedback_dissatisfaction_reasons_dim_code_idx ON feedback_dissatisfaction_reasons USING btree (dimension, reason_code);

CREATE TABLE email_notification_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_type text NOT NULL,
    ticket_id uuid,
    report_id uuid,
    recipient_user_id uuid NOT NULL,
    recipient_email text NOT NULL,
    subject text NOT NULL,
    body_preview text NOT NULL,
    status text DEFAULT 'PENDING'::text NOT NULL,
    retry_count smallint DEFAULT 0 NOT NULL,
    last_error text,
    last_attempt_at timestamp with time zone,
    sent_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT email_notification_logs_check CHECK (((status = 'SENT'::text) = (sent_at IS NOT NULL))),
    CONSTRAINT email_notification_logs_event_reference_check CHECK ((((event_type = 'REPORT_REJECTED'::text) AND (ticket_id IS NULL) AND (report_id IS NOT NULL)) OR ((event_type <> 'REPORT_REJECTED'::text) AND ((event_type <> 'REPORT_REASSIGNED'::text) OR (report_id IS NOT NULL)) AND ((status <> 'PENDING'::text) OR (ticket_id IS NOT NULL))))),
    CONSTRAINT email_notification_logs_event_type_check CHECK ((event_type = ANY (ARRAY['CONFIRMED_NEW_TICKET'::text, 'CONFIRMED_EXISTING_TICKET'::text, 'REPORT_REJECTED'::text, 'REPORT_REASSIGNED'::text, 'WAITING_INFORMATION'::text, 'DEPARTMENT_ACTION'::text, 'RESOLVED'::text]))),
    CONSTRAINT email_notification_logs_retry_count_check CHECK ((retry_count >= 0)),
    CONSTRAINT email_notification_logs_status_check CHECK ((status = ANY (ARRAY['PENDING'::text, 'SENT'::text, 'FAILED'::text]))),
    CONSTRAINT email_notification_logs_pkey PRIMARY KEY (id),
    CONSTRAINT email_notification_logs_recipient_user_id_fkey FOREIGN KEY (recipient_user_id) REFERENCES users(id) ON DELETE RESTRICT,
    CONSTRAINT email_notification_logs_report_id_fkey FOREIGN KEY (report_id) REFERENCES reports(id) ON DELETE SET NULL,
    CONSTRAINT email_notification_logs_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE SET NULL
);

CREATE INDEX email_notification_recipient_idx ON email_notification_logs USING btree (recipient_user_id, created_at DESC);

CREATE INDEX email_notification_status_idx ON email_notification_logs USING btree (status, created_at);

CREATE INDEX email_notification_ticket_idx ON email_notification_logs USING btree (ticket_id, created_at DESC);

-- +goose Down
DROP TABLE email_notification_logs;
DROP TABLE feedback_dissatisfaction_reasons;
DROP TABLE feedback_submissions;
DROP TABLE thread_message_images;
DROP TABLE thread_messages;
