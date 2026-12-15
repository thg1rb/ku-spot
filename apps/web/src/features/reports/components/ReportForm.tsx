"use client";

import Link from "next/link";
import type { PublicTicket } from "@/lib/api/publicTickets";
import { ImagePlus, Info, MapPin, Save, Send } from "lucide-react";
import { ActionLabel } from "@/components/shared/ActionFeedback";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { FieldDescription, FieldGroup } from "@/components/ui/field";
import { ErrorNotice } from "@/components/shared/Controls";
import { CampusMapPicker } from "@/features/map";
import { inCampus } from "@/lib/domain/validation";
import type { Report } from "@/types/domain";
import { ReportFormGuidance, ReportStep } from "./ReportFormGuidance";
import { ImageUploader } from "./ImageUploader";
import { RephraseAssistant } from "./RephraseAssistant";
import { useReportForm } from "./useReportForm";
import { ReportDescriptionFields } from "./ReportDescriptionFields";

export function ReportForm({
  existing,
  liveTarget,
  edit = false,
}: {
  existing?: Report;
  liveTarget?: PublicTicket;
  edit?: boolean;
}) {
  const model = useReportForm(existing, liveTarget, edit);
  const { formRef, save, error, fields } = model;
  return (
    <div className="grid min-w-0 items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <div className="grid min-w-0 gap-4">
        <ReportTargetNotice model={model} edit={edit} liveTarget={liveTarget} />
        <form
          ref={formRef}
          className="campus-panel grid min-w-0 gap-5 p-4 sm:p-6"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void save(false);
          }}
        >
          <ReportFieldsGroup model={model} />
          <ReportRephrase model={model} />
          {error && <ErrorNotice message={error} />}
          <ReportSubmitActions
            busy={model.busy}
            uploading={model.uploading}
            rephrasing={model.rephrasing}
            blockedTarget={model.blockedTarget}
            locationsLoading={model.locationsLoading}
            pending={model.pending}
            edit={edit}
            save={save}
          />
        </form>
      </div>
      <ReportFormGuidance fields={fields} campus={model.campus} />
    </div>
  );
}

type ReportFormModel = ReturnType<typeof useReportForm>;

function ReportSubmitActions({
  busy,
  uploading,
  rephrasing,
  blockedTarget,
  locationsLoading,
  pending,
  edit,
  save,
}: {
  busy: boolean;
  uploading: boolean;
  rephrasing: boolean;
  blockedTarget: boolean;
  locationsLoading: boolean;
  pending: "draft" | "submit" | null;
  edit: boolean;
  save: (draft: boolean) => Promise<void>;
}) {
  const disabled = busy || uploading || rephrasing || blockedTarget || locationsLoading;
  return (
    <div className="flex flex-wrap gap-2 border-t pt-4">
      <Button type="submit" disabled={disabled}>
        <ActionLabel pending={pending === "submit"}>
          {edit ? <Save aria-hidden="true" /> : <Send aria-hidden="true" />}
          {edit ? "บันทึกการแก้ไข" : "ส่งรายงาน"}
        </ActionLabel>
      </Button>
      {!edit && (
        <Button type="button" variant="outline" disabled={disabled} onClick={() => void save(true)}>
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
  );
}

function ReportTargetNotice({
  model,
  edit,
  liveTarget,
}: {
  model: ReportFormModel;
  edit: boolean;
  liveTarget?: PublicTicket;
}) {
  const { targetState, setTargetState, setError, requestedId, blockedTarget, target } = model;
  return (
    <>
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
    </>
  );
}

function ReportCampusSelector({ model }: { model: ReportFormModel }) {
  if (!model.campusChoices.length) return null;
  return (
    <label className="grid gap-1.5 text-sm font-medium">
      วิทยาเขต
      <select
        className="min-h-11 rounded-md border bg-background px-3"
        value={model.campus?.id}
        disabled={model.busy || model.rephrasing}
        onChange={(event) => model.selectCampus(event.target.value)}
      >
        {model.campusChoices.map((campus) => (
          <option key={campus.id} value={campus.id} disabled={!campus.isActive}>
            {campus.nameTh}
          </option>
        ))}
      </select>
    </label>
  );
}

function ReportFieldsGroup({ model }: { model: ReportFormModel }) {
  const {
    errors,
    fields,
    busy,
    rephrasing,
    setFields,
    beforeRephrase,
    setBeforeRephrase,
    rephraseNotice,
    setRephraseNotice,
    rephraseError,
    setRephraseError,
    setErrors,
    setUploading,
    locations,
    savedLocationNote,
    locationsLoading,
    masterData,
  } = model;
  return (
    <>
      <FieldGroup className="gap-5 divide-y [&>section+section]:pt-5 [&>section:not(:last-child)]:pb-1">
        <ReportDescriptionFields
          errors={errors}
          fields={fields}
          busy={busy}
          rephrasing={rephrasing}
          setFields={setFields}
          beforeRephrase={beforeRephrase}
          setBeforeRephrase={setBeforeRephrase}
          rephraseNotice={rephraseNotice}
          setRephraseNotice={setRephraseNotice}
          rephraseError={rephraseError}
          setRephraseError={setRephraseError}
          setErrors={setErrors}
        />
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
          <ReportCampusSelector model={model} />
          <CampusMapPicker
            campus={model.campus}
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
    </>
  );
}

function ReportRephrase({ model }: { model: ReportFormModel }) {
  const {
    fields,
    trimmedTitle,
    trimmedDescription,
    descriptionTooLongForAI,
    canRephrase,
    rephrasing,
    rephraseNotice,
    beforeRephrase,
    rephraseError,
    busy,
    handleRephrase,
    setFields,
    setBeforeRephrase,
    setRephraseNotice,
    setRephraseError,
    formRef,
  } = model;
  return (
    <>
      <RephraseAssistant
        title={fields.title}
        description={fields.description}
        hasPin={!!fields.location && inCampus(fields.location, model.campus)}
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
    </>
  );
}
