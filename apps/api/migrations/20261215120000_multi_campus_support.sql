-- +goose Up
CREATE TABLE campuses (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,23}$'),
    name_th text NOT NULL CHECK (length(btrim(name_th)) BETWEEN 1 AND 200),
    name_en text NOT NULL CHECK (length(btrim(name_en)) BETWEEN 1 AND 200),
    center_lat double precision NOT NULL,
    center_lng double precision NOT NULL,
    min_lat double precision NOT NULL,
    max_lat double precision NOT NULL,
    min_lng double precision NOT NULL,
    max_lng double precision NOT NULL,
    default_zoom integer NOT NULL CHECK (default_zoom BETWEEN 1 AND 22),
    is_active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (-90 <= min_lat AND min_lat < max_lat AND max_lat <= 90),
    CHECK (-180 <= min_lng AND min_lng < max_lng AND max_lng <= 180),
    CHECK (center_lat BETWEEN min_lat AND max_lat AND center_lng BETWEEN min_lng AND max_lng)
);
CREATE UNIQUE INDEX campuses_code_key ON campuses (lower(code));
CREATE UNIQUE INDEX campuses_name_th_key ON campuses (lower(name_th));

-- KU Green Campus publishes the campus reference coordinates.
-- Reporting envelopes for KPS and SRC follow the mapped campus extents in OSM.
-- The initial CSC reporting envelope is centered on the published campus coordinates.
INSERT INTO campuses (id, code, name_th, name_en, center_lat, center_lng, min_lat, max_lat, min_lng, max_lng, default_zoom)
VALUES
    ('b5500000-0000-4000-8000-000000000001', 'BKN', 'วิทยาเขตบางเขน', 'Bangkhen Campus', 13.8476, 100.5696, 13.839, 13.858, 100.557, 100.580, 15),
    ('b5500000-0000-4000-8000-000000000002', 'KPS', 'วิทยาเขตกำแพงแสน', 'Kamphaeng Saen Campus', 14.02372, 99.97487, 14.0039, 14.0420, 99.9561, 99.9917, 14),
    ('b5500000-0000-4000-8000-000000000003', 'SRC', 'วิทยาเขตศรีราชา', 'Sriracha Campus', 13.12089, 100.91940, 13.1149, 13.1261, 100.9172, 100.9237, 16),
    ('b5500000-0000-4000-8000-000000000004', 'CSC', 'วิทยาเขตเฉลิมพระเกียรติ จังหวัดสกลนคร', 'Chalermphrakiat Sakon Nakhon Province Campus', 17.290154, 104.108582, 17.273, 17.307, 104.092, 104.126, 14);

ALTER TABLE campus_locations ADD COLUMN campus_id uuid REFERENCES campuses(id) ON DELETE RESTRICT;
UPDATE campus_locations SET campus_id = 'b5500000-0000-4000-8000-000000000001';
ALTER TABLE campus_locations ALTER COLUMN campus_id SET NOT NULL;
ALTER TABLE campus_locations ALTER COLUMN campus_id SET DEFAULT 'b5500000-0000-4000-8000-000000000001';
ALTER TABLE campus_locations ADD UNIQUE (campus_id, id);

ALTER TABLE departments ADD COLUMN campus_id uuid REFERENCES campuses(id) ON DELETE RESTRICT;
UPDATE departments SET campus_id = 'b5500000-0000-4000-8000-000000000001';
ALTER TABLE departments ALTER COLUMN campus_id SET NOT NULL;
ALTER TABLE departments ALTER COLUMN campus_id SET DEFAULT 'b5500000-0000-4000-8000-000000000001';
ALTER TABLE departments ADD UNIQUE (campus_id, id);

ALTER TABLE reports ADD COLUMN campus_id uuid REFERENCES campuses(id) ON DELETE RESTRICT;
UPDATE reports SET campus_id = 'b5500000-0000-4000-8000-000000000001';
ALTER TABLE reports ALTER COLUMN campus_id SET NOT NULL;
ALTER TABLE reports ALTER COLUMN campus_id SET DEFAULT 'b5500000-0000-4000-8000-000000000001';
ALTER TABLE reports ADD UNIQUE (campus_id, id);

