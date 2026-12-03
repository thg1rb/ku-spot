-- +goose Up
ALTER TABLE public_activity_events
    DROP CONSTRAINT public_activity_events_type_check,
    ADD CONSTRAINT public_activity_events_type_check CHECK (type IN (
        'TICKET_CONFIRMED', 'TICKET_UPDATED', 'REPORT_ATTACHED', 'STATUS_CHANGED', 'DEPARTMENT_ADDED',
        'DEPARTMENT_REMOVED', 'DEPARTMENT_ACTION', 'DEPARTMENT_COMPLETED', 'AUTO_RESOLVED'
    ));

-- +goose Down
LOCK TABLE public_activity_events IN ACCESS EXCLUSIVE MODE;

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public_activity_events WHERE type = 'TICKET_UPDATED') THEN
        RAISE EXCEPTION 'Cannot downgrade public activity while ticket metadata update events exist';
    END IF;
END
$$;
-- +goose StatementEnd

ALTER TABLE public_activity_events
    DROP CONSTRAINT public_activity_events_type_check,
    ADD CONSTRAINT public_activity_events_type_check CHECK (type IN (
        'TICKET_CONFIRMED', 'REPORT_ATTACHED', 'STATUS_CHANGED', 'DEPARTMENT_ADDED',
        'DEPARTMENT_REMOVED', 'DEPARTMENT_ACTION', 'DEPARTMENT_COMPLETED', 'AUTO_RESOLVED'
    ));
