import type { ActiveTicketStatus, User } from "../../types/domain";

export function isActiveTicket(status: unknown): status is ActiveTicketStatus {
  return status === "CONFIRMED" || status === "IN_PROGRESS" || status === "WAITING_INFORMATION";
}

export function isExclusiveAdmin(user: Pick<User, "roles"> | null): boolean {
  return !!user && user.roles.includes("ADMINISTRATOR");
}

export function isCampusAdmin(user: Pick<User, "roles"> | null): boolean {
  return !!user && user.roles.includes("CAMPUS_ADMINISTRATOR");
}

export function isAnyAdmin(user: Pick<User, "roles"> | null): boolean {
  return isExclusiveAdmin(user) || isCampusAdmin(user);
}

const sharedAdminPaths = ["/admin", "/admin/users"];
const globalAdminPaths = [
  ...sharedAdminPaths,
  "/admin/categories",
  "/admin/campuses",
  "/admin/ai-tuning",
];
const campusAdminPaths = [...sharedAdminPaths, "/admin/departments", "/admin/locations"];

export function canAccessAdminPath(user: Pick<User, "roles"> | null, path: string) {
  return (
    (isExclusiveAdmin(user) && globalAdminPaths.includes(path)) ||
    (isCampusAdmin(user) && campusAdminPaths.includes(path))
  );
}

export function canWriteReports(user: Pick<User, "roles"> | null) {
  return !!user && !isAnyAdmin(user) && user.roles.includes("REPORTER");
}
