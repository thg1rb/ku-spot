package config

import (
	"fmt"
	"net"
	"net/mail"
	"os"
	"strconv"
	"strings"
)

type Email struct {
	Provider, Host, Port, Username, Password, From, FromName, TLSMode string
}

func loadEmail() (Email, error) {
	settings := Email{
		Provider: os.Getenv("EMAIL_PROVIDER"), Host: strings.TrimSpace(os.Getenv("SMTP_HOST")),
		Port: os.Getenv("SMTP_PORT"), Username: os.Getenv("SMTP_USERNAME"), Password: os.Getenv("SMTP_PASSWORD"),
		From: os.Getenv("SMTP_FROM"), FromName: envDefault("SMTP_FROM_NAME", "KU Spot"),
		TLSMode: envDefault("SMTP_TLS_MODE", "starttls"),
	}
	if settings.Provider == "" {
		settings.Provider = "log"
		if settings.Host != "" {
			settings.Provider = "smtp"
		}
	}
	switch settings.Provider {
	case "log":
		return Email{Provider: "log", FromName: settings.FromName}, nil
	case "smtp":
		if settings.Host == "" {
			return Email{}, fmt.Errorf("SMTP_HOST is required for the smtp email provider")
		}
	default:
		return Email{}, fmt.Errorf("EMAIL_PROVIDER must be log or smtp")
	}
	portDefault, err := smtpPortDefault(settings)
	if err != nil {
		return Email{}, err
	}
	if settings.Port == "" {
		settings.Port = portDefault
	}
	port, err := strconv.Atoi(settings.Port)
	if err != nil || port < 1 || port > 65535 {
		return Email{}, fmt.Errorf("SMTP_PORT must be a valid TCP port")
	}
	from, err := mail.ParseAddress(settings.From)
	if err != nil || strings.ContainsAny(settings.From, "\r\n") {
		return Email{}, fmt.Errorf("SMTP_FROM must be a valid email address")
	}
	if strings.ContainsAny(settings.FromName, "\r\n") {
		return Email{}, fmt.Errorf("SMTP_FROM_NAME must be on one line")
	}
	settings.From = from.Address
	if (settings.Username == "") != (settings.Password == "") {
		return Email{}, fmt.Errorf("SMTP_USERNAME and SMTP_PASSWORD must be configured together")
	}
	return settings, nil
}

func smtpPortDefault(settings Email) (string, error) {
	var portDefault string
	switch settings.TLSMode {
	case "starttls":
		portDefault = "587"
	case "tls":
		portDefault = "465"
	case "none":
		ip := net.ParseIP(settings.Host)
		local := strings.EqualFold(settings.Host, "localhost") || settings.Host == "mailpit" || ip.IsLoopback()
		if !local || settings.Username != "" || settings.Password != "" {
			return "", fmt.Errorf("SMTP_TLS_MODE=none requires a local SMTP host without credentials")
		}
		portDefault = "1025"
	default:
		return "", fmt.Errorf("SMTP_TLS_MODE must be none, starttls, or tls")
	}
	return portDefault, nil
}
