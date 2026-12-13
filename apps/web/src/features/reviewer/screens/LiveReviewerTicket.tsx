"use client";

import { TicketLocationPanel } from "@/features/tickets/components/TicketLocationPanel";

import { useCallback, useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { BackButton } from "@/components/shared/BackButton";
import { ErrorNotice, PageFrame } from "@/components/shared/Controls";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { LivePrivateThread } from "@/features/tickets/components/PrivateThread";
import { TicketLifecycle } from "@/features/tickets/components/TicketLifecycle";
import { DepartmentAssignmentProgress } from "@/features/tickets/components/DepartmentAssignmentProgress";
import { PublicActivityTimeline } from "@/features/tickets/components/PublicActivityTimeline";
import { getPublicMasterData } from "@/lib/api/masterdata";
import { getReviewerTicket, updateTicketDepartments } from "@/lib/api/reviewer";
import { useApiResource } from "@/lib/api/useApiResource";
import { isActiveTicket } from "@/lib/domain/permissions";
import { formatThaiDateTime } from "@/lib/format";
import { TicketReevaluationPanel } from "../components/TicketReevaluationPanel";
import { DepartmentManager } from "../components/TicketReviewControls";
import {
  ReviewerError,
  ReviewerNotFound,
  ReviewerSelfReportedAccessDenied,
  reviewerErrorIs,
  reviewerErrorMessage,
  reviewerLocation,
  validReviewerNumber,
} from "../liveReviewer";

import { ConfirmedTicketReports, ReviewerTicketHeader } from "./ReviewerTicketPanels";

function ReviewerTicketLoading({ editError }: { editError?: string }) {
  return (
    <PageFrame wide>
      {editError && <ErrorNotice message={editError} />}
      <div role="status" className="grid gap-5">
        <span className="sr-only">กำลังโหลดรายละเอียดเรื่อง…</span>
        <Skeleton className="h-11 w-44 rounded-md" />
        <Skeleton className="h-44 w-full rounded-lg" />
        <Skeleton className="h-24 w-full rounded-lg" />
        <div className="grid gap-5 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
          <Skeleton className="h-80 w-full rounded-lg" />
          <Skeleton className="h-80 w-full rounded-lg" />
        </div>
      </div>
    </PageFrame>
  );
}

export function LiveReviewerTicket({ ticketNumber }: { ticketNumber: string }) {
  if (!validReviewerNumber(ticketNumber, "TKT")) return <ReviewerNotFound record="ticket" />;
  return <ReviewerTicketResource key={ticketNumber} ticketNumber={ticketNumber} />;
}

function ReviewerTicketResource({ ticketNumber }: { ticketNumber: string }) {
  const [editError, setEditError] = useState("");
  const resource = useApiResource(
    useCallback((signal: AbortSignal) => getReviewerTicket(ticketNumber, signal), [ticketNumber]),
  );
  const ticket = resource.result.status === "ready" ? resource.result.value : undefined;
  const active = !!ticket && isActiveTicket(ticket.status);
  const master = useApiResource(getPublicMasterData, active);
  if (resource.result.status === "error" && reviewerErrorIs(resource.result.error, "NOT_FOUND")) {
    return <ReviewerNotFound record="ticket" />;
  }
  if (resource.result.status === "loading") return <ReviewerTicketLoading editError={editError} />;
  if (resource.result.status === "error") {
    if (reviewerErrorIs(resource.result.error, "SEPARATION_OF_DUTIES_VIOLATION")) {
      return <ReviewerSelfReportedAccessDenied ticketNumber={ticketNumber} />;
    }
    return (
      <PageFrame wide>
        <BackButton href="/reviewer" label="กลับคิวตรวจสอบ" />
        {editError && <ErrorNotice message={editError} />}
        <ReviewerError
          message={reviewerErrorMessage(resource.result.error)}
          retry={resource.reload}
        />
      </PageFrame>
    );
  }
  if (!ticket) return <ReviewerTicketLoading />;
  return (
    <LoadedReviewerTicket
      {...{ ticket, active, master, editError, setEditError }}
      reload={resource.reload}
    />
  );
}

function LoadedReviewerTicket({
  ticket,
  active,
  master,
  editError,
  setEditError,
  reload,
}: {
  ticket: Awaited<ReturnType<typeof getReviewerTicket>>;
  active: boolean;
  master: ReturnType<typeof useApiResource<Awaited<ReturnType<typeof getPublicMasterData>>>>;
  editError: string;
  setEditError: (message: string) => void;
  reload: () => void;
}) {
  const disabled = !active;
  const data = master.result.status === "ready" ? master.result.value : undefined;
  const locationText = [ticket.location.locationName, ticket.location.detailNote]
    .filter(Boolean)
    .join(" · ");

  return (
    <PageFrame wide>
      <BackButton
        href="/reviewer"
        label="กลับคิวตรวจสอบ"
        breadcrumb={{ parent: "คิวตรวจสอบ", current: ticket.ticketNumber }}
      />

      <ReviewerTicketHeader {...{ ticket, active, disabled, data, setEditError }} reload={reload} />

      {editError && <ErrorNotice message={editError} />}
      {!active && <ResolvedTicketNotice resolvedAt={ticket.resolvedAt} />}
      <TicketLifecycle status={ticket.status} />

      {active && <TicketReevaluationSection {...{ ticket, master, data, reload }} />}
      <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <div className="grid min-w-0 content-start gap-5">
          {ticket.resolutionSummary && (
            <section className="grid gap-2 rounded-lg border border-[var(--color-success-border)] border-l-4 border-l-[var(--color-success)] bg-[var(--color-success-bg)]/45 p-4 sm:p-5">
              <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
                <CheckCircle2
                  size={18}
                  className="shrink-0 text-[var(--color-success)]"
                  aria-hidden="true"
                />
                สรุปผลการแก้ไข
              </h2>
              <p className="text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] text-foreground">
                {ticket.resolutionSummary}
              </p>
            </section>
          )}

          <TicketLocationPanel
            position={ticket.location}
            mapPoint={reviewerLocation(ticket.location)}
            locationText={locationText}
            summary=""
            wrapLocation
          />

          <ConfirmedTicketReports {...{ ticket, active }} reload={reload} />
        </div>

        <div className="grid min-w-0 content-start gap-5">
          {active && data ? (
            <DepartmentManager
              key={ticket.departments.map(({ departmentId }) => departmentId).join(",")}
              assignments={ticket.departments}
              departments={data.departments}
              disabled={disabled}
              onFinal={reload}
              save={async (ids) => {
                const result = await updateTicketDepartments(ticket.id, ids);
                reload();
                return { resolved: result.status === "RESOLVED" };
              }}
            />
          ) : (
            <DepartmentAssignmentProgress departments={ticket.departments} />
          )}

          <LivePrivateThread
            ticketId={ticket.id}
            status={ticket.status}
            onTicketStateChange={reload}
          />

          <PublicActivityTimeline
            events={ticket.publicActivities}
            title="ประวัติการดำเนินงาน"
            showRoleWithDepartment
          />
        </div>
      </div>
    </PageFrame>
  );
}

function ResolvedTicketNotice({
  resolvedAt,
}: {
  resolvedAt: Awaited<ReturnType<typeof getReviewerTicket>>["resolvedAt"];
}) {
  return (
    <Alert role="status" data-tone="success">
      <CheckCircle2 aria-hidden="true" />
      <AlertTitle>เรื่องนี้อยู่ในสถานะสิ้นสุดแล้ว</AlertTitle>
      <AlertDescription>
        การจัดการหน่วยงานที่รับผิดชอบถูกล็อกแล้ว
        {resolvedAt ? ` · แก้ไขเสร็จเมื่อ ${formatThaiDateTime(resolvedAt)}` : ""}
      </AlertDescription>
    </Alert>
  );
}

function TicketReevaluationSection({
  ticket,
  master,
  data,
  reload,
}: {
  ticket: Awaited<ReturnType<typeof getReviewerTicket>>;
  master: ReturnType<typeof useApiResource<Awaited<ReturnType<typeof getPublicMasterData>>>>;
  data: Awaited<ReturnType<typeof getPublicMasterData>> | undefined;
  reload: () => void;
}) {
  return (
    <>
      {master.result.status === "error" && (
        <ReviewerError message={reviewerErrorMessage(master.result.error)} retry={master.reload} />
      )}
      {master.result.status === "loading" && (
        <Skeleton role="status" aria-label="กำลังโหลดข้อมูลอ้างอิง" className="h-24 rounded-lg" />
      )}
      {data && (
        <TicketReevaluationPanel
          key={`${ticket.pendingReevaluation?.id ?? ticket.id}:${ticket.pendingReevaluation?.status ?? "none"}:${ticket.reevaluationRevision}`}
          ticket={ticket}
          departments={data.departments}
          disabled={false}
          reload={reload}
        />
      )}
    </>
  );
}
