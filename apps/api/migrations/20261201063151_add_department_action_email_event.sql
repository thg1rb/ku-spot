-- +goose Up
ALTER TABLE email_notification_logs
    DROP CONSTRAINT email_notification_logs_event_type_check,
    ADD CONSTRAINT email_notification_logs_event_type_check
        CHECK (event_type IN ('CONFIRMED_NEW_TICKET', 'CONFIRMED_EXISTING_TICKET', 'REPORT_REJECTED', 'WAITING_INFORMATION', 'DEPARTMENT_ACTION', 'RESOLVED'));

-- +goose Down
-- +goose StatementBegin
DO $$
BEGIN
    LOCK TABLE email_notification_logs IN ACCESS EXCLUSIVE MODE;
    IF EXISTS (SELECT 1 FROM email_notification_logs WHERE event_type = 'DEPARTMENT_ACTION') THEN
        RAISE EXCEPTION 'Cannot downgrade the email outbox while department action notifications exist';
    END IF;
END;
$$;
-- +goose StatementEnd
ALTER TABLE email_notification_logs
    DROP CONSTRAINT email_notification_logs_event_type_check,
    ADD CONSTRAINT email_notification_logs_event_type_check
        CHECK (event_type IN ('CONFIRMED_NEW_TICKET', 'CONFIRMED_EXISTING_TICKET', 'REPORT_REJECTED', 'WAITING_INFORMATION', 'RESOLVED'));
