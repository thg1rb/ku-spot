import type { AuditLogEntry, Role, User } from "@/types/domain";
import { apiFetch, queryString, type PageQuery, type PageResult } from "./client";

export type { PageResult } from "./client";

export type Profile = Omit<User, "providerSubjectId" | "authProvider" | "hostedDomain"> & {
  campusId?: string | null;
  adminCampusId?: string | null;
  departmentCampusId?: string | null;
  authProvider: string;
  hostedDomain: string | null;
};

export type AuditEntry = Omit<AuditLogEntry, "actorId" | "actorRoles"> & {
  actorType: "USER" | "SYSTEM" | "AI_SERVICE";
  actorUserId: string | null;
  actorRoles: Role[];
};

export type GlobalUserUpdate = {
  roles?: ["ADMINISTRATOR" | "CAMPUS_ADMINISTRATOR" | "REPORTER"];
  isActive?: boolean;
  adminCampusId?: string;
};

export type CampusUserUpdate = {
  reporter?: boolean;
  reviewer?: boolean;
  departmentId?: string | null;
};

export type UserUpdate = GlobalUserUpdate | CampusUserUpdate;
export type UserQuery = PageQuery & {
  campusId?: string;
  q?: string;
  role?: Role;
  isActive?: boolean;
};
export type AuditQuery = PageQuery & {
  campusId?: string;
  entityType?: AuditEntry["entityType"];
  action?: string;
  actorUserId?: string;
};

export function getLoginUrl(next?: string) {
  return "/api/v1/auth/login" + queryString({ next });
}

export function getBrowserLoginUrl(next?: string) {
  return "/login/start" + queryString({ next });
}

export function getMe(signal?: AbortSignal) {
  return apiFetch<Profile>("/me", { signal });
}

export function logout() {
  return apiFetch<void>("/auth/logout", { method: "POST" });
}

export function updateUsername(username: string) {
  return apiFetch<Profile>("/me/username", { method: "PATCH", body: JSON.stringify({ username }) });
}

export function updateProfileCampus(campusId: string) {
  return apiFetch<Profile>("/me/campus", { method: "PATCH", body: JSON.stringify({ campusId }) });
}

export function listAdminUsers(filters: UserQuery, signal?: AbortSignal) {
  return apiFetch<PageResult<Profile>>("/admin/users" + queryString(filters), { signal });
}

export function updateAdminUser(id: string, changes: UserUpdate) {
  return apiFetch<Profile>("/admin/users/" + encodeURIComponent(id), {
    method: "PATCH",
    body: JSON.stringify(changes),
  });
}

export function listAdminAuditLogs(filters: AuditQuery, signal?: AbortSignal) {
  return apiFetch<PageResult<AuditEntry>>("/admin/audit-logs" + queryString(filters), { signal });
}
