package application

import ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"

func testSeverityInput(level string) SeverityFactorInput {
	safety, impact, scope, urgency := 0, 0, 0, 0
	switch level {
	case "MEDIUM":
		safety = 2
	case "HIGH":
		safety, impact, scope, urgency = 2, 2, 2, 2
	case "CRITICAL":
		safety = 3
	}
	return SeverityFactorInput{SafetyRisk: &safety, OperationalImpact: &impact, AffectedScope: &scope, Urgency: &urgency}
}

func testSeverityDetails(level string) *ticket.SeverityDetails {
	assessed, err := testSeverityInput(level).assessment()
	if err != nil {
		panic(err)
	}
	return &assessed.SeverityDetails
}
