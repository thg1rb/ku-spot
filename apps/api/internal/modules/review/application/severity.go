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
	return in.assessmentWithPolicy(ticket.DefaultSeverityPolicy())
}

func (in SeverityFactorInput) assessmentWithPolicy(policy ticket.SeverityPolicy) (ticket.SeverityAssessment, error) {
	if in.SafetyRisk == nil || in.OperationalImpact == nil || in.AffectedScope == nil || in.Urgency == nil {
		return ticket.SeverityAssessment{}, domain.ErrInvalid
	}
	return assessFactorsWithPolicy(ticket.SeverityFactors{
		SafetyRisk: *in.SafetyRisk, OperationalImpact: *in.OperationalImpact,
		AffectedScope: *in.AffectedScope, Urgency: *in.Urgency,
	}, policy)
}

func assessFactorsWithPolicy(factors ticket.SeverityFactors, policy ticket.SeverityPolicy) (ticket.SeverityAssessment, error) {
	assessment, err := ticket.ComputeSeverity(factors, policy)
	if err != nil {
		return ticket.SeverityAssessment{}, domain.ErrInvalid
	}
	return assessment, nil
}

func reevaluationAssessment(run TicketAIReevaluation, reviewed *ticket.SeverityAssessment, policy ticket.SeverityPolicy) (ticket.SeverityAssessment, error) {
	if reviewed != nil {
		return *reviewed, nil
	}
	if run.SeverityDetails == nil {
		return ticket.SeverityAssessment{}, fmt.Errorf("completed re-evaluation is missing severity details: %w", domain.ErrInvalid)
	}
	return assessFactorsWithPolicy(run.SeverityDetails.Factors, policy)
}
