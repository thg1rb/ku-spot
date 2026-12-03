"use client";

import { useCallback, useEffect, useId, useRef } from "react";
import { LockKeyhole, MessageCircle } from "lucide-react";
import { ErrorNotice } from "@/components/shared/Controls";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EvidenceGallery } from "@/features/reports/components/EvidenceGallery";
import { ThreadComposer, type SendMessage } from "./ThreadComposer";
import { roleLabels } from "@/features/auth/roleLabels";
import { formatThaiDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ApiError } from "@/lib/api/client";
import { getTicketThread, postThreadMessage, type PrivateMessage } from "@/lib/api/threads";
import { useApiResource } from "@/lib/api/useApiResource";
import { useLiveSession } from "@/features/auth/LiveSession";
import type { TicketStatus } from "@/types/domain";

const threadTones = {
  REPORTER: "info",
  REVIEWER: "indigo",
  DEPARTMENT_STAFF: "teal",
} as const;

function ThreadMessages({ messages, userId }: { messages: PrivateMessage[]; userId: string }) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const previousLastId = useRef<string | undefined>(undefined);
  const lastId = messages.at(-1)?.id;

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !lastId || lastId === previousLastId.current) return;
    const smooth =
      previousLastId.current && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    viewport.scrollTo?.({ top: viewport.scrollHeight, behavior: smooth ? "smooth" : "instant" });
    previousLastId.current = lastId;
  }, [lastId]);

  return (
    <div
      ref={viewportRef}
      role="log"
      aria-label="ข้อความในการสนทนา"
      aria-live="polite"
      tabIndex={0}
      className="max-h-[420px] min-h-24 min-w-0 overflow-y-auto overscroll-contain rounded-md border border-border bg-background/80 p-3 focus-visible:-outline-offset-2 sm:p-4"
    >
      {messages.length === 0 ? (
        <p className="text-sm text-muted-foreground">ยังไม่มีข้อความในบทสนทนา</p>
      ) : (
        <ol className="grid gap-3">
          {messages.map((message, index) => {
            const previous = messages[index - 1];
            const grouped =
              previous?.messageType === "USER_MESSAGE" &&
              previous.authorId === message.authorId &&
              previous.authorRole === message.authorRole &&
              previous.authorDepartmentId === message.authorDepartmentId;
            const timestamp = (
              <time dateTime={message.createdAt}>{formatThaiDateTime(message.createdAt)}</time>
            );

            if (
              message.messageType === "SESSION_OPENED" ||
              message.messageType === "SESSION_CLOSED"
            ) {
              const opener =
                message.authorRole === "DEPARTMENT_STAFF"
                  ? (message.authorDepartmentName ?? roleLabels.DEPARTMENT_STAFF)
                  : roleLabels[message.authorRole];
              return (
                <li key={message.id} className="flex justify-center">
                  <div className="flex max-w-full flex-wrap items-baseline justify-center gap-x-2 rounded-full bg-muted px-3 py-1 text-center text-xs leading-relaxed text-muted-foreground">
                    <span>
                      {opener}{" "}
                      {message.messageType === "SESSION_OPENED" ? "เปิดการสนทนา" : "ปิดการสนทนา"}
                    </span>
                    {timestamp}
                  </div>
                </li>
              );
            }

            const isOwnMessage = message.authorId === userId;
            const gallery = !!message.images?.length && (
              <div className="w-64 max-w-full">
                <EvidenceGallery
                  align={isOwnMessage ? "end" : "start"}
                  images={message.images.map((image) => ({
                    ...image,
                    url: image.previewUrl,
                    alt: image.fileName,
                  }))}
                />
              </div>
            );
            if (isOwnMessage)
              return (
                <li
                  key={message.id}
                  className={cn(
                    "campus-enter ms-auto grid max-w-[85%] min-w-0 grid-cols-[minmax(0,1fr)] justify-items-end gap-1",
                    grouped && "-mt-1.5",
                  )}
                >
                  {message.body && (
                    <p className="min-w-0 rounded-lg rounded-br-xs bg-primary px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap text-primary-foreground [overflow-wrap:anywhere]">
                      {message.body}
                    </p>
                  )}
                  {gallery}
                  <div className="flex flex-wrap items-baseline justify-end gap-x-2 px-1 text-xs leading-relaxed text-muted-foreground">
                    <span className="font-semibold">คุณ</span>
                    {timestamp}
                  </div>
                </li>
              );

            const tone = threadTones[message.authorRole];
            const role = roleLabels[message.authorRole];
            const sender =
              message.authorRole === "DEPARTMENT_STAFF"
                ? (message.authorDepartmentName ?? role)
                : message.authorRole === "REPORTER"
                  ? message.authorUsername
                  : role;

            return (
              <li
                key={message.id}
                className={cn(
                  "campus-enter me-auto grid max-w-[85%] min-w-0 grid-cols-[2rem_minmax(0,1fr)] items-start gap-2",
                  grouped && "-mt-1.5",
                )}
              >
                {!grouped && (
                  <Avatar aria-hidden="true">
                    <AvatarFallback data-tone={tone} className="border font-semibold">
                      {Array.from(sender ?? role)[0]}
                    </AvatarFallback>
                  </Avatar>
                )}
                <div className="col-start-2 grid min-w-0 grid-cols-[minmax(0,1fr)] justify-items-start gap-1">
                  {!grouped && (
                    <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 px-1 text-xs leading-normal">
                      <span className="font-semibold [overflow-wrap:anywhere]">
                        {message.authorRole === "REPORTER" && sender
                          ? `@${sender}`
                          : (sender ?? role)}
                      </span>
                      <Badge
                        variant="outline"
                        data-tone={tone}
                        className="h-auto max-w-full whitespace-normal"
                      >
                        {role}
                      </Badge>
                    </div>
                  )}
                  {message.body && (
                    <p className="min-w-0 rounded-lg rounded-bl-xs border border-border bg-card px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]">
                      {message.body}
                    </p>
                  )}
                  {gallery}
                  <div className="px-1 text-xs leading-relaxed text-muted-foreground">
                    {timestamp}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

export function LivePrivateThread({
  ticketId,
  status,
}: {
  ticketId: string;
  status: TicketStatus;
}) {
  const { session } = useLiveSession();
  if (
    session.status !== "authenticated" ||
    (status !== "IN_PROGRESS" && status !== "WAITING_INFORMATION")
  )
    return null;
  return (
    <LiveThreadResource
      key={`${ticketId}:${session.user.id}:${status}`}
      ticketId={ticketId}
      userId={session.user.id}
    />
  );
}

function LiveThreadResource({ ticketId, userId }: { ticketId: string; userId: string }) {
  const load = useCallback((signal: AbortSignal) => getTicketThread(ticketId, signal), [ticketId]);
  const { result, reload, previousValue } = useApiResource(load);
  if (result.status === "error") {
    const error = result.error;
    if (error instanceof ApiError && [401, 403, 404].includes(error.status)) return null;
    return (
      <div className="grid gap-2">
        <ErrorNotice message="ไม่สามารถโหลดบทสนทนาได้" />
        <Button variant="outline" onClick={reload}>
          ลองอีกครั้ง
        </Button>
      </div>
    );
  }
  const thread = result.status === "ready" ? result.value : previousValue;
  if (!thread?.canView) return null;
  return (
    <ThreadPanel
      userId={userId}
      ticketId={ticketId}
      messages={thread.messages}
      onSend={
        thread.canPost
          ? async (input) => {
              try {
                await postThreadMessage(ticketId, input);
                reload();
              } catch (error) {
                if (error instanceof ApiError && [401, 403, 409].includes(error.status)) reload();
                return "ส่งข้อความไม่ได้ กรุณาตรวจสอบสิทธิ์และสถานะเรื่อง แล้วลองอีกครั้ง";
              }
            }
          : undefined
      }
    />
  );
}

function ThreadPanel({
  userId,
  ticketId,
  messages,
  onSend,
}: {
  userId: string;
  messages: PrivateMessage[];
  ticketId: string;
  onSend?: SendMessage;
}) {
  const headingId = useId();
  const canPost = !!onSend;
  return (
    <section aria-labelledby={headingId} className="campus-panel grid min-w-0 overflow-hidden">
      <header className="grid gap-2 border-b border-border bg-muted/50 p-3 sm:p-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h2 id={headingId} className="flex min-w-0 items-start gap-2 text-base font-semibold">
            <LockKeyhole size={19} className="mt-0.5 shrink-0" aria-hidden="true" />{" "}
            ช่องทางขอข้อมูลเพิ่มเติม
          </h2>
          <Badge
            variant="outline"
            data-tone={canPost ? "waiting" : "neutral"}
            className="h-auto max-w-full whitespace-normal"
          >
            {canPost ? <MessageCircle aria-hidden="true" /> : <LockKeyhole aria-hidden="true" />}
            {canPost ? "เปิดสนทนา · รอข้อมูลเพิ่มเติม" : "ประวัติการสนทนา · อ่านอย่างเดียว"}
          </Badge>
        </div>
        <p className="rounded-md border bg-card px-3 py-2 text-sm text-foreground">
          แชทส่วนตัวระหว่างผู้แจ้ง หน่วยงานที่รับผิดชอบ และผู้ตรวจสอบ
          ระบบจะลบบทสนทนาและรูปภาพทั้งหมดอย่างถาวรเมื่อดำเนินการแก้ไขเรื่องนี้เสร็จสิ้น
        </p>
      </header>
      <div className="min-w-0 p-3 sm:p-4">
        <ThreadMessages messages={messages} userId={userId} />
      </div>
      {onSend ? (
        <ThreadComposer ticketId={ticketId} onSend={onSend} />
      ) : (
        <p className="flex items-start gap-2 border-t bg-muted/60 px-4 py-3 text-sm text-muted-foreground">
          <LockKeyhole size={17} aria-hidden="true" className="mt-0.5 shrink-0" />
          ปิดการส่งข้อความแล้ว เนื่องจากหน่วยงานกำลังดำเนินการแก้ไข
          (แสดงเฉพาะประวัติการสนทนาจากสถานะรอข้อมูลเพิ่มเติม)
        </p>
      )}
    </section>
  );
}
