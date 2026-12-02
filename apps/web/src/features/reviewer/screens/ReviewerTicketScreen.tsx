"use client";

import { ReviewerAccess } from "../liveReviewer";
import { LiveReviewerTicket } from "./LiveReviewerTicket";
import { DepartmentManager } from "../components/TicketReviewControls";

import Link from "next/link";
import { BackButton } from "@/components/shared/BackButton";
import { ClipboardCheck, ExternalLink, MapPin } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { TicketLifecycle } from "@/features/tickets/components/TicketLifecycle";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  AccessNotice,
  Choice,
  ErrorNotice,
  labelOptions,
  namedOptions,
  PageFrame,
} from "@/components/shared/Controls";
import { MultiChoice, TextField } from "@/components/shared/FormControls";
import { EmptyState } from "@/components/shared/EmptyState";
import { SeverityBadge, severityLabels, StatusBadge } from "@/components/shared/Badges";
import { SoDGuardBanner } from "@/components/shared/SoDGuardBanner";
import { DepartmentProgress, PrivateThread, TicketStatusActions } from "@/features/tickets";
import {
  canReviewOrManageTicket,
  isActiveTicket,
  isExclusiveAdmin,
} from "@/lib/domain/permissions";
import { usePrototype } from "@/lib/store/PrototypeStore";
import type { StoreAction } from "@/lib/store/mutations";
import type { Severity, Ticket } from "@/types/domain";

