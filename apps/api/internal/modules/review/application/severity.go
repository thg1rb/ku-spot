package application

import (
	"bytes"
	"encoding/json"
	"fmt"

	"github.com/thg1rb/ku-spot/apps/api/internal/modules/review/domain"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
)

type SeverityFactorInput struct {
	SafetyRisk        *int `json:"safetyRisk"`
	OperationalImpact *int `json:"operationalImpact"`
	AffectedScope     *int `json:"affectedScope"`
	Urgency           *int `json:"urgency"`
	present           bool
}

func (in *SeverityFactorInput) UnmarshalJSON(data []byte) error {
	type fields SeverityFactorInput
	decoded := fields{present: true}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&decoded); err != nil {
		return err
	}
	*in = SeverityFactorInput(decoded)
	return nil
}

func (in SeverityFactorInput) assessment() (ticket.SeverityAssessment, error) {
	if in.SafetyRisk == nil || in.OperationalImpact == nil || in.AffectedScope == nil || in.Urgency == nil {
		return ticket.SeverityAssessment{}, domain.ErrInvalid
	}
	return assessFactors(ticket.SeverityFactors{
		SafetyRisk: *in.SafetyRisk, OperationalImpact: *in.OperationalImpact,
		AffectedScope: *in.AffectedScope, Urgency: *in.Urgency,
	})
}

func assessFactors(factors ticket.SeverityFactors) (ticket.SeverityAssessment, error) {
	assessment, err := ticket.ComputeSeverity(factors, ticket.DefaultSeverityPolicy())
	if err != nil {
		return ticket.SeverityAssessment{}, domain.ErrInvalid
	}
	return assessment, nil
}

func reevaluationAssessment(run TicketAIReevaluation, reviewed *ticket.SeverityAssessment) (ticket.SeverityAssessment, error) {
	if reviewed != nil {
		return *reviewed, nil
	}
	if run.SeverityDetails == nil {
		return ticket.SeverityAssessment{}, fmt.Errorf("completed re-evaluation is missing severity details: %w", domain.ErrInvalid)
	}
	return assessFactors(run.SeverityDetails.Factors)
}
