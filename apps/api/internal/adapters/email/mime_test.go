package email

import (
	"bytes"
	"encoding/base64"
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

func TestInlineRelatedMessage(t *testing.T) {
	const cid = "evidence-image@ku-spot.local"
	original := bytes.Repeat([]byte{42, 0, 255}, 63)
	img := InlineImage{ContentID: cid, FileName: "evidence.jpg", MIMEType: "image/jpeg", Data: original}
	msg := Message{
		ID: "message", To: "reporter@example.com", Subject: "Evidence",
		TextBody: "Preview links", HTMLBody: `<img src="cid:` + cid + `">`, InlineImages: []InlineImage{img},
	}
	raw, err := encodeMessage("sender@example.com", "KU Spot", msg, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	parsed, err := mail.ReadMessage(bytes.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}
	readParts := func(header string, body io.Reader, want string) *multipart.Reader {
		t.Helper()
		kind, params, err := mime.ParseMediaType(header)
		if err != nil || kind != want {
			t.Fatalf("media type %q: %v", header, err)
		}
		return multipart.NewReader(body, params["boundary"])
	}
	next := func(reader *multipart.Reader) *multipart.Part {
		t.Helper()
		part, err := reader.NextPart()
		if err != nil {
			t.Fatal(err)
		}
		return part
	}
	root := readParts(parsed.Header.Get("Content-Type"), parsed.Body, "multipart/alternative")
	if part := next(root); !strings.HasPrefix(part.Header.Get("Content-Type"), "text/plain;") {
		t.Fatal("missing plain text alternative")
	}
	relatedPart := next(root)
	related := readParts(relatedPart.Header.Get("Content-Type"), relatedPart, "multipart/related")
	html := next(related)
	body, err := io.ReadAll(html)
	if err != nil || string(body) != msg.HTMLBody {
		t.Fatalf("incorrect HTML root: %q %v", body, err)
	}
	imagePart := next(related)
	if imagePart.Header.Get("Content-ID") != "<"+cid+">" || imagePart.FileName() != img.FileName ||
		imagePart.Header.Get("Content-Transfer-Encoding") != "base64" || !strings.HasPrefix(imagePart.Header.Get("Content-Disposition"), "inline;") {
		t.Fatalf("incorrect image headers: %v", imagePart.Header)
	}
	base64Body, err := io.ReadAll(imagePart)
	if err != nil {
		t.Fatal(err)
	}
	for _, line := range strings.Split(string(base64Body), "\r\n") {
		if len(line) > 76 {
			t.Fatalf("long base64 line: %d", len(line))
		}
	}
	decoded, err := base64.StdEncoding.DecodeString(string(base64Body))
	if err != nil || !bytes.Equal(decoded, original) {
		t.Fatalf("attachment bytes changed: %v", err)
	}
	for name, invalid := range map[string]InlineImage{
		"CID injection":      {ContentID: cid + "\r\nBcc: x", FileName: img.FileName, MIMEType: img.MIMEType},
		"CID punctuation":    {ContentID: "<" + cid + ">", FileName: img.FileName, MIMEType: img.MIMEType},
		"filename injection": {ContentID: cid, FileName: "file\nname.png", MIMEType: img.MIMEType},
		"filename path":      {ContentID: cid, FileName: "../file.png", MIMEType: img.MIMEType},
		"unsupported type":   {ContentID: cid, FileName: img.FileName, MIMEType: "image/svg+xml"},
	} {
		t.Run(name, func(t *testing.T) {
			msg.InlineImages = []InlineImage{invalid}
			if _, err := encodeMessage("sender@example.com", "KU Spot", msg, time.Now()); err == nil {
				t.Fatal("invalid attachment accepted")
			}
		})
	}
}
