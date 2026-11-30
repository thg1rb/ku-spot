package email

import (
	"bytes"
	"io"
	"mime"
	"mime/multipart"
	"net/mail"
	"strings"
	"testing"
	"time"
)

func TestMultipartMessage(t *testing.T) {
	msg := Message{ID: "test-id", To: "reporter@example.com", Subject: "[KU Spot] รายงานของคุณ", TextBody: "ไทย\nข้อความ", HTMLBody: "<p>ไทย</p>"}
	raw, err := encodeMessage("notices@example.com", "จดหมาย KU Spot", msg, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	got, err := mail.ReadMessage(bytes.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}
	subject := got.Header.Get("Subject")
	decoded, err := new(mime.WordDecoder).DecodeHeader(subject)
	if err != nil || decoded != msg.Subject || !strings.Contains(strings.ToUpper(subject), "?Q?") {
		t.Fatalf("invalid subject encoding %q: %v", subject, err)
	}
	from, err := got.Header.AddressList("From")
	if err != nil || len(from) != 1 || from[0].Name != "จดหมาย KU Spot" {
		t.Fatalf("invalid sender: %v, %v", from, err)
	}
	kind, params, err := mime.ParseMediaType(got.Header.Get("Content-Type"))
	if err != nil || kind != "multipart/alternative" || got.Header.Get("Message-ID") != "<test-id@example.com>" {
		t.Fatalf("unexpected MIME headers: %v", got.Header)
	}
	if _, err := got.Header.Date(); err != nil {
		t.Fatal(err)
	}
	reader := multipart.NewReader(got.Body, params["boundary"])
	expected := []struct{ kind, value string }{{"text/plain", "ไทย\r\nข้อความ"}, {"text/html", msg.HTMLBody}}
	for _, want := range expected {
		part, err := reader.NextPart()
		if err != nil {
			t.Fatal(err)
		}
		partKind, params, err := mime.ParseMediaType(part.Header.Get("Content-Type"))
		if err != nil || partKind != want.kind || params["charset"] != "UTF-8" {
			t.Fatalf("unexpected part: %v", part.Header)
		}
		body, err := io.ReadAll(part)
		if err != nil || string(body) != want.value {
			t.Fatalf("unexpected decoded body %q: %v", body, err)
		}
	}
	if _, err := reader.NextPart(); err != io.EOF {
		t.Fatalf("expected EOF, got %v", err)
	}
}

func TestRejectInjectedHeaders(t *testing.T) {
	for _, field := range []string{"from", "name", "to", "subject", "id"} {
		t.Run(field, func(t *testing.T) {
			from, name := "sender@example.com", "KU Spot"
			msg := Message{ID: "test-id", To: "recipient@example.com", Subject: "Subject"}
			values := map[string]*string{"from": &from, "name": &name, "to": &msg.To, "subject": &msg.Subject, "id": &msg.ID}
			*values[field] += "\r\nBcc: unintended@example.com"
			if _, err := encodeMessage(from, name, msg, time.Now()); err == nil {
				t.Fatal("injected header accepted")
			}
		})
	}
}
