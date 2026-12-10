import type { ReactNode } from "react";
import { SeverityBadge, StatusBadge } from "@/components/shared/Badges";
import type { Severity, TicketStatus } from "@/types/domain";

export function TicketWorkspaceIdentity({
  ticket,
  eyebrow,
  summary,
}: {
  ticket: {
    ticketNumber: string;
    status: TicketStatus;
    severity: Severity;
    title: string;
  };
  eyebrow: ReactNode;
  summary?: string;
}) {
  return (
    <div className="grid min-w-0 gap-2.5 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          {eyebrow}
          <span
            className="font-mono text-xs font-semibold tracking-tight text-muted-foreground tabular-nums"
            translate="no"
          >
            {ticket.ticketNumber}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusBadge status={ticket.status} />
          <SeverityBadge level={ticket.severity} />
        </div>
      </div>
      <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[1.75rem] sm:leading-snug">
        {ticket.title}
      </h1>
      {summary && (
        <p className="text-sm leading-relaxed whitespace-pre-wrap text-muted-foreground">
          {summary}
        </p>
      )}
    </div>
  );
}
