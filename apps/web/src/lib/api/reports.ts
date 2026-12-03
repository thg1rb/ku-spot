import type {
  AIAnalysisStatus,
  AIMatchDecision,
  Report,
  ReportStatus,
  Severity,
} from "@/types/domain";
import { apiFetch, queryString, type PageQuery, type PageResult } from "./client";

export type AIAnalysisRunDetail = {
  id: string;
  reportId: string;
  reportVersion: number;
  status: AIAnalysisStatus;
  isOutdated: boolean;
  suggestedCategoryId: string | null;
  categoryConfidence: number | null;
  categoryReason: string | null;
  alternativeCategoryId: string | null;
  suggestedSeverity: Severity | null;
  severityRationale: string | null;
  severityDetails: {
    riskScore: number;
    factors: {
      safetyRisk: number;
      operationalImpact: number;
      affectedScope: number;
      urgency: number;
    };
    safetyOverrideTriggered: boolean;
    confidence: number;
  } | null;
  recommendedDepartmentIds: string[];
  recommendedDepartments: {
    departmentId: string;
    confidence: number;
    reason: string;
  }[];
  keywords: string[];
  matchDecision: AIMatchDecision | null;
  candidateTicketId: string | null;
  candidateSimilarity: number | null;
  similarCandidates: { ticketId: string; similarity: number }[];
  modelVersion: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ReportImageAttachment = {
  id: string;
  fileName: string;
  mimeType: "image/png" | "image/jpeg";
  sizeBytes: number;
  sortOrder: number;
  previewUrl: string;
};

export type ReportDetail = Omit<Report, "images" | "location"> & {
  images: ReportImageAttachment[];
  location: {
    locationId: string | null;
    locationName: string | null;
    detailNote: string | null;
    lat: number | null;
    lng: number | null;
  } | null;
  latestAiRun: AIAnalysisRunDetail | null;
  ticketNumber: string | null;
};

export type ReportCounts = {
  total: number;
  draft: number;
  pendingReview: number;
  confirmed: number;
  rejected: number;
  cancelled: number;
};

export type MyReportsFilters = PageQuery & {
  status?: ReportStatus;
  q?: string;
  reportNumber?: string;
};
export type PaginatedMyReports = PageResult<ReportDetail> & { counts: ReportCounts };

export type SaveDraftRequest = {
  title?: string;
  description?: string;
  locationId?: string | null;
  locationName?: string | null;
  locationDetailNote?: string | null;
  lat?: number | null;
  lng?: number | null;
  imageIds?: string[];
};

export type EditPendingReportRequest = SaveDraftRequest & {
  title: string;
  description: string;
  locationName: string;
  lat: number;
  lng: number;
};

export type SubmitDraftRequest = SaveDraftRequest & { requestedTargetTicketId?: string | null };
export type SubmitReportRequest = EditPendingReportRequest & {
  imageIds: string[];
  requestedTargetTicketId?: string | null;
};

export type RephraseReportRequest = {
  title: string;
  description: string;
  locationName?: string | null;
  locationDetailNote?: string | null;
  lat?: number | null;
  lng?: number | null;
};

export type RephraseReportResponse = {
  title: string;
  description: string;
};

const reportPath = (id: string) => "/reports/" + encodeURIComponent(id);

export function listMyReports(filters: MyReportsFilters, signal?: AbortSignal) {
  return apiFetch<PaginatedMyReports>("/my-reports" + queryString(filters), { signal });
}

export function getReport(id: string, signal?: AbortSignal) {
  return apiFetch<ReportDetail>(reportPath(id), { signal });
}

function write(path: string, method: "POST" | "PATCH", input: SaveDraftRequest) {
  return apiFetch<ReportDetail>(path, { method, body: JSON.stringify(input) });
}

export function createDraftReport(input: SaveDraftRequest) {
  return write("/reports/drafts", "POST", input);
}

export function updateDraftReport(id: string, input: SaveDraftRequest) {
  return write(reportPath(id) + "/draft", "PATCH", input);
}

export function createAndSubmitReport(input: SubmitReportRequest) {
  return write("/reports", "POST", input);
}

export function submitDraftReport(id: string, input: SubmitDraftRequest = {}) {
  return write(reportPath(id) + "/submit", "POST", input);
}

export function editPendingReport(id: string, input: EditPendingReportRequest) {
  return write(reportPath(id), "PATCH", input);
}

export function cancelPendingReport(id: string) {
  return write(reportPath(id) + "/cancel", "POST", {});
}

export function duplicateReportToDraft(reportId: string) {
  return write(reportPath(reportId) + "/duplicate-draft", "POST", {});
}

export function rephraseReportText(input: RephraseReportRequest, signal?: AbortSignal) {
  return apiFetch<RephraseReportResponse>("/reports/rephrase", {
    method: "POST",
    body: JSON.stringify(input),
    signal,
  });
}
