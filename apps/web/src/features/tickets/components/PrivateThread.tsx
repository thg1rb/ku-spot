"use client";

import type { ReactNode } from "react";

import { useEffect, useId, useRef, useState } from "react";
import { LockKeyhole, MessageCircle } from "lucide-react";
import { ErrorNotice } from "@/components/shared/Controls";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { EvidenceGallery } from "@/features/reports/components/EvidenceGallery";
import { ThreadComposer, type SendMessage } from "./ThreadComposer";
import { roleLabels } from "@/features/auth/roleLabels";
import { formatThaiDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ApiError } from "@/lib/api/client";
import { postThreadMessage, type PrivateMessage } from "@/lib/api/threads";
import { useLiveThread } from "./useLiveThread";
import { useLiveSession } from "@/features/auth/LiveSession";
import type { TicketStatus } from "@/types/domain";

const threadTones = {
  REPORTER: "info",
  REVIEWER: "indigo",
  DEPARTMENT_STAFF: "teal",
} as const;

function ThreadMessages({ messages, userId }: { messages: PrivateMessage[]; userId: string }) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);
  const displayedIds = useRef(new Set<string>());
  const [unread, setUnread] = useState(false);

  function scrollToBottom(smooth: boolean) {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    viewport.scrollTo?.({
      top: viewport.scrollHeight,
      behavior: smooth && !reduceMotion ? "smooth" : "instant",
    });
    setUnread(false);
  }

  useEffect(() => {
    const previous = displayedIds.current;
    const added = messages.filter(({ id }) => !previous.has(id));
    displayedIds.current = new Set(messages.map(({ id }) => id));
    if (added.length === 0) return;
    const initial = previous.size === 0;
    const sentByViewer = added.some(
      (message) => message.messageType === "USER_MESSAGE" && message.authorId === userId,
    );
    if (initial || nearBottom.current || sentByViewer) scrollToBottom(!initial);
    else setUnread(true);
  }, [messages, userId]);

  return (
    <div className="relative min-w-0">
      <div
        ref={viewportRef}
        role="log"
        aria-label="ข้อความในการสนทนา"
        aria-live="polite"
        tabIndex={0}
        onScroll={({ currentTarget }) => {
          nearBottom.current =
            currentTarget.scrollHeight - currentTarget.scrollTop - currentTarget.clientHeight <= 80;
          if (nearBottom.current) setUnread(false);
        }}
        className="max-h-[420px] min-h-24 min-w-0 overflow-y-auto overscroll-contain bg-muted/15 px-4 py-4 focus-visible:-outline-offset-2 sm:px-5"
      >
        {messages.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">ยังไม่มีข้อความในบทสนทนา</p>
        ) : (
          <ol className="grid gap-3.5">
            {messages.map((message, index) => (
              <ThreadEntry
                key={message.id}
                message={message}
                previous={messages[index - 1]}
                userId={userId}
              />
            ))}
          </ol>
        )}
      </div>
      {unread && (
        <Button
          type="button"
          variant="outline"
          className="absolute right-4 bottom-3 min-h-11"
          onClick={() => {
            viewportRef.current?.focus({ preventScroll: true });
            scrollToBottom(true);
          }}
        >
          มีข้อความใหม่ ↓
        </Button>
      )}
    </div>
  );
}

function ThreadEntry({
  message,
  previous,
  userId,
}: {
  message: PrivateMessage;
  previous: PrivateMessage | undefined;
  userId: string;
}) {
  const grouped =
    previous?.messageType === "USER_MESSAGE" &&
    previous.authorId === message.authorId &&
    previous.authorRole === message.authorRole &&
    previous.authorDepartmentId === message.authorDepartmentId;
  const timestamp = (
    <time dateTime={message.createdAt}>{formatThaiDateTime(message.createdAt)}</time>
  );

  if (message.messageType === "SESSION_OPENED" || message.messageType === "SESSION_CLOSED")
    return <SessionEntry message={message} timestamp={timestamp} />;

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
  const content = { message, grouped, gallery, timestamp };
  if (isOwnMessage) return <OwnThreadMessage {...content} />;
  return <OtherThreadMessage {...content} />;
}

function SessionEntry({ message, timestamp }: { message: PrivateMessage; timestamp: ReactNode }) {
  const opener =
    message.authorRole === "DEPARTMENT_STAFF"
      ? (message.authorDepartmentName ?? roleLabels.DEPARTMENT_STAFF)
      : roleLabels[message.authorRole];
  return (
    <li className="flex justify-center">
      <div className="flex max-w-full flex-wrap items-baseline justify-center gap-x-2 rounded-full bg-muted px-3 py-1 text-center text-xs leading-relaxed text-muted-foreground">
        <span>
          {opener} {message.messageType === "SESSION_OPENED" ? "เปิดการสนทนา" : "ปิดการสนทนา"}
        </span>
        {timestamp}
      </div>
    </li>
  );
}

type ThreadMessageProps = {
  message: PrivateMessage;
  grouped: boolean;
  gallery: ReactNode;
  timestamp: ReactNode;
};

