package config

import (
	"fmt"
	"net/mail"
	"os"
	"strconv"
	"strings"
)

type Email struct {
	Host, Port, Username, Password, From, TLSMode string
}

func loadEmail() (Email, error) {
	settings := Email{
		Host: strings.TrimSpace(os.Getenv("SMTP_HOST")), Port: os.Getenv("SMTP_PORT"),
		Username: os.Getenv("SMTP_USERNAME"), Password: os.Getenv("SMTP_PASSWORD"),
		From: os.Getenv("SMTP_FROM"), TLSMode: os.Getenv("SMTP_TLS_MODE"),
	}
	if settings.Host == "" {
		return Email{}, nil
	}
	if settings.TLSMode == "" {
		settings.TLSMode = "starttls"
	}
	if settings.TLSMode != "starttls" && settings.TLSMode != "tls" {
		return Email{}, fmt.Errorf("SMTP_TLS_MODE must be starttls or tls")
	}
	if settings.Port == "" {
		settings.Port = "587"
		if settings.TLSMode == "tls" {
			settings.Port = "465"
		}
	}
	port, err := strconv.Atoi(settings.Port)
	if err != nil || port < 1 || port > 65535 {
		return Email{}, fmt.Errorf("SMTP_PORT must be a valid TCP port")
	}
	from, err := mail.ParseAddress(settings.From)
	if err != nil || strings.ContainsAny(settings.From, "\r\n") {
		return Email{}, fmt.Errorf("SMTP_FROM must be a valid email address")
	}
	settings.From = from.Address
	if (settings.Username == "") != (settings.Password == "") {
		return Email{}, fmt.Errorf("SMTP_USERNAME and SMTP_PASSWORD must be configured together")
	}
	return settings, nil
}
