"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ApiError } from "@/lib/api/client";
import { getPublicMasterData } from "@/lib/api/masterdata";
import type { PublicTicket } from "@/lib/api/publicTickets";
import { useApiResource } from "@/lib/api/useApiResource";
import {
  createDraftReport,
  updateDraftReport,
  submitDraftReport,
  createAndSubmitReport,
  editPendingReport,
  rephraseReportText,
} from "@/lib/api/reports";
import { rephraseErrorMessage, reportErrorMessage } from "../liveReport";
import {
  CheckCircle2,
  FileText,
  ImagePlus,
  Info,
  MapPin,
  PlusCircle,
  Save,
  Send,
} from "lucide-react";
import { toast } from "sonner";
import { ActionLabel } from "@/components/shared/ActionFeedback";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ErrorNotice } from "@/components/shared/Controls";
import { ReportStatusBadge } from "@/components/shared/Badges";
import { CampusMapPicker } from "@/features/map";
import { isActiveTicket } from "@/lib/domain/permissions";
import { inCampus, reportErrors, validLocation, type ReportFields } from "@/lib/domain/validation";
import { usePrototype } from "@/lib/store/PrototypeStore";
import type { Report } from "@/types/domain";
import { ReportFormGuidance, ReportStep } from "./ReportFormGuidance";
import { ImageUploader } from "./ImageUploader";
import { RephraseAssistant } from "./RephraseAssistant";

const emptyFields: ReportFields = { title: "", description: "", images: [], location: null };

