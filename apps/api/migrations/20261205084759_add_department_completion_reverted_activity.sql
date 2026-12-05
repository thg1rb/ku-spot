-- +goose Up
CREATE SEQUENCE public_activity_events_activity_sequence_seq;
ALTER TABLE public_activity_events
    DROP CONSTRAINT public_activity_events_type_check,
    ADD CONSTRAINT public_activity_events_type_check CHECK (type IN (
        'TICKET_CONFIRMED', 'TICKET_UPDATED', 'REPORT_ATTACHED', 'REPORT_DETACHED', 'STATUS_CHANGED',
        'DEPARTMENT_ADDED', 'DEPARTMENT_REMOVED', 'DEPARTMENT_ACTION', 'DEPARTMENT_COMPLETED',
        'DEPARTMENT_COMPLETION_REVERTED', 'AUTO_RESOLVED'
    )),
    ADD COLUMN activity_sequence bigint;
ALTER SEQUENCE public_activity_events_activity_sequence_seq OWNED BY public_activity_events.activity_sequence;
ALTER TABLE public_activity_events
    ALTER COLUMN activity_sequence SET DEFAULT nextval('public_activity_events_activity_sequence_seq');

-- +goose Down
LOCK TABLE public_activity_events IN ACCESS EXCLUSIVE MODE;

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public_activity_events WHERE type = 'DEPARTMENT_COMPLETION_REVERTED') THEN
        RAISE EXCEPTION 'Cannot downgrade while department completion undo events exist';
    END IF;
END
$$;
-- +goose StatementEnd

ALTER TABLE public_activity_events
    DROP CONSTRAINT public_activity_events_type_check,
    ADD CONSTRAINT public_activity_events_type_check CHECK (type IN (
        'TICKET_CONFIRMED', 'TICKET_UPDATED', 'REPORT_ATTACHED', 'REPORT_DETACHED', 'STATUS_CHANGED',
        'DEPARTMENT_ADDED', 'DEPARTMENT_REMOVED', 'DEPARTMENT_ACTION', 'DEPARTMENT_COMPLETED', 'AUTO_RESOLVED'
    )),
    DROP COLUMN activity_sequence;
