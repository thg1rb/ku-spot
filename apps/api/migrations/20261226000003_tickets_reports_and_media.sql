-- +goose Up
CREATE TABLE tickets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    ticket_number text NOT NULL,
    title text NOT NULL,
    summary text NOT NULL,
    status text DEFAULT 'CONFIRMED'::text NOT NULL,
    category_id uuid NOT NULL,
    severity text NOT NULL,
    location_id uuid,
    location_name text NOT NULL,
    location_detail_note text,
    lat double precision NOT NULL,
    lng double precision NOT NULL,
    confirmed_by uuid NOT NULL,
    confirmed_at timestamp with time zone DEFAULT now() NOT NULL,
    reevaluation_revision integer DEFAULT 0 NOT NULL,
    resolved_at timestamp with time zone,
    resolution_summary text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    safety_risk smallint NOT NULL,
    operational_impact smallint NOT NULL,
    affected_scope smallint NOT NULL,
    urgency smallint NOT NULL,
    risk_score double precision NOT NULL,
    safety_override_triggered boolean DEFAULT false NOT NULL,
    severity_policy_snapshot jsonb NOT NULL,
    campus_id uuid DEFAULT 'b5500000-0000-4000-8000-000000000001'::uuid NOT NULL,
    CONSTRAINT tickets_affected_scope_check CHECK (((affected_scope >= 0) AND (affected_scope <= 3))),
    CONSTRAINT tickets_check CHECK (((resolved_at IS NOT NULL) = (status = 'RESOLVED'::text))),
    CONSTRAINT tickets_location_detail_note_check CHECK ((char_length(location_detail_note) <= 255)),
    CONSTRAINT tickets_location_name_check CHECK (((btrim(location_name) <> ''::text) AND (char_length(location_name) <= 200))),
    CONSTRAINT tickets_operational_impact_check CHECK (((operational_impact >= 0) AND (operational_impact <= 3))),
    CONSTRAINT tickets_reevaluation_revision_check CHECK ((reevaluation_revision >= 0)),
    CONSTRAINT tickets_risk_score_check CHECK (((risk_score >= (0)::double precision) AND (risk_score <= (3)::double precision))),
    CONSTRAINT tickets_safety_risk_check CHECK (((safety_risk >= 0) AND (safety_risk <= 3))),
    CONSTRAINT tickets_severity_check CHECK ((severity = ANY (ARRAY['CRITICAL'::text, 'HIGH'::text, 'MEDIUM'::text, 'LOW'::text]))),
    CONSTRAINT tickets_status_check CHECK ((status = ANY (ARRAY['CONFIRMED'::text, 'IN_PROGRESS'::text, 'WAITING_INFORMATION'::text, 'RESOLVED'::text]))),
    CONSTRAINT tickets_summary_check CHECK (((btrim(summary) <> ''::text) AND (char_length(summary) <= 5000))),
    CONSTRAINT tickets_title_check CHECK (((btrim(title) <> ''::text) AND (char_length(title) <= 200))),
    CONSTRAINT tickets_urgency_check CHECK (((urgency >= 0) AND (urgency <= 3))),
    CONSTRAINT tickets_campus_id_id_key UNIQUE (campus_id, id),
    CONSTRAINT tickets_pkey PRIMARY KEY (id),
    CONSTRAINT tickets_ticket_number_key UNIQUE (ticket_number),
    CONSTRAINT tickets_campus_id_fkey FOREIGN KEY (campus_id) REFERENCES campuses(id) ON DELETE RESTRICT,
    CONSTRAINT tickets_campus_location_fk FOREIGN KEY (campus_id, location_id) REFERENCES campus_locations(campus_id, id) DEFERRABLE INITIALLY DEFERRED,
    CONSTRAINT tickets_category_id_fkey FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE RESTRICT,
    CONSTRAINT tickets_confirmed_by_fkey FOREIGN KEY (confirmed_by) REFERENCES users(id) ON DELETE RESTRICT,
    CONSTRAINT tickets_location_id_fkey FOREIGN KEY (location_id) REFERENCES campus_locations(id) ON DELETE SET NULL
);

CREATE INDEX tickets_campus_state_idx ON tickets USING btree (campus_id, status, confirmed_at DESC, id DESC);

CREATE INDEX tickets_category_status_idx ON tickets USING btree (category_id, status);

