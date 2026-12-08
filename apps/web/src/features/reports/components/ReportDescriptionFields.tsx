import type { Dispatch, SetStateAction } from "react";
import { FileText } from "lucide-react";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { type ReportFields } from "@/lib/domain/validation";
import { ReportStep } from "./ReportFormGuidance";

export function ReportDescriptionFields({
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
}: {
  errors: {
    title: string | undefined;
    description: string | undefined;
    images: string | undefined;
    location: string | undefined;
  };
  fields: ReportFields;
  busy: boolean;
  rephrasing: boolean;
  setFields: Dispatch<SetStateAction<ReportFields>>;
  beforeRephrase: { title: string; description: string } | null;
  setBeforeRephrase: Dispatch<SetStateAction<{ title: string; description: string } | null>>;
  rephraseNotice: boolean;
  setRephraseNotice: Dispatch<SetStateAction<boolean>>;
  rephraseError: string;
  setRephraseError: Dispatch<SetStateAction<string>>;
  setErrors: Dispatch<
    SetStateAction<{
      title: string | undefined;
      description: string | undefined;
      images: string | undefined;
      location: string | undefined;
    }>
  >;
}) {
  return (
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
      <ReportDescriptionInput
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
    </ReportStep>
  );
}

function ReportDescriptionInput({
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
}: {
  errors: {
    title: string | undefined;
    description: string | undefined;
    images: string | undefined;
    location: string | undefined;
  };
  fields: ReportFields;
  busy: boolean;
  rephrasing: boolean;
  setFields: Dispatch<SetStateAction<ReportFields>>;
  beforeRephrase: { title: string; description: string } | null;
  setBeforeRephrase: Dispatch<SetStateAction<{ title: string; description: string } | null>>;
  rephraseNotice: boolean;
  setRephraseNotice: Dispatch<SetStateAction<boolean>>;
  rephraseError: string;
  setRephraseError: Dispatch<SetStateAction<string>>;
  setErrors: Dispatch<
    SetStateAction<{
      title: string | undefined;
      description: string | undefined;
      images: string | undefined;
      location: string | undefined;
    }>
  >;
}) {
  return (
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
          if (description.trim()) setErrors((current) => ({ ...current, description: undefined }));
        }}
      />
      <FieldDescription id="report-description-count" className="text-end tabular-nums">
        {fields.description.length} ตัวอักษร
      </FieldDescription>
      {errors.description && (
        <FieldError id="report-description-error">{errors.description}</FieldError>
      )}
    </Field>
  );
}
