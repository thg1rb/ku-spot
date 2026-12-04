-- +goose Up
ALTER TABLE email_notification_logs
    DROP CONSTRAINT email_notification_logs_ticket_id_fkey,
    ADD CONSTRAINT email_notification_logs_ticket_id_fkey
        FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE SET NULL,
    DROP CONSTRAINT email_notification_logs_event_reference_check,
    ADD CONSTRAINT email_notification_logs_event_reference_check CHECK (
        (event_type = 'REPORT_REJECTED' AND ticket_id IS NULL AND report_id IS NOT NULL)
        OR (event_type <> 'REPORT_REJECTED'
            AND (event_type <> 'REPORT_REASSIGNED' OR report_id IS NOT NULL)
            AND (status <> 'PENDING' OR ticket_id IS NOT NULL))
    );

-- +goose Down
-- +goose StatementBegin
DO $$
BEGIN
    LOCK TABLE email_notification_logs IN ACCESS EXCLUSIVE MODE;
    IF EXISTS (SELECT 1 FROM email_notification_logs WHERE event_type <> 'REPORT_REJECTED' AND ticket_id IS NULL) THEN
        RAISE EXCEPTION 'Cannot downgrade while voided Ticket notification history exists';
    END IF;
END;
$$;
-- +goose StatementEnd
ALTER TABLE email_notification_logs
    DROP CONSTRAINT email_notification_logs_ticket_id_fkey,
    ADD CONSTRAINT email_notification_logs_ticket_id_fkey
        FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE RESTRICT,
    DROP CONSTRAINT email_notification_logs_event_reference_check,
    ADD CONSTRAINT email_notification_logs_event_reference_check CHECK (
        (event_type = 'REPORT_REJECTED' AND ticket_id IS NULL AND report_id IS NOT NULL)
        OR (event_type <> 'REPORT_REJECTED' AND ticket_id IS NOT NULL
            AND (event_type <> 'REPORT_REASSIGNED' OR report_id IS NOT NULL))
    );
