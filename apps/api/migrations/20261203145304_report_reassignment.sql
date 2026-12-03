-- +goose Up
ALTER TABLE public_activity_events
    DROP CONSTRAINT public_activity_events_type_check,
    ADD CONSTRAINT public_activity_events_type_check CHECK (type IN (
        'TICKET_CONFIRMED', 'TICKET_UPDATED', 'REPORT_ATTACHED', 'REPORT_DETACHED', 'STATUS_CHANGED',
        'DEPARTMENT_ADDED', 'DEPARTMENT_REMOVED', 'DEPARTMENT_ACTION', 'DEPARTMENT_COMPLETED', 'AUTO_RESOLVED'
    ));

ALTER TABLE email_notification_logs
    DROP CONSTRAINT email_notification_logs_event_type_check,
    DROP CONSTRAINT email_notification_logs_event_reference_check,
    ADD CONSTRAINT email_notification_logs_event_type_check CHECK (event_type IN (
        'CONFIRMED_NEW_TICKET', 'CONFIRMED_EXISTING_TICKET', 'REPORT_REJECTED', 'REPORT_REASSIGNED',
        'WAITING_INFORMATION', 'DEPARTMENT_ACTION', 'RESOLVED'
    )),
    ADD CONSTRAINT email_notification_logs_event_reference_check CHECK (
        (event_type = 'REPORT_REJECTED' AND ticket_id IS NULL AND report_id IS NOT NULL)
        OR (event_type <> 'REPORT_REJECTED' AND ticket_id IS NOT NULL
            AND (event_type <> 'REPORT_REASSIGNED' OR report_id IS NOT NULL))
    );

-- +goose Down
LOCK TABLE public_activity_events, email_notification_logs IN ACCESS EXCLUSIVE MODE;

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public_activity_events WHERE type = 'REPORT_DETACHED')
        OR EXISTS (SELECT 1 FROM email_notification_logs WHERE event_type = 'REPORT_REASSIGNED') THEN
        RAISE EXCEPTION 'Cannot downgrade while report reassignment events exist';
    END IF;
END
$$;
-- +goose StatementEnd

ALTER TABLE public_activity_events
    DROP CONSTRAINT public_activity_events_type_check,
    ADD CONSTRAINT public_activity_events_type_check CHECK (type IN (
        'TICKET_CONFIRMED', 'TICKET_UPDATED', 'REPORT_ATTACHED', 'STATUS_CHANGED', 'DEPARTMENT_ADDED',
        'DEPARTMENT_REMOVED', 'DEPARTMENT_ACTION', 'DEPARTMENT_COMPLETED', 'AUTO_RESOLVED'
    ));

ALTER TABLE email_notification_logs
    DROP CONSTRAINT email_notification_logs_event_type_check,
    DROP CONSTRAINT email_notification_logs_event_reference_check,
    ADD CONSTRAINT email_notification_logs_event_type_check CHECK (event_type IN (
        'CONFIRMED_NEW_TICKET', 'CONFIRMED_EXISTING_TICKET', 'REPORT_REJECTED',
        'WAITING_INFORMATION', 'DEPARTMENT_ACTION', 'RESOLVED'
    )),
    ADD CONSTRAINT email_notification_logs_event_reference_check CHECK (
        (event_type = 'REPORT_REJECTED' AND ticket_id IS NULL AND report_id IS NOT NULL)
        OR (event_type <> 'REPORT_REJECTED' AND ticket_id IS NOT NULL)
    );