ALTER TABLE tickets ADD COLUMN campus_id uuid REFERENCES campuses(id) ON DELETE RESTRICT;
UPDATE tickets SET campus_id = 'b5500000-0000-4000-8000-000000000001';
ALTER TABLE tickets ALTER COLUMN campus_id SET NOT NULL;
ALTER TABLE tickets ALTER COLUMN campus_id SET DEFAULT 'b5500000-0000-4000-8000-000000000001';
ALTER TABLE tickets ADD UNIQUE (campus_id, id);

DROP INDEX campus_locations_name_key, departments_name_key;
CREATE UNIQUE INDEX campus_locations_name_key ON campus_locations (campus_id, lower(name));
CREATE UNIQUE INDEX departments_name_key ON departments (campus_id, lower(name));

-- +goose StatementBegin
DO $$
DECLARE
    legacy_bound record;
BEGIN
    FOR legacy_bound IN
        SELECT conrelid::regclass AS table_name, conname
        FROM pg_constraint
        WHERE conrelid IN ('campus_locations'::regclass, 'reports'::regclass, 'tickets'::regclass)
          AND contype = 'c'
          AND pg_get_constraintdef(oid) ~ '13[.]839|100[.]557'
    LOOP
        EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', legacy_bound.table_name, legacy_bound.conname);
    END LOOP;
END;
$$;
-- +goose StatementEnd

ALTER TABLE reports
    ADD CONSTRAINT reports_campus_location_fk FOREIGN KEY (campus_id, location_id) REFERENCES campus_locations (campus_id, id),
    ADD CONSTRAINT reports_campus_ticket_fk FOREIGN KEY (campus_id, ticket_id) REFERENCES tickets (campus_id, id) DEFERRABLE INITIALLY DEFERRED,
    ADD CONSTRAINT reports_campus_hint_fk FOREIGN KEY (campus_id, requested_target_ticket_id) REFERENCES tickets (campus_id, id);
ALTER TABLE tickets
    ADD CONSTRAINT tickets_campus_location_fk FOREIGN KEY (campus_id, location_id) REFERENCES campus_locations (campus_id, id) DEFERRABLE INITIALLY DEFERRED;

-- +goose StatementBegin
CREATE FUNCTION check_incident_campus() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    campus campuses%ROWTYPE;
BEGIN
    IF TG_OP = 'UPDATE' AND OLD.campus_id <> NEW.campus_id THEN
        IF TG_TABLE_NAME <> 'reports' THEN
            RAISE check_violation USING MESSAGE = 'campus identity is immutable';
        END IF;
        IF OLD.status NOT IN ('DRAFT', 'PENDING_REVIEW') THEN
            RAISE check_violation USING MESSAGE = 'final report campus is immutable';
        END IF;
    END IF;
    SELECT * INTO STRICT campus FROM campuses WHERE id = NEW.campus_id FOR SHARE;
    IF NEW.lat IS NOT NULL AND NOT (
        NEW.lat BETWEEN campus.min_lat AND campus.max_lat AND NEW.lng BETWEEN campus.min_lng AND campus.max_lng
    ) THEN
        RAISE check_violation USING MESSAGE = 'coordinates outside campus reporting bounds', CONSTRAINT = 'campus_coordinates_check';
    END IF;
    RETURN NEW;
END;
$$;

CREATE FUNCTION check_campus_bounds_change() RETURNS trigger LANGUAGE plpgsql AS $$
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
CREATE TRIGGER campus_preserves_coordinates AFTER UPDATE OF min_lat, max_lat, min_lng, max_lng ON campuses
    FOR EACH ROW EXECUTE FUNCTION check_campus_bounds_change();
CREATE TRIGGER locations_campus_coordinates BEFORE INSERT OR UPDATE OF campus_id, lat, lng ON campus_locations
    FOR EACH ROW EXECUTE FUNCTION check_incident_campus();
