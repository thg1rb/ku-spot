"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { BackButton } from "@/components/shared/BackButton";
import { severityLabels } from "@/components/shared/Badges";
import { Choice, labelOptions, namedOptions, PageFrame } from "@/components/shared/Controls";
import { TextField } from "@/components/shared/FormControls";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
  const active = !!ticket && isActiveTicket(ticket.status);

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
  if (!ticket) {
    return (
      <PageFrame wide>
        <div role="status" aria-label="กำลังโหลดเรื่อง" className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-80" />
          <Skeleton className="h-80" />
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
      <h1 className="text-2xl font-semibold">แยกเป็นเรื่องใหม่</h1>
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
          <div className="grid items-start gap-5 lg:grid-cols-2">
            <fieldset disabled={busy} className="campus-panel grid min-w-0 gap-3 p-4">
              <legend className="sr-only">เลือกรายงานที่จะแยก</legend>
              <h2 className="font-semibold">เลือกรายงานที่จะแยก</h2>
              <p aria-live="polite" className="text-sm text-muted-foreground">
                เลือกแล้ว {selected.length} จาก {reports.length} รายงาน ({remainingHint})
              </p>
              {reports.map((report) => {
                const checked = selected.includes(report.id);
                const atLimit = !checked && selected.length >= reports.length - 1;
                return (
                  <article
                    key={report.id}
                    className="grid gap-2 rounded-md border border-border p-3"
                  >
                    <label className="flex min-h-11 cursor-pointer items-center gap-3">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={atLimit}
                        onChange={() => toggle(report.id)}
                        className="size-4 shrink-0 accent-primary"
                      />
                      <span className="grid min-w-0 text-start">
                        <span className="font-mono text-xs">{report.reportNumber}</span>
                        <span className="text-sm font-medium [overflow-wrap:anywhere]">
                          {report.aiGeneratedTitle ?? report.title}
                        </span>
                      </span>
                    </label>
                    <p className="text-sm text-muted-foreground">
                      {[report.location.locationName, report.location.detailNote]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    <p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">
                      {report.description}
                    </p>
                    {atLimit && <p className="text-xs text-muted-foreground">{remainingHint}</p>}
                    {checked && (
                      <>
                        <EvidenceGallery images={reviewerImages(report.images)} />
                        <label className="flex min-h-11 w-fit cursor-pointer items-center gap-2 rounded-full border border-border px-3 text-sm has-[:checked]:border-primary">
                          <input
                            type="radio"
                            name="primary-location"
                            checked={primaryID === report.id}
                            onChange={() => setPrimary(report.id)}
                            className="accent-primary"
                          />
                          ใช้พิกัด/สถานที่นี้เป็นหลัก
                          <span className="sr-only"> {report.reportNumber}</span>
                        </label>
                      </>
                    )}
                  </article>
                );
              })}
            </fieldset>

            <section className="campus-panel grid min-w-0 gap-4 p-4">
              <h2 className="font-semibold">รายละเอียดเรื่องใหม่</h2>
              <div className="grid gap-2 rounded-md border border-border bg-surface-subtle p-3">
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
                  {currentPreview?.status === "loading"
                    ? "กำลังสรุปรายงาน…"
                    : "ให้ AI ช่วยสรุปจากรายงานที่เลือก"}
                </Button>
                {currentPreview?.status === "error" && (
                  <Alert data-tone={currentPreview.unavailable ? "warning" : "danger"}>
                    <AlertTitle>
                      {currentPreview.unavailable ? "AI ยังสรุปรายงานชุดนี้ไม่ได้" : "สร้างคำแนะนำไม่สำเร็จ"}
                    </AlertTitle>
                    <AlertDescription>
                      {currentPreview.unavailable
                        ? "กรอกข้อมูลด้วยตนเองและแยกรายงานต่อได้"
                        : currentPreview.message}
                    </AlertDescription>
                  </Alert>
                )}
                {currentPreview?.status === "ready" && (
                  <div className="grid gap-2 text-sm" aria-live="polite">
                    <p className="font-medium">{currentPreview.data.suggestedTitle}</p>
                    <p className="whitespace-pre-wrap">{currentPreview.data.suggestedSummary}</p>
                    <p>
                      ระดับความรุนแรง {severityLabels[currentPreview.data.suggestedSeverity]}
                      {currentPreview.data.severityConfidence !== null && (
                        <> · ความมั่นใจ {Math.round(currentPreview.data.severityConfidence * 100)}%</>
                      )}
                    </p>
                    {suggestedCategory && <p>ประเภทปัญหา {suggestedCategory.name}</p>}
                    {suggestedDepartments.length > 0 && (
                      <p>
                        หน่วยงานที่แนะนำ {suggestedDepartments.map((item) => item.name).join(", ")}
                      </p>
                    )}
                    {currentPreview.data.rationale && <p>{currentPreview.data.rationale}</p>}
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
              <FieldGroup>
                <TextField
                  label="ชื่อเรื่อง (1–200 ตัวอักษร)"
                  required
                  disabled={busy}
                  invalid={titleLength > 200}
                  value={title}
                  onChange={setTitle}
                />
                <TextField
                  label="สรุปปัญหา (1–5000 ตัวอักษร)"
                  required
                  multiline
                  disabled={busy}
                  invalid={summaryLength > 5000}
                  value={summary}
                  onChange={setSummary}
                />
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
                <ReviewDepartmentPicker
                  label="หน่วยงานที่รับผิดชอบ"
                  options={activeDepartments}
                  selected={departments}
                  disabled={busy || !references}
                  onChange={setDepartments}
                />
              </FieldGroup>
            </section>
          </div>
          <footer className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card p-3">
            <p className="text-sm text-muted-foreground">
              ย้าย {selected.length} รายงาน ระบบจะประเมินเรื่องเดิมใหม่และแจ้งผู้ส่งรายงาน
            </p>
            <Button type="submit" disabled={!valid || busy} className="min-h-11">
              {busy ? "กำลังแยกรายงาน…" : "ยืนยันแยกเป็นเรื่องใหม่"}
            </Button>
          </footer>
        </form>
      )}
    </PageFrame>
  );
}
