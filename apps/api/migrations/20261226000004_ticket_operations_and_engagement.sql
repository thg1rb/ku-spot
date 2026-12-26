-- +goose Up
CREATE SEQUENCE public_activity_events_activity_sequence_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

CREATE TABLE ticket_department_assignments (
    ticket_id uuid NOT NULL,
    department_id uuid NOT NULL,
    assigned_by uuid NOT NULL,
    assigned_at timestamp with time zone DEFAULT now() NOT NULL,
    is_completed boolean DEFAULT false NOT NULL,
    completed_by uuid,
    completed_at timestamp with time zone,
    completion_note text,
    CONSTRAINT ticket_department_assignments_check CHECK (((is_completed = (completed_at IS NOT NULL)) AND (is_completed = (completed_by IS NOT NULL)))),
    CONSTRAINT ticket_department_assignments_pkey PRIMARY KEY (ticket_id, department_id),
    CONSTRAINT ticket_department_assignments_assigned_by_fkey FOREIGN KEY (assigned_by) REFERENCES users(id) ON DELETE RESTRICT,
    CONSTRAINT ticket_department_assignments_completed_by_fkey FOREIGN KEY (completed_by) REFERENCES users(id) ON DELETE RESTRICT,
    CONSTRAINT ticket_department_assignments_department_id_fkey FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE RESTRICT,
    CONSTRAINT ticket_department_assignments_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE CASCADE
);

CREATE INDEX ticket_assignments_department_completed_idx ON ticket_department_assignments USING btree (department_id, is_completed);

CREATE TABLE public_activity_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    ticket_id uuid NOT NULL,
    type text NOT NULL,
    actor_id uuid,
    actor_role text NOT NULL,
    department_id uuid,
    old_status text,
    new_status text,
    summary text NOT NULL,
    evidence_images jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    activity_sequence bigint DEFAULT nextval('public_activity_events_activity_sequence_seq'::regclass),
    CONSTRAINT public_activity_events_actor_role_check CHECK ((actor_role = ANY (ARRAY['REPORTER'::text, 'REVIEWER'::text, 'DEPARTMENT_STAFF'::text, 'ADMINISTRATOR'::text, 'SYSTEM'::text]))),
    CONSTRAINT public_activity_events_check CHECK (((actor_role = 'SYSTEM'::text) = (actor_id IS NULL))),
    CONSTRAINT public_activity_events_evidence_images_check CHECK ((jsonb_typeof(evidence_images) = 'array'::text)),
    CONSTRAINT public_activity_events_new_status_check CHECK ((new_status = ANY (ARRAY['CONFIRMED'::text, 'IN_PROGRESS'::text, 'WAITING_INFORMATION'::text, 'RESOLVED'::text]))),
    CONSTRAINT public_activity_events_old_status_check CHECK ((old_status = ANY (ARRAY['CONFIRMED'::text, 'IN_PROGRESS'::text, 'WAITING_INFORMATION'::text, 'RESOLVED'::text]))),
    CONSTRAINT public_activity_events_summary_check CHECK ((btrim(summary) <> ''::text)),
    CONSTRAINT public_activity_events_type_check CHECK ((type = ANY (ARRAY['TICKET_CONFIRMED'::text, 'TICKET_UPDATED'::text, 'REPORT_ATTACHED'::text, 'REPORT_DETACHED'::text, 'STATUS_CHANGED'::text, 'DEPARTMENT_ADDED'::text, 'DEPARTMENT_REMOVED'::text, 'DEPARTMENT_ACTION'::text, 'DEPARTMENT_COMPLETED'::text, 'DEPARTMENT_COMPLETION_REVERTED'::text, 'AUTO_RESOLVED'::text]))),
    CONSTRAINT public_activity_events_pkey PRIMARY KEY (id),
    CONSTRAINT public_activity_events_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE RESTRICT,
    CONSTRAINT public_activity_events_department_id_fkey FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE RESTRICT,
    CONSTRAINT public_activity_events_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE CASCADE
);

CREATE INDEX public_activity_department_idx ON public_activity_events USING btree (department_id);

CREATE INDEX public_activity_ticket_created_idx ON public_activity_events USING btree (ticket_id, created_at, id);

CREATE TABLE activity_evidence_images (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    activity_event_id uuid,
    uploaded_by uuid NOT NULL,
    storage_key text NOT NULL,
    file_name text NOT NULL,
    mime_type text NOT NULL,
    size_bytes integer NOT NULL,
    sort_order smallint DEFAULT 0 NOT NULL,
    exif_stripped boolean DEFAULT true NOT NULL,
    expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT activity_evidence_images_check CHECK (((activity_event_id IS NULL) = (expires_at IS NOT NULL))),
    CONSTRAINT activity_evidence_images_mime_type_check CHECK ((mime_type = ANY (ARRAY['image/png'::text, 'image/jpeg'::text]))),
    CONSTRAINT activity_evidence_images_size_bytes_check CHECK (((size_bytes > 0) AND (size_bytes <= 10485760))),
    CONSTRAINT activity_evidence_images_sort_order_check CHECK ((sort_order >= 0)),
    CONSTRAINT activity_evidence_images_pkey PRIMARY KEY (id),
    CONSTRAINT activity_evidence_images_storage_key_key UNIQUE (storage_key),
    CONSTRAINT activity_evidence_images_activity_event_id_fkey FOREIGN KEY (activity_event_id) REFERENCES public_activity_events(id) ON DELETE CASCADE,
    CONSTRAINT activity_evidence_images_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES users(id) ON DELETE RESTRICT
);

CREATE INDEX activity_evidence_event_order_idx ON activity_evidence_images USING btree (activity_event_id, sort_order) WHERE (activity_event_id IS NOT NULL);

CREATE INDEX activity_evidence_expiry_idx ON activity_evidence_images USING btree (expires_at) WHERE (activity_event_id IS NULL);

CREATE INDEX activity_evidence_uploader_idx ON activity_evidence_images USING btree (uploaded_by, created_at DESC);

CREATE TABLE ticket_affected_users (
    ticket_id uuid NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ticket_affected_users_pkey PRIMARY KEY (ticket_id, user_id),
    CONSTRAINT ticket_affected_users_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE CASCADE,
    CONSTRAINT ticket_affected_users_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX ticket_affected_user_created_idx ON ticket_affected_users USING btree (user_id, created_at DESC);

ALTER SEQUENCE public_activity_events_activity_sequence_seq OWNED BY public_activity_events.activity_sequence;

-- +goose StatementBegin
CREATE FUNCTION check_assignment_campus() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF NOT EXISTS (
        SELECT FROM tickets t JOIN departments d ON d.campus_id = t.campus_id
        WHERE t.id = NEW.ticket_id AND d.id = NEW.department_id
        FOR SHARE OF d
    ) THEN
        RAISE check_violation USING MESSAGE = 'department assignment crosses campuses', CONSTRAINT = 'ticket_department_campus_check';
    END IF;
    RETURN NEW;
END;
$$;
-- +goose StatementEnd

CREATE TRIGGER assignment_campus BEFORE INSERT OR UPDATE OF ticket_id, department_id ON ticket_department_assignments FOR EACH ROW EXECUTE FUNCTION check_assignment_campus();

-- +goose Down
DROP TRIGGER assignment_campus ON ticket_department_assignments;
DROP FUNCTION check_assignment_campus();
DROP TABLE ticket_affected_users;
DROP TABLE activity_evidence_images;
DROP TABLE public_activity_events;
DROP TABLE ticket_department_assignments;
