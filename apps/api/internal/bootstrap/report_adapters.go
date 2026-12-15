package bootstrap

import (
	"context"
	"errors"

	master "github.com/thg1rb/ku-spot/apps/api/internal/modules/masterdata/application"
	media "github.com/thg1rb/ku-spot/apps/api/internal/modules/media/application"
	mediaDomain "github.com/thg1rb/ku-spot/apps/api/internal/modules/media/domain"
	reports "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/application"
	reportDomain "github.com/thg1rb/ku-spot/apps/api/internal/modules/reports/domain"
)

type reportMasterData struct {
	*master.Service
}

func (m reportMasterData) ActiveLocations(ctx context.Context) ([]reportDomain.CampusPoint, error) {
	rows, err := m.Service.ActiveLocations(ctx)
	if err != nil {
		return nil, err
	}
	points := make([]reportDomain.CampusPoint, 0, len(rows))
	for _, row := range rows {
		points = append(points, reportDomain.CampusPoint{ID: row.ID, CampusID: row.CampusID, Name: row.Name, Lat: row.Lat, Lng: row.Lng})
	}
	return points, nil
}

func (m reportMasterData) ActiveCategories(ctx context.Context) ([]reports.TaxonomyCategory, error) {
	rows, err := m.Service.ActiveCategories(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]reports.TaxonomyCategory, 0, len(rows))
	for _, row := range rows {
		out = append(out, reports.TaxonomyCategory{ID: row.ID, Name: row.Name, Description: row.Description})
	}
	return out, nil
}

func (m reportMasterData) ActiveDepartments(ctx context.Context) ([]reports.TaxonomyDepartment, error) {
	rows, err := m.Service.ActiveDepartments(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]reports.TaxonomyDepartment, 0, len(rows))
	for _, row := range rows {
		out = append(out, reports.TaxonomyDepartment{ID: row.ID, CampusID: row.CampusID, Name: row.Name, ResponsibilityScope: row.ResponsibilityScope})
	}
	return out, nil
}

type reportVisibility struct {
	reports interface {
		Find(context.Context, string, bool) (reportDomain.Report, error)
	}
}

func (r reportVisibility) ResolveReportVisibility(ctx context.Context, id string) (mediaDomain.Visibility, error) {
	report, err := r.reports.Find(ctx, id, false)
	if errors.Is(err, reportDomain.ErrNotFound) {
		return mediaDomain.Visibility{}, mediaDomain.ErrNotFound
	}
	return mediaDomain.Visibility{OwnerID: report.ReporterID, CampusID: report.CampusID, Status: mediaDomain.ReportStatus(report.Status)}, err
}

type reportMedia struct{ *media.Service }

func (m reportMedia) ListByReportIDs(ctx context.Context, ids []string) (map[string][]reportDomain.AttachedImage, error) {
	rows, err := m.Service.ListByReportIDs(ctx, ids)
	if err != nil {
		return nil, err
	}
	items := make(map[string][]reportDomain.AttachedImage, len(ids))
	for _, row := range rows {
		items[row.ReportID] = append(items[row.ReportID], reportDomain.AttachedImage{
			ID: row.ID, FileName: row.FileName, MIMEType: row.MIMEType, SizeBytes: row.SizeBytes,
			SortOrder: row.SortOrder, PreviewURL: row.PreviewURL,
		})
	}
	return items, nil
}

func (m reportMedia) ReadByReportID(ctx context.Context, reportID string, maxTotalBytes int) ([]reports.RawReportImage, error) {
	rows, err := m.Service.ReadByReportID(ctx, reportID, maxTotalBytes)
	if err != nil {
		return nil, err
	}
	out := make([]reports.RawReportImage, 0, len(rows))
	for _, row := range rows {
		out = append(out, reports.RawReportImage{MIMEType: row.MIMEType, Data: row.Data})
	}
	return out, nil
}

type activityEvidenceReader struct{ *media.ActivityService }

func (r activityEvidenceReader) ReadBoundActivityImage(ctx context.Context, id string) ([]byte, string, error) {
	content, err := r.ActivityService.ReadBoundActivityImage(ctx, id)
	return content.Data, content.MIMEType, err
}
