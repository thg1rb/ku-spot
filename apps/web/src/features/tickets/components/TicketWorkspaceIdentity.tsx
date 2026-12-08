import type { ReactNode } from "react";
import { SeverityBadge, StatusBadge } from "@/components/shared/Badges";
import { CategoryBadge } from "@/features/public-feed";
import type { Severity, TicketStatus } from "@/types/domain";

export function TicketWorkspaceIdentity({
  ticket,
  eyebrow,
}: {
  ticket: {
    ticketNumber: string;
    status: TicketStatus;
    severity: Severity;
    categoryId: string;
    categoryName: string;
    title: string;
  };
  eyebrow: ReactNode;
}) {
  return (
    <div className="grid min-w-0 gap-2.5 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {eyebrow}
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className="rounded-sm border border-border bg-muted px-2 py-0.5 font-mono text-xs font-semibold tracking-tight text-foreground tabular-nums"
            translate="no"
          >
            {ticket.ticketNumber}
          </span>
          <StatusBadge status={ticket.status} />
          <SeverityBadge level={ticket.severity} />
          <CategoryBadge categoryId={ticket.categoryId} name={ticket.categoryName} />
        </div>
      </div>
      <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[1.75rem] sm:leading-snug">
        {ticket.title}
      </h1>
    </div>
  );
}
