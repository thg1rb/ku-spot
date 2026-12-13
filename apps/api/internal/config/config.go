package config

import (
	"fmt"
	"net"
	"net/url"
	"os"
	"strconv"
	"strings"
)

type AIModels struct {
	DefaultTriageModel  string
	EmbeddingModel      string
	AllowedTriageModels []string
}

type Config struct {
	Address         string
	DatabaseURL     string
	AIURL           string
	AIBaseURL       string
	AIAPIKey        string
	AIModels        AIModels
	GeocoderEnabled bool
	GeocoderBaseURL string
	Auth            Auth
	Storage         Storage
	Email           Email
	SwaggerEnabled  bool
}

func Load() (Config, error) {
	port, err := strconv.Atoi(os.Getenv("API_PORT"))
	if err != nil || port < 1 || port > 65535 {
		return Config{}, fmt.Errorf("API_PORT must be a valid TCP port")
	}
	databaseURL, err := url.Parse(os.Getenv("DATABASE_URL"))
	if err != nil || databaseURL.Scheme != "postgresql" || databaseURL.Hostname() == "" || len(databaseURL.Path) < 2 || databaseURL.User == nil || databaseURL.User.Username() == "" {
		return Config{}, fmt.Errorf("DATABASE_URL must be a PostgreSQL URL with a host, user and database")
	}
	aiURL, err := url.Parse(os.Getenv("AI_BASE_URL"))
	if err != nil || (aiURL.Scheme != "http" && aiURL.Scheme != "https") || aiURL.Hostname() == "" || aiURL.User != nil || aiURL.RawQuery != "" || aiURL.Fragment != "" {
		return Config{}, fmt.Errorf("AI_BASE_URL must be an HTTP(S) base URL")
	}
	auth, err := loadAuth()
	if err != nil {
		return Config{}, err
	}
	storage, err := loadStorage()
	if err != nil {
		return Config{}, err
	}
	email, err := loadEmail()
	if err != nil {
		return Config{}, err
	}
	swaggerEnabled, err := loadSwaggerEnabled(auth.AppBaseURL)
	if err != nil {
		return Config{}, err
	}
	geocoderEnabled, geocoderBaseURL, err := loadGeocoder()
	if err != nil {
		return Config{}, err
	}
	return Config{
		SwaggerEnabled:  swaggerEnabled,
		Address:         net.JoinHostPort("0.0.0.0", strconv.Itoa(port)),
		DatabaseURL:     databaseURL.String(),
		AIURL:           aiURL.JoinPath("healthz").String(),
		AIBaseURL:       strings.TrimRight(aiURL.String(), "/"),
		AIAPIKey:        strings.TrimSpace(os.Getenv("AI_API_KEY")),
		AIModels:        loadAIModels(),
		GeocoderEnabled: geocoderEnabled,
		GeocoderBaseURL: geocoderBaseURL,
		Auth:            auth,
		Storage:         storage,
		Email:           email,
	}, nil
}

func loadSwaggerEnabled(origin string) (bool, error) {
	base, err := url.Parse(origin)
	if err != nil {
		return false, err
	}
	swaggerEnabled := isLoopbackHost(base.Hostname())
	switch os.Getenv("SWAGGER_ENABLED") {
	case "":
	case "true":
		swaggerEnabled = true
	case "false":
		swaggerEnabled = false
	default:
		return false, fmt.Errorf("SWAGGER_ENABLED must be true or false")
	}
	return swaggerEnabled, nil
}

func loadAIModels() AIModels {
	defaultModel := strings.TrimSpace(os.Getenv("GEMINI_MODEL"))
	if defaultModel == "" {
		defaultModel = "gemini-3.5-flash-lite"
	}
	embeddingModel := strings.TrimSpace(os.Getenv("GEMINI_EMBEDDING_MODEL"))
	if embeddingModel == "" {
		embeddingModel = "gemini-embedding-2"
	}
	rawAllowed := os.Getenv("AI_ALLOWED_MODELS")
	var parsed []string
	for _, part := range strings.Split(rawAllowed, ",") {
		if trimmed := strings.TrimSpace(part); trimmed != "" {
			parsed = append(parsed, trimmed)
		}
	}
	if len(parsed) == 0 {
		parsed = []string{"gemini-3.5-flash-lite", "gemini-3.5-flash", "gemini-3.5-pro"}
	}
	seen := make(map[string]bool, len(parsed)+1)
	allowed := make([]string, 0, len(parsed)+1)
	appendUnique := func(id string) {
		if !seen[id] {
			seen[id] = true
			allowed = append(allowed, id)
		}
	}
	appendUnique(defaultModel)
	for _, id := range parsed {
		appendUnique(id)
	}
	return AIModels{
		DefaultTriageModel:  defaultModel,
		EmbeddingModel:      embeddingModel,
		AllowedTriageModels: allowed,
	}
}

func loadGeocoder() (bool, string, error) {
	geocoderEnabled := true
	switch strings.ToLower(strings.TrimSpace(os.Getenv("GEOCODER_ENABLED"))) {
	case "":
	case "true":
		geocoderEnabled = true
	case "false":
		geocoderEnabled = false
	default:
		return false, "", fmt.Errorf("GEOCODER_ENABLED must be true or false")
	}
	geocoderBaseURL := strings.TrimSpace(os.Getenv("GEOCODER_BASE_URL"))
	if geocoderBaseURL != "" {
		parsed, err := url.Parse(geocoderBaseURL)
		if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Hostname() == "" || parsed.User != nil || parsed.RawQuery != "" || parsed.Fragment != "" {
			return false, "", fmt.Errorf("GEOCODER_BASE_URL must be an HTTP(S) base URL")
		}
		geocoderBaseURL = strings.TrimRight(parsed.String(), "/")
	}
	return geocoderEnabled, geocoderBaseURL, nil
}
