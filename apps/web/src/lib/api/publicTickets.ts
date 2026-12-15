import type { FeedbackAggregate, TicketFeedback } from "./feedback";
import type {
  PublicActivityEvent,
  ReportImage,
  ReportLocation,
  Severity,
  TicketStatus,
} from "@/types/domain";
import { apiFetch, queryString, type PageQuery, type PageResult } from "./client";

export type PublicFilters = PageQuery & {
  campusId?: string;
  q?: string;
  status?: string;
  severity?: Severity;
  categoryId?: string;
  departmentId?: string;
  locationId?: string;
  dateFrom?: string;
  dateTo?: string;
};

export type PublicDepartment = {
  departmentId: string;
  departmentName: string;
  isCompleted: boolean;
  completedAt: string | null;
  completionNote: string | null;
};

type PublicLocation = Omit<ReportLocation, "detailNote"> & { detailNote: string | null };
export type PublicImage = Omit<ReportImage, "url" | "alt"> & {
  previewUrl: string;
  sortOrder: number;
};
export type PublicActivity = Omit<
  PublicActivityEvent,
  "ticketId" | "actorId" | "evidenceImages"
> & {
  departmentName: string | null;
  evidenceImages: PublicImage[];
};

type TicketSummary = {
  campusId?: string;
  campusName?: string;
  id: string;
  ticketNumber: string;
  title: string;
  status: TicketStatus;
  severity: Severity;
  categoryId: string;
  categoryName: string;
  reportCount: number;
  affectedCount: number;
  thumbnailUrl: string | null;
  confirmedAt: string;
};

export type PublicTicketCard = TicketSummary & {
  summary: string;
  location: PublicLocation;
  departments: PublicDepartment[];
  resolvedAt: string | null;
};

export type PublicMapMarker = TicketSummary & Pick<PublicLocation, "lat" | "lng" | "locationName">;

export type ReportPreview = {
  campusId?: string;
  campusName?: string;
  id: string;
  reportNumber: string;
  ticketNumber: string;
  title: string;
  aiGeneratedTitle: string | null;
  description: string;
  thumbnailUrl: string | null;
  locationName: string;
  submittedAt: string;
};

export type PublicReport = ReportPreview & {
  reporterUsername: string;
  location: PublicLocation;
  images: PublicImage[];
};

export type TicketDetail = PublicTicketCard & {
  resolutionSummary: string | null;
  publicActivities: PublicActivity[];
};

export type PublicTicket = TicketDetail & {
  category: { id: string; name: string };
  reports: PublicReport[];
  viewerHasMarkedAffected: boolean;
  viewerCanManageAsReviewer: boolean;
  viewerCanOperateAsDepartment: boolean;
  feedbackAggregate: FeedbackAggregate | null;
  viewerCanSubmitFeedback: boolean;
  viewerFeedback: TicketFeedback | null;
};

export type PublicProfile = PageResult<ReportPreview> & {
  username: string;
  confirmedReportCount: number;
};

export type Affected = { ticketId: string; marked: boolean; affectedCount: number };

export function listPublicTickets(filters: PublicFilters = {}, signal?: AbortSignal) {
  return apiFetch<PageResult<PublicTicketCard>>("/campus/tickets" + queryString(filters), {
    signal,
  });
}

export type PublicMapResult = {
  items: PublicMapMarker[];
  totalItems: number;
  truncated: boolean;
};

export function listPublicMapTickets(filters: PublicFilters = {}, signal?: AbortSignal) {
  return apiFetch<PublicMapResult>("/campus/tickets/map" + queryString(filters), {
    signal,
  });
}

export function getPublicTicket(number: string, signal?: AbortSignal) {
  return apiFetch<PublicTicket>("/campus/tickets/" + encodeURIComponent(number), { signal });
}

export function getPublicReport(number: string, signal?: AbortSignal) {
  return apiFetch<PublicReport>("/campus/reports/" + encodeURIComponent(number), { signal });
}

export function getPublicUserProfile(
  username: string,
  page: PageQuery & { campusId?: string } = {},
  signal?: AbortSignal,
) {
  return apiFetch<PublicProfile>(
    "/campus/users/" + encodeURIComponent(username) + queryString(page),
    { signal },
  );
}

export function markTicketAffected(id: string) {
  return apiFetch<Affected>("/tickets/" + encodeURIComponent(id) + "/affected", { method: "PUT" });
}

export function unmarkTicketAffected(id: string) {
  return apiFetch<Affected>("/tickets/" + encodeURIComponent(id) + "/affected", {
    method: "DELETE",
  });
}

export function asReportImage({ previewUrl, ...image }: PublicImage): ReportImage {
  return { ...image, url: previewUrl, alt: "ภาพประกอบ" };
}
