package email

import (
	"context"
	"log/slog"
)

type LogSender struct{}

func (LogSender) Send(ctx context.Context, msg Message) error {
	slog.InfoContext(ctx, "email delivered to local log sink", "notification_id", msg.ID)
	return nil
}
