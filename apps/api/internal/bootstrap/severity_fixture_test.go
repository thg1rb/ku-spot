package bootstrap

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/gofiber/fiber/v3"
	"github.com/google/uuid"
	review "github.com/thg1rb/ku-spot/apps/api/internal/modules/review/application"
	ticket "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
)

func bootstrapFactorInput(level string) review.SeverityFactorInput {
	safety, impact, scope, urgency := 0, 0, 0, 0
	switch level {
	case "LOW":
	case "MEDIUM":
		safety = 2
	case "HIGH":
		safety, impact, scope, urgency = 2, 2, 2, 2
	case "CRITICAL":
		safety = 3
	default:
		safety = 4
	}
	return review.SeverityFactorInput{SafetyRisk: &safety, OperationalImpact: &impact, AffectedScope: &scope, Urgency: &urgency}
}

func bootstrapSeverityDetails(level string) ticket.SeverityDetails {
	factors := bootstrapFactorInput(level)
	assessment, err := ticket.ComputeSeverity(ticket.SeverityFactors{
		SafetyRisk: *factors.SafetyRisk, OperationalImpact: *factors.OperationalImpact,
		AffectedScope: *factors.AffectedScope, Urgency: *factors.Urgency,
	}, ticket.DefaultSeverityPolicy())
	if err != nil {
		panic(err)
	}
	return assessment.SeverityDetails
}

func assertSeverityWriteValidation(t *testing.T, server *fiber.App, reviewer *http.Cookie, reportID, ticketID, categoryID, departmentID string) {
	t.Helper()
	const base = "/api/v1/reviewer"
	ticketPath := base + "/tickets/" + ticketID
	for _, route := range []struct {
		method, path string
		fields       map[string]any
	}{
		{"POST", base + "/reports/" + reportID + "/confirm-new", map[string]any{"expectedVersion": 1, "title": "Lamp", "summary": "Out"}},
		{"POST", base + "/reports/" + reportID + "/confirm-existing", map[string]any{"expectedVersion": 1, "targetTicketId": ticketID}},
		{"PATCH", ticketPath, map[string]any{"title": "Lamp", "summary": "Out"}},
		{"POST", base + "/tickets/merge", map[string]any{"sourceTicketId": uuid.NewString(), "targetTicketId": ticketID, "title": "Lamp", "summary": "Out"}},
		{"POST", ticketPath + "/split", map[string]any{"reportIds": []string{reportID}, "primaryLocationReportId": reportID, "title": "Lamp", "summary": "Out"}},
		{"POST", ticketPath + "/reevaluations/" + uuid.NewString() + "/apply", map[string]any{"action": "apply"}},
	} {
		if route.fields["action"] == nil {
			route.fields["categoryId"] = categoryID
		}
		if route.method == "POST" {
			route.fields["departmentIds"] = []string{departmentID}
		}
		for _, variant := range []struct {
			name    string
			factors any
		}{
			{"missing", nil},
			{"null", nil},
			{"partial", map[string]int{"safetyRisk": 0}},
			{"out-of-range", map[string]int{"safetyRisk": 4, "operationalImpact": 0, "affectedScope": 0, "urgency": 0}},
		} {
			if variant.name == "missing" {
				if route.fields["action"] != nil {
					continue
				}
				delete(route.fields, "severityFactors")
			} else {
				route.fields["severityFactors"] = variant.factors
			}
			body, err := json.Marshal(route.fields)
			if err != nil {
				t.Fatal(err)
			}
			t.Run(route.path+"/"+variant.name, func(t *testing.T) {
				send(t, server, route.method, route.path, string(body), reviewer).want(t, 422, "VALIDATION_ERROR")
			})
		}
	}
}
