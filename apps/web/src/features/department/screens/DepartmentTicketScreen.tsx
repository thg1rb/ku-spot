"use client";

import { useCallback, useId, useState } from "react";
import Link from "next/link";
import {
  Building2,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  MapPin,
  Users,
  Wrench,
} from "lucide-react";
import { toast } from "sonner";
import { ActionLabel, useActionFeedback } from "@/components/shared/ActionFeedback";
import { BackButton } from "@/components/shared/BackButton";
import { SeverityBadge, StatusBadge } from "@/components/shared/Badges";
import { ErrorNotice, PageFrame } from "@/components/shared/Controls";
import { EmptyState } from "@/components/shared/EmptyState";
import { TextField } from "@/components/shared/FormControls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useLiveSession } from "@/features/auth/LiveSession";
import { CampusMap } from "@/features/map";
import { CategoryBadge } from "@/features/public-feed";
import { ImageUploader } from "@/features/reports";
import { LoadErrorState } from "@/components/shared/LoadErrorState";
import { LivePrivateThread } from "@/features/tickets/components/PrivateThread";
import { TicketLifecycle } from "@/features/tickets/components/TicketLifecycle";
import {
  DepartmentAssignmentProgress,
  PublicActivityTimeline,
} from "@/features/tickets/components/TicketPanels";
import { LiveRequestInfo } from "@/features/tickets/components/TicketStatusActions";
import { ApiError } from "@/lib/api/client";
import {
  completeDepartmentWork,
  getDepartmentTicket,
  recordDepartmentAction,
  resumeTicket,
  startTicket,
  type DepartmentTicket,
} from "@/lib/api/department";
import { uploadActivityImage } from "@/lib/api/media";
import { useApiResource } from "@/lib/api/useApiResource";
import { formatThaiDateTime } from "@/lib/format";
import type { ReportImage } from "@/types/domain";
import { DepartmentAccess, departmentError } from "../liveDepartment";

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

