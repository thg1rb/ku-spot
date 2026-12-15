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