CREATE TRIGGER reports_campus_coordinates BEFORE INSERT OR UPDATE OF campus_id, lat, lng ON reports
    FOR EACH ROW EXECUTE FUNCTION check_incident_campus();
CREATE TRIGGER tickets_campus_coordinates BEFORE INSERT OR UPDATE OF campus_id, lat, lng ON tickets
    FOR EACH ROW EXECUTE FUNCTION check_incident_campus();

-- +goose StatementBegin
CREATE FUNCTION check_assignment_campus() RETURNS trigger LANGUAGE plpgsql AS $$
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

CREATE FUNCTION prevent_department_campus_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.campus_id <> NEW.campus_id THEN
        RAISE check_violation USING MESSAGE = 'department campus identity is immutable';
    END IF;
    RETURN NEW;
END;
$$;
-- +goose StatementEnd
CREATE TRIGGER assignment_campus BEFORE INSERT OR UPDATE OF ticket_id, department_id ON ticket_department_assignments
    FOR EACH ROW EXECUTE FUNCTION check_assignment_campus();
-- +goose StatementBegin
CREATE FUNCTION check_active_campus_creation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    active boolean;
BEGIN
    SELECT is_active INTO STRICT active FROM campuses WHERE id = NEW.campus_id FOR SHARE;
    IF NOT active THEN
        RAISE check_violation USING MESSAGE = 'cannot create master data in an inactive campus', CONSTRAINT = 'active_campus_required';
    END IF;
    RETURN NEW;
END;
$$;
-- +goose StatementEnd
CREATE TRIGGER locations_active_campus BEFORE INSERT ON campus_locations
    FOR EACH ROW EXECUTE FUNCTION check_active_campus_creation();
CREATE TRIGGER departments_active_campus BEFORE INSERT ON departments
    FOR EACH ROW EXECUTE FUNCTION check_active_campus_creation();
CREATE TRIGGER department_campus_immutable BEFORE UPDATE OF campus_id ON departments
    FOR EACH ROW EXECUTE FUNCTION prevent_department_campus_change();

ALTER TABLE users ADD COLUMN campus_id uuid REFERENCES campuses(id) ON DELETE RESTRICT,
    ADD COLUMN admin_campus_id uuid REFERENCES campuses(id) ON DELETE RESTRICT;
CREATE INDEX users_home_campus_idx ON users (campus_id);
CREATE TABLE reviewer_campuses (
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    campus_id uuid NOT NULL REFERENCES campuses(id) ON DELETE RESTRICT,
    assigned_at timestamptz NOT NULL DEFAULT now(),
    assigned_by uuid REFERENCES users(id) ON DELETE SET NULL,
    PRIMARY KEY (user_id, campus_id)
);
CREATE INDEX reviewer_campuses_campus_idx ON reviewer_campuses (campus_id, user_id);
INSERT INTO reviewer_campuses (user_id, campus_id, assigned_at, assigned_by)
    SELECT user_id, 'b5500000-0000-4000-8000-000000000001', assigned_at, assigned_by FROM user_roles WHERE role = 'REVIEWER';
ALTER TABLE user_roles DROP CONSTRAINT user_roles_role_check,
    ADD CONSTRAINT user_roles_role_check CHECK (role IN ('REPORTER','REVIEWER','DEPARTMENT_STAFF','CAMPUS_ADMINISTRATOR','ADMINISTRATOR'));
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION check_user_access() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    account_id uuid;
    department uuid;
    admin_campus uuid;
    has_campus_admin boolean;
    has_reviewer boolean;
    has_reviewer_scope boolean;
    role_count integer;
    has_admin boolean;
    has_staff boolean;
