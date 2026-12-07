"use client";

import { useEffect, useId, useRef, useState } from "react";
import Image from "next/image";
import { ImagePlus, LoaderCircle, Send, X } from "lucide-react";
import { ActionLabel, useActionFeedback } from "@/components/shared/ActionFeedback";
import { ErrorNotice } from "@/components/shared/Controls";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { uploadThreadImage } from "@/lib/api/media";
import type { ThreadMessageInput } from "@/lib/api/threads";
import {
  maxThreadImagesPerMessage,
  normalizeThreadImageFile,
  threadImageContentError,
  threadImageError,
} from "@/lib/domain/validation";

export type SendMessage = (input: ThreadMessageInput) => Promise<string | undefined>;

type DraftImage = {
  url: string;
  name: string;
  controller: AbortController;
  imageId?: string;
};

function release(image: DraftImage) {
  image.controller.abort();
  URL.revokeObjectURL(image.url);
}

export function ThreadComposer({ ticketId, onSend }: { ticketId: string; onSend: SendMessage }) {
  const {
    action,
    inputId,
    fileInput,
    textareaRef,
    staged,
    body,
    changeMessage,
    pasteImages,
    handleMessageKey,
    error,
    remove,
    add,
    invalidText,
    disabled,
    send,
  } = useThreadDraft(ticketId, onSend);
  return (
    <form
      className="grid min-w-0 gap-2 border-t bg-card p-3 sm:p-4"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) event.preventDefault();
      }}
      onDrop={(event) => {
        if (event.dataTransfer.files.length) {
          event.preventDefault();
          add(Array.from(event.dataTransfer.files));
        }
      }}
    >
      {staged.length > 0 && (
        <DraftAttachments staged={staged} pending={action.pending} remove={remove} />
      )}
      <Field className="min-w-0 gap-2">
        <FieldLabel htmlFor={inputId} className="sr-only">
          ข้อความตอบกลับ
        </FieldLabel>
        <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2">
          <input
            ref={fileInput}
            type="file"
            accept="image/png,image/jpeg,.png,.jpg,.jpeg"
            multiple
            hidden
            aria-label="เลือกรูปภาพ"
            onChange={(event) => {
              add(Array.from(event.target.files ?? []));
              event.target.value = "";
            }}
          />
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="min-h-11"
            aria-label="แนบรูปภาพ"
            disabled={action.pending || staged.length >= maxThreadImagesPerMessage}
            onClick={() => fileInput.current?.click()}
          >
            <ImagePlus aria-hidden="true" />
          </Button>
          <Textarea
            ref={textareaRef}
            id={inputId}
            name="thread-message"
            rows={1}
            value={body}
            disabled={action.pending}
            aria-invalid={invalidText}
            aria-describedby={`${inputId}-hint`}
            className="field-sizing-fixed h-11 max-h-11 min-h-11 resize-none overflow-y-auto py-[9px] leading-6"
            placeholder="พิมพ์ข้อความ…"
            onChange={changeMessage}
            onPaste={pasteImages}
            onKeyDown={handleMessageKey}
          />
          <Button type="submit" className="min-h-11" disabled={disabled}>
            <ActionLabel pending={action.pending}>
              <Send aria-hidden="true" /> ส่ง
            </ActionLabel>
          </Button>
        </div>
        <FieldDescription id={`${inputId}-hint`} className="text-xs">
          .png, .jpg, .jpeg · ไม่เกิน 5 MB ต่อรูป · สูงสุด 5 รูปต่อข้อความ · ไม่จำกัดจำนวนรูปในบทสนทนา
        </FieldDescription>
      </Field>
      {(error || invalidText) && (
        <ErrorNotice message={error || "กรุณากรอกข้อความไม่เกิน 5,000 ตัวอักษร"} />
      )}
    </form>
  );
}
function useThreadDraft(ticketId: string, onSend: SendMessage) {
  const action = useActionFeedback();
  const inputId = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [body, setBody] = useState("");
  const [error, setError] = useState("");

  const { staged, stagedRef, add, remove, update } = useThreadAttachments(
    ticketId,
    action.pending,
    setError,
  );

  const text = body.trim();
  const invalidText = Array.from(text).length > 5000 || text.includes("\0");
  const disabled =
    action.pending ||
    invalidText ||
    (!text && !staged.length) ||
    staged.some((image) => !image.imageId);

  function send() {
    if (disabled || stagedRef.current.some((image) => !image.imageId)) return;
    const imageIds = stagedRef.current.flatMap(({ imageId }) => (imageId ? [imageId] : []));
    void action.run(
      () => onSend({ body: text, imageIds }),
      (message) => {
        if (!message) {
          setBody("");
          if (textareaRef.current) textareaRef.current.scrollTop = 0;
          stagedRef.current.forEach(release);
          update([]);
        }
        setError(message ?? "");
      },
    );
  }

  function changeMessage(event: React.ChangeEvent<HTMLTextAreaElement>) {
    const textarea = event.currentTarget;
    const { value, selectionStart, selectionEnd } = textarea;
    setBody(value);
    setError("");
    if (selectionStart === value.length && selectionEnd === value.length) {
      textarea.scrollTop = textarea.scrollHeight;
    }
  }
  function pasteImages(event: React.ClipboardEvent<HTMLTextAreaElement>) {
    const images = Array.from(event.clipboardData.files).filter(({ type }) =>
      type.startsWith("image/"),
    );
    if (images.length) {
      if (!event.clipboardData.getData("text")) event.preventDefault();
      add(images);
    }
  }
  function handleMessageKey(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (!event.repeat) send();
  }

  return {
    action,
    inputId,
    fileInput,
    textareaRef,
    staged,
    body,
    changeMessage,
    pasteImages,
    handleMessageKey,
    error,
    remove,
    add,
    invalidText,
    disabled,
    send,
  };
}

