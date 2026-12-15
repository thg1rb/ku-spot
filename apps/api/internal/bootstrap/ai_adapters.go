package bootstrap

import (
	"context"
	"errors"
	"strings"
	"unicode/utf8"

	"github.com/thg1rb/ku-spot/apps/api/internal/adapters/ai"
	reports "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/application"
	reportDomain "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
	review "github.com/thg1rb/ku-spot/apps/api/internal/modules/review/application"
	tickets "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/application"
	ticketDomain "github.com/thg1rb/ku-spot/apps/api/internal/modules/tickets/domain"
)

type reportAI struct {
	taxonomy     reports.TaxonomyLookup
	client       *ai.Client
	activePolicy func(context.Context) ticketDomain.SeverityPolicy
	activeModel  func(context.Context) string
}

func (a reportAI) triageModel(ctx context.Context) string {
	if a.activeModel == nil {
		return ""
	}
	return strings.TrimSpace(a.activeModel(ctx))
}

type aiPolicyParams struct {
	weights                   *ai.SeverityWeightsInput
	thresholds                *ai.SeverityThresholdsInput
	safetyOverride            *bool
	factorGuide               *ai.SeverityFactorGuideInput
	departmentMinConfidence   *float64
	maxRecommendedDepartments *int
}

func toAIFactorScoreGuide(src *ticketDomain.FactorScoreGuide) *ai.FactorScoreGuideInput {
	if src == nil || (src.Score0 == "" && src.Score1 == "" && src.Score2 == "" && src.Score3 == "") {
		return nil
	}
	return &ai.FactorScoreGuideInput{
		Score0: src.Score0,
		Score1: src.Score1,
		Score2: src.Score2,
		Score3: src.Score3,
	}
}

func toAISeverityFactorGuide(src *ticketDomain.SeverityFactorGuide) *ai.SeverityFactorGuideInput {
	if src == nil {
		return nil
	}
	out := &ai.SeverityFactorGuideInput{
		SafetyRisk:        toAIFactorScoreGuide(src.SafetyRisk),
		OperationalImpact: toAIFactorScoreGuide(src.OperationalImpact),
		AffectedScope:     toAIFactorScoreGuide(src.AffectedScope),
		Urgency:           toAIFactorScoreGuide(src.Urgency),
	}
	if out.SafetyRisk == nil && out.OperationalImpact == nil && out.AffectedScope == nil && out.Urgency == nil {
		return nil
	}
	return out
}

func (a reportAI) severityPolicy(ctx context.Context) aiPolicyParams {
	if a.activePolicy == nil {
		return aiPolicyParams{}
	}
	p := a.activePolicy(ctx)
	w := &ai.SeverityWeightsInput{
		SafetyRisk:        p.Weights.SafetyRisk,
		OperationalImpact: p.Weights.OperationalImpact,
		AffectedScope:     p.Weights.AffectedScope,
		Urgency:           p.Weights.Urgency,
	}
	t := &ai.SeverityThresholdsInput{
		Medium:   p.Thresholds.Medium,
		High:     p.Thresholds.High,
		Critical: p.Thresholds.Critical,
	}
	ov := p.SafetyOverride
	fg := toAISeverityFactorGuide(p.FactorGuide)
	var deptMinConf *float64
	if p.DepartmentMinConfidence >= 0 {
		v := p.DepartmentMinConfidence
		deptMinConf = &v
	}
	var maxRecDepts *int
	if p.MaxRecommendedDepartments >= 1 {
		v := p.MaxRecommendedDepartments
		maxRecDepts = &v
	}
	return aiPolicyParams{
		weights:                   w,
		thresholds:                t,
		safetyOverride:            &ov,
		factorGuide:               fg,
		departmentMinConfidence:   deptMinConf,
		maxRecommendedDepartments: maxRecDepts,
	}
}

