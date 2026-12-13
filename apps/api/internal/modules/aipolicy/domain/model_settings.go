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

type ModelCatalog struct {
	DefaultTriageModel   string
	LockedEmbeddingModel string
	AllowedModels        []ModelOption
}

var knownModelMetadata = map[string]ModelOption{
	"gemini-3.5-flash-lite": {
		ID:          "gemini-3.5-flash-lite",
		Label:       "Gemini 3.5 Flash-Lite",
		Description: "เร็วที่สุด ประหยัดทรัพยากร เหมาะกับการคัดกรองรายงานทั่วไป",
	},
	"gemini-3.5-flash": {
		ID:          "gemini-3.5-flash",
		Label:       "Gemini 3.5 Flash",
		Description: "สมดุลระหว่างความเร็วและความแม่นยำในการวิเคราะห์ภาพและข้อความ",
	},
	"gemini-3.5-pro": {
		ID:          "gemini-3.5-pro",
		Label:       "Gemini 3.5 Pro",
		Description: "เน้นความละเอียดสูง เหมาะกับกรณีซับซ้อนหรือหลายหน่วยงาน",
	},
}

func DefaultModelCatalog() ModelCatalog {
	return NewModelCatalog(DefaultTriageModel, LockedEmbeddingModel, []string{
		"gemini-3.5-flash-lite",
		"gemini-3.5-flash",
		"gemini-3.5-pro",
	})
}

func NewModelCatalog(defaultModel, embeddingModel string, allowedIDs []string) ModelCatalog {
	def := strings.TrimSpace(defaultModel)
	if def == "" {
		def = DefaultTriageModel
	}
	emb := strings.TrimSpace(embeddingModel)
	if emb == "" {
		emb = LockedEmbeddingModel
	}
	seen := make(map[string]bool, len(allowedIDs)+1)
	options := make([]ModelOption, 0, len(allowedIDs)+1)
	add := func(id string) {
		trimmed := strings.TrimSpace(id)
		if trimmed == "" || seen[trimmed] {
			return
		}
		seen[trimmed] = true
		if meta, ok := knownModelMetadata[trimmed]; ok {
			options = append(options, meta)
		} else {
			options = append(options, ModelOption{
				ID:          trimmed,
				Label:       trimmed,
				Description: "โมเดลที่กำหนดผ่านการตั้งค่าสภาพแวดล้อมของระบบ",
			})
		}
	}
	if len(allowedIDs) == 0 {
		add(def)
	} else {
		for _, id := range allowedIDs {
			add(id)
		}
		if !seen[def] {
			options = append([]ModelOption{optionFor(def)}, options...)
		}
	}
	return ModelCatalog{
		DefaultTriageModel:   def,
		LockedEmbeddingModel: emb,
		AllowedModels:        options,
	}
}

func optionFor(id string) ModelOption {
	if meta, ok := knownModelMetadata[id]; ok {
		return meta
	}
	return ModelOption{
		ID:          id,
		Label:       id,
		Description: "โมเดลที่กำหนดผ่านการตั้งค่าสภาพแวดล้อมของระบบ",
	}
}

func (c ModelCatalog) IsAllowed(model string) bool {
	trimmed := strings.TrimSpace(model)
	for _, option := range c.AllowedModels {
		if option.ID == trimmed {
			return true
		}
	}
	return false
}
