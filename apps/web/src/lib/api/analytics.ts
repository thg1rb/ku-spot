import type { Severity, TicketStatus } from "@/types/domain";
import { apiFetch, queryString } from "./client";
import type { AnalyticsSatisfaction } from "@/types/domain";

type Summary = {
  ticketCount: number;
  activeCount: number;
  resolvedCount: number;
  reportCount: number;
  affectedUserCount: number;
};

export type AnalyticsPeriod = "all" | "7d" | "30d";
type Filters = { campusId?: string; period?: AnalyticsPeriod; departmentQ?: string };

type TimeMetrics = {
  avgResolutionTimeMs: number | null;
  avgTotalLeadTimeMs: number | null;
  avgAgingMs: number | null;
};

type Breakdowns = {
  statuses: { status: TicketStatus; count: number }[];
  categories: { id: string; name: string; ticketCount: number; reportCount: number }[];
  severities: { severity: Severity; count: number }[];
  locations: { id: string; name: string; reportCount: number }[];
};

export type DepartmentAnalytics = {
  departmentId: string;
  departmentName: string;
  period: AnalyticsPeriod;
  summary: Summary & {
    pendingMyDepartmentCount: number;
    waitingOtherDepartmentsCount: number;
    avgResolutionTimeMs: number | null;
  };
  timeMetrics: TimeMetrics & { avgDepartmentCompletionTimeMs: number | null };
  satisfaction: AnalyticsSatisfaction;
  breakdowns: Omit<Breakdowns, "severities"> & {
    severities: (Breakdowns["severities"][number] & {
      activeCount: number;
      resolvedCount: number;
    })[];
  };
  trend: { bucketStart: string; confirmedCount: number; resolvedCount: number }[];
  tickets: {
    id: string;
    ticketNumber: string;
    title: string;
    status: TicketStatus;
    severity: Severity;
    categoryName: string;
    locationName: string;
    confirmedReportCount: number;
    affectedUserCount: number;
    myDepartmentCompleted: boolean;
    confirmedAt: string;
    resolvedAt: string | null;
    agingMs: number | null;
    resolutionTimeMs: number | null;
  }[];
};

export type AdminAnalytics = {
  campuses?: {
    campusId: string;
    name: string;
    ticketCount: number;
    reportCount: number;
    affectedUserCount: number;
  }[];
  period: AnalyticsPeriod;
  summary: Summary;
  timeMetrics: TimeMetrics & { avgReviewTimeMs: number | null };
  satisfaction: AnalyticsSatisfaction;
  breakdowns: Breakdowns;
  departmentPerformance: (Omit<Summary, "affectedUserCount"> & {
    departmentId: string;
    departmentName: string;
    avgResolutionTimeMs: number | null;
    satisfactionRate: number | null;
    feedbackCount: number;
  })[];
  retention: { expiredDraftCount: number; expiredCancelledCount: number };
};

export function getDepartmentAnalytics(period: AnalyticsPeriod = "all", signal?: AbortSignal) {
  return apiFetch<DepartmentAnalytics>(`/department/analytics${queryString({ period })}`, {
    signal,
  });
}

export function getAdminAnalytics(filters: Filters, signal?: AbortSignal) {
  return apiFetch<AdminAnalytics>(`/admin/analytics${queryString(filters)}`, { signal });
}
