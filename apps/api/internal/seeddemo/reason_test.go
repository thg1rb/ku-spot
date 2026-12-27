package seeddemo

import (
	"database/sql"
	"encoding/json"
	"os"
	"strings"
	"testing"

	report "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
)

func TestDemoText(t *testing.T) {
	d, err := Load("../../../../seeds/demo/dataset.json", "../../../../seeds/demo/images")
	if err != nil {
		t.Fatal(err)
	}
	r := d.Reports[0]
	r.Title = strings.Repeat("ก", 200)
	d.Reports = []Report{r}
	validate := func() error {
		return d.validateReports(func(string) bool { return true }, map[string]bool{}, map[string]bool{r.TicketID: true}, map[string]string{r.Reporter: "REPORTER"})
	}
	if err := validate(); err != nil {
		t.Fatal(err)
	}
	d.Reports[0].Title += "ก"
	if validate() == nil {
		t.Fatal("accepted long title")
	}
	d.Reports[0].Title = ""
	if validate() == nil {
		t.Fatal("accepted empty title")
	}
	d.Reports[0].Status = "DRAFT"
	d.Reports[0].TicketID = ""
	if err := validate(); err != nil {
		t.Fatal(err)
	}
	d.Reports[0].Runs[0].CategoryReason = " "
	if validate() == nil {
		t.Fatal("accepted blank reason")
	}
}

func TestLiveDemoMatch(t *testing.T) {
	url := os.Getenv("KU_DEMO_MATCH_URL")
	if url == "" {
		t.Skip("requires seeded stack")
	}
	db, err := sql.Open("pgx", url)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	rows, err := db.QueryContext(t.Context(), `SELECT r.id,r.location_id,r.lat,r.lng,to_json(a.keywords),a.embedding_model,a.embedding_dimensions,a.embedding_text_version,to_json(a.embedding_values) FROM reports r JOIN ai_analysis_runs a ON r.id=a.report_id WHERE right(r.id::text,4)='0223' AND NOT a.is_outdated
 UNION ALL SELECT t.id,t.location_id,t.lat,t.lng,to_json(e.keywords),e.embedding_model,e.embedding_dimensions,e.embedding_text_version,to_json(e.embedding_values) FROM tickets t JOIN ticket_embeddings e ON t.id=e.ticket_id WHERE t.status!='RESOLVED'`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var source report.ActiveTicketCandidate
	var candidates []report.ActiveTicketCandidate
	for rows.Next() {
		var c report.ActiveTicketCandidate
		var e report.Embedding
		var keywords, values []byte
		if err := rows.Scan(&c.ID, &c.LocationID, &c.Lat, &c.Lng, &keywords, &e.Model, &e.Dimensions, &e.TextVersion, &values); err != nil {
			t.Fatal(err)
		}
		if err := json.Unmarshal(values, &e.Values); err != nil {
			t.Fatal(err)
		}
		if err := json.Unmarshal(keywords, &c.Keywords); err != nil {
			t.Fatal(err)
		}
		c.Embedding = &e
		if strings.HasSuffix(c.ID, "0223") {
			source = c
		} else {
			candidates = append(candidates, c)
		}
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	if source.Embedding == nil || len(candidates) != 12 {
		t.Fatal("incomplete embeddings")
	}
	result := report.MatchActiveTickets(report.Report{Location: report.Location{ID: source.LocationID, Lat: source.Lat, Lng: source.Lng}}, source.Keywords, source.Embedding, candidates)
	t.Logf("%s %+v", result.Decision, result.SimilarCandidates)
	if result.Decision != report.AIMatched || !strings.HasSuffix(*result.CandidateTicketID, "0108") || result.SimilarCandidates[0].Similarity < 65 {
		t.Fail()
	}
}
