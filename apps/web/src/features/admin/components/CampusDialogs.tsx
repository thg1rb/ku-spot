"use client";

import { useId, useState } from "react";
import { Ban, CheckCircle2, Pencil, PlusCircle } from "lucide-react";
import { toast } from "sonner";
import { ActionLabel, useActionFeedback } from "@/components/shared/ActionFeedback";
import { ErrorNotice } from "@/components/shared/Controls";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { identityErrorMessage } from "@/features/auth/authErrors";
import { CampusMap } from "@/features/map";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { saveAdminCampus, toggleAdminCampus } from "@/lib/api/masterdata";
import type { Campus } from "@/types/domain";

const fields = {
  code: "รหัสวิทยาเขต",
  nameTh: "ชื่อภาษาไทย",
  nameEn: "ชื่อภาษาอังกฤษ",
  centerLat: "ละติจูดจุดกึ่งกลาง",
  centerLng: "ลองจิจูดจุดกึ่งกลาง",
  minLat: "ละติจูดต่ำสุด",
  maxLat: "ละติจูดสูงสุด",
  minLng: "ลองจิจูดต่ำสุด",
  maxLng: "ลองจิจูดสูงสุด",
  defaultZoom: "ระดับซูมเริ่มต้น",
};

type CampusInput = Omit<Campus, "id" | "isActive">;
type CampusField = keyof CampusInput;
type CampusDraft = Record<CampusField, string>;
const keys = Object.keys(fields) as CampusField[];

function draftFor(campus?: Campus): CampusDraft {
  return Object.fromEntries(keys.map((key) => [key, String(campus?.[key] ?? "")])) as CampusDraft;
}

function numberFrom(value: string) {
  return value.trim() ? Number(value) : NaN;
}

function validate(draft: CampusDraft) {
  const input = {
    code: draft.code.trim().toUpperCase(),
    nameTh: draft.nameTh.trim(),
    nameEn: draft.nameEn.trim(),
    centerLat: numberFrom(draft.centerLat),
    centerLng: numberFrom(draft.centerLng),
    minLat: numberFrom(draft.minLat),
    maxLat: numberFrom(draft.maxLat),
    minLng: numberFrom(draft.minLng),
    maxLng: numberFrom(draft.maxLng),
    defaultZoom: numberFrom(draft.defaultZoom),
  };
  const errors: Partial<Record<CampusField, string>> = {};
  if (!/^[A-Z0-9][A-Z0-9_-]{0,23}$/.test(input.code))
    errors.code = "ใช้ตัวอักษรอังกฤษ ตัวเลข ขีดกลาง หรือขีดล่าง 1–24 ตัว โดยเริ่มด้วยตัวอักษรหรือตัวเลข";
  for (const key of ["nameTh", "nameEn"] as const) {
    if (!input[key] || [...input[key]].length > 200) errors[key] = "กรอกชื่อความยาว 1–200 ตัวอักษร";
  }
  if (!Number.isInteger(input.defaultZoom) || input.defaultZoom < 1 || input.defaultZoom > 22) {
    errors.defaultZoom = "กรอกจำนวนเต็มระหว่าง 1 ถึง 22";
  }
  return { input, errors: { ...errors, ...mapErrors(input) } };
}

function coordinateErrors(input: CampusInput) {
  const errors: Partial<Record<CampusField, string>> = {};
  for (const key of ["centerLat", "minLat", "maxLat", "centerLng", "minLng", "maxLng"] as const) {
    const limit = key.endsWith("Lat") ? 90 : 180;
    if (!Number.isFinite(input[key]) || Math.abs(input[key]) > limit)
      errors[key] = `กรอกพิกัดระหว่าง −${limit} ถึง ${limit}`;
  }
  return errors;
}

function mapErrors(input: CampusInput) {
  const errors = coordinateErrors(input);
  for (const [min, center, max] of [
    ["minLat", "centerLat", "maxLat"],
    ["minLng", "centerLng", "maxLng"],
  ] as const) {
    if (!errors[min] && !errors[max] && input[min] >= input[max]) {
      errors[max] = "ค่าสูงสุดต้องมากกว่าค่าต่ำสุด";
    }
    if (
      !errors[min] &&
      !errors[center] &&
      !errors[max] &&
      !(input[min] <= input[center] && input[center] <= input[max])
    ) {
      errors[center] = "จุดกึ่งกลางต้องอยู่ในช่วงค่าต่ำสุดถึงค่าสูงสุด";
    }
  }
  return errors;
}

async function writeCampus(write: () => Promise<Campus>) {
  try {
    await write();
    return { ok: true } as const;
  } catch (error) {
    return { ok: false, message: identityErrorMessage(error) } as const;
  }
}

type DialogProps = { campus?: Campus; reload: () => void; disabled: boolean };