function Reevaluation({ ticket, disabled }: { ticket: Ticket; disabled: boolean }) {
  const { state, dispatch } = usePrototype();
  const [manual, setManual] = useState(false);
  const [warning, setWarning] = useState<"apply" | "manual" | null>(null);
  const [title, setTitle] = useState(ticket.title);
  const [summary, setSummary] = useState(ticket.summary);
  const [severity, setSeverity] = useState(ticket.severity);
  const [departments, setDepartments] = useState(
    ticket.departments.map((item) => item.departmentId),
  );
  const [error, setError] = useState("");
  const run = ticket.pendingReevaluation;
  if (!run || run.isReviewed) return null;
  async function save(
    resolution: Extract<StoreAction, { type: "reevaluate" }>["resolution"],
    confirmed = false,
  ) {
    if (resolution === "manual" && !departments.length) {
      setError("กรุณาเลือกหน่วยงานอย่างน้อย 1 แห่ง");
      return;
    }
    const ids =
      resolution === "manual" ? departments : ticket.pendingReevaluation?.recommendedDepartmentIds;
    if (
      !confirmed &&
      resolution !== "keep" &&
      ids?.length &&
      ids.every((id) =>
        ticket.departments.some(
          (assignment) => assignment.departmentId === id && assignment.isCompleted,
        ),
      )
    ) {
      setWarning(resolution);
      return;
    }
    const result = await dispatch({
      type: "reevaluate",
      id: ticket.id,
      resolution,
      title,
      summary,
      severity,
      departmentIds: departments,
    });
    if (result.ok) toast.success("บันทึกผลทบทวนแล้ว");
    else setError(result.message);
  }
  const names = (ids: string[]) =>
    ids.map((id) => state?.departments.find((item) => item.id === id)?.name ?? id).join(" · ");
  return (
    <section className="grid gap-3 rounded-lg border bg-muted p-4">
      <h2>รอทบทวนผลวิเคราะห์ AI จำลอง</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="min-w-0 rounded-md border bg-card p-3 wrap-anywhere">
          <h3 className="font-semibold">ข้อมูลปัจจุบัน</h3>
          <p>{ticket.title}</p>
          <p className="whitespace-pre-wrap">{ticket.summary}</p>
          <SeverityBadge level={ticket.severity} />
          <p>{names(ticket.departments.map((item) => item.departmentId))}</p>
        </div>
        <div className="min-w-0 rounded-md border bg-card p-3 wrap-anywhere">
          <h3 className="font-semibold">ข้อเสนอแนะใหม่</h3>
          {run.status === "FAILED" ? (
            <p>{run.rationale}</p>
          ) : (
            <>
              <p>{run.suggestedTitle}</p>
              <p className="whitespace-pre-wrap">{run.suggestedSummary}</p>
              {run.suggestedSeverity && <SeverityBadge level={run.suggestedSeverity} />}
              <p>{names(run.recommendedDepartmentIds)}</p>
            </>
          )}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button disabled={disabled || run.status !== "COMPLETED"} onClick={() => save("apply")}>
          นำข้อเสนอแนะไปใช้
        </Button>
        <Button disabled={disabled} onClick={() => setManual(!manual)} variant="outline">
          แก้ไขเอง
        </Button>
        <Button disabled={disabled} onClick={() => save("keep")} variant="outline">
          คงข้อมูลเดิมไว้
        </Button>
      </div>
      {manual && (
        <div className="grid gap-3">
          <TextField label="ชื่อเรื่อง" value={title} onChange={setTitle} />
          <TextField label="สรุปเรื่อง" value={summary} onChange={setSummary} multiline />
          <Choice
            label="ระดับความรุนแรง"
            value={severity}
            options={labelOptions(severityLabels)}
            onChange={(value) => setSeverity(value as Severity)}
          />
          <MultiChoice
            legend="หน่วยงานที่รับผิดชอบสำหรับผลทบทวน"
            options={namedOptions(
              state?.departments.filter((item) => item.isActive || departments.includes(item.id)) ??
                [],
            )}
            selected={departments}
            onChange={setDepartments}
          />
          <Button className="justify-self-start" disabled={disabled} onClick={() => save("manual")}>
            บันทึกข้อมูลที่ทบทวน
          </Button>
        </div>
      )}
      {error && <ErrorNotice message={error} />}
      <AlertDialog
        open={warning !== null}
        onOpenChange={(open) => {
          if (!open) setWarning(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>ระบบจะเปลี่ยนสถานะเป็นแก้ไขเสร็จแล้ว</AlertDialogTitle>
            <AlertDialogDescription>
              หน่วยงานที่เหลือทั้งหมดดำเนินการเสร็จแล้ว ระบบจะเปลี่ยนสถานะเป็นแก้ไขเสร็จแล้วทันที
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>กลับ</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (warning) save(warning, true);
              }}
            >
              ยืนยันผลทบทวน
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

function PrototypeReviewerTicket({ ticketNumber }: { ticketNumber: string }) {
  const { state, user, dispatch } = usePrototype();
  if (!state || !user?.roles.includes("REVIEWER") || isExclusiveAdmin(user))
    return <AccessNotice loggedIn={!!user} path={`/reviewer/tickets/${ticketNumber}`} />;
  const ticket = state.tickets.find((item) => item.ticketNumber === ticketNumber);
  if (!ticket)
    return (
      <PageFrame>
        <BackButton href="/reviewer" label="กลับคิวตรวจสอบ" />
        <EmptyState title="ไม่พบเรื่องที่ระบุ" />
      </PageFrame>
    );
  const guard = canReviewOrManageTicket(user, ticket, state.reports);
  const active = isActiveTicket(ticket.status);
  const disabled = !guard.allowed || !active;
  const reports = state.reports.filter(
    (item) => item.ticketId === ticket.id && item.status === "CONFIRMED",
  );
  const categoryName =
    state.categories.find((item) => item.id === ticket.categoryId)?.name ?? "ไม่ระบุประเภท";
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
      <header className="overflow-hidden rounded-lg border border-border border-l-4 border-l-primary bg-card">
        <div className="grid lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="grid content-between gap-4 p-5 sm:p-6">
            <div className="grid min-w-0 gap-2.5 [overflow-wrap:anywhere]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary">
                  <ClipboardCheck size={14} className="shrink-0" aria-hidden="true" />
                  <span>รายละเอียดเรื่อง (ผู้ตรวจสอบ)</span>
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
                </div>
              </div>
              <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[1.75rem] sm:leading-snug">
                {ticket.title}
              </h1>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-border/70 pt-3.5 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <MapPin size={14} className="shrink-0" aria-hidden="true" />
                {locationText}
              </span>
              <span>ประเภท: {categoryName}</span>
            </div>
          </div>
          <div className="flex flex-col justify-between gap-3 border-t border-border bg-muted/45 p-4 lg:border-t-0 lg:border-l">
            <p className="text-xs text-muted-foreground tabular-nums">
              รายงานที่ยืนยันแล้ว {reports.length} รายงาน
            </p>
            <Button asChild variant="outline" className="w-full justify-center">
              <Link href={`/tickets/${ticket.ticketNumber}`}>
                เปิดรายละเอียดสาธารณะ
                <ExternalLink aria-hidden="true" />
              </Link>
            </Button>
          </div>
        </div>
      </header>
      {!guard.allowed && <SoDGuardBanner reason={guard.reason} />}
      {!active && (
        <p className="rounded-lg border border-border bg-card p-3.5 text-sm">
          เรื่องนี้สิ้นสุดแล้ว รายละเอียดการดำเนินงานแสดงในหน้าสาธารณะ
        </p>
      )}
      <TicketLifecycle status={ticket.status} />
      <section className="campus-panel grid min-w-0 gap-3 p-4 sm:p-5">
        <h2 className="text-base font-semibold">สรุปปัญหา</h2>
        <p className="whitespace-pre-wrap text-sm leading-relaxed wrap-anywhere">
          {ticket.summary}
        </p>
      </section>
      <TicketStatusActions ticket={ticket} disabled={disabled} workspace="reviewer" />
      <Reevaluation
        key={ticket.pendingReevaluation?.id ?? ticket.id}
        ticket={ticket}
        disabled={disabled}
      />
      <div className="grid min-w-0 gap-4 md:grid-cols-2">
        <div className="grid min-w-0 content-start gap-4">
          <DepartmentProgress ticket={ticket} />
          {active && (
            <DepartmentManager
              key={`${user.id}:${ticket.departments.map((item) => item.departmentId).join(",")}`}
              assignments={ticket.departments}
              departments={state.departments}
              disabled={disabled}
              save={async (ids) => {
                const result = await dispatch({ type: "departments", id: ticket.id, ids });
                return result.ok ? {} : { error: result.message };
              }}
            />
          )}
        </div>
        <div className="grid min-w-0 content-start gap-4">
          <section className="grid gap-2 rounded-lg border bg-card p-4">
            <h2>รายงานที่ยืนยันแล้ว</h2>
            {reports.map((report) => (
              <div key={report.id} className="grid gap-2 border-b pb-2 last:border-0">
                <p className="font-mono text-xs text-muted-foreground tabular-nums">
                  {report.reportNumber}
                </p>
                <h3>{report.aiGeneratedTitle ?? report.title}</h3>
                {report.location && (
                  <p className="text-sm text-muted-foreground wrap-anywhere">
                    {[report.location.locationName, report.location.detailNote]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                )}
                <p className="whitespace-pre-wrap text-sm wrap-anywhere">{report.description}</p>
              </div>
            ))}
          </section>
          <PrivateThread key={user.id} ticket={ticket} />
        </div>
      </div>
    </PageFrame>
  );
}

export default function ReviewerTicketScreen({ ticketNumber }: { ticketNumber: string }) {
  return (
    <ReviewerAccess
      path={`/reviewer/tickets/${ticketNumber}`}
      live={(userId) => <LiveReviewerTicket ticketNumber={ticketNumber} key={userId} />}
      prototype={<PrototypeReviewerTicket ticketNumber={ticketNumber} />}
    />
  );
}
