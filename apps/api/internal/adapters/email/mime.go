package email

import (
	"bytes"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"mime"
	"mime/multipart"
	"mime/quotedprintable"
	"net/mail"
	"net/textproto"
	"regexp"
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
	if err := writeTextPart(parts, "text/plain", msg.TextBody); err != nil {
		return nil, err
	}
	if len(msg.InlineImages) == 0 {
		err = writeTextPart(parts, "text/html", msg.HTMLBody)
	} else {
		err = writeRelated(parts, msg)
	}
	if err != nil {
		return nil, err
	}
	if err := parts.Close(); err != nil {
		return nil, err
	}
	return data.Bytes(), nil
}

func writeTextPart(parts *multipart.Writer, mediaType, body string) error {
	writer, err := parts.CreatePart(textproto.MIMEHeader{
		"Content-Type":              {mediaType + "; charset=UTF-8"},
		"Content-Transfer-Encoding": {"quoted-printable"},
	})
	if err != nil {
		return err
	}
	encoded := quotedprintable.NewWriter(writer)
	if _, err := encoded.Write([]byte(body)); err != nil {
		return err
	}
	return encoded.Close()
}

var contentIDPattern = regexp.MustCompile(`^[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+$`)
var filenamePattern = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9._-]*$`)

func writeRelated(parts *multipart.Writer, msg Message) error {
	var body bytes.Buffer
	related := multipart.NewWriter(&body)
	if err := writeTextPart(related, "text/html", msg.HTMLBody); err != nil {
		return err
	}
	seen := make(map[string]bool, len(msg.InlineImages))
	for _, img := range msg.InlineImages {
		if len(img.ContentID) > 128 || !contentIDPattern.MatchString(img.ContentID) || seen[img.ContentID] {
			return errors.New("invalid inline image content ID")
		}
		seen[img.ContentID] = true
		if err := writeInlineImage(related, img); err != nil {
			return err
		}
	}
	if err := related.Close(); err != nil {
		return err
	}
	part, err := parts.CreatePart(textproto.MIMEHeader{"Content-Type": {
		mime.FormatMediaType("multipart/related", map[string]string{"type": "text/html", "boundary": related.Boundary()}),
	}})
	if err != nil {
		return err
	}
	_, err = body.WriteTo(part)
	return err
}

func writeInlineImage(parts *multipart.Writer, img InlineImage) error {
	if len(img.FileName) > 128 || !filenamePattern.MatchString(img.FileName) {
		return errors.New("invalid inline image filename")
	}
	if img.MIMEType != "image/jpeg" && img.MIMEType != "image/png" {
		return errors.New("unsupported inline image media type")
	}
	part, err := parts.CreatePart(textproto.MIMEHeader{
		"Content-Type":              {mime.FormatMediaType(img.MIMEType, map[string]string{"name": img.FileName})},
		"Content-Transfer-Encoding": {"base64"},
		"Content-Id":                {"<" + img.ContentID + ">"},
		"Content-Disposition":       {mime.FormatMediaType("inline", map[string]string{"filename": img.FileName})},
	})
	if err != nil {
		return err
	}
	if err := writeImageData(part, img.Data); err != nil {
		return err
	}
	return nil
}

func writeImageData(part io.Writer, data []byte) error {
	// 57 raw bytes encode to one 76-character MIME base64 line.
	var line [78]byte
	for len(data) > 0 {
		size := min(57, len(data))
		width := base64.StdEncoding.EncodedLen(size)
		base64.StdEncoding.Encode(line[:width], data[:size])
		data = data[size:]
		if len(data) > 0 {
			line[width], line[width+1] = '\r', '\n'
			width += 2
		}
		if _, err := part.Write(line[:width]); err != nil {
			return err
		}
	}
	return nil
}
