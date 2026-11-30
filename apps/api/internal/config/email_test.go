package config

import "testing"

func TestLoadEmail(t *testing.T) {
	for _, tc := range []struct {
		name                 string
		env                  map[string]string
		provider, port, mode string
		invalid              bool
	}{
		{name: "default log", provider: "log"},
		{name: "explicit log", env: map[string]string{"EMAIL_PROVIDER": "log", "SMTP_HOST": "smtp.gmail.com"}, provider: "log"},
		{name: "Gmail", env: map[string]string{"SMTP_HOST": "smtp.gmail.com", "SMTP_USERNAME": "test@example.com", "SMTP_PASSWORD": "test"}, provider: "smtp", port: "587", mode: "starttls"},
		{name: "implicit", env: map[string]string{"SMTP_HOST": "smtp.gmail.com", "SMTP_TLS_MODE": "tls"}, provider: "smtp", port: "465", mode: "tls"},
		{name: "Mailpit", env: map[string]string{"SMTP_HOST": "mailpit", "SMTP_TLS_MODE": "none"}, provider: "smtp", port: "1025", mode: "none"},
		{name: "loopback v6", env: map[string]string{"SMTP_HOST": "::1", "SMTP_TLS_MODE": "none"}, provider: "smtp", port: "1025", mode: "none"},
		{name: "external plaintext", env: map[string]string{"SMTP_HOST": "smtp.gmail.com", "SMTP_TLS_MODE": "none"}, invalid: true},
		{name: "plaintext credentials", env: map[string]string{"SMTP_HOST": "mailpit", "SMTP_TLS_MODE": "none", "SMTP_USERNAME": "user", "SMTP_PASSWORD": "pass"}, invalid: true},
		{name: "bad from", env: map[string]string{"SMTP_HOST": "mailpit", "SMTP_FROM": "bad"}, invalid: true},
		{name: "header injection", env: map[string]string{"SMTP_HOST": "mailpit", "SMTP_FROM_NAME": "KU Spot\r\nCc: other"}, invalid: true},
		{name: "unknown provider", env: map[string]string{"EMAIL_PROVIDER": "other"}, invalid: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			for _, key := range []string{"EMAIL_PROVIDER", "SMTP_HOST", "SMTP_PORT", "SMTP_TLS_MODE", "SMTP_USERNAME", "SMTP_PASSWORD", "SMTP_FROM_NAME"} {
				t.Setenv(key, "")
			}
			t.Setenv("SMTP_FROM", "notices@example.com")
			for key, value := range tc.env {
				t.Setenv(key, value)
			}
			got, err := loadEmail()
			if (err != nil) != tc.invalid {
				t.Fatalf("loadEmail error = %v", err)
			}
			if !tc.invalid && (got.Provider != tc.provider || got.Port != tc.port || got.TLSMode != tc.mode || got.FromName != "KU Spot") {
				t.Fatal("unexpected email settings")
			}
		})
	}
}
