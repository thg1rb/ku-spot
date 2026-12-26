-- +goose Up
CREATE TABLE users (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    auth_provider text NOT NULL,
    provider_subject_id text NOT NULL,
    username text NOT NULL,
    real_name text NOT NULL,
    email text NOT NULL,
    email_verified boolean DEFAULT false NOT NULL,
    hosted_domain text,
    avatar_url text,
    department_id uuid,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    campus_id uuid,
    admin_campus_id uuid,
    reviewer_campus_id uuid,
    CONSTRAINT users_username_check CHECK ((username ~ '^[A-Za-z0-9_]{3,30}$'::text)),
    CONSTRAINT users_auth_provider_provider_subject_id_key UNIQUE (auth_provider, provider_subject_id),
    CONSTRAINT users_pkey PRIMARY KEY (id),
    CONSTRAINT users_admin_campus_id_fkey FOREIGN KEY (admin_campus_id) REFERENCES campuses(id) ON DELETE RESTRICT,
    CONSTRAINT users_campus_id_fkey FOREIGN KEY (campus_id) REFERENCES campuses(id) ON DELETE RESTRICT,
    CONSTRAINT users_department_id_fkey FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE RESTRICT,
    CONSTRAINT users_reviewer_campus_id_fkey FOREIGN KEY (reviewer_campus_id) REFERENCES campuses(id) ON DELETE RESTRICT
);

CREATE INDEX users_active_idx ON users USING btree (is_active);

CREATE INDEX users_department_idx ON users USING btree (department_id);

CREATE INDEX users_email_idx ON users USING btree (email);

CREATE INDEX users_home_campus_idx ON users USING btree (campus_id);

CREATE INDEX users_reviewer_campus_idx ON users USING btree (reviewer_campus_id);

CREATE UNIQUE INDEX users_username_key ON users USING btree (lower(username));

CREATE TABLE user_roles (
    user_id uuid NOT NULL,
    role text NOT NULL,
    assigned_at timestamp with time zone DEFAULT now() NOT NULL,
    assigned_by uuid,
    CONSTRAINT user_roles_role_check CHECK ((role = ANY (ARRAY['REPORTER'::text, 'REVIEWER'::text, 'DEPARTMENT_STAFF'::text, 'CAMPUS_ADMINISTRATOR'::text, 'ADMINISTRATOR'::text]))),
    CONSTRAINT user_roles_pkey PRIMARY KEY (user_id, role),
    CONSTRAINT user_roles_assigned_by_fkey FOREIGN KEY (assigned_by) REFERENCES users(id) ON DELETE SET NULL,
    CONSTRAINT user_roles_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    token_hash text NOT NULL,
    user_id uuid NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT sessions_pkey PRIMARY KEY (id),
    CONSTRAINT sessions_token_hash_key UNIQUE (token_hash),
    CONSTRAINT sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX sessions_expiration_idx ON sessions USING btree (expires_at);

CREATE INDEX sessions_user_idx ON sessions USING btree (user_id);

CREATE TABLE record_sequences (
    kind text NOT NULL,
    year smallint NOT NULL,
    last_value integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT record_sequences_kind_check CHECK ((kind = ANY (ARRAY['RPT'::text, 'TKT'::text]))),
    CONSTRAINT record_sequences_last_value_check CHECK (((last_value >= 0) AND (last_value <= 99999))),
    CONSTRAINT record_sequences_pkey PRIMARY KEY (kind, year)
);

CREATE TABLE audit_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    action text NOT NULL,
    actor_type text NOT NULL,
    actor_user_id uuid,
    actor_roles jsonb DEFAULT '[]'::jsonb NOT NULL,
    department_id uuid,
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    campus_id uuid,
    CONSTRAINT audit_logs_actor_type_check CHECK ((actor_type = ANY (ARRAY['USER'::text, 'SYSTEM'::text, 'AI_SERVICE'::text]))),
    CONSTRAINT audit_logs_check CHECK (((actor_type = 'USER'::text) = (actor_user_id IS NOT NULL))),
    CONSTRAINT audit_logs_entity_type_check CHECK ((entity_type = ANY (ARRAY['REPORT'::text, 'TICKET'::text, 'AI_RUN'::text, 'USER'::text, 'CATEGORY'::text, 'DEPARTMENT'::text, 'LOCATION'::text, 'RETENTION'::text, 'AI_POLICY'::text, 'CAMPUS'::text]))),
    CONSTRAINT audit_logs_pkey PRIMARY KEY (id),
    CONSTRAINT audit_logs_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE RESTRICT,
    CONSTRAINT audit_logs_campus_id_fkey FOREIGN KEY (campus_id) REFERENCES campuses(id) ON DELETE RESTRICT,
    CONSTRAINT audit_logs_department_id_fkey FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE RESTRICT
);

