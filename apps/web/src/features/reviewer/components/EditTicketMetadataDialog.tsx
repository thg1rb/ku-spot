"use client";

import { trimUnicodeWhitespace } from "@/lib/domain/text";
import { useId, useRef, useState, type FormEvent } from "react";
import { Pencil } from "lucide-react";
import { toast } from "sonner";
import { Choice, ErrorNotice, namedOptions } from "@/components/shared/Controls";
import { severityLabels } from "@/components/shared/Badges";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  updateReviewerTicketMetadata,
  type ReviewerTicketDetail,
  type UpdateReviewerTicketMetadataInput,
} from "@/lib/api/reviewer";
import type { Category, Severity } from "@/types/domain";
import { reviewerErrorIs, reviewerErrorMessage } from "../liveReviewer";

const severityStyles = {
  LOW: "border-[#CBD5E1] bg-[#F1F5F9] text-[#475569]",
  MEDIUM: "border-[#FCD34D] bg-[#FEF3C7] text-[#92400E]",
  HIGH: "border-[#FDBA74] bg-[#FFEDD5] text-[#9A3412]",
  CRITICAL: "border-[#FCA5A5] bg-[#FEE2E2] text-[#991B1B]",
} satisfies Record<Severity, string>;

const severityOptions: Severity[] = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];
const titleLimit = 200;
const summaryLimit = 5000;

function initialFields(ticket: ReviewerTicketDetail): UpdateReviewerTicketMetadataInput {
  return {
    title: ticket.title,
    summary: ticket.summary,
    categoryId: ticket.categoryId,
    severity: ticket.severity,
  };
}

export function EditTicketMetadataDialog({
  ticket,
  categories,
  onSave,
  onFinal,
}: {
  ticket: ReviewerTicketDetail;
  categories: Category[] | undefined;
  onSave: () => void;
  onFinal: (message: string) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [fields, setFields] = useState(() => initialFields(ticket));
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const saving = useRef(false);
  const activeCategories = categories?.filter(({ isActive }) => isActive) ?? [];
  const categoryIsActive = activeCategories.some(({ id }) => id === fields.categoryId);
  const { title, summary, titleLength, summaryLength, dirty, valid } = metadataChanges(
    ticket,
    fields,
    categoryIsActive,
  );

  function changeOpen(nextOpen: boolean) {
    if (saving.current) return;
    if (nextOpen) {
      setFields(initialFields(ticket));
      setError("");
    }
    setOpen(nextOpen);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current || !dirty || !valid) return;
    saving.current = true;
    setPending(true);
    setError("");
    try {
      await updateReviewerTicketMetadata(ticket.id, { ...fields, title, summary });
      setOpen(false);
      onSave();
      toast.success("อัปเดตรายละเอียดเรื่องแล้ว");
    } catch (cause) {
      const message = reviewerErrorMessage(cause);
      if (reviewerErrorIs(cause, "TICKET_IS_FINAL")) {
        setOpen(false);
        onFinal(message);
      } else {
        setError(message);
      }
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" className="min-h-11 w-full">
          <Pencil aria-hidden="true" />
          แก้ไขข้อมูล
        </Button>
      </DialogTrigger>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)] bg-card sm:max-w-xl"
        overlayClassName="supports-backdrop-filter:backdrop-blur-none"
        showCloseButton={false}
      >
        <DialogHeader className="pe-0!">
          <DialogTitle>แก้ไขข้อมูลเรื่อง</DialogTitle>
          <DialogDescription>ข้อมูลที่บันทึกจะแสดงในหน้ารายละเอียดสาธารณะ</DialogDescription>
        </DialogHeader>
        <form className="grid min-h-0 grid-rows-[minmax(0,1fr)_auto_auto]" onSubmit={submit}>
          <MetadataFields
            {...{
              id,
              fields,
              setFields,
              titleLength,
              summaryLength,
              pending,
              categories,
              activeCategories,
              categoryIsActive,
            }}
            categoryName={ticket.categoryName}
          />
          <div className={error ? "pb-4" : undefined}>
            {error && <ErrorNotice message={error} />}
          </div>
          <MetadataActions pending={pending} canSave={dirty && valid} />
        </form>
      </DialogContent>
    </Dialog>
  );
}

function validMetadataText(
  title: string,
  summary: string,
  titleLength: number,
  summaryLength: number,
) {
  return (
    titleLength > 0 &&
    titleLength <= titleLimit &&
    !title.includes("\0") &&
    summaryLength > 0 &&
    summaryLength <= summaryLimit &&
    !summary.includes("\0")
  );
}

