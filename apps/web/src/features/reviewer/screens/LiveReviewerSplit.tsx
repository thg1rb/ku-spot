"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { Bot, FilePlus2, FileText, GitBranch, MapPin, RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { BackButton } from "@/components/shared/BackButton";
import { SeverityBadge, StatusBadge, severityLabels } from "@/components/shared/Badges";
import { Choice, labelOptions, namedOptions, PageFrame } from "@/components/shared/Controls";
import { TextField } from "@/components/shared/FormControls";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { EvidenceGallery } from "@/features/reports/components/EvidenceGallery";
import { ApiError } from "@/lib/api/client";
import { getPublicMasterData } from "@/lib/api/masterdata";
import {
  getReviewerTicket,
  previewSplitReviewerTicket,
  splitReviewerTicket,
  type SplitPreview,
} from "@/lib/api/reviewer";
import { useApiResource } from "@/lib/api/useApiResource";
import { isActiveTicket } from "@/lib/domain/permissions";
import { isSeverity } from "@/lib/domain/validation";
import type { Severity } from "@/types/domain";
import { ConfirmedReportMetadata } from "../components/ConfirmedReportMetadata";
import { ReviewDepartmentPicker } from "../components/ReviewDepartmentPicker";
import {
  ReviewerError,
  ReviewerNotFound,
  ReviewerSelfReportedAccessDenied,
  reviewerErrorIs,
  reviewerErrorMessage,
  reviewerImages,
  validReviewerNumber,
} from "../liveReviewer";

const remainingHint = "ต้องเหลืออย่างน้อย 1 รายงานในเรื่องเดิม";

const sourceConflictCodes = [
  "NOT_FOUND",
  "TICKET_IS_FINAL",
  "SEPARATION_OF_DUTIES_VIOLATION",
  "LAST_REPORT_REMAINING_REQUIRED",
  "VALIDATION_ERROR",
];

