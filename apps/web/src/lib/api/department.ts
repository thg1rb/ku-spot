import { type SeverityAssessment } from "@/lib/domain/severity";
import { apiFetch, queryString, type PageResult } from "./client";
import type {
  PublicActivity,
  PublicDepartment,
  PublicFilters,
  PublicTicketCard,
  TicketDetail,
} from "./publicTickets";

export type DepartmentFilters = Omit<PublicFilters, "departmentId" | "dateFrom" | "dateTo"> & {
  group?: "active" | "resolved";
  myCompletion?: "pending" | "completed";
};

export type DepartmentTicketCard = PublicTicketCard & {
  confirmedReportCount: number;
  myDepartmentCompleted: boolean;
  isSelfReported: boolean;
};

export type DepartmentTickets = PageResult<DepartmentTicketCard> & {
  summary: {
    departmentId: string;
    departmentName: string;
    activeCount: number;
    pendingCount: number;
    waitingOthersCount: number;
    resolvedCount: number;
  };
};

export type DepartmentTicket = TicketDetail & {
  severityAssessment: SeverityAssessment;
  confirmedReportCount: number;
  myAssignment: PublicDepartment;
  isSelfReported: boolean;
  isLastIncompleteDepartment: boolean;
};

export function listDepartmentTickets(filters: DepartmentFilters = {}, signal?: AbortSignal) {
  return apiFetch<DepartmentTickets>("/department/tickets" + queryString(filters), { signal });
}

export function getDepartmentTicket(number: string, signal?: AbortSignal) {
  return apiFetch<DepartmentTicket>("/department/tickets/" + encodeURIComponent(number), {
    signal,
  });
}

function command<T>(id: string, action: string, input?: object) {
  return apiFetch<T>("/tickets/" + encodeURIComponent(id) + "/" + action, {
    method: "POST",
    body: input && JSON.stringify(input),
  });
}

export function startTicket(id: string) {
  return command<DepartmentTicket>(id, "start");
}

export function resumeTicket(id: string) {
  return command<DepartmentTicket>(id, "resume");
}

export function recordDepartmentAction(
  id: string,
  input: { summary: string; evidenceImageIds?: string[] },
) {
  return command<{ activity: PublicActivity; ticket: DepartmentTicket }>(id, "actions", input);
}

export function completeDepartmentWork(
  id: string,
  input: { note?: string; evidenceImageIds?: string[] } = {},
) {
  return command<DepartmentTicket & { autoResolved: boolean }>(id, "departments/complete", input);
}

export function undoDepartmentCompletion(id: string, input: { reason: string }) {
  return command<DepartmentTicket>(id, "departments/undo-complete", input);
}
