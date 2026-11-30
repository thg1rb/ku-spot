-- +goose Up
ALTER TABLE email_notification_logs
    ALTER COLUMN ticket_id DROP NOT NULL,
    DROP CONSTRAINT email_notification_logs_event_type_check,
    ADD CONSTRAINT email_notification_logs_event_type_check
        CHECK (event_type IN ('CONFIRMED_NEW_TICKET', 'CONFIRMED_EXISTING_TICKET', 'REPORT_REJECTED', 'WAITING_INFORMATION', 'RESOLVED')),
    ADD CONSTRAINT email_notification_logs_event_reference_check
        CHECK ((event_type = 'REPORT_REJECTED' AND ticket_id IS NULL AND report_id IS NOT NULL)
            OR (event_type <> 'REPORT_REJECTED' AND ticket_id IS NOT NULL)),
    ADD COLUMN payload jsonb NOT NULL DEFAULT '{}'::jsonb;

-- +goose Down
-- +goose StatementBegin
DO $$
BEGIN
    LOCK TABLE email_notification_logs IN ACCESS EXCLUSIVE MODE;
    IF EXISTS (SELECT 1 FROM email_notification_logs WHERE event_type = 'REPORT_REJECTED') THEN
        RAISE EXCEPTION 'Cannot downgrade the email outbox while rejection notifications exist';
    END IF;
END;
$$;
-- +goose StatementEnd
ALTER TABLE email_notification_logs
    DROP CONSTRAINT email_notification_logs_event_reference_check,
    DROP CONSTRAINT email_notification_logs_event_type_check,
    ADD CONSTRAINT email_notification_logs_event_type_check
        CHECK (event_type IN ('CONFIRMED_NEW_TICKET', 'CONFIRMED_EXISTING_TICKET', 'WAITING_INFORMATION', 'RESOLVED')),
    ALTER COLUMN ticket_id SET NOT NULL,
    DROP COLUMN payload;
