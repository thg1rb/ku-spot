"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ImagePlus, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { uploadReportImage } from "@/lib/api/media";
import { uploadErrorMessage } from "../liveReport";
import { imageError } from "@/lib/domain/validation";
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

  return (
    <Field data-invalid={!!message}>
      <FieldLabel htmlFor={id}>รูปภาพประกอบ{optional ? " (ถ้ามี)" : ""}</FieldLabel>
      <FieldDescription id={id + "-hint"} className="flex flex-wrap items-center gap-2">
        <Badge variant="outline" data-tone="neutral">
          .png / .jpg / .jpeg
        </Badge>
        <Badge variant="outline" data-tone="neutral">
          ไม่เกิน 10 MB ต่อภาพ
        </Badge>
        <span>สูงสุด 5 ภาพ</span>
      </FieldDescription>
      <Input
        ref={fileInput}
        id={id}
        type="file"
        hidden
        tabIndex={-1}
        accept="image/png,image/jpeg,.jpg,.jpeg,.png"
        multiple
        disabled={busy || disabled}
        aria-required={!optional}
        aria-invalid={!!message}
        aria-describedby={id + "-hint" + (message ? " " + id + "-error" : "")}
        onChange={async (event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          if (!files.length) return;
          const failure = files
            .map((file) =>
              imageError({
                fileName: file.name,
                mimeType: file.type as ReportImage["mimeType"],
                sizeBytes: file.size,
              }),
            )
            .find(Boolean);
          if (failure || files.length + images.length > 5) {
            setLocalError(failure ?? "แนบรูปภาพได้สูงสุด 5 ภาพ");
            return;
          }
          setBusy(true);
          onBusyChange?.(true);
          setLocalError("");
          const request = new AbortController();
          controller.current = request;
          try {
            const results = await Promise.allSettled(
              files.map((file) => upload(file, request.signal)),
            );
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
              setBusy(false);
              onBusyChange?.(false);
            }
          }
        }}
      />
      {message && (
        <FieldError id={id + "-error"} aria-live="polite">
          {message}
        </FieldError>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          ref={pickButton}
          type="button"
          variant="outline"
          disabled={busy || disabled || images.length >= 5}
          aria-invalid={!!message}
          aria-describedby={id + "-hint" + (message ? " " + id + "-error" : "")}
          onClick={() => fileInput.current?.click()}
        >
          <ImagePlus aria-hidden="true" /> เลือกรูปภาพ
        </Button>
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
              className="absolute right-1.5 top-1.5 z-10 rounded-full"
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