BEGIN
    IF TG_TABLE_NAME = 'users' THEN
        account_id := NEW.id;
    ELSIF TG_OP = 'DELETE' THEN
        account_id := OLD.user_id;
    ELSE
        account_id := NEW.user_id;
    END IF;
    SELECT department_id, admin_campus_id INTO department, admin_campus FROM users WHERE id = account_id FOR UPDATE;
    IF NOT FOUND THEN RETURN NULL; END IF;
    SELECT count(*), coalesce(bool_or(role = 'ADMINISTRATOR'), false),
        coalesce(bool_or(role = 'DEPARTMENT_STAFF'), false),
        coalesce(bool_or(role = 'CAMPUS_ADMINISTRATOR'), false),
        coalesce(bool_or(role = 'REVIEWER'), false)
    INTO role_count, has_admin, has_staff, has_campus_admin, has_reviewer FROM user_roles WHERE user_id = account_id;
    SELECT EXISTS (SELECT FROM reviewer_campuses WHERE user_id = account_id) INTO has_reviewer_scope;
    IF role_count = 0
        OR (has_admin AND (role_count <> 1 OR department IS NOT NULL))
        OR has_campus_admin <> (admin_campus IS NOT NULL)
        OR (has_campus_admin AND (role_count <> 1 OR department IS NOT NULL))
        OR has_reviewer <> has_reviewer_scope
        OR has_staff <> (department IS NOT NULL) THEN
        RAISE EXCEPTION 'inconsistent account roles and operational scope' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END;
$$;
-- +goose StatementEnd
DROP TRIGGER users_access ON users;
CREATE CONSTRAINT TRIGGER users_access AFTER INSERT OR UPDATE OF department_id, admin_campus_id ON users
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_user_access();
CREATE CONSTRAINT TRIGGER reviewer_campuses_access AFTER INSERT OR UPDATE OR DELETE ON reviewer_campuses
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_user_access();
CREATE TRIGGER reviewer_campus_owner BEFORE UPDATE OF user_id ON reviewer_campuses
    FOR EACH ROW EXECUTE FUNCTION prevent_role_reparenting();

ALTER TABLE audit_logs ADD COLUMN campus_id uuid REFERENCES campuses(id) ON DELETE RESTRICT,
    DROP CONSTRAINT audit_logs_entity_type_check,
    ADD CONSTRAINT audit_logs_entity_type_check
        CHECK (entity_type IN ('REPORT','TICKET','AI_RUN','USER','CATEGORY','DEPARTMENT','LOCATION','RETENTION','AI_POLICY','CAMPUS'));
UPDATE audit_logs SET campus_id = 'b5500000-0000-4000-8000-000000000001'
    WHERE entity_type IN ('REPORT', 'TICKET', 'AI_RUN', 'DEPARTMENT', 'LOCATION');
CREATE INDEX audit_logs_campus_time_idx ON audit_logs (campus_id, created_at DESC, id DESC);
CREATE INDEX tickets_campus_state_idx ON tickets (campus_id, status, confirmed_at DESC, id DESC);
CREATE INDEX reports_campus_queue_idx ON reports (campus_id, status, submitted_at DESC, id DESC);

-- +goose Down
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT FROM user_roles WHERE role = 'CAMPUS_ADMINISTRATOR')
        OR EXISTS (SELECT FROM audit_logs WHERE entity_type = 'CAMPUS')
        OR EXISTS (SELECT FROM reviewer_campuses WHERE campus_id <> 'b5500000-0000-4000-8000-000000000001')
        OR EXISTS (SELECT FROM campus_locations WHERE campus_id <> 'b5500000-0000-4000-8000-000000000001')
        OR EXISTS (SELECT FROM departments WHERE campus_id <> 'b5500000-0000-4000-8000-000000000001')
        OR EXISTS (SELECT FROM reports WHERE campus_id <> 'b5500000-0000-4000-8000-000000000001')
        OR EXISTS (SELECT FROM tickets WHERE campus_id <> 'b5500000-0000-4000-8000-000000000001') THEN
        RAISE check_violation USING MESSAGE = 'cannot remove multi-campus schema while scoped records exist';
    END IF;
