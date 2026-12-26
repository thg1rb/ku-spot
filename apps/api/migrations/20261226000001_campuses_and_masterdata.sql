-- +goose Up
CREATE TABLE campuses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code text NOT NULL,
    name_th text NOT NULL,
    name_en text NOT NULL,
    center_lat double precision NOT NULL,
    center_lng double precision NOT NULL,
    min_lat double precision NOT NULL,
    max_lat double precision NOT NULL,
    min_lng double precision NOT NULL,
    max_lng double precision NOT NULL,
    default_zoom integer NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT campuses_check CHECK (((('-90'::integer)::double precision <= min_lat) AND (min_lat < max_lat) AND (max_lat <= (90)::double precision))),
    CONSTRAINT campuses_check1 CHECK (((('-180'::integer)::double precision <= min_lng) AND (min_lng < max_lng) AND (max_lng <= (180)::double precision))),
    CONSTRAINT campuses_check2 CHECK (((center_lat BETWEEN min_lat AND max_lat) AND ((center_lng >= min_lng) AND (center_lng <= max_lng)))),
    CONSTRAINT campuses_code_check CHECK ((code ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,23}$'::text)),
    CONSTRAINT campuses_default_zoom_check CHECK (((default_zoom >= 1) AND (default_zoom <= 22))),
    CONSTRAINT campuses_name_en_check CHECK (((length(btrim(name_en)) >= 1) AND (length(btrim(name_en)) <= 200))),
    CONSTRAINT campuses_name_th_check CHECK (((length(btrim(name_th)) >= 1) AND (length(btrim(name_th)) <= 200))),
    CONSTRAINT campuses_pkey PRIMARY KEY (id)
);

CREATE UNIQUE INDEX campuses_code_key ON campuses USING btree (lower(code));

CREATE UNIQUE INDEX campuses_name_th_key ON campuses USING btree (lower(name_th));

CREATE TABLE categories (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT categories_pkey PRIMARY KEY (id)
);

CREATE INDEX categories_active_idx ON categories USING btree (is_active);

CREATE UNIQUE INDEX categories_name_key ON categories USING btree (lower(name));

CREATE TABLE campus_locations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    type text NOT NULL,
    lat double precision NOT NULL,
    lng double precision NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    campus_id uuid DEFAULT 'b5500000-0000-4000-8000-000000000001'::uuid NOT NULL,
    CONSTRAINT campus_locations_type_check CHECK ((type = ANY (ARRAY['BUILDING'::text, 'COMMON_AREA'::text, 'ROAD'::text, 'ACTIVITY_PLAZA'::text, 'SERVICE_POINT'::text, 'LANDMARK'::text]))),
    CONSTRAINT campus_locations_campus_id_id_key UNIQUE (campus_id, id),
    CONSTRAINT campus_locations_pkey PRIMARY KEY (id),
    CONSTRAINT campus_locations_campus_id_fkey FOREIGN KEY (campus_id) REFERENCES campuses(id) ON DELETE RESTRICT
);

CREATE INDEX campus_locations_active_idx ON campus_locations USING btree (is_active);

CREATE UNIQUE INDEX campus_locations_name_key ON campus_locations USING btree (campus_id, lower(name));

CREATE INDEX campus_locations_type_idx ON campus_locations USING btree (type);

CREATE TABLE departments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    responsibility_scope text DEFAULT ''::text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    campus_id uuid DEFAULT 'b5500000-0000-4000-8000-000000000001'::uuid NOT NULL,
    CONSTRAINT departments_campus_id_id_key UNIQUE (campus_id, id),
    CONSTRAINT departments_pkey PRIMARY KEY (id),
    CONSTRAINT departments_campus_id_fkey FOREIGN KEY (campus_id) REFERENCES campuses(id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX departments_name_key ON departments USING btree (campus_id, lower(name));

-- +goose StatementBegin
CREATE FUNCTION check_active_campus_creation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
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

-- +goose StatementBegin
CREATE FUNCTION prevent_department_campus_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF OLD.campus_id <> NEW.campus_id THEN
        RAISE check_violation USING MESSAGE = 'department campus identity is immutable';
    END IF;
    RETURN NEW;
END;
$$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE FUNCTION check_incident_campus() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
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
-- +goose StatementEnd

CREATE TRIGGER department_campus_immutable BEFORE UPDATE OF campus_id ON departments FOR EACH ROW EXECUTE FUNCTION prevent_department_campus_change();

CREATE TRIGGER departments_active_campus BEFORE INSERT ON departments FOR EACH ROW EXECUTE FUNCTION check_active_campus_creation();

CREATE TRIGGER locations_active_campus BEFORE INSERT ON campus_locations FOR EACH ROW EXECUTE FUNCTION check_active_campus_creation();

CREATE TRIGGER locations_campus_coordinates BEFORE INSERT OR UPDATE OF campus_id, lat, lng ON campus_locations FOR EACH ROW EXECUTE FUNCTION check_incident_campus();

-- +goose Down
DROP TRIGGER locations_campus_coordinates ON campus_locations;
DROP TRIGGER locations_active_campus ON campus_locations;
DROP TRIGGER departments_active_campus ON departments;
DROP TRIGGER department_campus_immutable ON departments;
DROP FUNCTION check_incident_campus();
DROP FUNCTION prevent_department_campus_change();
DROP FUNCTION check_active_campus_creation();
DROP TABLE departments;
DROP TABLE campus_locations;
DROP TABLE categories;
DROP TABLE campuses;
