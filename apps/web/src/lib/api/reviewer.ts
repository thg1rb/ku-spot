import {
  type SeverityAssessment,
  type SeverityDetails,
  type SeverityFactors,
  type SeverityPolicy,
} from "@/lib/domain/severity";
import type { PublicActivity } from "./publicTickets";
import type {
  AIAnalysisStatus,
  ReportStatus,
  Severity,
  TicketAIReevaluation,
  TicketDepartmentAssignment,
  TicketStatus,
} from "@/types/domain";
import { apiFetch, queryString, type PageQuery, type PageResult } from "./client";
import type { AIAnalysisRunDetail, ReportImageAttachment } from "./reports";

export type ReviewerLocation = {
  locationId: string | null;
  locationName: string;
  detailNote: string | null;
  lat: number;
  lng: number;
};

export type ReviewerConfirmedReport = {
  campusId?: string;
  id: string;
  reportNumber: string;
  version: number;
  title: string;
  aiGeneratedTitle: string | null;
  description: string;
  location: ReviewerLocation;
  images: ReportImageAttachment[];
  reporterUsername: string;
  submittedAt: string;
};

export type ReviewerQueueItem = ReviewerConfirmedReport & {
  updatedAt: string;
  isSelfReported: boolean;
  requestedTargetTicketId: string | null;
  requestedTargetTicketNumber: string | null;
  latestAiRun: AIAnalysisRunDetail | null;
};

export type ReviewerQueueCounts = {
  pendingCount: number;
  reviewableCount: number;
  activeTicketCount: number;
};

type ReviewerDepartment = TicketDepartmentAssignment & { name: string };
export type ReviewerTicketSummary = {
  campusId?: string;
  severityAssessment: SeverityAssessment;
  id: string;
  ticketNumber: string;
  title: string;
  summary: string;
  status: TicketStatus;
  severity: Severity;
  categoryId: string;
  categoryName: string;
  location: ReviewerLocation;
  departments: ReviewerDepartment[];
  confirmedReportCount: number;
  isSelfReported: boolean;
  thumbnailUrl: string | null;
  confirmedAt: string;
  pendingReevaluation: TicketAIReevaluation | null;
};

export type ReviewerTicketDetail = ReviewerTicketSummary & {
  reports: ReviewerConfirmedReport[];
  publicActivities: PublicActivity[];
  reevaluationRevision: number;
  resolvedAt: string | null;
  resolutionSummary: string | null;
};

type QueueFilters = PageQuery & {
  campusId?: string;
  q?: string;
  reportNumber?: string;
  aiStatus?: AIAnalysisStatus | "NOT_RUN";
};

type TicketFilters = PageQuery & {
  campusId?: string;
  ids?: string;
  q?: string;
  status?: TicketStatus;
  severity?: Severity;
};

type Confirmation = {
  expectedVersion: number;
  reportTitle?: string;
  categoryId: string;
  severityFactors: SeverityFactors;
  departmentIds: string[];
};

type ConfirmResult = { reportId: string; ticketId: string; ticketNumber: string };
type ReportResult = { reportId: string; status: ReportStatus; version: number };
type DepartmentResult = { ticketId: string; status: TicketStatus; resolvedAt: string | null };

export function listReviewerQueue(filters: QueueFilters, signal?: AbortSignal) {
  return apiFetch<PageResult<ReviewerQueueItem> & { counts: ReviewerQueueCounts }>(
    "/reviewer/queue" + queryString(filters),
    { signal },
  );
}

export function listReviewerTickets(filters: TicketFilters, signal?: AbortSignal) {
  return apiFetch<PageResult<ReviewerTicketSummary>>("/reviewer/tickets" + queryString(filters), {
    signal,
  });
}

export function getReviewerTicket(ticketNumber: string, signal?: AbortSignal) {
  return apiFetch<ReviewerTicketDetail>("/reviewer/tickets/" + encodeURIComponent(ticketNumber), {
    signal,
  });
}

function mutate<T>(path: string, method: "PATCH" | "POST" | "PUT", input: object) {
  return apiFetch<T>("/reviewer/" + path, { method, body: JSON.stringify(input) });
}

function reportPath(id: string, action: string) {
  return "reports/" + encodeURIComponent(id) + "/" + action;
}

export function confirmNewTicket(
  id: string,
  input: Confirmation & { title: string; summary: string },
) {
  return mutate<ConfirmResult>(reportPath(id, "confirm-new"), "POST", input);
}

export function confirmExistingTicket(
  id: string,
  input: Confirmation & { targetTicketId: string },
) {
  return mutate<ConfirmResult>(reportPath(id, "confirm-existing"), "POST", input);
}

export function rejectReport(id: string, input: { expectedVersion: number; reason: string }) {
  return mutate<ReportResult>(reportPath(id, "reject"), "POST", input);
}

export function updateTicketDepartments(id: string, departmentIds: string[]) {
  return mutate<DepartmentResult>("tickets/" + encodeURIComponent(id) + "/departments", "PUT", {
    departmentIds,
  });
}

export type UpdateReviewerTicketMetadataInput = Pick<
  ReviewerTicketDetail,
  "title" | "summary" | "categoryId"
> & { severityFactors: SeverityFactors };

export type UpdateReviewerTicketMetadataResult = Omit<
  UpdateReviewerTicketMetadataInput,
  "severityFactors"