function MetadataFields({
  id,
  fields,
  setFields,
  titleLength,
  summaryLength,
  pending,
  categories,
  activeCategories,
  categoryIsActive,
  categoryName,
}: {
  id: string;
  fields: UpdateReviewerTicketMetadataInput;
  setFields: (value: UpdateReviewerTicketMetadataInput) => void;
  titleLength: number;
  summaryLength: number;
  pending: boolean;
  categories: Category[] | undefined;
  activeCategories: Category[];
  categoryIsActive: boolean;
  categoryName: string;
}) {
  return (
    <div className="-mx-4 grid content-start gap-4 overflow-y-auto px-4 pb-4 pt-1">
      <Field data-invalid={titleLength > titleLimit}>
        <FieldLabel htmlFor={id + "-title"}>หัวข้อเรื่อง</FieldLabel>
        <Input
          id={id + "-title"}
          value={fields.title}
          disabled={pending}
          aria-describedby={id + "-title-help"}
          aria-invalid={titleLength > titleLimit}
          required
          onChange={(event) => setFields({ ...fields, title: event.target.value })}
        />
        <FieldDescription id={id + "-title-help"}>
          ระบุหัวข้อ 1–200 ตัวอักษร{" "}
          <span className="tabular-nums">
            ({titleLength}/{titleLimit})
          </span>
        </FieldDescription>
      </Field>
      <Field data-invalid={summaryLength > summaryLimit}>
        <FieldLabel htmlFor={id + "-summary"}>สรุปรายละเอียดปัญหา</FieldLabel>
        <Textarea
          id={id + "-summary"}
          className="max-h-48 min-h-24! leading-relaxed"
          value={fields.summary}
          disabled={pending}
          aria-describedby={id + "-summary-help"}
          aria-invalid={summaryLength > summaryLimit}
          required
          onChange={(event) => setFields({ ...fields, summary: event.target.value })}
        />
        <FieldDescription id={id + "-summary-help"}>
          สรุปข้อมูลสำคัญของปัญหา 1–5,000 ตัวอักษร{" "}
          <span className="tabular-nums">
            ({summaryLength}/{summaryLimit})
          </span>
        </FieldDescription>
      </Field>
      <div className="grid gap-1.5">
        <Choice
          label="หมวดหมู่ปัญหา"
          value={fields.categoryId}
          options={namedOptions(activeCategories)}
          onChange={(categoryId) => setFields({ ...fields, categoryId })}
          disabled={pending || !categories}
          placeholder={categoryName}
          searchable
        />
        {categories && !categoryIsActive && (
          <p className="text-sm leading-relaxed text-muted-foreground">
            หมวดหมู่เดิม ({categoryName}) ปิดใช้งานแล้ว กรุณาเลือกหมวดหมู่ที่พร้อมใช้งาน
          </p>
        )}
        {!categories && (
          <p className="text-sm leading-relaxed text-muted-foreground">
            ต้องโหลดรายการหมวดหมู่ก่อนบันทึกการแก้ไข
          </p>
        )}
      </div>
      <MetadataSeverity
        {...{ pending, id }}
        chosen={fields.severity}
        onChange={(severity) => setFields({ ...fields, severity })}
      />
    </div>
  );
}

function MetadataSeverity({
  pending,
  id,
  chosen,
  onChange,
}: {
  pending: boolean;
  id: string;
  chosen: UpdateReviewerTicketMetadataInput["severity"];
  onChange: (severity: UpdateReviewerTicketMetadataInput["severity"]) => void;
}) {
  return (
    <fieldset disabled={pending} className="grid gap-2">
      <legend className="mb-2 text-sm font-medium">ระดับความรุนแรง</legend>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {severityOptions.map((severity) => (
          <label
            key={severity}
            className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-2 text-sm font-medium has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring ${severityStyles[severity]}`}
          >
            <input
              type="radio"
              name={id + "-severity"}
              value={severity}
              checked={chosen === severity}
              className="shrink-0 accent-primary"
              onChange={() => onChange(severity)}
            />
            {severityLabels[severity]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function metadataChanges(
  ticket: ReviewerTicketDetail,
  fields: UpdateReviewerTicketMetadataInput,
  categoryIsActive: boolean,
) {
  const title = trimUnicodeWhitespace(fields.title);
  const summary = trimUnicodeWhitespace(fields.summary);
  const titleLength = [...title].length;
  const summaryLength = [...summary].length;
  const dirty =
    title !== ticket.title ||
    summary !== ticket.summary ||
    fields.categoryId !== ticket.categoryId ||
    fields.severity !== ticket.severity;
  const valid = validMetadataText(title, summary, titleLength, summaryLength) && categoryIsActive;
  return { title, summary, titleLength, summaryLength, dirty, valid };
}

function MetadataActions({ pending, canSave }: { pending: boolean; canSave: boolean }) {
  return (
    <DialogFooter className="flex-row justify-end">
      <DialogClose asChild>
        <Button type="button" variant="outline" disabled={pending}>
          ยกเลิก
        </Button>
      </DialogClose>
      <Button type="submit" disabled={pending || !canSave}>
        {pending ? "กำลังบันทึก…" : "บันทึกการแก้ไข"}
      </Button>
    </DialogFooter>
  );
}
