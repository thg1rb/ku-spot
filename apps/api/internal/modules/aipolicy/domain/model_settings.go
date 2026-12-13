package domain

import (
	"errors"
	"strings"
	"time"
)

const (
	DefaultTriageModel   = "gemini-3.5-flash-lite"
	LockedEmbeddingModel = "gemini-embedding-2"
	ModelSettingsRowID   = "00000000-0000-0000-0000-000000000001"
)

var ErrInvalidTriageModel = errors.New("unsupported triage LLM model")

type ModelOption struct {
	ID          string `json:"id"`
	Label       string `json:"label"`
	Description string `json:"description"`
}

type ModelSettings struct {
	TriageModel    string        `json:"triageModel"`
	EmbeddingModel string        `json:"embeddingModel"`
	AllowedModels  []ModelOption `json:"allowedModels"`
	UpdatedBy      *string       `json:"updatedBy,omitempty"`
	UpdatedAt      time.Time     `json:"updatedAt"`
}

func AllowedTriageModels() []ModelOption {
	return []ModelOption{
		{
			ID:          "gemini-3.5-flash-lite",
			Label:       "Gemini 3.5 Flash-Lite",
			Description: "เร็วที่สุด ประหยัดทรัพยากร เหมาะกับการคัดกรองรายงานทั่วไป",
		},
		{
			ID:          "gemini-3.5-flash",
			Label:       "Gemini 3.5 Flash",
			Description: "สมดุลระหว่างความเร็วและความแม่นยำในการวิเคราะห์ภาพและข้อความ",
		},
		{
			ID:          "gemini-3.5-pro",
			Label:       "Gemini 3.5 Pro",
			Description: "เน้นความละเอียดสูง เหมาะกับกรณีซับซ้อนหรือหลายหน่วยงาน",
		},
	}
}

func IsAllowedTriageModel(model string) bool {
	trimmed := strings.TrimSpace(model)
	for _, option := range AllowedTriageModels() {
		if option.ID == trimmed {
			return true
		}
	}
	return false
}
