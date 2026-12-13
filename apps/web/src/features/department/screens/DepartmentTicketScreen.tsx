"use client";

import { SeverityAssessmentBreakdown } from "@/components/shared/SeverityAssessmentBreakdown";
import { TicketLocationPanel } from "@/features/tickets/components/TicketLocationPanel";

import type { Dispatch, SetStateAction } from "react";

import { useCallback, useState } from "react";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { ActionLabel, useActionFeedback } from "@/components/shared/ActionFeedback";
import { BackButton } from "@/components/shared/BackButton";
import { ErrorNotice, PageFrame } from "@/components/shared/Controls";
import { EmptyState } from "@/components/shared/EmptyState";
import { UndoCompletionDialog } from "../components/UndoCompletionDialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useLiveSession } from "@/features/auth/LiveSession";
import { LoadErrorState } from "@/components/shared/LoadErrorState";
import { LivePrivateThread } from "@/features/tickets/components/PrivateThread";
import { TicketLifecycle } from "@/features/tickets/components/TicketLifecycle";
import { DepartmentAssignmentProgress } from "@/features/tickets/components/DepartmentAssignmentProgress";
import { PublicActivityTimeline } from "@/features/tickets/components/PublicActivityTimeline";
import { LiveRequestInfo } from "@/features/tickets/components/TicketStatusActions";
import { ApiError } from "@/lib/api/client";
import {
  getDepartmentTicket,
  resumeTicket,
  startTicket,
  type DepartmentTicket,
} from "@/lib/api/department";
import { useApiResource } from "@/lib/api/useApiResource";
import { DepartmentAccess, departmentError } from "../liveDepartment";
import { OperationDialog } from "./OperationDialog";
import { DepartmentTicketHeader } from "./DepartmentTicketHeader";

function DepartmentTicketLoading() {
  return (
    <PageFrame wide>
      <div role="status" className="grid gap-5">
        <span className="sr-only">กำลังโหลดรายละเอียดงาน…</span>
        <Skeleton className="h-11 w-44 rounded-md" />
        <Skeleton className="h-44 w-full rounded-lg" />
        <Skeleton className="h-28 w-full rounded-lg" />
        <div className="grid gap-5 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
          <Skeleton className="h-80 w-full rounded-lg" />
          <Skeleton className="h-80 w-full rounded-lg" />
        </div>
      </div>
    </PageFrame>
  );
}

export default function DepartmentTicketScreen({ ticketNumber }: { ticketNumber: string }) {
  return (
    <DepartmentAccess path={`/department/tickets/${ticketNumber}`}>
      <Workspace key={ticketNumber} ticketNumber={ticketNumber} />
    </DepartmentAccess>
  );
}

function Workspace({ ticketNumber }: { ticketNumber: string }) {
  const load = useCallback(
    (signal: AbortSignal) => getDepartmentTicket(ticketNumber, signal),
    [ticketNumber],
  );
  const { result, reload } = useApiResource(load);
  if (result.status === "loading") return <DepartmentTicketLoading />;
  if (result.status === "error") {
    const error = result.error;
    if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
      const selfReported = error.status === 403 && error.code === "SEPARATION_OF_DUTIES_VIOLATION";
      return (
        <PageFrame wide>
          <BackButton href="/department" label="กลับรายการงานของหน่วยงาน" />
          {selfReported ? (
            <EmptyState title="คุณไม่สามารถเข้าดูหรือดำเนินงานในเรื่องที่คุณเป็นผู้แจ้งได้">
              <Button asChild variant="outline">
                <Link href={`/tickets/${ticketNumber}`}>เปิดรายละเอียดสาธารณะ</Link>
              </Button>
            </EmptyState>
          ) : (
            <EmptyState title={error.status === 404 ? "ไม่พบเรื่องที่ระบุ" : departmentError(error)} />
          )}
        </PageFrame>
      );
    }
    return (
      <PageFrame wide>
        <LoadErrorState
          resource="ticket"
          error={error}
          reload={reload}
          header={<BackButton href="/department" label="กลับรายการงานของหน่วยงาน" />}
        />
      </PageFrame>
    );
  }
  return <TicketWorkspace initial={result.value} reload={reload} />;
}