export function LiveReviewerSplit({ ticketNumber }: { ticketNumber: string }) {
  const router = useRouter();
  const validNumber = validReviewerNumber(ticketNumber, "TKT");
  const sourcePath = `/reviewer/tickets/${ticketNumber}`;
  const resource = useApiResource(
    useCallback((signal: AbortSignal) => getReviewerTicket(ticketNumber, signal), [ticketNumber]),
    validNumber,
  );
  const master = useApiResource(getPublicMasterData, validNumber);
  const ticket =
    resource.result.status === "ready" ? resource.result.value : resource.previousValue;
  const active = !!ticket && !ticket.isSelfReported && isActiveTicket(ticket.status);

  const [selection, setSelection] = useState<string[]>([]);
  const [primary, setPrimary] = useState("");
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [category, setCategory] = useState("");
  const [severity, setSeverity] = useState<Severity | "">("");
  const [departments, setDepartments] = useState<string[]>([]);
  const [preview, setPreview] = useState<
    { key: string } & (
      | { status: "loading" }
      | { status: "ready"; data: SplitPreview }
      | { status: "error"; unavailable: boolean; message: string }
    )
  >();
  const writing = useRef(false);
  const request = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => () => request.current?.abort(), []);

  const reports = ticket?.reports ?? [];
  const selected = selection
    .filter((id) => reports.some((item) => item.id === id))
    .slice(0, Math.max(0, reports.length - 1));
  const primaryID = selected.includes(primary) ? primary : (selected[0] ?? "");
  const primaryReport = reports.find((report) => report.id === primaryID);
  const remainingCount = reports.length - selected.length;
  const selectionKey = JSON.stringify([ticket?.reevaluationRevision, selected]);
  const currentPreview = preview?.key === selectionKey ? preview : undefined;
  const references = master.result.status === "ready" ? master.result.value : undefined;
  const categories = references?.categories.filter((item) => item.isActive) ?? [];
  const activeDepartments = references?.departments.filter((item) => item.isActive) ?? [];
  const advice = currentPreview?.status === "ready" ? currentPreview.data : undefined;
  const suggestedCategory = categories.find((item) => item.id === advice?.suggestedCategoryId);
  const suggestedDepartments = activeDepartments.filter((item) =>
    advice?.recommendedDepartmentIds.includes(item.id),
  );
  const titleLength = Array.from(title.trim()).length;
  const summaryLength = Array.from(summary.trim()).length;
  const valid =
    active &&
    resource.result.status === "ready" &&
    !!primaryID &&
    titleLength > 0 &&
    titleLength <= 200 &&
    summaryLength > 0 &&
    summaryLength <= 5000 &&
    !!severity &&
    categories.some((item) => item.id === category) &&
    departments.length > 0 &&
    departments.every((id) => activeDepartments.some((item) => item.id === id));

  function toggle(id: string) {
    request.current?.abort();
    setPreview(undefined);
    setError("");
    const next = selected.includes(id) ? selected.filter((item) => item !== id) : [...selected, id];
    setSelection(next);
    setPrimary(next.includes(primaryID) ? primaryID : (next[0] ?? ""));
  }

  function reloadSource() {
    request.current?.abort();
    setPreview(undefined);
    setSelection([]);
    setPrimary("");
    resource.reload();
  }

  async function loadPreview() {
    if (
      !ticket ||
      writing.current ||
      resource.result.status !== "ready" ||
      selected.length === 0 ||
      currentPreview?.status === "loading"
    )
      return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setPreview({ key: selectionKey, status: "loading" });
    try {
      const data = await previewSplitReviewerTicket(ticket.id, selected, controller.signal);
      if (!controller.signal.aborted) setPreview({ key: selectionKey, status: "ready", data });
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (sourceConflictCodes.some((code) => reviewerErrorIs(cause, code))) {
        setError(reviewerErrorMessage(cause));
        reloadSource();
        return;
      }
      const unavailable =
        !(cause instanceof ApiError) || reviewerErrorIs(cause, "SERVICE_UNAVAILABLE");
      setPreview({
        key: selectionKey,
        status: "error",
        unavailable,
        message: reviewerErrorMessage(cause),
      });
    }
  }

  function applySuggestion(data: SplitPreview) {
    if (!references || writing.current) return;
    setTitle(data.suggestedTitle);
    setSummary(data.suggestedSummary);
    setSeverity(data.suggestedSeverity);
    if (
      data.suggestedCategoryId &&
      categories.some((item) => item.id === data.suggestedCategoryId)
    ) {
      setCategory(data.suggestedCategoryId);
    }
    const suggestedDepartments = data.recommendedDepartmentIds.filter((id) =>
      activeDepartments.some((item) => item.id === id),
    );
    if (suggestedDepartments.length > 0) setDepartments(suggestedDepartments);
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ticket || !valid || !severity || busy || writing.current) return;
    writing.current = true;
    request.current?.abort();
    setPreview(undefined);
    setBusy(true);
    setError("");
    try {
      const result = await splitReviewerTicket(ticket.id, {
        reportIds: selected,
        primaryLocationReportId: primaryID,
        title: title.trim(),
        summary: summary.trim(),
        categoryId: category,
        severity,
        departmentIds: departments,
      });
      toast.success(`สร้างเรื่อง ${result.newTicketNumber} แล้ว`, {
        action: { label: "กลับเรื่องเดิม", onClick: () => router.push(sourcePath) },
      });
      router.push(`/reviewer/tickets/${result.newTicketNumber}`);
    } catch (cause) {
      if (sourceConflictCodes.some((code) => reviewerErrorIs(cause, code))) reloadSource();
      if (
        ["CATEGORY_UNAVAILABLE", "DEPARTMENT_UNAVAILABLE"].some((code) =>
          reviewerErrorIs(cause, code),
        )
      )
        master.reload();
      setError(reviewerErrorMessage(cause));
      setBusy(false);
    } finally {
      writing.current = false;
    }
  }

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

  return (
    <PageFrame wide>
      <BackButton
        href={sourcePath}
        label="กลับเรื่องเดิม"
        breadcrumb={{ parent: ticket.ticketNumber, current: "แยกรายงาน" }}
      />
      <header className="overflow-hidden rounded-lg border border-border border-l-4 border-l-primary bg-card">
        <div className="grid lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="grid min-w-0 gap-3 p-5 sm:p-6">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-primary">
              <GitBranch className="size-4" aria-hidden="true" /> จัดการกลุ่มรายงาน
            </p>
            <h1 className="text-2xl font-semibold tracking-tight sm:text-[1.75rem]">
              แยกเป็นเรื่องใหม่
            </h1>
            <p className="text-sm leading-relaxed text-muted-foreground">
              เลือกรายงานที่เป็นคนละปัญหากับเรื่องเดิม แล้วกำหนดรายละเอียดและหน่วยงานสำหรับเรื่องใหม่
            </p>
            <div className="grid gap-1.5 border-t border-border/70 pt-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="outline" className="font-mono tabular-nums" translate="no">
                  {ticket.ticketNumber}
                </Badge>
                <StatusBadge status={ticket.status} />
                <SeverityBadge level={ticket.severity} />
              </div>
              <p className="font-semibold leading-snug wrap-anywhere">{ticket.title}</p>
              <LocationLine location={ticket.location.locationName} />
            </div>
          </div>
          <dl className="grid grid-cols-2 divide-x divide-border border-t border-border bg-muted/45 lg:border-t-0 lg:border-l">
            <div className="grid content-center gap-1 p-4">
              <dt className="text-xs leading-relaxed text-muted-foreground">คงเหลือในเรื่องเดิม</dt>
              <dd className="font-semibold tabular-nums">
                <span className="text-2xl">{remainingCount}</span> รายงาน
              </dd>
              <dd className="text-xs text-muted-foreground">อย่างน้อย 1 รายงาน</dd>
            </div>
            <div className="grid content-center gap-1 p-4">
              <dt className="text-xs leading-relaxed text-muted-foreground">แยกไปเรื่องใหม่</dt>
              <dd
                data-selected={selected.length > 0}
                className="font-semibold tabular-nums data-[selected=true]:text-primary"
              >
                <span className="text-2xl">{selected.length}</span> รายงาน
              </dd>
            </div>
          </dl>
        </div>
      </header>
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
            <fieldset
              disabled={busy}
              className="campus-panel grid min-w-0 content-start overflow-hidden"
            >
              <legend className="sr-only">เลือกรายงานที่จะแยก</legend>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/35 px-4 py-3 sm:px-5">
                <h2 className="flex items-center gap-2 font-semibold">
                  <FileText className="size-4 text-primary" aria-hidden="true" />
                  เลือกรายงานที่จะแยก
                </h2>
                <Badge variant="outline" aria-live="polite" className="tabular-nums">
                  เลือกแล้ว {selected.length} / {reports.length - 1} สูงสุด
                </Badge>
              </div>
              <div className="grid gap-3 p-4 sm:p-5">
                <p className="rounded-md border border-border bg-muted/35 p-3 text-xs leading-relaxed text-muted-foreground">
                  {remainingHint} เรื่องใหม่จะใช้พิกัดและสถานที่จากรายงานที่เลือกเป็นหลัก
                </p>
                {reports.map((report) => {
                  const checked = selected.includes(report.id);
                  const atLimit = !checked && selected.length >= reports.length - 1;
                  return (
                    <article
                      key={report.id}
                      data-selected={checked}
                      data-locked={atLimit}
                      className="grid min-w-0 gap-2 rounded-md border border-border bg-card p-3 transition-colors hover:border-(--color-border-strong) data-[locked=true]:bg-muted/40 data-[locked=true]:opacity-85 data-[selected=true]:border-primary data-[selected=true]:border-l-4 data-[selected=true]:bg-(--color-brand-soft)/35"
                    >
                      <label className="flex min-h-11 cursor-pointer items-start gap-3 has-[:disabled]:cursor-default">
                        <input
                          type="checkbox"
                          aria-label={`${report.reportNumber} ${report.aiGeneratedTitle ?? report.title}`}
                          checked={checked}
                          disabled={atLimit}
                          onChange={() => toggle(report.id)}
                          className="mt-1 size-4 shrink-0 accent-primary"
                        />
                        <span className="grid min-w-0 gap-1.5 text-start">
                          <ConfirmedReportMetadata report={report} />
                          <span className="text-sm font-semibold leading-snug wrap-anywhere">
                            {report.aiGeneratedTitle ?? report.title}
                          </span>
                        </span>
                      </label>
                      <LocationLine
                        location={report.location.locationName}
                        detailNote={report.location.detailNote}
                      />
                      <p className="whitespace-pre-wrap text-sm leading-relaxed wrap-anywhere">
                        {report.description}
                      </p>
                      {atLimit && (
                        <Badge variant="outline" className="max-w-full whitespace-normal">
                          คงไว้ในเรื่องเดิม · ต้องเหลืออย่างน้อย 1 รายงาน
                        </Badge>
                      )}
                      {checked && (
                        <>
                          {report.images.length > 0 && (
                            <EvidenceGallery images={reviewerImages(report.images)} />
                          )}
                          <label className="flex min-h-11 w-fit cursor-pointer items-center gap-2 rounded-full border border-border px-3 text-sm leading-relaxed has-[:checked]:border-primary has-[:checked]:bg-card has-[:checked]:font-medium has-[:checked]:text-primary">
                            <input
                              type="radio"
                              name="primary-location"
                              checked={primaryID === report.id}
                              onChange={() => setPrimary(report.id)}
                              className="accent-primary"
                            />
                            <MapPin className="size-4 shrink-0" aria-hidden="true" />
                            ใช้พิกัด/สถานที่นี้เป็นหลัก
                            <span className="sr-only"> {report.reportNumber}</span>
                          </label>
                        </>
                      )}
                    </article>
                  );
                })}
              </div>
            </fieldset>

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
                <div className="grid gap-3 rounded-lg border border-border bg-muted/35 p-4">
                  <div>
                    <h3 className="flex items-center gap-2 text-sm font-semibold">
                      <Bot className="size-4 shrink-0 text-primary" aria-hidden="true" />
                      ให้ AI ช่วยสรุปข้อมูลเรื่องใหม่
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      ตรวจสอบและแก้ไขคำแนะนำก่อนยืนยันแยกรายงาน
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11 w-fit whitespace-normal"
                    disabled={
                      busy ||
                      resource.isRefreshing ||
                      selected.length === 0 ||
                      currentPreview?.status === "loading"
                    }
                    onClick={() => void loadPreview()}
                  >
                    {currentPreview?.status === "loading" && (
                      <RefreshCw className="motion-safe:animate-spin" aria-hidden="true" />
                    )}
                    {currentPreview?.status === "loading"
                      ? "กำลังสรุปรายงาน…"
                      : "ให้ AI ช่วยสรุปจากรายงานที่เลือก"}
                  </Button>
                  {currentPreview?.status === "error" && (
                    <Alert data-tone={currentPreview.unavailable ? "warning" : "danger"}>
                      <AlertTitle>
                        {currentPreview.unavailable
                          ? "AI ยังสรุปรายงานชุดนี้ไม่ได้"
                          : "สร้างคำแนะนำไม่สำเร็จ"}
                      </AlertTitle>
                      <AlertDescription>
                        {currentPreview.unavailable
                          ? "กรอกข้อมูลด้วยตนเองและแยกรายงานต่อได้"
                          : `${currentPreview.message} กรอกข้อมูลด้วยตนเองและแยกรายงานต่อได้`}
                      </AlertDescription>
                    </Alert>
                  )}
                  {currentPreview?.status === "ready" && (
                    <div
                      className="grid min-w-0 gap-2 rounded-md border border-(--color-brand-border) bg-card p-3.5 text-sm leading-relaxed wrap-anywhere"
                      aria-live="polite"
                    >
                      <p className="font-semibold">{currentPreview.data.suggestedTitle}</p>
                      <p className="whitespace-pre-wrap">{currentPreview.data.suggestedSummary}</p>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <SeverityBadge level={currentPreview.data.suggestedSeverity} />
                        {currentPreview.data.severityConfidence !== null && (
                          <Badge variant="outline" className="tabular-nums">
                            ความมั่นใจ {Math.round(currentPreview.data.severityConfidence * 100)}%
                          </Badge>
                        )}
                        {suggestedCategory && (
                          <Badge variant="outline" className="max-w-full whitespace-normal">
                            ประเภทปัญหา {suggestedCategory.name}
                          </Badge>
                        )}
                        {suggestedDepartments.map((item) => (
                          <Badge
                            key={item.id}
                            variant="outline"
                            className="max-w-full whitespace-normal"
                          >
                            หน่วยงานที่แนะนำ {item.name}
                          </Badge>
                        ))}
                      </div>
                      {currentPreview.data.rationale && (
                        <p className="border-t border-border/70 pt-2 text-muted-foreground">
                          {currentPreview.data.rationale}
                        </p>
                      )}
                      <Button
                        type="button"
                        variant="outline"
                        className="min-h-11 w-fit"
                        disabled={busy || !references}
                        onClick={() => applySuggestion(currentPreview.data)}
                      >
                        ใช้คำแนะนำ
                      </Button>
                    </div>
                  )}
                </div>
                {master.result.status === "loading" && (
                  <Skeleton role="status" aria-label="กำลังโหลดข้อมูลอ้างอิง" className="h-12" />
                )}
                {master.result.status === "error" && (
                  <ReviewerError
                    message={reviewerErrorMessage(master.result.error)}
                    retry={master.reload}
                  />
                )}
                {primaryReport && (
                  <div className="grid gap-1 rounded-md border border-border bg-muted/30 px-3.5 py-2.5">
                    <p className="text-xs font-semibold leading-relaxed">
                      พิกัดและสถานที่ของเรื่องใหม่ (จาก{" "}
                      <span className="font-mono" translate="no">
                        {primaryReport.reportNumber}
                      </span>
                      )
                    </p>
                    <LocationLine
                      location={primaryReport.location.locationName}
                      detailNote={primaryReport.location.detailNote}
                    />
                  </div>
                )}
                <FieldGroup>
                  <CountedField
                    label="ชื่อเรื่อง (1–200 ตัวอักษร)"
                    required
                    disabled={busy}
                    length={titleLength}
                    limit={200}
                    value={title}
                    onChange={setTitle}
                  />
                  <CountedField
                    label="สรุปปัญหา (1–5000 ตัวอักษร)"
                    required
                    multiline
                    disabled={busy}
                    length={summaryLength}
                    limit={5000}
                    value={summary}
                    onChange={setSummary}
                  />
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Choice
                      label="ประเภทปัญหา"
                      searchable
                      value={category}
                      options={namedOptions(categories)}
                      disabled={busy || !references}
                      onChange={setCategory}
                    />
                    <Choice
                      label="ระดับความรุนแรง"
                      value={severity}
                      options={labelOptions(severityLabels)}
                      disabled={busy}
                      onChange={(value) => {
                        if (isSeverity(value)) setSeverity(value);
                      }}
                    />
                  </div>
                  <ReviewDepartmentPicker
                    label="หน่วยงานที่รับผิดชอบ"
                    options={activeDepartments}
                    selected={departments}
                    disabled={busy || !references}
                    onChange={setDepartments}
                  />
                </FieldGroup>
              </div>
            </section>
          </div>
          <footer className="sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card/98 p-4 shadow-sm">
            <div className="grid gap-1">
              <p className="text-sm font-medium leading-relaxed tabular-nums">
                แยก {selected.length} รายงานไปยังเรื่องใหม่ · คงเหลือ {remainingCount} รายงานใน{" "}
                <span className="font-mono" translate="no">
                  {ticket.ticketNumber}
                </span>
              </p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                ระบบจะประเมินเรื่องเดิมใหม่และแจ้งผู้ส่งรายงานทางอีเมล
              </p>
              {!valid && (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {selected.length === 0
                    ? "เลือกรายงานอย่างน้อย 1 รายงาน"
                    : "กรอกข้อมูลเรื่องใหม่ให้ครบก่อนยืนยัน"}
                </p>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {busy ? (
                <Button type="button" variant="outline" className="min-h-11" disabled>
                  ยกเลิก
                </Button>
              ) : (
                <Button asChild variant="outline" className="min-h-11">
                  <Link href={sourcePath}>ยกเลิก</Link>
                </Button>
              )}
              <Button type="submit" disabled={!valid || busy} className="min-h-11">
                {busy ? "กำลังแยกรายงาน…" : "ยืนยันแยกเป็นเรื่องใหม่"}
              </Button>
            </div>
          </footer>
        </form>
      )}
    </PageFrame>
  );
}

function LocationLine({ location, detailNote }: { location: string; detailNote?: string | null }) {
  const text = [location, detailNote].filter(Boolean).join(" · ");
  if (!text) return null;
  return (
    <p className="flex items-start gap-1.5 text-xs leading-relaxed text-muted-foreground wrap-anywhere">
      <MapPin className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      <span>{text}</span>
    </p>
  );
}

function CountedField({
  length,
  limit,
  ...field
}: Omit<React.ComponentProps<typeof TextField>, "invalid" | "describedBy"> & {
  length: number;
  limit: number;
}) {
  const counterID = useId();
  return (
    <div className="grid min-w-0 gap-1">
      <TextField {...field} invalid={length > limit} describedBy={counterID} />
      <p
        id={counterID}
        data-invalid={length > limit}
        className="text-end text-xs text-muted-foreground tabular-nums data-[invalid=true]:text-destructive"
      >
        {length}/{limit}
      </p>
    </div>
  );
}
