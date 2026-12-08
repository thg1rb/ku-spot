"use client";

import { FilePlus2 } from "lucide-react";
import { PageFrame } from "@/components/shared/Controls";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  ReviewerError,
  ReviewerNotFound,
  ReviewerSelfReportedAccessDenied,
  reviewerErrorIs,
  reviewerErrorMessage,
} from "../liveReviewer";

import {
  SplitHeader,
  SplitReportSelector,
  SplitTargetFields,
  SplitConfirmationFooter,
} from "./SplitWorkspacePanels";
import { SplitPreviewPanel } from "./SplitPreviewPanel";
import { useSplitWorkspace } from "./useSplitWorkspace";

export function LiveReviewerSplit({ ticketNumber }: { ticketNumber: string }) {
  const workspace = useSplitWorkspace(ticketNumber);
  const { validNumber, resource, ticket } = workspace;
  if (!validNumber) return <ReviewerNotFound record="ticket" />;
  if (resource.result.status === "error") {
    if (reviewerErrorIs(resource.result.error, "NOT_FOUND"))
      return <ReviewerNotFound record="ticket" />;
    if (reviewerErrorIs(resource.result.error, "SEPARATION_OF_DUTIES_VIOLATION")) {
      return <ReviewerSelfReportedAccessDenied ticketNumber={ticketNumber} />;
    }
    return (
      <PageFrame wide>
        <ReviewerError
          message={reviewerErrorMessage(resource.result.error)}
          retry={resource.reload}
        />
      </PageFrame>
    );
  }
  if (ticket?.isSelfReported)
    return <ReviewerSelfReportedAccessDenied ticketNumber={ticketNumber} />;
  if (!ticket) {
    return (
      <PageFrame wide>
        <div role="status" aria-label="กำลังโหลดเรื่อง" className="grid gap-5">
          <Skeleton className="h-11 w-36" />
          <Skeleton className="h-44 w-full" />
          <div className="grid gap-5 lg:grid-cols-[minmax(0,11fr)_minmax(0,13fr)]">
            <Skeleton className="h-72" />
            <Skeleton className="h-80" />
          </div>
          <Skeleton className="h-20 w-full" />
        </div>
      </PageFrame>
    );
  }

  return <SplitWorkspace workspace={workspace} ticket={ticket} />;
}

function SplitWorkspace({
  workspace,
  ticket,
}: {
  workspace: ReturnType<typeof useSplitWorkspace>;
  ticket: NonNullable<ReturnType<typeof useSplitWorkspace>["ticket"]>;
}) {
  const { sourcePath, active, reports, selected, remainingCount, valid, busy, error, submit } =
    workspace;
  return (
    <PageFrame wide>
      <SplitHeader {...{ ticket, sourcePath, remainingCount, selected }} />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {!active || reports.length < 2 ? (
        <Alert>
          <AlertDescription>
            {active ? "ต้องมีอย่างน้อย 2 รายงานเพื่อแยกเป็นเรื่องใหม่" : "เรื่องนี้ปิดงานแล้ว จึงแยกรายงานไม่ได้"}
          </AlertDescription>
        </Alert>
      ) : (
        <form onSubmit={(event) => void submit(event)} className="grid gap-5">
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,11fr)_minmax(0,13fr)]">
            <SplitReportSelector {...workspace.selector} />

            <section className="campus-panel grid min-w-0 content-start overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/35 px-4 py-3 sm:px-5">
                <h2 className="flex items-center gap-2 font-semibold">
                  <FilePlus2 className="size-4 text-primary" aria-hidden="true" />
                  รายละเอียดเรื่องใหม่
                </h2>
                <Badge
                  variant="outline"
                  data-tone={valid ? "success" : "neutral"}
                  aria-live="polite"
                >
                  {valid ? "พร้อมสร้างเรื่องใหม่" : "กรอกข้อมูลให้ครบ"}
                </Badge>
              </div>
              <div className="grid min-w-0 gap-4 p-4 sm:p-5">
                <SplitPreviewPanel {...workspace.preview} />
                <SplitTargetFields {...workspace.target} />
              </div>
            </section>
          </div>
          <SplitConfirmationFooter
            selectedCount={selected.length}
            remainingCount={remainingCount}
            ticketNumber={ticket.ticketNumber}
            busy={busy}
            valid={valid}
            sourcePath={sourcePath}
          />
        </form>
      )}
    </PageFrame>
  );
}
