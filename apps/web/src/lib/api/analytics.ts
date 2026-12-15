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

export type DepartmentAnalytics = {
  departmentId: string;
  departmentName: string;
  summary: Summary & { avgResolutionTimeMs: number | null };
  satisfaction: AnalyticsSatisfaction;
  tickets: {
    id: string;
    ticketNumber: string;
    title: string;
    status: TicketStatus;
    severity: Severity;
    confirmedReportCount: number;
    confirmedAt: string;
    resolvedAt: string | null;
  }[];
};

export type AnalyticsPeriod = "all" | "7d" | "30d";
type Filters = { campusId?: string; period?: AnalyticsPeriod; departmentQ?: string };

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
  timeMetrics: {
    avgReviewTimeMs: number | null;
    avgResolutionTimeMs: number | null;
    avgTotalLeadTimeMs: number | null;
    avgAgingMs: number | null;
  };
  satisfaction: AnalyticsSatisfaction;
  breakdowns: {
    statuses: { status: TicketStatus; count: number }[];
    categories: { id: string; name: string; ticketCount: number; reportCount: number }[];
    severities: { severity: Severity; count: number }[];
    locations: { id: string; name: string; reportCount: number }[];
  };
  departmentPerformance: (Omit<Summary, "affectedUserCount"> & {
    departmentId: string;
    departmentName: string;
    avgResolutionTimeMs: number | null;
    satisfactionRate: number | null;
    feedbackCount: number;
  })[];
  retention: { expiredDraftCount: number; expiredCancelledCount: number };
};

export function getDepartmentAnalytics(signal?: AbortSignal) {
  return apiFetch<DepartmentAnalytics>("/department/analytics", { signal });
}

export function getAdminAnalytics(filters: Filters, signal?: AbortSignal) {
  return apiFetch<AdminAnalytics>(`/admin/analytics${queryString(filters)}`, { signal });
}