func (a reportAI) Rephrase(ctx context.Context, input reportDomain.RephraseInput) (reportDomain.RephraseResult, error) {
	var loc *ai.RephraseLocation
	if input.LocationName != nil || input.LocationDetailNote != nil || input.Lat != nil {
		var parts []string
		if input.LocationName != nil && *input.LocationName != "" {
			parts = append(parts, *input.LocationName)
		}
		if input.LocationDetailNote != nil && *input.LocationDetailNote != "" {
			parts = append(parts, *input.LocationDetailNote)
		}
		name := strings.Join(parts, " - ")
		if utf8.RuneCountInString(name) > 200 {
			name = string([]rune(name)[:200])
		}
		if name != "" || input.Lat != nil {
			loc = &ai.RephraseLocation{Name: name, Latitude: input.Lat, Longitude: input.Lng}
		}
	}
	departments, err := a.rephraseDepartments(ctx, input.CampusID)
	if err != nil {
		return reportDomain.RephraseResult{}, err
	}
	res, err := a.client.Rephrase(ctx, ai.RephraseRequest{
		CampusName: input.CampusName, Departments: departments,
		Domain:      "campus_facilities",
		Language:    "th",
		Model:       a.triageModel(ctx),
		Title:       input.Title,
		Description: input.Description,
		Location:    loc,
	})
	if err != nil {
		return reportDomain.RephraseResult{}, err
	}
	return reportDomain.RephraseResult{Title: res.RephrasedTitle, Description: res.RephrasedDescription}, nil
}

func (a reportAI) rephraseDepartments(ctx context.Context, campusID string) ([]ai.DepartmentOption, error) {
	var departments []ai.DepartmentOption
	if a.taxonomy != nil && campusID != "" {
		candidates, err := a.taxonomy.ActiveDepartments(ctx)
		if err != nil {
			return nil, err
		}
		for _, dept := range candidates {
			if dept.CampusID == campusID && len(departments) < 50 && dept.ResponsibilityScope != "" {
				departments = append(departments, ai.DepartmentOption{Code: dept.ID, Name: dept.Name, ResponsibilityScope: dept.ResponsibilityScope})
			}
		}
	}
	return departments, nil
}

func (a reportAI) Analyze(ctx context.Context, input reports.AnalyzeInput) (reports.AnalyzeOutput, error) {
	req := analyzeRequest(input)
	req.Model = a.triageModel(ctx)
	pol := a.severityPolicy(ctx)
	req.Taxonomy.SeverityWeights = pol.weights
	req.Taxonomy.SeverityThresholds = pol.thresholds
	req.Taxonomy.SafetyOverride = pol.safetyOverride
	req.Taxonomy.SeverityFactorGuide = pol.factorGuide
	req.Taxonomy.DepartmentMinConfidence = pol.departmentMinConfidence
	req.Taxonomy.MaxRecommendedDepartments = pol.maxRecommendedDepartments
	res, err := a.client.Analyze(ctx, req)
	if err != nil {
		return reports.AnalyzeOutput{}, err
	}
	return analyzeOutput(res), nil
}

func analyzeRequest(input reports.AnalyzeInput) ai.AnalyzeRequest {
	var loc *ai.RephraseLocation
	if input.LocationName != nil || input.Lat != nil {
		var name string
		if input.LocationName != nil {
			name = *input.LocationName
		}
		if name != "" || input.Lat != nil {
			loc = &ai.RephraseLocation{Name: name, Latitude: input.Lat, Longitude: input.Lng}
		}
	}
	imgs := make([]ai.AnalyzeImageInput, 0, len(input.Images))
	for _, img := range input.Images {
		imgs = append(imgs, ai.AnalyzeImageInput{MIMEType: img.MIMEType, DataBase64: img.DataBase64})
	}
	cats := make([]ai.CategoryOption, 0, len(input.Categories))
	for _, cat := range input.Categories {
		cats = append(cats, ai.CategoryOption{Code: cat.ID, Name: cat.Name, Description: cat.Description})
	}
	depts := make([]ai.DepartmentOption, 0, len(input.Departments))
	for _, dept := range input.Departments {
		depts = append(depts, ai.DepartmentOption{Code: dept.ID, Name: dept.Name, ResponsibilityScope: dept.ResponsibilityScope})
	}
	return ai.AnalyzeRequest{
		CampusName: input.CampusName,
		Domain:     "campus_facilities",
		Language:   "th",
		Tasks:      input.Tasks,
		Item: ai.AnalyzeItemInput{
			Title:       input.Title,
			Description: input.Description,
			Location:    loc,
			Images:      imgs,
		},
		Taxonomy: ai.AnalyzeTaxonomyInput{
			Categories:  cats,
			Departments: depts,
		},
	}
}

