"use client";

import { LivePrivateThread } from "@/features/tickets/components/PrivateThread";
import { LiveRequestInfo } from "@/features/tickets/components/TicketStatusActions";

import { useCallback, useId, useState } from "react";
import Link from "next/link";
import { Wrench } from "lucide-react";
import { toast } from "sonner";
import { BackButton } from "@/components/shared/BackButton";
import { CampusHeading } from "@/components/shared/CampusHeading";
import { ActionLabel, useActionFeedback } from "@/components/shared/ActionFeedback";
import { ErrorNotice, PageFrame } from "@/components/shared/Controls";
import { TextField } from "@/components/shared/FormControls";
import { EmptyState } from "@/components/shared/EmptyState";
import { SeverityBadge, StatusBadge } from "@/components/shared/Badges";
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
import { ImageUploader } from "@/features/reports";
import { ReportLoading, ReportLoadError } from "@/features/reports/components/ReporterAccess";
import {
  DepartmentAssignmentProgress,
  PublicActivityTimeline,
} from "@/features/tickets/components/TicketPanels";
import { useLiveSession } from "@/features/auth/LiveSession";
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
import type { ReportImage } from "@/types/domain";
import { DepartmentAccess, departmentError } from "../liveDepartment";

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
          live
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
  if (result.status === "loading") return <ReportLoading />;
  if (result.status === "error") {
    const error = result.error;
    if (error instanceof ApiError && (error.status === 404 || error.status === 403)) {
      const selfReported = error.status === 403 && error.code === "SEPARATION_OF_DUTIES_VIOLATION";
      return (
        <PageFrame>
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
    return <ReportLoadError error={error} reload={reload} />;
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
  const disabled = ticket.isSelfReported || !active;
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
    <PageFrame>
      <BackButton
        href="/department"
        label="กลับรายการงานของหน่วยงาน"
        breadcrumb={{ parent: "งานหน่วยงาน", current: ticket.ticketNumber }}
      />
      <CampusHeading
        title={ticket.title}
        context={ticket.myAssignment.departmentName}
        icon={Wrench}
        subtitle={ticket.location.locationName}
        badges={
          <>
            <span className="text-sm font-medium" translate="no">
              {ticket.ticketNumber}
            </span>
            <StatusBadge status={ticket.status} />
            <SeverityBadge level={ticket.severity} />
          </>
        }
      >
        <Button asChild variant="outline">
          <Link href={`/tickets/${ticket.ticketNumber}`}>เปิดรายละเอียดสาธารณะ</Link>
        </Button>
      </CampusHeading>
      {ticket.isSelfReported && <ErrorNotice message="คุณเป็นผู้แจ้งเรื่องนี้และไม่สามารถดำเนินงานได้" />}
      {error && <ErrorNotice message={error} />}
      <div>
        <LiveRequestInfo ticket={ticket} disabled={disabled} reload={reload} />
      </div>
      {canTransition && (
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={disabled || action.pending}
            onClick={() => void action.run(transition, () => undefined)}
          >
            <ActionLabel pending={action.pending}>
              {ticket.status === "CONFIRMED" ? "เริ่มดำเนินการ" : "กลับมาดำเนินการ"}
            </ActionLabel>
          </Button>
        </div>
      )}
      {ticket.status === "IN_PROGRESS" && (
        <div className="flex flex-wrap gap-2">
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
        </div>
      )}
      <div className="grid min-w-0 gap-4 md:grid-cols-2">
        <div className="grid min-w-0 content-start gap-4">
          <section className="campus-panel grid gap-2 p-4">
            <h2>รายละเอียดปัญหา</h2>
            <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{ticket.summary}</p>
          </section>
          {ticket.resolutionSummary && (
            <section className="campus-panel grid gap-2 p-4">
              <h2>สรุปการแก้ไข</h2>
              <p className="whitespace-pre-wrap">{ticket.resolutionSummary}</p>
            </section>
          )}
          <DepartmentAssignmentProgress
            departments={ticket.departments.map((item) => ({ ...item, name: item.departmentName }))}
          />
        </div>
        <div className="grid min-w-0 content-start gap-4">
          <LivePrivateThread ticketId={ticket.id} status={ticket.status} />
          <PublicActivityTimeline events={ticket.publicActivities} />
        </div>
      </div>
    </PageFrame>
  );
}