export function CampusEditorDialog({ campus, reload, disabled }: DialogProps) {
  const action = useActionFeedback();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(() => draftFor(campus));
  const [attempted, setAttempted] = useState(false);
  const [error, setError] = useState("");
  const id = useId();
  const previewDraft = useDebouncedValue(draft);
  const { input, errors } = validate(draft);
  const preview = validate(previewDraft);
  const mapValid = !keys.slice(3).some((key) => errors[key] || preview.errors[key]);
  const title = campus ? "แก้ไขวิทยาเขต" : "เพิ่มวิทยาเขต";
  function changeOpen(next: boolean) {
    if (action.pending) return;
    if (next) {
      setDraft(draftFor(campus));
      setAttempted(false);
      setError("");
    }
    setOpen(next);
  }
  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button
          variant={campus ? "outline" : "default"}
          disabled={disabled}
          aria-label={campus ? `แก้ไข ${campus.nameTh}` : undefined}
        >
          {campus ? <Pencil aria-hidden="true" /> : <PlusCircle aria-hidden="true" />}
          {campus ? "แก้ไข" : title}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>ระบุชื่อ รหัส จุดกึ่งกลาง และขอบเขตแผนที่ของวิทยาเขต</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            setAttempted(true);
            setError("");
            if (Object.keys(errors).length) {
              const first = keys.find((key) => errors[key]);
              document.getElementById(`${id}-${first}`)?.focus();
              return;
            }
            void action.run(
              () => writeCampus(() => saveAdminCampus(input, campus?.id)),
              (result) => {
                if (!result.ok) {
                  setError(result.message);
                  return;
                }
                setOpen(false);
                toast.success("บันทึกวิทยาเขตแล้ว");
                reload();
              },
            );
          }}
        >
          <CampusFields
            id={id}
            draft={draft}
            errors={attempted ? errors : {}}
            pending={action.pending}
            setDraft={setDraft}
          />
          {mapValid && <CampusPreview input={preview.input} campus={campus} />}
          {error && <ErrorNotice message={error} />}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={action.pending}
              onClick={() => changeOpen(false)}
            >
              ยกเลิก
            </Button>
            <Button type="submit" disabled={action.pending}>
              <ActionLabel pending={action.pending}>บันทึกวิทยาเขต</ActionLabel>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CampusPreview({ input, campus }: { input: CampusInput; campus?: Campus }) {
  return (
    <section className="grid gap-2" aria-label="ตัวอย่างแผนที่วิทยาเขต">
      <h3 className="font-semibold">ตัวอย่างแผนที่วิทยาเขต</h3>
      <CampusMap
        campus={{
          ...input,
          id: campus?.id ?? "preview",
          isActive: campus?.isActive ?? true,
        }}
        point={{ lat: input.centerLat, lng: input.centerLng }}
      />
    </section>
  );
}

function CampusFields({
  id,
  draft,
  errors,
  pending,
  setDraft,
}: {
  id: string;
  draft: CampusDraft;
  errors: Partial<Record<CampusField, string>>;
  pending: boolean;
  setDraft: (draft: CampusDraft) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {keys.map((key, index) => {
        const inputMode = key === "defaultZoom" ? "numeric" : "decimal";
        const fieldId = `${id}-${key}`;
        const message = errors[key];
        return (
          <Field key={key} data-invalid={!!message}>
            <FieldLabel htmlFor={fieldId}>{fields[key]}</FieldLabel>
            <Input
              id={fieldId}
              name={key}
              value={draft[key]}
              required
              readOnly={pending}
              inputMode={index < 3 ? undefined : inputMode}
              aria-invalid={!!message}
              aria-describedby={message ? `${fieldId}-error` : undefined}
              onChange={(event) => setDraft({ ...draft, [key]: event.target.value })}
            />
            {message && <FieldError id={`${fieldId}-error`}>{message}</FieldError>}
          </Field>
        );
      })}
    </div>
  );
}

export function CampusToggleDialog({ campus, reload, disabled }: DialogProps & { campus: Campus }) {
  const action = useActionFeedback();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const label = campus.isActive ? "ปิดใช้งาน" : "เปิดใช้งาน";
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (action.pending) return;
        setError("");
        setOpen(next);
      }}
    >
      <AlertDialogTrigger asChild>
        <Button
          variant={campus.isActive ? "destructive" : "outline"}
          disabled={disabled}
          aria-label={`${label} ${campus.nameTh}`}
        >
          {campus.isActive ? <Ban aria-hidden="true" /> : <CheckCircle2 aria-hidden="true" />}
          {label}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{label}วิทยาเขต</AlertDialogTitle>
          <AlertDialogDescription>{campus.nameTh} · รายงานและปัญหาเดิมยังดูได้</AlertDialogDescription>
        </AlertDialogHeader>
        {error && <ErrorNotice message={error} />}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={action.pending}>กลับ</AlertDialogCancel>
          <AlertDialogAction
            disabled={action.pending}
            onClick={(event) => {
              event.preventDefault();
              setError("");
              void action.run(
                () => writeCampus(() => toggleAdminCampus(campus.id, !campus.isActive)),
                (result) => {
                  if (!result.ok) {
                    setError(result.message);
                    return;
                  }
                  setOpen(false);
                  toast.success(`${label}วิทยาเขตแล้ว`);
                  reload();
                },
              );
            }}
          >
            <ActionLabel pending={action.pending}>ยืนยัน{label}</ActionLabel>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