function DraftAttachments({
  staged,
  pending,
  remove,
}: {
  staged: DraftImage[];
  pending: boolean;
  remove: (image: DraftImage) => void;
}) {
  return (
    <ul className="flex flex-wrap gap-2" aria-label="รูปภาพที่แนบ">
      {staged.map((image) => (
        <li key={image.url} className="relative size-20 rounded-md border bg-muted">
          <Image
            src={image.url}
            alt={image.name}
            fill
            unoptimized
            sizes="80px"
            className="rounded-md object-cover"
          />
          {!image.imageId && (
            <span
              role="status"
              className="absolute inset-0 grid place-items-center rounded-md bg-background/75"
            >
              <LoaderCircle className="size-5 animate-spin" aria-hidden="true" />
              <span className="sr-only">กำลังอัปโหลด {image.name}</span>
            </span>
          )}
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            className="absolute end-0.5 top-0.5"
            aria-label={`นำ ${image.name} ออก`}
            disabled={pending}
            onClick={() => remove(image)}
          >
            <X aria-hidden="true" />
          </Button>
        </li>
      ))}
    </ul>
  );
}

function useThreadAttachments(
  ticketId: string,
  pending: boolean,
  setError: (error: string) => void,
) {
  const stagedRef = useRef<DraftImage[]>([]);
  const [staged, setStaged] = useState<DraftImage[]>([]);
  useEffect(() => () => stagedRef.current.forEach(release), []);

  function update(images: DraftImage[]) {
    stagedRef.current = images;
    setStaged(images);
  }

  function remove(image: DraftImage) {
    release(image);
    update(stagedRef.current.filter(({ url }) => url !== image.url));
  }

  async function stage(file: File, draft: DraftImage) {
    try {
      const error = await threadImageContentError(file, draft.url);
      if (draft.controller.signal.aborted) return;
      if (error) {
        remove(draft);
        setError(error);
        return;
      }
      const { imageId } = await uploadThreadImage(ticketId, file, draft.controller.signal);
      if (!draft.controller.signal.aborted) {
        update(
          stagedRef.current.map((image) =>
            image.url === draft.url ? { ...image, imageId } : image,
          ),
        );
      }
    } catch {
      if (draft.controller.signal.aborted) return;
      remove(draft);
      setError("อัปโหลดรูปภาพไม่สำเร็จ กรุณาลองอีกครั้ง");
    }
  }

  function add(files: File[]) {
    if (pending || !files.length) return;
    setError("");
    for (const file of files) {
      if (stagedRef.current.length === maxThreadImagesPerMessage) {
        setError("แนบได้สูงสุด 5 รูปต่อข้อความ");
        return;
      }
      const error = threadImageError(file);
      if (error) {
        setError(error);
        continue;
      }
      const normalizedFile = normalizeThreadImageFile(file);
      const draft = {
        name: normalizedFile.name,
        url: URL.createObjectURL(normalizedFile),
        controller: new AbortController(),
      };
      update([...stagedRef.current, draft]);
      void stage(normalizedFile, draft);
    }
  }

  return { staged, stagedRef, add, remove, update };
}