func analyzeOutput(res ai.AnalyzeResponse) reports.AnalyzeOutput {
	out := reports.AnalyzeOutput{
		RequestID: res.RequestID,
		Provider:  res.Provider,
		Model:     res.Model,
		LatencyMS: res.LatencyMS,
		Keywords:  res.Keywords,
	}
	if res.Classification != nil {
		alts := make([]string, 0, len(res.Classification.Alternatives))
		for _, alt := range res.Classification.Alternatives {
			alts = append(alts, alt.CategoryCode)
		}
		out.Classification = &reports.AnalyzeClassification{
			CategoryCode:     res.Classification.CategoryCode,
			Confidence:       res.Classification.Confidence,
			AlternativeCodes: alts,
			Reason:           res.Classification.Reason,
		}
	}
	if res.Severity != nil {
		out.Severity = &reports.AnalyzeSeverity{
			Level:                   res.Severity.Level,
			RiskScore:               res.Severity.RiskScore,
			SafetyRisk:              res.Severity.Factors.SafetyRisk,
			OperationalImpact:       res.Severity.Factors.OperationalImpact,
			AffectedScope:           res.Severity.Factors.AffectedScope,
			Urgency:                 res.Severity.Factors.Urgency,
			SafetyOverrideTriggered: res.Severity.SafetyOverrideTriggered,
			Confidence:              res.Severity.Confidence,
			Reason:                  res.Severity.Reason,
		}
	}
	if len(res.RecommendedDepartments) > 0 {
		out.RecommendedDepartments = make([]reports.AnalyzeDepartment, 0, len(res.RecommendedDepartments))
		for _, rec := range res.RecommendedDepartments {
			out.RecommendedDepartments = append(out.RecommendedDepartments, reports.AnalyzeDepartment{
				DepartmentCode: rec.DepartmentCode,
				Confidence:     rec.Confidence,
				Reason:         rec.Reason,
			})
		}
	}
	if res.Embedding != nil {
		out.Embedding = &reportDomain.Embedding{
			Model:       res.Embedding.Model,
			Dimensions:  res.Embedding.Dimensions,
			TextVersion: res.Embedding.TextVersion,
			Values:      res.Embedding.Values,
		}
	}
	return out
}

func (a reportAI) EmbedTicket(ctx context.Context, input tickets.TicketEmbeddingInput, summaryWeight, reportsWeight float64) (reportDomain.Embedding, error) {
	if a.client == nil {
		return reportDomain.Embedding{}, errors.New("AI client is not configured")
	}
	req := ai.EmbedTicketRequest{
		Domain:           "campus_facilities",
		Title:            input.Title,
		Description:      input.Summary,
		ReportEmbeddings: input.ReportEmbeddings,
		SummaryWeight:    summaryWeight,
		ReportsWeight:    reportsWeight,
	}
	if name := strings.TrimSpace(input.LocationName); name != "" {
		req.LocationName = &name
	}
	if cat := strings.TrimSpace(input.CategoryName); cat != "" {
		req.CategoryName = &cat
	}
	if input.ReportEmbeddingMeta != nil && len(input.ReportEmbeddings) > 0 {
		req.ReportEmbeddingMeta = &ai.EmbeddingIdentity{
			Model:       input.ReportEmbeddingMeta.Model,
			Dimensions:  input.ReportEmbeddingMeta.Dimensions,
			TextVersion: input.ReportEmbeddingMeta.TextVersion,
		}
	}
	res, err := a.client.EmbedTicket(ctx, req)
	if err != nil {
		return reportDomain.Embedding{}, err
	}
	return reportDomain.Embedding{
		Model:       res.BlendedEmbedding.Model,
		Dimensions:  res.BlendedEmbedding.Dimensions,
		TextVersion: res.BlendedEmbedding.TextVersion,
		Values:      res.BlendedEmbedding.Values,
	}, nil
}

func toAIDepartmentOptions(depts []review.ReevaluationDepartment) []ai.DepartmentOption {
	out := make([]ai.DepartmentOption, 0, len(depts))
	for _, dept := range depts {
		out = append(out, ai.DepartmentOption{
			Code:                dept.ID,
			Name:                dept.Name,
			ResponsibilityScope: dept.ResponsibilityScope,
		})
	}
	return out
}

