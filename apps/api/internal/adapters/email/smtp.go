package email

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"net"
	"net/mail"
	"net/smtp"
	"strings"
	"time"

	"github.com/thg1rb/ku-spot/apps/api/internal/config"
)

type SMTPSender struct {
	Settings config.Email
	rootCAs  *x509.CertPool
}

func (s SMTPSender) Send(ctx context.Context, msg Message) error {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	settings := s.Settings
	message, err := encodeMessage(settings.From, settings.FromName, msg, time.Now())
	if err != nil {
		return err
	}
	recipient, err := mail.ParseAddress(msg.To)
	if err != nil || strings.ContainsAny(msg.To, "\r\n") {
		return errors.New("invalid recipient address")
	}
	conn, err := (&net.Dialer{}).DialContext(ctx, "tcp", net.JoinHostPort(settings.Host, settings.Port))
	if err != nil {
		return fmt.Errorf("connect to SMTP: %w", err)
	}
	// This fallback close also covers failures before SMTP owns the connection.
	defer func() { _ = conn.Close() }()
	stop := context.AfterFunc(ctx, func() { _ = conn.Close() })
	defer stop()
	tlsConfig := &tls.Config{ServerName: settings.Host, MinVersion: tls.VersionTLS12, RootCAs: s.rootCAs}
	transport := conn
	if settings.TLSMode == "tls" {
		transport = tls.Client(conn, tlsConfig)
	}
	client, err := smtp.NewClient(transport, settings.Host)
	if err != nil {
		return fmt.Errorf("open SMTP session: %w", err)
	}
	// Quit reports protocol errors on the success path.
	defer func() { _ = client.Close() }()
	if settings.TLSMode == "starttls" {
		if err := client.StartTLS(tlsConfig); err != nil {
			return fmt.Errorf("secure SMTP session: %w", err)
		}
	}
	if settings.Username != "" {
		if err := client.Auth(smtp.PlainAuth("", settings.Username, settings.Password, settings.Host)); err != nil {
			return fmt.Errorf("authenticate SMTP: %w", err)
		}
	}
	return writeSMTPMessage(client, settings.From, recipient.Address, message)
}

func writeSMTPMessage(client *smtp.Client, sender, recipient string, message []byte) error {
	if err := client.Mail(sender); err != nil {
		return fmt.Errorf("set SMTP sender: %w", err)
	}
	if err := client.Rcpt(recipient); err != nil {
		return fmt.Errorf("set SMTP recipient: %w", err)
	}
	data, err := client.Data()
	if err != nil {
		return fmt.Errorf("open SMTP message: %w", err)
	}
	if _, err := data.Write(message); err != nil {
		return fmt.Errorf("write SMTP message: %w", err)
	}
	if err := data.Close(); err != nil {
		return fmt.Errorf("submit SMTP message: %w", err)
	}
	return nil
}