END;
$$;
-- +goose StatementEnd
DROP TRIGGER campus_preserves_coordinates ON campuses;
DROP TRIGGER locations_campus_coordinates ON campus_locations;
DROP TRIGGER reports_campus_coordinates ON reports;
DROP TRIGGER tickets_campus_coordinates ON tickets;
DROP TRIGGER assignment_campus ON ticket_department_assignments;
DROP TRIGGER department_campus_immutable ON departments;
DROP TRIGGER locations_active_campus ON campus_locations;
DROP TRIGGER departments_active_campus ON departments;
DROP FUNCTION check_active_campus_creation();
DROP FUNCTION check_incident_campus(), check_campus_bounds_change(), check_assignment_campus(), prevent_department_campus_change();

ALTER TABLE reports DROP CONSTRAINT reports_campus_location_fk, DROP CONSTRAINT reports_campus_ticket_fk, DROP CONSTRAINT reports_campus_hint_fk;
ALTER TABLE tickets DROP CONSTRAINT tickets_campus_location_fk;
ALTER TABLE reports ADD CONSTRAINT reports_bangkhen_bounds CHECK (lat IS NULL OR (lat BETWEEN 13.839 AND 13.858 AND lng BETWEEN 100.557 AND 100.580));
ALTER TABLE tickets ADD CONSTRAINT tickets_bangkhen_bounds CHECK (lat BETWEEN 13.839 AND 13.858 AND lng BETWEEN 100.557 AND 100.580);
ALTER TABLE campus_locations ADD CONSTRAINT locations_bangkhen_bounds CHECK (lat BETWEEN 13.839 AND 13.858 AND lng BETWEEN 100.557 AND 100.580);

DROP TRIGGER reviewer_campuses_access ON reviewer_campuses;
DROP TRIGGER users_access ON users;
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION check_user_access() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    account_id uuid;
    department uuid;
    role_count integer;
    has_admin boolean;
    has_staff boolean;
BEGIN
    IF TG_TABLE_NAME = 'users' THEN
        account_id := NEW.id;
    ELSIF TG_OP = 'DELETE' THEN
        account_id := OLD.user_id;
    ELSE
        account_id := NEW.user_id;
    END IF;
    SELECT department_id INTO department FROM users WHERE id = account_id FOR UPDATE;
    IF NOT FOUND THEN RETURN NULL; END IF;
    SELECT count(*), coalesce(bool_or(role = 'ADMINISTRATOR'), false),
        coalesce(bool_or(role = 'DEPARTMENT_STAFF'), false)
    INTO role_count, has_admin, has_staff FROM user_roles WHERE user_id = account_id;
    IF role_count = 0
        OR (has_admin AND (role_count <> 1 OR department IS NOT NULL))
        OR has_staff <> (department IS NOT NULL) THEN
        RAISE EXCEPTION 'inconsistent account roles and department' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END;
$$;
-- +goose StatementEnd
CREATE CONSTRAINT TRIGGER users_access AFTER INSERT OR UPDATE OF department_id ON users
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_user_access();
DROP TABLE reviewer_campuses;
ALTER TABLE users DROP COLUMN campus_id, DROP COLUMN admin_campus_id;
ALTER TABLE user_roles DROP CONSTRAINT user_roles_role_check,
    ADD CONSTRAINT user_roles_role_check CHECK (role IN ('REPORTER','REVIEWER','DEPARTMENT_STAFF','ADMINISTRATOR'));

ALTER TABLE audit_logs DROP COLUMN campus_id, DROP CONSTRAINT audit_logs_entity_type_check,
    ADD CONSTRAINT audit_logs_entity_type_check
        CHECK (entity_type IN ('REPORT','TICKET','AI_RUN','USER','CATEGORY','DEPARTMENT','LOCATION','RETENTION','AI_POLICY'));

ALTER TABLE reports DROP COLUMN campus_id;
ALTER TABLE tickets DROP COLUMN campus_id;
ALTER TABLE departments DROP COLUMN campus_id;
ALTER TABLE campus_locations DROP COLUMN campus_id;
CREATE UNIQUE INDEX campus_locations_name_key ON campus_locations (lower(name));
CREATE UNIQUE INDEX departments_name_key ON departments (lower(name));
DROP TABLE campuses;