func extractSynthesisMeta(res ai.SummarizeTicketResponse) (recDepts []string, rationale, model *string) {
	recDepts = make([]string, 0, len(res.RecommendedDepartments))
	for _, rec := range res.RecommendedDepartments {
		recDepts = append(recDepts, rec.DepartmentCode)
	}
	if r := strings.TrimSpace(res.Severity.Reason); r != "" {
		rationale = &r
	}
	if m := strings.TrimSpace(res.Model); m != "" {
		model = &m
	}
	return recDepts, rationale, model
}

func (a reportAI) SummarizeTicket(ctx context.Context, input review.ReevaluationInput) (review.ReevaluationOutput, error) {
	if a.client == nil {
		return review.ReevaluationOutput{}, errors.New("AI client is not configured")
	}
	sev := string(input.TicketSeverity)
	reportsIn := make([]ai.TicketReportSource, 0, len(input.Reports))
	for _, rep := range input.Reports {
		id := rep.ReportID
		reportsIn = append(reportsIn, ai.TicketReportSource{
			ReportID:     &id,
			Title:        rep.Title,
			Description:  rep.Description,
			LocationName: rep.LocationName,
		})
	}
	var currentTicket *ai.CurrentTicketInput
	if input.TicketTitle != "" && input.TicketSummary != "" {
		currentTicket = &ai.CurrentTicketInput{
			Title:           input.TicketTitle,
			Description:     input.TicketSummary,
			Severity:        &sev,
			DepartmentCodes: input.AssignedDepartmentIDs,
		}
	}
	pol := a.severityPolicy(ctx)
	res, err := a.client.SummarizeTicket(ctx, ai.SummarizeTicketRequest{
		CampusName:                input.CampusName,
		Domain:                    "campus_facilities",
		Language:                  "th",
		Model:                     a.triageModel(ctx),
		LocationName:              input.LocationName,
		CategoryName:              input.CategoryName,
		CurrentTicket:             currentTicket,
		Reports:                   reportsIn,
		Departments:               toAIDepartmentOptions(input.ActiveDepartments),
		DepartmentMinConfidence:   pol.departmentMinConfidence,
		MaxRecommendedDepartments: pol.maxRecommendedDepartments,
		SeverityWeights:           pol.weights,
		SeverityThresholds:        pol.thresholds,
		SafetyOverride:            pol.safetyOverride,
		SeverityFactorGuide:       pol.factorGuide,
		IncludeEmbedding:          false,
	})
	if err != nil {
		return review.ReevaluationOutput{}, err
	}
	recDepts, rationale, model := extractSynthesisMeta(res)
	return review.ReevaluationOutput{
		SuggestedTitle:    res.TicketTitle,
		SuggestedSummary:  res.TicketDescription,
		SuggestedSeverity: ticketDomain.Severity(res.Severity.Level), SeverityDetails: synthesisSeverityDetails(res.Severity),
		RecommendedDepartmentIDs: recDepts,
		Rationale:                rationale,
		ModelVersion:             model,
	}, nil
}