export function ReportForm({
  existing,
  targetId,
  liveTarget,
  edit = false,
  live = false,
}: {
  existing?: Report;
  targetId?: string;
  liveTarget?: PublicTicket;
  edit?: boolean;
  live?: boolean;
}) {
  const { state, dispatch } = usePrototype();
  const router = useRouter();
  const masterData = useApiResource(getPublicMasterData, live);
  const [uploading, setUploading] = useState(false);
  const [rephrasing, setRephrasing] = useState(false);
  const [rephraseNotice, setRephraseNotice] = useState(false);
  const [beforeRephrase, setBeforeRephrase] = useState<{
    title: string;
    description: string;
  } | null>(null);
  const [rephraseError, setRephraseError] = useState("");
  const savingRef = useRef(false);
  const rephrasingRef = useRef(false);
  const rephraseController = useRef<AbortController | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const confirmationRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => () => rephraseController.current?.abort(), []);
  const [targetState, setTargetState] = useState<"attached" | "final" | "detached">("attached");
  const requestedId =
    targetState === "detached"
      ? undefined
      : (liveTarget?.id ?? existing?.requestedTargetTicketId ?? targetId);
  const target =
    liveTarget ??
    (!live
      ? state?.tickets.find((item) =>
          existing?.requestedTargetTicketId
            ? item.id === requestedId
            : item.ticketNumber === requestedId,
        )
      : undefined);
  const blockedTarget =
    targetState === "final" ||
    (!!requestedId && !edit && (target ? !isActiveTicket(target.status) : !live));
  const [fields, setFields] = useState<ReportFields>({
    title: existing?.title ?? "",
    description: existing?.description ?? "",
    images: existing?.images ?? [],
    location:
      existing?.location ??
      (target ? { ...target.location, detailNote: target.location.detailNote ?? undefined } : null),
  });
  const [reportId, setReportId] = useState(existing?.id);
  const [saved, setSaved] = useState(false);
  const [submittedNumber, setSubmittedNumber] = useState<string>();
  const [pending, setPending] = useState<"draft" | "submit" | null>(null);
  const busy = pending !== null;
  const [errors, setErrors] = useState<ReturnType<typeof reportErrors>>({
    title: undefined,
    description: undefined,
    images: undefined,
    location: undefined,
  });
  const [error, setError] = useState("");
  const locations = live
    ? masterData.result.status === "ready"
      ? masterData.result.value.locations
      : []
    : (state?.locations ?? []);
  const locationsLoading = live && masterData.result.status === "loading";
  if (!live && !state) return null;

  const rephraseSource = beforeRephrase ?? { title: fields.title, description: fields.description };
  const trimmedTitle = rephraseSource.title.trim();
  const trimmedDescription = rephraseSource.description.trim();
  const descriptionTooLongForAI = [...trimmedDescription].length > 4000;
  const titleTooLongForAI = [...trimmedTitle].length > 200;
  const canRephrase =
    !busy &&
    !uploading &&
    !rephrasing &&
    !blockedTarget &&
    !!trimmedTitle &&
    !!trimmedDescription &&
    !titleTooLongForAI &&
    !descriptionTooLongForAI;

  async function handleRephrase() {
    if (!canRephrase || rephrasingRef.current) return;
    rephrasingRef.current = true;
    setRephrasing(true);
    setRephraseError("");
    const source = beforeRephrase ?? { title: fields.title, description: fields.description };
    const controller = new AbortController();
    rephraseController.current = controller;
    try {
      let next: { title: string; description: string };
      if (live) {
        const location = fields.location;
        const point = location && inCampus(location) ? location : null;
        next = await rephraseReportText(
          {
            title: source.title,
            description: source.description,
            locationName: location?.locationName || null,
            locationDetailNote: location?.detailNote || null,
            lat: point?.lat ?? null,
            lng: point?.lng ?? null,
          },
          controller.signal,
        );
      } else {
        await new Promise((resolve) => setTimeout(resolve, 320));
        if (controller.signal.aborted) return;
        next = {
          title: source.title.trim().replace(/\s+/g, " "),
          description: source.description.trim().replace(/\s+/g, " "),
        };
      }
      if (controller.signal.aborted) return;
      setBeforeRephrase(source);
      setFields((current) => ({ ...current, title: next.title, description: next.description }));
      setErrors((current) => ({ ...current, title: undefined, description: undefined }));
      setRephraseNotice(true);
    } catch (cause) {
      if (controller.signal.aborted) return;
      setRephraseError(rephraseErrorMessage(cause));
    } finally {
      rephrasingRef.current = false;
      if (!controller.signal.aborted) setRephrasing(false);
    }
  }

  async function save(draft: boolean) {
    if (savingRef.current || uploading || rephrasing || blockedTarget || locationsLoading) return;
    const problems = reportErrors(fields, draft);
    setErrors(problems);
    if (Object.values(problems).some(Boolean)) {
      requestAnimationFrame(() =>
        formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]:not([hidden])')?.focus(),
      );
      return;
    }
    setError("");
    setPending(draft ? "draft" : "submit");
    if (live) {
      savingRef.current = true;
      try {
        const location = fields.location;
        const point = location && inCampus(location) ? location : null;
        const input = {
          title: fields.title,
          description: fields.description,
          locationId: location?.locationId ?? null,
          locationName: location?.locationName || null,
          locationDetailNote: location?.detailNote || null,
          lat: point?.lat ?? null,
          lng: point?.lng ?? null,
          imageIds: fields.images.map((image) => image.id),
        };
        if (draft) {
          if (reportId) await updateDraftReport(reportId, input);
          else await createDraftReport(input);
        } else if (validLocation(location)) {
          const submission = {
            ...input,
            locationName: location.locationName,
            lat: location.lat,
            lng: location.lng,
          };
          if (edit && reportId) await editPendingReport(reportId, submission);
          else {
            const targeted =
              targetState === "detached"
                ? { ...submission, requestedTargetTicketId: null }
                : liveTarget
                  ? { ...submission, requestedTargetTicketId: liveTarget.id }
                  : submission;
            if (reportId) await submitDraftReport(reportId, targeted);
            else await createAndSubmitReport(targeted);
          }
        }
        toast.success(draft ? "บันทึกฉบับร่างแล้ว" : edit ? "บันทึกการแก้ไขแล้ว" : "ส่งรายงานแล้ว");
        router.replace("/my-reports");
      } catch (error) {
        if (
          requestedId &&
          error instanceof ApiError &&
          error.status === 409 &&
          error.code === "TICKET_IS_FINAL"
        ) {
          setTargetState("final");
        } else {
          setError(reportErrorMessage(error));
        }
        setPending(null);
        savingRef.current = false;
      }
      return;
    }
    const result = await dispatch({
      type: "saveReport",
      fields,
      id: reportId,
      targetId: target?.id,
      edit,
      draft,
    });
    await new Promise((resolve) => setTimeout(resolve, !draft && result.ok ? 420 : 170));
    setPending(null);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setReportId(String(result.data));
    if (draft) {
      setSaved(true);
      toast.success("บันทึกฉบับร่างแล้ว");
    } else {
      setSubmittedNumber(result.publicNumber);
      toast.success(edit ? "บันทึกการแก้ไขแล้ว" : "ส่งรายงานแล้ว");
      requestAnimationFrame(() => confirmationRef.current?.focus());
    }
  }

  if (submittedNumber)
    return (
      <div className="campus-enter mx-auto grid w-full max-w-3xl gap-4">
        <section className="campus-panel grid gap-3 p-5 sm:p-7">
          <span className="grid size-11 place-items-center rounded-xl bg-[var(--color-success-bg)] text-[var(--color-success)]">
            <CheckCircle2 size={25} aria-hidden="true" />
          </span>
          <div className="grid gap-1">
            <h2 ref={confirmationRef} tabIndex={-1} className="font-semibold">
              {edit ? "บันทึกการแก้ไขแล้ว" : "ส่งรายงานแล้ว"}
            </h2>
            <p className="text-sm text-muted-foreground">
              ระบบได้รับรายงานแล้วและส่งเข้าคิวของทีมผู้ตรวจสอบ ติดตามสถานะได้ในรายงานของฉัน
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm tabular-nums text-muted-foreground">{submittedNumber}</span>
            <ReportStatusBadge status="PENDING_REVIEW" />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <Link href="/my-reports">
                <FileText aria-hidden="true" /> ไปที่รายงานของฉัน
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link
                href="/reports/new"
                onNavigate={() => {
                  if (!existing && !targetId && !liveTarget && !edit) {
                    setFields(emptyFields);
                    setReportId(undefined);
                    setSaved(false);
                    setSubmittedNumber(undefined);
                    setRephraseNotice(false);
                    setBeforeRephrase(null);
                    setRephraseError("");
                    requestAnimationFrame(() =>
                      formRef.current?.querySelector<HTMLElement>('input[name="title"]')?.focus(),
                    );
                  }
                }}
              >
                <PlusCircle aria-hidden="true" /> แจ้งปัญหาเพิ่มเติม
              </Link>
            </Button>
          </div>
        </section>
      </div>
    );

  return (
    <div className="grid min-w-0 items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <div className="grid min-w-0 gap-4">
        {targetState === "final" ? (
          <Alert>
            <Info aria-hidden="true" />
            <AlertDescription className="grid justify-items-start gap-2">
              เรื่องนี้แก้ไขเสร็จแล้วและไม่เปิดรับรายงานเพิ่มเติม
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setTargetState("detached");
                  setError("");
                }}
              >
                ส่งเป็นรายงานใหม่
              </Button>
            </AlertDescription>
          </Alert>
        ) : (
          requestedId && (
            <Alert>
              <Info aria-hidden="true" />
              <AlertDescription>
                {blockedTarget
                  ? "เรื่องที่เลือกสิ้นสุดแล้วหรือไม่พบ กรุณาเริ่มรายงานใหม่"
                  : `รายงานเพิ่มเติมสำหรับเรื่อง ${target?.ticketNumber ?? ""} ผู้ตรวจสอบจะพิจารณาการจัดกลุ่มขั้นสุดท้าย${live && !edit && liveTarget ? " (หากบันทึกฉบับร่าง ระบบจะไม่เก็บการอ้างอิงเรื่องปลายทาง)" : ""}`}
              </AlertDescription>
            </Alert>
          )
        )}
        <form
          ref={formRef}
          className="campus-panel grid min-w-0 gap-5 p-4 sm:p-6"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void save(false);
          }}
        >
          <FieldGroup className="gap-5 divide-y [&>section+section]:pt-5 [&>section:not(:last-child)]:pb-1">
            <ReportStep
              number={1}
              icon={FileText}
              title="อธิบายปัญหาที่พบ"
              hint="ระบุหัวข้อสั้นๆ พร้อมสิ่งที่พบและช่วงเวลาที่เกิดปัญหา เพื่อให้ตรวจสอบได้ง่ายขึ้น"
            >
              <Field data-invalid={!!errors.title}>
                <FieldLabel htmlFor="report-title">หัวข้อรายงาน</FieldLabel>
                <Input
                  id="report-title"
                  name="title"
                  value={fields.title}
                  maxLength={200}
                  disabled={busy || rephrasing}
                  placeholder="เช่น ไฟทางเดินหน้าอาคารเรียนรวม 1 ดับ"
                  aria-required="true"
                  aria-invalid={!!errors.title}
                  aria-describedby={`report-title-count${errors.title ? " report-title-error" : ""}`}
                  onChange={(event) => {
                    const title = event.target.value;
                    setFields((current) => ({ ...current, title }));
                    if (beforeRephrase) setBeforeRephrase(null);
                    if (rephraseNotice) setRephraseNotice(false);
                    if (rephraseError) setRephraseError("");
                    if (title.trim() && [...title.trim()].length <= 200)
                      setErrors((current) => ({ ...current, title: undefined }));
                  }}
                />
                <FieldDescription id="report-title-count" className="text-end tabular-nums">
                  {[...fields.title].length} / 200 ตัวอักษร
                </FieldDescription>
                {errors.title && <FieldError id="report-title-error">{errors.title}</FieldError>}
              </Field>
              <Field data-invalid={!!errors.description}>
                <FieldLabel htmlFor="report-description">รายละเอียดปัญหา</FieldLabel>
                <Textarea
                  id="report-description"
                  name="description"
                  value={fields.description}
                  disabled={busy || rephrasing}
                  className="min-h-28"
                  placeholder="เช่น ไฟทางเดินหน้าอาคารเรียนรวม 1 ดับ 2 ดวง ช่วงค่ำมืดมาก…"
                  aria-required="true"
                  aria-invalid={!!errors.description}
                  aria-describedby={`report-description-count${errors.description ? " report-description-error" : ""}`}
                  onChange={(event) => {
                    const description = event.target.value;
                    setFields((current) => ({ ...current, description }));
                    if (beforeRephrase) setBeforeRephrase(null);
                    if (rephraseNotice) setRephraseNotice(false);
                    if (rephraseError) setRephraseError("");
                    if (description.trim())
                      setErrors((current) => ({ ...current, description: undefined }));
                  }}
                />
                <FieldDescription id="report-description-count" className="text-end tabular-nums">
                  {fields.description.length} ตัวอักษร
                </FieldDescription>
                {errors.description && (
                  <FieldError id="report-description-error">{errors.description}</FieldError>
                )}
              </Field>
            </ReportStep>
            <ReportStep
              number={2}
              icon={ImagePlus}
              title="แนบรูปภาพประกอบ (1–5 ภาพ)"
              hint="เลือกภาพที่เห็นปัญหาชัดเจน หรือเพิ่มภาพมุมกว้างเพื่อช่วยระบุจุดที่เกิดเหตุ"
            >
              <div className="min-w-0 rounded-xl border border-dashed border-[var(--color-brand-border)] bg-[var(--color-brand-soft)] p-3 sm:p-4">
                <ImageUploader
                  images={fields.images}
                  live={live}
                  disabled={busy}
                  onBusyChange={setUploading}
                  error={errors.images}
                  onChange={(images) => {
                    setFields((current) => ({ ...current, images }));
                    setErrors((current) => ({ ...current, images: undefined }));
                  }}
                />
              </div>
            </ReportStep>
            <ReportStep
              number={3}
              icon={MapPin}
              title="ระบุสถานที่และปักหมุดบนแผนที่"
              hint="เลือกสถานที่ในวิทยาเขต หรือปักหมุดตรงจุดที่เกิดปัญหา"
            >
              <CampusMapPicker
                locations={locations}
                value={fields.location}
                error={errors.location}
                onChange={(location) => {
                  setFields((current) => ({ ...current, location }));
                  setErrors((current) => ({ ...current, location: undefined }));
                }}
              />
            </ReportStep>
          </FieldGroup>
          {locationsLoading && <p role="status">กำลังโหลดสถานที่…</p>}
          {live && masterData.result.status === "error" && (
            <div className="grid gap-2">
              <ErrorNotice message="โหลดรายการสถานที่ไม่สำเร็จ คุณยังสามารถปักหมุดบนแผนที่ได้" />
              <Button
                type="button"
                variant="outline"
                className="justify-self-start"
                onClick={masterData.reload}
              >
                โหลดสถานที่อีกครั้ง
              </Button>
            </div>
          )}
          <RephraseAssistant
            title={fields.title}
            description={fields.description}
            hasPin={!!fields.location && inCampus(fields.location)}
            hasRequiredText={!!trimmedTitle && !!trimmedDescription}
            descriptionTooLong={descriptionTooLongForAI}
            canRephrase={canRephrase}
            rephrasing={rephrasing}
            rephraseNotice={rephraseNotice}
            hasUndo={!!beforeRephrase}
            rephraseError={rephraseError}
            disabled={busy || rephrasing}
            onRephrase={() => void handleRephrase()}
            onUndo={() => {
              if (!beforeRephrase) return;
              setFields((current) => ({
                ...current,
                title: beforeRephrase.title,
                description: beforeRephrase.description,
              }));
              setBeforeRephrase(null);
              setRephraseNotice(false);
              setRephraseError("");
            }}
            onFocusTitle={() => {
              const titleInput = formRef.current?.querySelector<HTMLElement>('input[name="title"]');
              titleInput?.scrollIntoView({ behavior: "smooth", block: "center" });
              titleInput?.focus();
            }}
          />
          {error && <ErrorNotice message={error} />}
          <div className="flex flex-wrap gap-2 border-t pt-4">
            <Button
              type="submit"
              disabled={busy || uploading || rephrasing || blockedTarget || locationsLoading}
            >
              <ActionLabel pending={pending === "submit"}>
                {edit ? <Save aria-hidden="true" /> : <Send aria-hidden="true" />}
                {edit ? "บันทึกการแก้ไข" : "ส่งรายงาน"}
              </ActionLabel>
            </Button>
            {!edit && (
              <Button
                type="button"
                variant="outline"
                disabled={busy || uploading || rephrasing || blockedTarget || locationsLoading}
                onClick={() => void save(true)}
              >
                <ActionLabel pending={pending === "draft"}>
                  <Save aria-hidden="true" /> บันทึกฉบับร่าง
                </ActionLabel>
              </Button>
            )}
            {blockedTarget && (
              <Button asChild variant="outline">
                <Link href="/reports/new">เริ่มรายงานใหม่</Link>
              </Button>
            )}
            {saved && (
              <Button asChild variant="outline">
                <Link href="/my-reports">ดูฉบับร่างในรายงานของฉัน</Link>
              </Button>
            )}
          </div>
        </form>
      </div>
      <ReportFormGuidance fields={fields} live={live} />
    </div>
  );
}