function OwnThreadMessage({ message, grouped, gallery, timestamp }: ThreadMessageProps) {
  return (
    <li
      className={cn(
        "campus-enter ms-auto grid max-w-[85%] min-w-0 grid-cols-[minmax(0,1fr)] justify-items-end gap-1",
        grouped && "-mt-1.5",
      )}
    >
      {message.body && (
        <p className="min-w-0 rounded-2xl rounded-br-sm bg-primary px-3.5 py-2 text-sm leading-relaxed whitespace-pre-wrap text-primary-foreground [overflow-wrap:anywhere]">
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
}

function OtherThreadMessage({ message, grouped, gallery, timestamp }: ThreadMessageProps) {
  const tone = threadTones[message.authorRole];
  const role = roleLabels[message.authorRole];
  function authorDisplayName() {
    if (message.authorRole === "DEPARTMENT_STAFF") return message.authorDepartmentName ?? role;
    if (message.authorRole === "REPORTER") return message.authorUsername;
    return role;
  }

  const sender = authorDisplayName();

  return (
    <li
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
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 px-1 text-xs leading-normal">
            <span className="font-semibold text-foreground [overflow-wrap:anywhere]">
              {message.authorRole === "REPORTER" && sender ? `@${sender}` : (sender ?? role)}
            </span>
            <span data-tone={tone} className="bg-transparent! font-medium">
              {role}
            </span>
          </div>
        )}
        {message.body && (
          <p className="min-w-0 rounded-2xl rounded-bl-sm border border-border bg-card px-3.5 py-2 text-sm leading-relaxed whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]">
            {message.body}
          </p>
        )}
        {gallery}
        <div className="px-1 text-xs leading-relaxed text-muted-foreground">{timestamp}</div>
      </div>
    </li>
  );
}

export function LivePrivateThread({
  ticketId,
  status,
  onTicketStateChange,
}: {
  ticketId: string;
  status: TicketStatus;
  onTicketStateChange?: () => void;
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
      onTicketStateChange={onTicketStateChange}
    />
  );
}

function LiveThreadResource({
  ticketId,
  userId,
  onTicketStateChange,
}: {
  ticketId: string;
  userId: string;
  onTicketStateChange?: () => void;
}) {
  const { thread, connection, error, reload, append } = useLiveThread(
    ticketId,
    onTicketStateChange,
  );
  if (error) {
    return (
      <div className="grid gap-2">
        <ErrorNotice message="ไม่สามารถโหลดบทสนทนาได้" />
        <Button variant="outline" onClick={reload}>
          ลองอีกครั้ง
        </Button>
      </div>
    );
  }
  if (!thread?.canView) return null;
  return (
    <ThreadPanel
      userId={userId}
      ticketId={ticketId}
      messages={thread.messages}
      connection={connection}
      onSend={
        thread.canPost
          ? async (input) => {
              try {
                append(await postThreadMessage(ticketId, input));
              } catch (error) {
                if (error instanceof ApiError && [401, 403, 404, 409].includes(error.status)) {
                  reload();
                  onTicketStateChange?.();
                }
                return "ส่งข้อความไม่ได้ กรุณาตรวจสอบสิทธิ์และสถานะเรื่อง แล้วลองอีกครั้ง";
              }
            }
          : undefined
      }
    />
  );
}

const connectionLabels = {
  live: "สด",
  reconnecting: "กำลังเชื่อมต่อใหม่…",
  polling: "อัปเดตเป็นระยะ",
};

function ThreadPanel({
  userId,
  ticketId,
  messages,
  connection,
  onSend,
}: {
  userId: string;
  messages: PrivateMessage[];
  ticketId: string;
  connection: ReturnType<typeof useLiveThread>["connection"];
  onSend?: SendMessage;
}) {
  const headingId = useId();
  const canPost = !!onSend;
  return (
    <section aria-labelledby={headingId} className="campus-panel grid min-w-0 overflow-hidden">
      <header className="grid min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/35 px-4 py-3 sm:px-5">
          <h2 id={headingId} className="flex min-w-0 items-center gap-2 text-base font-semibold">
            <LockKeyhole size={16} className="shrink-0 text-primary" aria-hidden="true" />
            ช่องทางขอข้อมูลเพิ่มเติม
          </h2>
          <span
            data-tone={canPost ? "waiting" : "neutral"}
            className="inline-flex items-center gap-1.5 bg-transparent! text-xs font-medium"
          >
            {canPost ? (
              <MessageCircle className="size-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <LockKeyhole className="size-3.5 shrink-0" aria-hidden="true" />
            )}
            {canPost ? "เปิดสนทนา · รอข้อมูลเพิ่มเติม" : "ประวัติการสนทนา · อ่านอย่างเดียว"}
            {canPost && (
              <span role="status" className="text-muted-foreground">
                · {connectionLabels[connection]}
              </span>
            )}
          </span>
        </div>
        <p className="border-b border-border/70 bg-muted/20 px-4 py-2 text-xs leading-relaxed text-muted-foreground sm:px-5">
          แชทส่วนตัวระหว่างผู้แจ้ง หน่วยงานที่รับผิดชอบ และผู้ตรวจสอบ
          ระบบจะลบบทสนทนาและรูปภาพทั้งหมดอย่างถาวรเมื่อดำเนินการแก้ไขเรื่องนี้เสร็จสิ้น
        </p>
      </header>
      <ThreadMessages messages={messages} userId={userId} />
      {onSend ? (
        <ThreadComposer ticketId={ticketId} onSend={onSend} />
      ) : (
        <p className="flex items-start gap-2 border-t border-border bg-muted/25 px-4 py-2.5 text-xs leading-relaxed text-muted-foreground sm:px-5">
          <LockKeyhole size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
          ปิดการส่งข้อความแล้ว เนื่องจากหน่วยงานกำลังดำเนินการแก้ไข
          (แสดงเฉพาะประวัติการสนทนาจากสถานะรอข้อมูลเพิ่มเติม)
        </p>
      )}
    </section>
  );
}
