-- +goose Up
ALTER TABLE users ADD COLUMN reviewer_campus_id uuid REFERENCES campuses(id) ON DELETE RESTRICT;
CREATE INDEX users_reviewer_campus_idx ON users (reviewer_campus_id);

-- A combined-role account uses its department campus even when legacy Reviewer
-- memberships exclude it. For other Reviewers, retain the first assignment.
UPDATE users u
SET reviewer_campus_id = COALESCE(
    (SELECT d.campus_id FROM departments d WHERE d.id = u.department_id),
    (SELECT rc.campus_id FROM reviewer_campuses rc
     WHERE rc.user_id = u.id ORDER BY rc.assigned_at, rc.campus_id LIMIT 1)
)
WHERE EXISTS (SELECT FROM user_roles ur WHERE ur.user_id = u.id AND ur.role = 'REVIEWER');

DROP TRIGGER reviewer_campuses_access ON reviewer_campuses;
DROP TRIGGER users_access ON users;
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION check_user_access() RETURNS trigger LANGUAGE plpgsql AS $$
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
CREATE CONSTRAINT TRIGGER users_access AFTER INSERT OR UPDATE OF department_id, admin_campus_id, reviewer_campus_id ON users
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_user_access();
DROP TABLE reviewer_campuses;

-- +goose Down
DROP TRIGGER users_access ON users;
CREATE TABLE reviewer_campuses (
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    campus_id uuid NOT NULL REFERENCES campuses(id) ON DELETE RESTRICT,
    assigned_at timestamptz NOT NULL DEFAULT now(),
    assigned_by uuid REFERENCES users(id) ON DELETE SET NULL,
    PRIMARY KEY (user_id, campus_id)
);
CREATE INDEX reviewer_campuses_campus_idx ON reviewer_campuses (campus_id, user_id);
INSERT INTO reviewer_campuses (user_id, campus_id, assigned_at, assigned_by)
    SELECT u.id, u.reviewer_campus_id, ur.assigned_at, ur.assigned_by
    FROM users u JOIN user_roles ur ON ur.user_id = u.id AND ur.role = 'REVIEWER';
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
CREATE CONSTRAINT TRIGGER users_access AFTER INSERT OR UPDATE OF department_id, admin_campus_id ON users
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_user_access();
CREATE CONSTRAINT TRIGGER reviewer_campuses_access AFTER INSERT OR UPDATE OR DELETE ON reviewer_campuses
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_user_access();
CREATE TRIGGER reviewer_campus_owner BEFORE UPDATE OF user_id ON reviewer_campuses
    FOR EACH ROW EXECUTE FUNCTION prevent_role_reparenting();

ALTER TABLE users DROP COLUMN reviewer_campus_id;
