-- +goose Up
CREATE TABLE tickets (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_number text NOT NULL UNIQUE,
    title text NOT NULL CHECK (btrim(title) <> '' AND char_length(title) <= 200),
    summary text NOT NULL CHECK (btrim(summary) <> '' AND char_length(summary) <= 5000),
    status text NOT NULL DEFAULT 'CONFIRMED' CHECK (status IN ('CONFIRMED','IN_PROGRESS','WAITING_INFORMATION','RESOLVED')),
    category_id uuid NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
    severity text NOT NULL CHECK (severity IN ('CRITICAL','HIGH','MEDIUM','LOW')),
    location_id uuid REFERENCES campus_locations(id) ON DELETE SET NULL,
    location_name text NOT NULL CHECK (btrim(location_name) <> '' AND char_length(location_name) <= 200),
    location_detail_note text CHECK (char_length(location_detail_note) <= 255),
    lat double precision NOT NULL CHECK (lat BETWEEN 13.839 AND 13.858),
    lng double precision NOT NULL CHECK (lng BETWEEN 100.557 AND 100.580),
    confirmed_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    confirmed_at timestamptz NOT NULL DEFAULT now(),
    reevaluation_revision integer NOT NULL DEFAULT 0 CHECK (reevaluation_revision >= 0),
    resolved_at timestamptz,
    resolution_summary text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((resolved_at IS NOT NULL) = (status = 'RESOLVED'))
);
CREATE INDEX tickets_status_confirmed_idx ON tickets (status, confirmed_at DESC, id DESC);
CREATE INDEX tickets_category_status_idx ON tickets (category_id, status);
CREATE INDEX tickets_severity_status_idx ON tickets (severity, status);
CREATE INDEX tickets_location_idx ON tickets (location_id);
CREATE INDEX tickets_confirmed_idx ON tickets (confirmed_at DESC, id DESC);

CREATE TABLE ticket_department_assignments (
    ticket_id uuid NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
    department_id uuid NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
    assigned_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    assigned_at timestamptz NOT NULL DEFAULT now(),
    is_completed boolean NOT NULL DEFAULT false,
    completed_by uuid REFERENCES users(id) ON DELETE RESTRICT,
    completed_at timestamptz,
    completion_note text,
    PRIMARY KEY (ticket_id, department_id),
    CHECK (is_completed = (completed_at IS NOT NULL) AND is_completed = (completed_by IS NOT NULL))
);
CREATE INDEX ticket_assignments_department_completed_idx ON ticket_department_assignments (department_id, is_completed);

CREATE TABLE public_activity_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_id uuid NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
    type text NOT NULL CHECK (type IN ('TICKET_CONFIRMED','REPORT_ATTACHED','STATUS_CHANGED','DEPARTMENT_ADDED','DEPARTMENT_REMOVED','DEPARTMENT_ACTION','DEPARTMENT_COMPLETED','AUTO_RESOLVED')),
    actor_id uuid REFERENCES users(id) ON DELETE RESTRICT,
    actor_role text NOT NULL CHECK (actor_role IN ('REPORTER','REVIEWER','DEPARTMENT_STAFF','ADMINISTRATOR','SYSTEM')),
    department_id uuid REFERENCES departments(id) ON DELETE RESTRICT,
    old_status text CHECK (old_status IN ('CONFIRMED','IN_PROGRESS','WAITING_INFORMATION','RESOLVED')),
    new_status text CHECK (new_status IN ('CONFIRMED','IN_PROGRESS','WAITING_INFORMATION','RESOLVED')),
    summary text NOT NULL CHECK (btrim(summary) <> ''),
    evidence_images jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(evidence_images) = 'array'),
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((actor_role = 'SYSTEM') = (actor_id IS NULL))
);
CREATE INDEX public_activity_ticket_created_idx ON public_activity_events (ticket_id, created_at, id);
CREATE INDEX public_activity_department_idx ON public_activity_events (department_id);

ALTER TABLE reports ADD CONSTRAINT reports_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE RESTRICT;
ALTER TABLE reports ADD CONSTRAINT reports_requested_target_ticket_id_fkey FOREIGN KEY (requested_target_ticket_id) REFERENCES tickets(id) ON DELETE SET NULL;

-- +goose Down
ALTER TABLE reports DROP CONSTRAINT reports_ticket_id_fkey;
ALTER TABLE reports DROP CONSTRAINT reports_requested_target_ticket_id_fkey;
DROP TABLE public_activity_events;
DROP TABLE ticket_department_assignments;
DROP TABLE tickets;