function TicketWorkspace({ initial, reload }: { initial: DepartmentTicket; reload: () => void }) {
  const [ticket, setTicket] = useState(initial);
  const [error, setError] = useState("");
  const { refresh } = useLiveSession();
  const action = useActionFeedback();
  const canTransition = ticket.status === "CONFIRMED" || ticket.status === "WAITING_INFORMATION";
  const active = ticket.status !== "RESOLVED";
  const disabled = !active;
  const locationText = [ticket.location.locationName, ticket.location.detailNote]
    .filter(Boolean)
    .join(" · ");

  async function transition() {
    setError("");
    try {
      const change = ticket.status === "CONFIRMED" ? startTicket : resumeTicket;
      setTicket(await change(ticket.id));
    } catch (failure) {
      setError(departmentError(failure));
      if (
        failure instanceof ApiError &&
        failure.status === 401 &&
        failure.code === "UNAUTHENTICATED"
      ) {
        await refresh();
      } else if (failure instanceof ApiError && failure.status === 409) {
        toast.error(departmentError(failure));
        reload();
      }
    }
  }

  function transitionHint() {
    if (canTransition) {
      if (ticket.status === "CONFIRMED") return "กดเริ่มดำเนินการเพื่อรับเรื่องเข้าสู่ขั้นตอนปฏิบัติงาน";
      return "กดกลับมาดำเนินการเมื่อได้รับข้อมูลเพิ่มเติมจากผู้แจ้งแล้ว";
    }
    if (ticket.myAssignment.isCompleted)
      return "หน่วยงานของคุณยืนยันเสร็จสิ้นแล้ว รอหน่วยงานอื่นที่เกี่ยวข้องดำเนินการต่อ";
    return "บันทึกความคืบหน้าพร้อมแนบภาพหลักฐาน หรือยืนยันเสร็จสิ้นในส่วนของหน่วยงาน";
  }

  return (
    <PageFrame wide>
      <BackButton
        href="/department"
        label="กลับรายการงานของหน่วยงาน"
        breadcrumb={{ parent: "งานหน่วยงาน", current: ticket.ticketNumber }}
      />

      <DepartmentTicketHeader ticket={ticket} locationText={locationText} />
      <section aria-label="การประเมินความรุนแรง" className="campus-panel p-4 sm:p-5">
        <SeverityAssessmentBreakdown level={ticket.severity} details={ticket.severityAssessment} />
      </section>
      {error && <ErrorNotice message={error} />}

      <TicketLifecycle status={ticket.status} />

      {active && (
        <DepartmentActions
          transitionHint={transitionHint}
          ticket={ticket}
          disabled={disabled}
          reload={reload}
          canTransition={canTransition}
          action={action}
          transition={transition}
          setTicket={setTicket}
        />
      )}

      <DepartmentTicketDetails ticket={ticket} locationText={locationText} reload={reload} />
    </PageFrame>
  );
}

function DepartmentActions({
  transitionHint,
  ticket,
  disabled,
  reload,
  canTransition,
  action,
  transition,
  setTicket,
}: {
  transitionHint: () =>
    | "กดเริ่มดำเนินการเพื่อรับเรื่องเข้าสู่ขั้นตอนปฏิบัติงาน"
    | "กดกลับมาดำเนินการเมื่อได้รับข้อมูลเพิ่มเติมจากผู้แจ้งแล้ว"
    | "หน่วยงานของคุณยืนยันเสร็จสิ้นแล้ว รอหน่วยงานอื่นที่เกี่ยวข้องดำเนินการต่อ"
    | "บันทึกความคืบหน้าพร้อมแนบภาพหลักฐาน หรือยืนยันเสร็จสิ้นในส่วนของหน่วยงาน";
  ticket: DepartmentTicket;
  disabled: boolean;
  reload: () => void;
  canTransition: boolean;
  action: {
    pending: boolean;
    run: <T>(
      action: () => T | Promise<T>,
      finish: (result: T) => void,
      announce?: boolean,
    ) => Promise<void>;
  };
  transition: () => Promise<void>;
  setTicket: Dispatch<SetStateAction<DepartmentTicket>>;
}) {
  return (
    <section
      aria-label="การดำเนินงานของหน่วยงาน"
      className="campus-panel flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5"
    >
      <div className="grid gap-0.5">
        <h2 className="text-sm font-semibold text-foreground">ขั้นตอนถัดไปของหน่วยงาน</h2>
        <p className="text-xs text-muted-foreground">{transitionHint()}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <LiveRequestInfo ticket={ticket} disabled={disabled} reload={reload} />
        {canTransition && (
          <Button
            disabled={disabled || action.pending}
            onClick={() => void action.run(transition, () => undefined)}
          >
            <ActionLabel pending={action.pending}>
              {ticket.status === "CONFIRMED" ? "เริ่มดำเนินการ" : "กลับมาดำเนินการ"}
            </ActionLabel>
          </Button>
        )}
        {ticket.status === "IN_PROGRESS" && (
          <>
            <OperationDialog
              ticket={ticket}
              disabled={disabled}
              complete={false}
              onUpdated={setTicket}
              onConflict={reload}
            />
            {!ticket.myAssignment.isCompleted && (
              <OperationDialog
                ticket={ticket}
                disabled={disabled}
                complete
                onUpdated={setTicket}
                onConflict={reload}
              />
            )}
          </>
        )}
        {(ticket.status === "IN_PROGRESS" || ticket.status === "WAITING_INFORMATION") &&
          ticket.myAssignment.isCompleted && (
            <UndoCompletionDialog ticket={ticket} onUpdated={setTicket} onConflict={reload} />
          )}
      </div>
    </section>
  );
}

function DepartmentTicketDetails({
  ticket,
  locationText,
  reload,
}: {
  ticket: DepartmentTicket;
  locationText: string;
  reload: () => void;
}) {
  return (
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
              สรุปการแก้ไข
            </h2>
            <p className="text-sm leading-relaxed whitespace-pre-wrap text-foreground">
              {ticket.resolutionSummary}
            </p>
          </section>
        )}

        <TicketLocationPanel
          position={ticket.location}
          mapPoint={ticket.location}
          locationText={locationText}
          summary={ticket.summary}
        />

        <DepartmentAssignmentProgress
          departments={ticket.departments.map((item) => ({ ...item, name: item.departmentName }))}
        />
      </div>

      <div className="grid min-w-0 content-start gap-5">
        <LivePrivateThread
          ticketId={ticket.id}
          status={ticket.status}
          onTicketStateChange={reload}
        />
        <PublicActivityTimeline events={ticket.publicActivities} />
      </div>
    </div>
  );
}
