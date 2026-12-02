package email

import (
	"context"

	"github.com/thg1rb/ku-spot/apps/api/internal/config"
)

type InlineImage struct {
	ContentID string
	FileName  string
	MIMEType  string
	Data      []byte
}

type Message struct {
	ID, To, Subject, TextBody, HTMLBody string
	InlineImages                        []InlineImage
}

type Sender interface {
	Send(context.Context, Message) error
}

func NewSender(settings config.Email) Sender {
	switch settings.Provider {
	case "smtp":
		return SMTPSender{Settings: settings}
	default:
		return LogSender{}
	}
}