> &
  Pick<
    ReviewerTicketDetail,
    "ticketNumber" | "categoryName" | "reevaluationRevision" | "severity" | "severityAssessment"
  > & {
    ticketId: string;
    updatedAt: string;
  };

export function updateReviewerTicketMetadata(
  ticketId: string,
  payload: UpdateReviewerTicketMetadataInput,
) {
  return mutate<UpdateReviewerTicketMetadataResult>(
    "tickets/" + encodeURIComponent(ticketId),
    "PATCH",
    payload,
  );
}

export type ApplyTicketReevaluationInput = {
  action: "apply" | "dismiss";
  title?: string;
  summary?: string;
  severityFactors?: SeverityFactors;
  departmentIds?: string[];
};

export type MergeTicketsPreview = {
  severityDetails: SeverityDetails;
  suggestedTitle: string;
  suggestedSummary: string;
  suggestedCategoryId: string | null;
  suggestedSeverity: Severity;
  recommendedDepartmentIds: string[];
  keywords: string[];
  rationale: string | null;
  modelVersion: string | null;
};

export type MergeTicketsInput = {
  sourceTicketId: string;
  targetTicketId: string;
  title: string;
  summary: string;
  categoryId: string;
  severityFactors: SeverityFactors;
  departmentIds: string[];
};

export type MergeTicketsResult = {
  sourceTicketId: string;
  sourceTicketNumber: string;
  targetTicketId: string;
  targetTicketNumber: string;
  targetStatus: TicketStatus;
  movedReportCount: number;
  movedAffectedCount: number;
};

export function triggerTicketReevaluation(ticketId: string) {
  return apiFetch<TicketAIReevaluation>(
    "/reviewer/tickets/" + encodeURIComponent(ticketId) + "/reevaluate",
    { method: "POST" },
  );
}

export function applyTicketReevaluation(
  ticketId: string,
  reevalId: string,
  input: ApplyTicketReevaluationInput,
) {
  return mutate<DepartmentResult>(
    "tickets/" +
      encodeURIComponent(ticketId) +
      "/reevaluations/" +
      encodeURIComponent(reevalId) +
      "/apply",
    "POST",
    input,
  );
}

export function previewMergeTickets(
  input: { sourceTicketId: string; targetTicketId: string },
  signal?: AbortSignal,
) {
  return apiFetch<MergeTicketsPreview>("/reviewer/tickets/merge/preview", {
    method: "POST",
    body: JSON.stringify(input),
    signal,
  });
}

export function mergeTickets(input: MergeTicketsInput) {
  return mutate<MergeTicketsResult>("tickets/merge", "POST", input);
}

export type MoveReportResult = {
  reportId: string;
  reportNumber: string;
  sourceTicketId: string;
  sourceTicketNumber: string;
  targetTicketId: string;
  targetTicketNumber: string;
};

export type SplitPreview = MergeTicketsPreview & { severityConfidence: number | null };

export type SplitTicketInput = {
  reportIds: string[];
  primaryLocationReportId: string;
  title: string;
  summary: string;
  categoryId: string;
  severityFactors: SeverityFactors;
  departmentIds: string[];
};

export type SplitTicketResult = {
  sourceTicketId: string;
  sourceTicketNumber: string;
  newTicketId: string;
  newTicketNumber: string;
  movedReportCount: number;
};

type MoveCandidate = { similarity: number; ticket: ReviewerTicketSummary };
type MoveCandidatesResult = {
  aiStatus: "COMPLETED" | "UNAVAILABLE";
  candidates: MoveCandidate[];
};

export function getMoveReportCandidates(ticketId: string, reportId: string, signal?: AbortSignal) {
  return apiFetch<MoveCandidatesResult>(
    `/reviewer/tickets/${encodeURIComponent(ticketId)}/reports/${encodeURIComponent(reportId)}/move-candidates`,
    { signal },
  );
}

export function moveReviewerReport(ticketId: string, reportId: string, targetTicketId: string) {
  return mutate<MoveReportResult>(
    `tickets/${encodeURIComponent(ticketId)}/reports/${encodeURIComponent(reportId)}/move`,
    "POST",
    { targetTicketId },
  );
}

export function previewSplitReviewerTicket(
  ticketId: string,
  reportIds: string[],
  signal?: AbortSignal,
) {
  return apiFetch<SplitPreview>(`/reviewer/tickets/${encodeURIComponent(ticketId)}/split/preview`, {
    method: "POST",
    body: JSON.stringify({ reportIds }),
    signal,
  });
}

export function splitReviewerTicket(ticketId: string, input: SplitTicketInput) {
  return mutate<SplitTicketResult>(`tickets/${encodeURIComponent(ticketId)}/split`, "POST", input);
}

export interface DetachRejectReportResult {
  ticketId: string;
  ticketNumber: string;
  reportId: string;
  reportNumber: string;
  reportStatus: "REJECTED";
  ticketVoided: boolean;
}

export function detachAndRejectReviewerReport(
  ticketId: string,
  reportId: string,
  input: { reason: string; confirmVoidTicket: boolean },
) {
  return mutate<DetachRejectReportResult>(
    `tickets/${encodeURIComponent(ticketId)}/reports/${encodeURIComponent(reportId)}/detach-reject`,
    "POST",
    input,
  );
}

export function getReviewerSeverityPolicy(signal?: AbortSignal) {
  return apiFetch<SeverityPolicy>("/reviewer/severity-policy", { signal });
}