CREATE INDEX tickets_confirmed_idx ON tickets USING btree (confirmed_at DESC, id DESC);

CREATE INDEX tickets_location_idx ON tickets USING btree (location_id);

CREATE INDEX tickets_severity_status_idx ON tickets USING btree (severity, status);

CREATE INDEX tickets_status_confirmed_idx ON tickets USING btree (status, confirmed_at DESC, id DESC);

CREATE TABLE reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    report_number text,
    reporter_id uuid NOT NULL,
    status text DEFAULT 'DRAFT'::text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    location_id uuid,
    location_name text,
    location_detail_note text,
    lat double precision,
    lng double precision,
    ai_generated_title text,
    requested_target_ticket_id uuid,
    ticket_id uuid,
    rejection_reason text,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    submitted_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    cancelled_at timestamp with time zone,
    title text DEFAULT ''::text NOT NULL,
    campus_id uuid DEFAULT 'b5500000-0000-4000-8000-000000000001'::uuid NOT NULL,
    CONSTRAINT reports_check CHECK (((report_number IS NOT NULL) = (status <> 'DRAFT'::text))),
    CONSTRAINT reports_check1 CHECK (((submitted_at IS NOT NULL) = (status <> 'DRAFT'::text))),
    CONSTRAINT reports_check2 CHECK (((cancelled_at IS NOT NULL) = (status = 'CANCELLED'::text))),
    CONSTRAINT reports_check3 CHECK (((ticket_id IS NOT NULL) = (status = 'CONFIRMED'::text))),
    CONSTRAINT reports_check4 CHECK (((lat IS NULL) = (lng IS NULL))),
    CONSTRAINT reports_check6 CHECK (((status = 'DRAFT'::text) OR ((btrim(description) <> ''::text) AND (location_name IS NOT NULL) AND (btrim(location_name) <> ''::text) AND (lat IS NOT NULL) AND (lng IS NOT NULL)))),
    CONSTRAINT reports_check7 CHECK (((reviewed_by IS NULL) OR (reviewed_by <> reporter_id))),
    CONSTRAINT reports_check8 CHECK (((status <> 'REJECTED'::text) OR ((rejection_reason IS NOT NULL) AND (btrim(rejection_reason) <> ''::text)))),
    CONSTRAINT reports_non_draft_title_check CHECK (((status = 'DRAFT'::text) OR (btrim(title) <> ''::text))),
    CONSTRAINT reports_status_check CHECK ((status = ANY (ARRAY['DRAFT'::text, 'PENDING_REVIEW'::text, 'CONFIRMED'::text, 'REJECTED'::text, 'CANCELLED'::text]))),
    CONSTRAINT reports_title_check CHECK ((char_length(title) <= 200)),
    CONSTRAINT reports_version_check CHECK ((version >= 1)),
    CONSTRAINT reports_campus_id_id_key UNIQUE (campus_id, id),
    CONSTRAINT reports_pkey PRIMARY KEY (id),
    CONSTRAINT reports_report_number_key UNIQUE (report_number),
    CONSTRAINT reports_requested_target_ticket_id_fkey FOREIGN KEY (requested_target_ticket_id) REFERENCES tickets(id) ON DELETE SET NULL,
    CONSTRAINT reports_campus_hint_fk FOREIGN KEY (campus_id, requested_target_ticket_id) REFERENCES tickets(campus_id, id),
    CONSTRAINT reports_campus_id_fkey FOREIGN KEY (campus_id) REFERENCES campuses(id) ON DELETE RESTRICT,
    CONSTRAINT reports_campus_location_fk FOREIGN KEY (campus_id, location_id) REFERENCES campus_locations(campus_id, id),
    CONSTRAINT reports_campus_ticket_fk FOREIGN KEY (campus_id, ticket_id) REFERENCES tickets(campus_id, id) DEFERRABLE INITIALLY DEFERRED,
    CONSTRAINT reports_location_id_fkey FOREIGN KEY (location_id) REFERENCES campus_locations(id) ON DELETE SET NULL,
    CONSTRAINT reports_reporter_id_fkey FOREIGN KEY (reporter_id) REFERENCES users(id) ON DELETE RESTRICT,
    CONSTRAINT reports_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE RESTRICT,
    CONSTRAINT reports_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE RESTRICT
);

