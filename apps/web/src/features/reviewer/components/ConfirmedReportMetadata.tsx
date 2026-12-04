import { Clock, User } from "lucide-react";
import type { ReviewerConfirmedReport } from "@/lib/api/reviewer";
import { formatThaiDateTime } from "@/lib/format";

export function ConfirmedReportMetadata({ report }: { report: ReviewerConfirmedReport }) {
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
      <span
        className="rounded-sm border border-border bg-muted px-2 py-0.5 font-mono font-semibold text-foreground tabular-nums"
        translate="no"
      >
        {report.reportNumber}
      </span>
      <span className="rounded-sm bg-muted/45 px-1.5 py-0.5 font-mono tabular-nums" translate="no">
        v{report.version}
      </span>
      <span className="inline-flex min-w-0 items-center gap-1 wrap-anywhere" translate="no">
        <User className="size-3.5 shrink-0" aria-hidden="true" />@{report.reporterUsername}
      </span>
      <span className="inline-flex items-center gap-1 tabular-nums">
        <Clock className="size-3.5 shrink-0" aria-hidden="true" />
        ส่งเมื่อ {formatThaiDateTime(report.submittedAt)}
      </span>
    </span>
  );
}
