package email

import (
	"bytes"
	"errors"
	"fmt"
	"mime"
	"mime/multipart"
	"mime/quotedprintable"
	"net/mail"
	"net/textproto"
	"strings"
	"time"
)

func encodeMessage(from, fromName string, msg Message, date time.Time) ([]byte, error) {
	for _, value := range []string{from, fromName, msg.To, msg.Subject, msg.ID} {
		if strings.ContainsAny(value, "\r\n") {
			return nil, errors.New("invalid email header value")
		}
	}
	if msg.ID == "" || strings.ContainsFunc(msg.ID, func(r rune) bool {
		return !strings.ContainsRune("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_", r)
	}) {
		return nil, errors.New("invalid email message ID")
	}
	sender, err := mail.ParseAddress(from)
	if err != nil {
		return nil, errors.New("invalid sender address")
	}
	recipient, err := mail.ParseAddress(msg.To)
	if err != nil {
		return nil, errors.New("invalid recipient address")
	}
	recipient.Name = ""
	sender.Name = fromName
	fromHeader := sender.String()
	if encoded := mime.QEncoding.Encode("UTF-8", fromName); encoded != fromName {
		sender.Name = ""
		fromHeader = encoded + " " + sender.String()
	}
	// A quoted mailbox local part can itself contain an @.
	domain := sender.Address[strings.LastIndexByte(sender.Address, '@')+1:]

	var data bytes.Buffer
	parts := multipart.NewWriter(&data)
	fmt.Fprintf(&data, "From: %s\r\nTo: %s\r\nSubject: %s\r\nDate: %s\r\nMessage-ID: <%s@%s>\r\nMIME-Version: 1.0\r\nContent-Type: multipart/alternative; boundary=%q\r\n\r\n",
		fromHeader, recipient.String(), mime.QEncoding.Encode("UTF-8", msg.Subject),
		date.Format(time.RFC1123Z), msg.ID, domain, parts.Boundary())
	for _, part := range []struct{ mediaType, body string }{
		{mediaType: "text/plain", body: msg.TextBody},
		{mediaType: "text/html", body: msg.HTMLBody},
	} {
		headers := textproto.MIMEHeader{
			"Content-Type":              {part.mediaType + "; charset=UTF-8"},
			"Content-Transfer-Encoding": {"quoted-printable"},
		}
		writer, err := parts.CreatePart(headers)
		if err != nil {
			return nil, err
		}
		encoded := quotedprintable.NewWriter(writer)
		if _, err := encoded.Write([]byte(part.body)); err != nil {
			return nil, err
		}
		if err := encoded.Close(); err != nil {
			return nil, err
		}
	}
	if err := parts.Close(); err != nil {
		return nil, err
	}
	return data.Bytes(), nil
}