function OperationDialog({
  ticket,
  complete,
  disabled,
  onUpdated,
  onConflict,
}: {
  ticket: DepartmentTicket;
  complete: boolean;
  disabled: boolean;
  onUpdated: (ticket: DepartmentTicket) => void;
  onConflict: () => void;
}) {
  const { refresh } = useLiveSession();
  const action = useActionFeedback();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [evidence, setEvidence] = useState<ReportImage[]>([]);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const noteHint = useId();
  const length = [...note].length;
  const tooLong = length > 2000;
  const heading = complete ? "ยืนยันเสร็จสิ้นในส่วนของหน่วยงาน" : "บันทึกการดำเนินงาน";

  function close() {
    setOpen(false);
    setNote("");
    setEvidence([]);
    setUploading(false);
    setError("");
  }

  async function submit() {
    try {
      const evidenceImageIds = evidence.map((image) => image.id);
      if (complete) {
        const updated = await completeDepartmentWork(ticket.id, {
          note: note.trim(),
          evidenceImageIds,
        });
        toast.success(updated.autoResolved ? "แก้ไขเรื่องเสร็จแล้ว" : "ยืนยันการเสร็จสิ้นของหน่วยงานแล้ว");
        onUpdated(updated);
      } else {
        const updated = await recordDepartmentAction(ticket.id, {
          summary: note.trim(),
          evidenceImageIds,
        });
        toast.success("บันทึกการดำเนินงานแล้ว");
        onUpdated(updated.ticket);
      }
      close();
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
        onConflict();
      }
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (value) setOpen(true);
        else if (!action.pending && !uploading) close();
      }}
    >
      <DialogTrigger asChild>
        <Button disabled={disabled} variant={complete ? "default" : "outline"}>
          {heading}
        </Button>
      </DialogTrigger>
      <DialogContent
        className="max-h-[85dvh] overflow-y-auto"
        showCloseButton={!uploading && !action.pending}
      >
        <DialogHeader>
          <DialogTitle>{heading}</DialogTitle>
          <DialogDescription>
            {complete && ticket.isLastIncompleteDepartment
              ? "เมื่อยืนยัน หน่วยงานที่รับผิดชอบจะเสร็จสิ้นครบและระบบจะเปลี่ยนสถานะเป็นแก้ไขเสร็จแล้วทันที"
              : "ข้อมูลการดำเนินงานและภาพหลักฐานจะแสดงในไทม์ไลน์สาธารณะ"}
          </DialogDescription>
        </DialogHeader>
        <TextField
          label={complete ? "สรุปการดำเนินงาน (ถ้ามี)" : "รายละเอียดการดำเนินงาน"}
          value={note}
          onChange={setNote}
          required={!complete}
          invalid={tooLong}
          describedBy={noteHint}
          multiline
        />
        <div id={noteHint} className="text-sm text-muted-foreground">
          <p aria-live="polite" className="tabular-nums">
            {length} / 2000
          </p>
          {tooLong && (
            <p role="alert" className="text-destructive">
              กรอกได้ไม่เกิน 2,000 ตัวอักษร
            </p>
          )}
        </div>
        <ImageUploader
          images={evidence}
          onChange={setEvidence}
          optional
          upload={uploadActivityImage}
          onBusyChange={setUploading}
          disabled={action.pending}
        />
        {error && <ErrorNotice message={error} />}
        <DialogFooter>
          <Button
            disabled={action.pending || uploading || (!complete && !note.trim()) || tooLong}
            onClick={() => void action.run(submit, () => undefined)}
          >
            <ActionLabel pending={action.pending}>
              {complete ? "ยืนยันเสร็จสิ้น" : "บันทึกการดำเนินงาน"}
            </ActionLabel>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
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

  return (
    <PageFrame wide>
      <BackButton
        href="/department"
        label="กลับรายการงานของหน่วยงาน"
        breadcrumb={{ parent: "งานหน่วยงาน", current: ticket.ticketNumber }}
      />

      <header className="overflow-hidden rounded-lg border border-border border-l-4 border-l-primary bg-card">
        <div className="grid lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="grid content-between gap-4 p-5 sm:p-6">
            <div className="grid min-w-0 gap-2.5 [overflow-wrap:anywhere]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary">
                  <Building2 size={14} className="shrink-0" aria-hidden="true" />
                  <span>{ticket.myAssignment.departmentName}</span>
                </p>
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

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-border/70 pt-3.5 text-xs text-muted-foreground tabular-nums">
              <span className="inline-flex items-center gap-1.5">
                <MapPin size={14} className="shrink-0" aria-hidden="true" />
                {locationText}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Clock size={14} className="shrink-0" aria-hidden="true" />
                ยืนยันเมื่อ {formatThaiDateTime(ticket.confirmedAt)}
              </span>
              {ticket.resolvedAt && (
                <span className="inline-flex items-center gap-1.5 text-foreground">
                  <CheckCircle2
                    size={14}
                    className="shrink-0 text-[var(--color-success)]"
                    aria-hidden="true"
                  />
                  แก้ไขเสร็จเมื่อ {formatThaiDateTime(ticket.resolvedAt)}
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-col border-t border-border bg-muted/45 lg:border-t-0 lg:border-l">
            <dl className="grid grid-cols-2 divide-x divide-border border-b border-border">
              <div className="grid content-center gap-1 px-4 py-3.5">
                <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <FileText size={14} className="shrink-0" aria-hidden="true" />
                  รายงานที่ยืนยัน
                </dt>
                <dd className="text-2xl font-semibold text-foreground tabular-nums">
                  {ticket.confirmedReportCount}
                </dd>
              </div>
              <div className="grid content-center gap-1 px-4 py-3.5">
                <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Users size={14} className="shrink-0" aria-hidden="true" />
                  ผู้ได้รับผลกระทบ
                </dt>
                <dd className="text-2xl font-semibold text-foreground tabular-nums">
                  {ticket.affectedCount}
                </dd>
              </div>
            </dl>
            <div className="grid gap-2 p-4">
              {ticket.myAssignment.isCompleted ? (
                <Badge
                  variant="outline"
                  data-tone="success"
                  className="justify-center py-1.5 text-xs"
                >
                  <CheckCircle2 aria-hidden="true" />
                  หน่วยงานของคุณดำเนินการเสร็จแล้ว
                </Badge>
              ) : (
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Wrench size={14} className="shrink-0 text-primary" aria-hidden="true" />
                  <span>สถานะงานของหน่วยงาน: รอดำเนินการให้เสร็จสิ้น</span>
                </p>
              )}
              <Button asChild variant="outline" className="w-full justify-center">
                <Link href={`/tickets/${ticket.ticketNumber}`}>
                  เปิดรายละเอียดสาธารณะ
                  <ExternalLink aria-hidden="true" />
                </Link>
              </Button>
            </div>
          </div>
        </div>
      </header>
      {error && <ErrorNotice message={error} />}

      <TicketLifecycle status={ticket.status} />

      {active && (
        <section
          aria-label="การดำเนินงานของหน่วยงาน"
          className="campus-panel flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5"
        >
          <div className="grid gap-0.5">
            <h2 className="text-sm font-semibold text-foreground">ขั้นตอนถัดไปของหน่วยงาน</h2>
            <p className="text-xs text-muted-foreground">
              {canTransition
                ? ticket.status === "CONFIRMED"
                  ? "กดเริ่มดำเนินการเพื่อรับเรื่องเข้าสู่ขั้นตอนปฏิบัติงาน"
                  : "กดกลับมาดำเนินการเมื่อได้รับข้อมูลเพิ่มเติมจากผู้แจ้งแล้ว"
                : ticket.myAssignment.isCompleted
                  ? "หน่วยงานของคุณยืนยันเสร็จสิ้นแล้ว รอหน่วยงานอื่นที่เกี่ยวข้องดำเนินการต่อ"
                  : "บันทึกความคืบหน้าพร้อมแนบภาพหลักฐาน หรือยืนยันเสร็จสิ้นในส่วนของหน่วยงาน"}
            </p>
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
                <OperationDialog
                  ticket={ticket}
                  disabled={disabled || ticket.myAssignment.isCompleted}
                  complete
                  onUpdated={setTicket}
                  onConflict={reload}
                />
              </>
            )}
          </div>
        </section>
      )}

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

          <section className="campus-panel grid min-w-0 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/35 px-4 py-3 sm:px-5">
              <h2 className="text-base font-semibold text-foreground">รายละเอียดปัญหาและพิกัด</h2>
              <span className="font-mono text-xs text-muted-foreground tabular-nums">
                {ticket.location.lat.toFixed(5)}, {ticket.location.lng.toFixed(5)}
              </span>
            </div>
            <div className="grid gap-4 p-4 sm:p-5">
              <p className="text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] text-foreground">
                {ticket.summary}
              </p>
              <div className="grid gap-2.5 border-t border-border pt-4">
                <p className="flex items-start gap-1.5 text-sm font-medium text-foreground">
                  <MapPin
                    size={15}
                    className="mt-0.5 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <span>{locationText}</span>
                </p>
                <CampusMap point={ticket.location} />
              </div>
            </div>
          </section>

          <DepartmentAssignmentProgress
            departments={ticket.departments.map((item) => ({ ...item, name: item.departmentName }))}
          />
        </div>

        <div className="grid min-w-0 content-start gap-5">
          <LivePrivateThread ticketId={ticket.id} status={ticket.status} />
          <PublicActivityTimeline events={ticket.publicActivities} />
        </div>
      </div>
    </PageFrame>
  );
}
