package domain

import (
	"math"
	"strings"
	"time"
)

type AIAnalysisStatus string

const (
	AIPending   AIAnalysisStatus = "PENDING"
	AICompleted AIAnalysisStatus = "COMPLETED"
	AIFailed    AIAnalysisStatus = "FAILED"
)

type Severity string

const (
	SeverityLow      Severity = "LOW"
	SeverityMedium   Severity = "MEDIUM"
	SeverityHigh     Severity = "HIGH"
	SeverityCritical Severity = "CRITICAL"
)

func ValidSeverity(value string) bool {
	switch Severity(value) {
	case SeverityLow, SeverityMedium, SeverityHigh, SeverityCritical:
		return true
	default:
		return false
	}
}

type AIMatchDecision string

const (
	AIMatched AIMatchDecision = "MATCHED"
	AINoMatch AIMatchDecision = "NO_MATCH"
)

type SeverityFactors struct {
	SafetyRisk        int `json:"safetyRisk"`
	OperationalImpact int `json:"operationalImpact"`
	AffectedScope     int `json:"affectedScope"`
	Urgency           int `json:"urgency"`
}

type SeverityDetails struct {
	RiskScore               float64         `json:"riskScore"`
	Factors                 SeverityFactors `json:"factors"`
	SafetyOverrideTriggered bool            `json:"safetyOverrideTriggered"`
	Confidence              float64         `json:"confidence"`
}

type RecommendedDepartment struct {
	DepartmentID string  `json:"departmentId"`
	Confidence   float64 `json:"confidence"`
	Reason       string  `json:"reason"`
}

type SimilarCandidate struct {
	TicketID   string  `json:"ticketId"`
	Similarity float64 `json:"similarity"`
}

type Embedding struct {
	Model       string
	Dimensions  int
	TextVersion string
	Values      []float64
}

type AIAnalysisRun struct {
	ID                     string
	ReportID               string
	ReportVersion          int
	Status                 AIAnalysisStatus
	IsOutdated             bool
	SuggestedCategoryID    *string
	CategoryConfidence     *int
	CategoryReason         *string
	AlternativeCategoryID  *string
	SuggestedSeverity      *string
	SeverityRationale      *string
	SeverityDetails        *SeverityDetails
	RecommendedDepartments []RecommendedDepartment
	Keywords               []string
	Embedding              *Embedding
	MatchDecision          *AIMatchDecision
	CandidateTicketID      *string
	CandidateSimilarity    *int
	SimilarCandidates      []SimilarCandidate
	RequestID              *string
	ModelVersion           *string
	LatencyMS              *int
	ErrorMessage           *string
	CreatedAt              time.Time
	UpdatedAt              time.Time
}

func (r AIAnalysisRun) DepartmentIDs() []string {
	ids := make([]string, 0, len(r.RecommendedDepartments))
	for _, rec := range r.RecommendedDepartments {
		ids = append(ids, rec.DepartmentID)
	}
	return ids
}

func PercentConfidence(score float64) int {
	if math.IsNaN(score) || math.IsInf(score, 0) {
		return 0
	}
	if score < 0 {
		score = 0
	}
	if score > 1 {
		score = 1
	}
	return int(math.Round(score * 100))
}

func TrimOptional(value string) *string {
	clean := strings.TrimSpace(value)
	if clean == "" {
		return nil
	}
	return &clean
}