CREATE INDEX audit_action_idx ON audit_logs USING btree (action, created_at DESC);

CREATE INDEX audit_actor_idx ON audit_logs USING btree (actor_user_id, created_at DESC);

CREATE INDEX audit_entity_idx ON audit_logs USING btree (entity_type, entity_id, created_at DESC);

CREATE INDEX audit_logs_campus_time_idx ON audit_logs USING btree (campus_id, created_at DESC, id DESC);

CREATE INDEX audit_time_idx ON audit_logs USING btree (created_at DESC);

-- +goose StatementBegin
CREATE FUNCTION check_user_access() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
    account_id uuid;
    department uuid;
    admin_campus uuid;
    has_campus_admin boolean;
    has_reviewer boolean;
    reviewer_campus uuid;
    department_campus uuid;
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
    SELECT department_id, admin_campus_id, reviewer_campus_id
    INTO department, admin_campus, reviewer_campus FROM users WHERE id = account_id FOR UPDATE;
    IF NOT FOUND THEN RETURN NULL; END IF;
    SELECT count(*), coalesce(bool_or(role = 'ADMINISTRATOR'), false),
        coalesce(bool_or(role = 'DEPARTMENT_STAFF'), false),
        coalesce(bool_or(role = 'CAMPUS_ADMINISTRATOR'), false),
        coalesce(bool_or(role = 'REVIEWER'), false)
    INTO role_count, has_admin, has_staff, has_campus_admin, has_reviewer FROM user_roles WHERE user_id = account_id;
    SELECT campus_id INTO department_campus FROM departments WHERE id = department;
    IF role_count = 0
        OR (has_admin AND (role_count <> 1 OR department IS NOT NULL
            OR admin_campus IS NOT NULL OR reviewer_campus IS NOT NULL))
        OR has_campus_admin <> (admin_campus IS NOT NULL)
        OR (has_campus_admin AND (role_count <> 1 OR department IS NOT NULL OR reviewer_campus IS NOT NULL))
        OR has_reviewer <> (reviewer_campus IS NOT NULL)
        OR has_staff <> (department IS NOT NULL)
        OR (reviewer_campus IS NOT NULL AND department IS NOT NULL AND department_campus IS DISTINCT FROM reviewer_campus) THEN
        RAISE EXCEPTION 'inconsistent account roles and operational scope' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END;
$$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE FUNCTION prevent_role_reparenting() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF NEW.user_id <> OLD.user_id THEN
        RAISE EXCEPTION 'cannot move a role assignment' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
-- +goose StatementEnd

CREATE TRIGGER role_assignment_owner BEFORE UPDATE OF user_id ON user_roles FOR EACH ROW EXECUTE FUNCTION prevent_role_reparenting();

CREATE CONSTRAINT TRIGGER user_roles_access AFTER INSERT OR DELETE OR UPDATE ON user_roles DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_user_access();

CREATE CONSTRAINT TRIGGER users_access AFTER INSERT OR UPDATE OF department_id, admin_campus_id, reviewer_campus_id ON users DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_user_access();

-- +goose Down
DROP TRIGGER users_access ON users;
DROP TRIGGER user_roles_access ON user_roles;
DROP TRIGGER role_assignment_owner ON user_roles;
DROP FUNCTION prevent_role_reparenting();
DROP FUNCTION check_user_access();
DROP TABLE audit_logs;
DROP TABLE record_sequences;
DROP TABLE sessions;
DROP TABLE user_roles;
DROP TABLE users;