func (a reportAI) MergeTickets(ctx context.Context, input review.MergePreviewInput) (review.MergeTicketsPreview, error) {
	if a.client == nil {
		return review.MergeTicketsPreview{}, errors.New("AI client is not configured")
	}
	toSource := func(src review.MergeTicketContext) ai.MergeTicketSource {
		id := src.ID
		sev := string(src.Severity)
		var cat *string
		if src.CategoryName != "" {
			c := src.CategoryName
			cat = &c
		}
		return ai.MergeTicketSource{
			TicketID:        &id,
			Title:           src.Title,
			Description:     src.Summary,
			LocationName:    src.LocationName,
			CategoryName:    cat,
			Severity:        &sev,
			DepartmentCodes: src.DepartmentIDs,
		}
	}
	cats := make([]ai.CategoryOption, 0, len(input.ActiveCategories))
	for _, cat := range input.ActiveCategories {
		cats = append(cats, ai.CategoryOption{Code: cat.ID, Name: cat.Name, Description: cat.Description})
	}
	pol := a.severityPolicy(ctx)
	res, err := a.client.MergeTickets(ctx, ai.MergeTicketsRequest{
		CampusName:                input.Target.CampusName,
		Domain:                    "campus_facilities",
		Language:                  "th",
		Model:                     a.triageModel(ctx),
		TargetTicket:              toSource(input.Target),
		SourceTicket:              toSource(input.Source),
		Categories:                cats,
		Departments:               toAIDepartmentOptions(input.ActiveDepts),
		DepartmentMinConfidence:   pol.departmentMinConfidence,
		MaxRecommendedDepartments: pol.maxRecommendedDepartments,
		SeverityWeights:           pol.weights,
		SeverityThresholds:        pol.thresholds,
		SafetyOverride:            pol.safetyOverride,
		SeverityFactorGuide:       pol.factorGuide,
	})
	if err != nil {
		return review.MergeTicketsPreview{}, err
	}
	var suggestedCat *string
	if res.Classification != nil && strings.TrimSpace(res.Classification.CategoryCode) != "" {
		c := strings.TrimSpace(res.Classification.CategoryCode)
		suggestedCat = &c
	}
	recDepts, rationale, model := extractSynthesisMeta(res)
	keywords := make([]string, 0, len(res.Keywords))
	for _, kw := range res.Keywords {
		if trimmed := strings.TrimSpace(kw); trimmed != "" {
			keywords = append(keywords, trimmed)
		}
	}
	return review.MergeTicketsPreview{
		SuggestedTitle:      res.TicketTitle,
		SuggestedSummary:    res.TicketDescription,
		SuggestedCategoryID: suggestedCat,
		SuggestedSeverity:   ticketDomain.Severity(res.Severity.Level), SeverityDetails: synthesisSeverityDetails(res.Severity),
		RecommendedDepartmentIDs: recDepts,
		Keywords:                 keywords,
		Rationale:                rationale,
		ModelVersion:             model,
	}, nil
}

func (a reportAI) PreviewSplitTickets(ctx context.Context, input review.SplitPreviewInput) (review.SplitPreview, error) {
	if a.client == nil {
		return review.SplitPreview{}, errors.New("AI client is not configured")
	}
	reports := make([]ai.TicketReportSource, 0, len(input.Reports))
	for _, item := range input.Reports {
		reports = append(reports, ai.TicketReportSource{
			ReportID: &item.ReportID, Title: item.Title, Description: item.Description, LocationName: item.LocationName,
		})
	}
	categories := make([]ai.CategoryOption, 0, len(input.ActiveCategories))
	for _, category := range input.ActiveCategories {
		categories = append(categories, ai.CategoryOption{Code: category.ID, Name: category.Name, Description: category.Description})
	}
	pol := a.severityPolicy(ctx)
	res, confidence, err := a.client.PreviewSplitTickets(ctx, ai.SummarizeTicketRequest{
		Model:   a.triageModel(ctx),
		Reports: reports, Categories: categories, Departments: toAIDepartmentOptions(input.ActiveDepts),
		DepartmentMinConfidence: pol.departmentMinConfidence, MaxRecommendedDepartments: pol.maxRecommendedDepartments,
		SeverityWeights: pol.weights, SeverityThresholds: pol.thresholds, SafetyOverride: pol.safetyOverride, SeverityFactorGuide: pol.factorGuide,
	})
	if err != nil {
		return review.SplitPreview{}, err
	}
	var categoryID *string
	if res.Classification != nil {
		id := strings.TrimSpace(res.Classification.CategoryCode)
		if id != "" {
			categoryID = &id
		}
	}
	depts, rationale, model := extractSynthesisMeta(res)
	keywords := make([]string, 0, len(res.Keywords))
	for _, word := range res.Keywords {
		if word = strings.TrimSpace(word); word != "" {
			keywords = append(keywords, word)
		}
	}
	return review.SplitPreview{
		MergeTicketsPreview: review.MergeTicketsPreview{
			SuggestedTitle: res.TicketTitle, SuggestedSummary: res.TicketDescription, SuggestedCategoryID: categoryID,
			SuggestedSeverity: ticketDomain.Severity(res.Severity.Level), SeverityDetails: synthesisSeverityDetails(res.Severity), RecommendedDepartmentIDs: depts,
			Keywords: keywords, Rationale: rationale, ModelVersion: model,
		},
		SeverityConfidence: confidence,
	}, nil
}

func synthesisSeverityDetails(severity ai.SeverityResult) ticketDomain.SeverityDetails {
	return ticketDomain.SeverityDetails{
		RiskScore:               severity.RiskScore,
		Factors:                 ticketDomain.SeverityFactors(severity.Factors),
		SafetyOverrideTriggered: severity.SafetyOverrideTriggered,
	}
}
