package email

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"fmt"
	"net"
	"net/http/httptest"
	"net/textproto"
	"strings"
	"testing"
	"time"

	"github.com/thg1rb/ku-spot/apps/api/internal/config"
)

func TestSMTPDelivery(t *testing.T) {
	https := httptest.NewTLSServer(nil)
	defer https.Close()
	roots := x509.NewCertPool()
	roots.AddCert(https.Certificate())

	for _, mode := range []string{"none", "starttls", "tls"} {
		t.Run(mode, func(t *testing.T) {
			listener, err := (&net.ListenConfig{}).Listen(t.Context(), "tcp4", "127.0.0.1:0")
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = listener.Close() }()

			done := make(chan error, 1)
			go func() { done <- receiveSMTP(listener, mode, https.TLS) }()
			host, port, err := net.SplitHostPort(listener.Addr().String())
			if err != nil {
				t.Fatal(err)
			}
			sender := SMTPSender{Settings: config.Email{
				Host: host, Port: port, TLSMode: mode, From: "sender@example.com",
			}, rootCAs: roots}
			if mode != "none" {
				sender.Settings.Username = "fixture"
				sender.Settings.Password = "secret"
			}
			err = sender.Send(t.Context(), Message{
				ID: "fixture", To: "reporter@example.com", Subject: "KU Spot",
				TextBody: "ข้อความ fixture", HTMLBody: "<p>ข้อความ fixture</p>",
			})
			if err != nil {
				t.Fatal(err)
			}
			if err := <-done; err != nil {
				t.Fatal(err)
			}
		})
	}
}

func receiveSMTP(listener net.Listener, mode string, settings *tls.Config) error {
	conn, err := listener.Accept()
	if err != nil {
		return err
	}
	defer func() { _ = conn.Close() }()
	if err := conn.SetDeadline(time.Now().Add(5 * time.Second)); err != nil {
		return err
	}

	secure := mode == "tls"
	if secure {
		conn = tls.Server(conn, settings)
	}
	server := textproto.NewConn(conn)
	if err := server.PrintfLine("220 SMTP fixture"); err != nil {
		return err
	}
	authenticated := false
	for {
		command, err := server.ReadLine()
		if err != nil {
			return err
		}
		switch verb, args, _ := strings.Cut(command, " "); verb {
		case "EHLO":
			capability := "8BITMIME"
			if secure {
				capability = "AUTH PLAIN"
			} else if mode == "starttls" {
				capability = "STARTTLS"
			}
			if err := server.PrintfLine("250-fixture\r\n250 %s", capability); err != nil {
				return err
			}
		case "STARTTLS":
			if mode != "starttls" || secure {
				return fmt.Errorf("unexpected STARTTLS")
			}
			if err := server.PrintfLine("220 ready"); err != nil {
				return err
			}
			conn = tls.Server(conn, settings)
			server = textproto.NewConn(conn)
			secure = true
		case "AUTH":
			if !secure || args != "PLAIN AGZpeHR1cmUAc2VjcmV0" {
				return fmt.Errorf("unexpected authentication")
			}
			authenticated = true
			if err := server.PrintfLine("235 authenticated"); err != nil {
				return err
			}
		case "MAIL", "RCPT":
			if err := server.PrintfLine("250 OK"); err != nil {
				return err
			}
		case "DATA":
			if (mode != "none") != authenticated {
				return fmt.Errorf("unexpected authentication state")
			}
			if err := server.PrintfLine("354 send contents"); err != nil {
				return err
			}
			raw, err := server.ReadDotBytes()
			if err != nil {
				return err
			}
			for _, expected := range []string{"multipart/alternative", "text/plain", "text/html", "fixture"} {
				if !strings.Contains(string(raw), expected) {
					return fmt.Errorf("missing %s", expected)
				}
			}
			return server.PrintfLine("250 accepted")
		default:
			return fmt.Errorf("unexpected command: %s", verb)
		}
	}
}

func TestSMTPCancellationClosesStalledConnection(t *testing.T) {
	listener, err := (&net.ListenConfig{}).Listen(t.Context(), "tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = listener.Close() }()
	host, port, err := net.SplitHostPort(listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	result := make(chan error, 1)
	go func() {
		sender := SMTPSender{Settings: config.Email{
			Host: host, Port: port, TLSMode: "none", From: "sender@example.com",
		}}
		result <- sender.Send(ctx, Message{ID: "fixture", To: "reporter@example.com"})
	}()
	conn, err := listener.Accept()
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = conn.Close() }()
	cancel()
	select {
	case err := <-result:
		if err == nil {
			t.Fatal("send unexpectedly succeeded")
		}
	case <-time.After(time.Second):
		t.Fatal("cancellation did not interrupt SMTP")
	}
}
