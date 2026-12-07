"use client";

import { useEffect, useId, useRef, useState, type DragEvent } from "react";
import { ImagePlus, Upload, X } from "lucide-react";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { uploadReportImage } from "@/lib/api/media";
import { uploadErrorMessage } from "../liveReport";
import { imageError, inferImageMimeType } from "@/lib/domain/validation";
import type { ReportImage } from "@/types/domain";
import { EvidenceGallery } from "./EvidenceGallery";

export function ImageUploader({
  images,
  onChange,
  error,
  optional = false,
  disabled = false,
  onBusyChange,
  upload = uploadReportImage,
}: {
  upload?: typeof uploadReportImage;
  images: ReportImage[];
  onChange: (images: ReportImage[]) => void;
  error?: string;
  optional?: boolean;
  disabled?: boolean;
  onBusyChange?: (busy: boolean) => void;
}) {
  const id = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const pickButton = useRef<HTMLButtonElement>(null);
  const [localError, setLocalError] = useState("");
  const [busy, setBusy] = useState(false);
  const message = localError || error;
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  const dragDepthRef = useRef(0);
  const [isDragging, setIsDragging] = useState(false);
  const remaining = 5 - images.length;
  const full = remaining <= 0;
  const canAcceptDrop = !disabled && !busy && !full;
  const describedBy = id + "-hint" + (message ? " " + id + "-error" : "");

  async function processFiles(files: File[]) {
    if (!files.length || !canAcceptDrop || controller.current) return;
    const failure = files
      .map((file) =>
        imageError({
          fileName: file.name,
          mimeType: file.type.trim() ? file.type : inferImageMimeType(file.name),
          sizeBytes: file.size,
        }),
      )
      .find(Boolean);
    if (failure || files.length > remaining) {
      setLocalError(failure ?? `แนบรูปภาพได้สูงสุด 5 ภาพ (เพิ่มได้อีก ${remaining} ภาพ)`);
      return;
    }
    const request = new AbortController();
    controller.current = request;
    setBusy(true);
    onBusyChange?.(true);
    setLocalError("");
    try {
      const results = await Promise.allSettled(files.map((file) => upload(file, request.signal)));
      if (request.signal.aborted) return;
      const additions: ReportImage[] = [];
      for (const result of results) {
        if (result.status === "rejected") {
          setLocalError(uploadErrorMessage(result.reason));
          continue;
        }
        const { imageId, previewUrl, fileName, mimeType, sizeBytes } = result.value;
        additions.push({
          id: imageId,
          url: previewUrl,
          fileName,
          mimeType,
          sizeBytes,
          alt: fileName,
        });
      }
      if (additions.length) onChange([...images, ...additions]);
    } finally {
      if (!request.signal.aborted) {
        controller.current = null;
        setBusy(false);
        onBusyChange?.(false);
      }
    }
  }

  function hasFiles(event: DragEvent) {
    return event.dataTransfer?.types.includes("Files");
  }

  function dropHint() {
    if (full) return "แนบรูปภาพครบสูงสุด 5 ภาพแล้ว";
    if (isDragging && canAcceptDrop) return `ปล่อยเพื่อวางรูปภาพ (เพิ่มได้อีก ${remaining} ภาพ)`;
    return "ลากและวางรูปภาพที่นี่ หรือกดปุ่มเพื่อเลือกไฟล์";
  }

  return (
    <Field data-invalid={!!message}>
      <FieldLabel htmlFor={id}>รูปภาพประกอบ{optional ? " (ถ้ามี)" : ""}</FieldLabel>
      <Input
        ref={fileInput}
        id={id}
        type="file"
        hidden
        tabIndex={-1}
        accept="image/png,image/jpeg,.jpg,.jpeg,.png"
        multiple
        disabled={!canAcceptDrop}
        aria-required={!optional}
        aria-invalid={!!message}
        aria-describedby={describedBy}
        onChange={async (event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          void processFiles(files);
        }}
      />
      <div
        data-slot="image-dropzone"
        data-dragging={isDragging && canAcceptDrop}
        className={cn(
          "grid gap-3 rounded-lg border p-4 transition-colors motion-reduce:transition-none",
          full
            ? "border-solid border-border bg-muted/20"
            : "border-dashed border-(--color-border-strong) bg-muted/35",
          isDragging && canAcceptDrop && "border-(--color-brand) bg-(--color-brand-soft)/70",
          message && "border-destructive/60",
        )}
        onDragEnter={(event) => {
          if (!hasFiles(event)) return;
          dragDepthRef.current += 1;
          if (canAcceptDrop) setIsDragging(true);
        }}
        onDragOver={(event) => {
          event.preventDefault();
          event.dataTransfer.dropEffect = canAcceptDrop && hasFiles(event) ? "copy" : "none";
        }}
        onDragLeave={() => {
          dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
          if (!dragDepthRef.current) setIsDragging(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          event.stopPropagation();
          dragDepthRef.current = 0;
          setIsDragging(false);
          void processFiles(Array.from(event.dataTransfer?.files ?? []));
        }}
      >
        <FieldDescription id={id + "-hint"} className="grid gap-2 leading-relaxed">
          <span className="flex items-center gap-2">
            <Upload aria-hidden="true" className="size-4 shrink-0" />
            {dropHint()}
          </span>
          <span className="flex flex-wrap gap-2">
            <Badge variant="outline" data-tone="neutral">
              .png / .jpg / .jpeg
            </Badge>
            <Badge variant="outline" data-tone="neutral">
              ไม่เกิน 10 MB ต่อภาพ
            </Badge>
            <Badge variant="outline" data-tone="neutral">
              สูงสุด 5 ภาพ
            </Badge>
          </span>
        </FieldDescription>
        <Button
          ref={pickButton}
          type="button"
          variant="outline"
          className="min-h-11 min-w-11 justify-self-start"
          disabled={!canAcceptDrop}
          aria-invalid={!!message}
          aria-describedby={describedBy}
          onClick={() => fileInput.current?.click()}
        >
          <ImagePlus aria-hidden="true" /> เลือกรูปภาพ
        </Button>
        {message && (
          <FieldError id={id + "-error"} role="status" aria-live="polite">
            {message}
          </FieldError>
        )}
      </div>
      {busy && (
        <p role="status" className="text-sm text-muted-foreground">
          กำลังเตรียมรูปภาพ…
        </p>
      )}
      <p aria-live="polite" className="text-sm tabular-nums text-muted-foreground">
        แนบแล้ว {images.length} / 5 ภาพ
      </p>
      {images.length > 0 && (
        <EvidenceGallery
          images={images}
          thumbnailAction={(image, index) => (
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label={`ลบรูปภาพที่ ${index + 1}`}
              disabled={busy || disabled}
              className="absolute right-1.5 top-1.5 z-10 size-11 rounded-full"
              onClick={(event) => {
                event.stopPropagation();
                const restoreFocus = event.currentTarget.matches(":focus-visible");
                setLocalError("");
                onChange(images.filter((item) => item.id !== image.id));
                if (restoreFocus) requestAnimationFrame(() => pickButton.current?.focus());
              }}
            >
              <X aria-hidden="true" />
            </Button>
          )}
        />
      )}
    </Field>
  );
}