CREATE INDEX reports_campus_queue_idx ON reports USING btree (campus_id, status, submitted_at DESC, id DESC);

CREATE INDEX reports_cancelled_retention_idx ON reports USING btree (cancelled_at) WHERE (status = 'CANCELLED'::text);

CREATE INDEX reports_draft_retention_idx ON reports USING btree (created_at) WHERE (status = 'DRAFT'::text);

CREATE INDEX reports_owner_created_idx ON reports USING btree (reporter_id, created_at DESC);

CREATE INDEX reports_owner_status_updated_idx ON reports USING btree (reporter_id, status, updated_at DESC);

CREATE INDEX reports_owner_updated_idx ON reports USING btree (reporter_id, updated_at DESC, id DESC);

CREATE INDEX reports_review_queue_idx ON reports USING btree (status, submitted_at DESC);

CREATE INDEX reports_ticket_idx ON reports USING btree (ticket_id) WHERE (ticket_id IS NOT NULL);

CREATE TABLE report_images (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    report_id uuid,
    uploaded_by uuid NOT NULL,
    storage_key text NOT NULL,
    file_name text NOT NULL,
    mime_type text NOT NULL,
    size_bytes integer NOT NULL,
    sort_order smallint DEFAULT 0 NOT NULL,
    exif_stripped boolean DEFAULT true NOT NULL,
    expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT report_images_check CHECK (((report_id IS NULL) = (expires_at IS NOT NULL))),
    CONSTRAINT report_images_mime_type_check CHECK ((mime_type = ANY (ARRAY['image/png'::text, 'image/jpeg'::text]))),
    CONSTRAINT report_images_size_bytes_check CHECK (((size_bytes > 0) AND (size_bytes <= 10485760))),
    CONSTRAINT report_images_sort_order_check CHECK ((sort_order >= 0)),
    CONSTRAINT report_images_pkey PRIMARY KEY (id),
    CONSTRAINT report_images_storage_key_key UNIQUE (storage_key),
    CONSTRAINT report_images_report_id_fkey FOREIGN KEY (report_id) REFERENCES reports(id) ON DELETE CASCADE,
    CONSTRAINT report_images_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES users(id) ON DELETE RESTRICT
);

CREATE INDEX report_images_expiration_idx ON report_images USING btree (expires_at) WHERE (report_id IS NULL);

CREATE INDEX report_images_report_order_idx ON report_images USING btree (report_id, sort_order) WHERE (report_id IS NOT NULL);

CREATE INDEX report_images_uploader_idx ON report_images USING btree (uploaded_by, created_at DESC);

-- +goose StatementBegin
CREATE FUNCTION check_campus_bounds_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF EXISTS (
        SELECT FROM (
            SELECT lat, lng FROM campus_locations WHERE campus_id = NEW.id
            UNION ALL SELECT lat, lng FROM reports WHERE campus_id = NEW.id
            UNION ALL SELECT lat, lng FROM tickets WHERE campus_id = NEW.id
        ) points
        WHERE NOT (lat BETWEEN NEW.min_lat AND NEW.max_lat AND lng BETWEEN NEW.min_lng AND NEW.max_lng)
    ) THEN
        RAISE check_violation USING MESSAGE = 'campus bounds exclude stored coordinates';
    END IF;
    RETURN NEW;
END;
$$;
-- +goose StatementEnd

CREATE TRIGGER campus_preserves_coordinates AFTER UPDATE OF min_lat, max_lat, min_lng, max_lng ON campuses FOR EACH ROW EXECUTE FUNCTION check_campus_bounds_change();

CREATE TRIGGER reports_campus_coordinates BEFORE INSERT OR UPDATE OF campus_id, lat, lng ON reports FOR EACH ROW EXECUTE FUNCTION check_incident_campus();

CREATE TRIGGER tickets_campus_coordinates BEFORE INSERT OR UPDATE OF campus_id, lat, lng ON tickets FOR EACH ROW EXECUTE FUNCTION check_incident_campus();

-- +goose Down
DROP TRIGGER tickets_campus_coordinates ON tickets;
DROP TRIGGER reports_campus_coordinates ON reports;
DROP TRIGGER campus_preserves_coordinates ON campuses;
DROP FUNCTION check_campus_bounds_change();
DROP TABLE report_images;
DROP TABLE reports;
DROP TABLE tickets;
