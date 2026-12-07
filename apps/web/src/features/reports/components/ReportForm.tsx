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
import { FileText, ImagePlus, Info, MapPin, Save, Send } from "lucide-react";
import { toast } from "sonner";
import { ActionLabel } from "@/components/shared/ActionFeedback";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ErrorNotice } from "@/components/shared/Controls";
import { CampusMapPicker } from "@/features/map";
import { isActiveTicket } from "@/lib/domain/permissions";
import { inCampus, reportErrors, validLocation, type ReportFields } from "@/lib/domain/validation";
import type { Report } from "@/types/domain";
import { ReportFormGuidance, ReportStep } from "./ReportFormGuidance";
import { ImageUploader } from "./ImageUploader";
import { RephraseAssistant } from "./RephraseAssistant";

export function ReportForm({
  existing,
  liveTarget,
  edit = false,
}: {
  existing?: Report;
  liveTarget?: PublicTicket;
  edit?: boolean;
}) {
  const router = useRouter();
  const masterData = useApiResource(getPublicMasterData);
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
  useEffect(() => () => rephraseController.current?.abort(), []);
  const [targetState, setTargetState] = useState<"attached" | "final" | "detached">("attached");
  const requestedId =
    targetState === "detached" ? undefined : (liveTarget?.id ?? existing?.requestedTargetTicketId);
  const target = liveTarget;
  const blockedTarget =
    targetState === "final" || (!!target && !edit && !isActiveTicket(target.status));
  const savedLocationNote = existing?.location?.detailNote || undefined;
  const [fields, setFields] = useState<ReportFields>({
    title: existing?.title ?? "",
    description: existing?.description ?? "",
    images: existing?.images ?? [],
    location: (() => {
      const location = existing?.location ?? target?.location;
      if (!location) return null;
      const { locationId, locationName, lat, lng } = location;
      return { locationId, locationName, lat, lng, detailNote: savedLocationNote };
    })(),
  });
  const reportId = existing?.id;
  const [pending, setPending] = useState<"draft" | "submit" | null>(null);
  const busy = pending !== null;
  const [errors, setErrors] = useState<ReturnType<typeof reportErrors>>({
    title: undefined,
    description: undefined,
    images: undefined,
    location: undefined,
  });
  const [error, setError] = useState("");
  const locations = masterData.result.status === "ready" ? masterData.result.value.locations : [];
  const locationsLoading = masterData.result.status === "loading";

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
      const location = fields.location;
      const point = location && inCampus(location) ? location : null;
      const next = await rephraseReportText(
        {
          title: source.title,
          description: source.description,
          locationName: location?.locationName || null,
          locationDetailNote: location?.detailNote ?? null,
          lat: point?.lat ?? null,
          lng: point?.lng ?? null,
        },
        controller.signal,
      );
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
    savingRef.current = true;
    try {
      const location = fields.location;
      const point = location && inCampus(location) ? location : null;
      const input = {
        title: fields.title,
        description: fields.description,
        locationId: location?.locationId ?? null,
        locationName: location?.locationName || null,
        locationDetailNote: location?.detailNote ?? null,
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
          function buildTargetedSubmission() {
            if (targetState === "detached") return { ...submission, requestedTargetTicketId: null };
            if (liveTarget) return { ...submission, requestedTargetTicketId: liveTarget.id };
            return submission;
          }

          const targeted = buildTargetedSubmission();
          if (reportId) await submitDraftReport(reportId, targeted);
          else await createAndSubmitReport(targeted);
        }
      }
      function successMessage() {
        if (draft) return "บันทึกฉบับร่างแล้ว";
        if (edit) return "บันทึกการแก้ไขแล้ว";
        return "ส่งรายงานแล้ว";
      }

      toast.success(successMessage());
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
  }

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
                  : `รายงานเพิ่มเติมสำหรับเรื่อง ${target?.ticketNumber ?? ""} ผู้ตรวจสอบจะพิจารณาการจัดกลุ่มขั้นสุดท้าย${(function draftTargetHint() {
                      if (!edit && liveTarget)
                        return " (หากบันทึกฉบับร่าง ระบบจะไม่เก็บการอ้างอิงเรื่องปลายทาง)";
                      return "";
                    })()}`}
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
              hint="ระบุหัวข้อสั้นๆ พร้อมสิ่งที่พบ จุดสังเกต ห้องหรือชั้น และช่วงเวลาที่เกิดปัญหา เพื่อให้ตรวจสอบได้ง่ายขึ้น"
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
              <ImageUploader
                images={fields.images}
                disabled={busy}
                onBusyChange={setUploading}
                error={errors.images}
                onChange={(images) => {
                  setFields((current) => ({ ...current, images }));
                  setErrors((current) => ({ ...current, images: undefined }));
                }}
              />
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
                  setFields((current) => ({
                    ...current,
                    location: { ...location, detailNote: current.location?.detailNote },
                  }));
                  setErrors((current) => ({ ...current, location: undefined }));
                }}
              />
              {savedLocationNote && (
                <FieldDescription>หมายเหตุสถานที่เดิมที่บันทึกไว้: {savedLocationNote}</FieldDescription>
              )}
            </ReportStep>
          </FieldGroup>
          {locationsLoading && <p role="status">กำลังโหลดสถานที่…</p>}
          {masterData.result.status === "error" && (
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
          </div>
        </form>
      </div>
      <ReportFormGuidance fields={fields} />
    </div>
  );
}
