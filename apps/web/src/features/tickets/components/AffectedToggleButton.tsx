"use client";

import { useState } from "react";
import Link from "next/link";
import { HandHeart } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useLiveSession } from "@/features/auth/LiveSession";
import { cn } from "@/lib/utils";
import { loginLink } from "@/components/shared/Controls";
import { ApiError } from "@/lib/api/client";
import { markTicketAffected, unmarkTicketAffected, type Affected } from "@/lib/api/publicTickets";

export function AffectedToggleButton({
  active,
  marked,
  count,
  ticketId,
  ticketNumber,
  signedIn,
  onChange,
  onConflict,
  className,
}: {
  active: boolean;
  marked: boolean;
  count: number;
  ticketId: string;
  ticketNumber: string;
  signedIn: boolean;
  onChange: (result: Affected) => void;
  onConflict: () => void;
  className?: string;
}) {
  const { refresh } = useLiveSession();
  const [pending, setPending] = useState(false);
  const [pop, setPop] = useState(0);
  const label = marked && active ? "ยกเลิกการระบุว่าได้รับผลกระทบ" : "ฉันได้รับผลกระทบ";
  const content = (
    <>
      <HandHeart
        key={pop}
        className={pop ? "campus-pop" : undefined}
        fill={marked && active ? "currentColor" : "none"}
        aria-hidden="true"
      />
      <span>
        {label}{" "}
        <span key={count} className="campus-enter inline-block tabular-nums">
          ({count})
        </span>
      </span>
    </>
  );
  if (active && !signedIn)
    return (
      <Button asChild className={className}>
        <Link href={loginLink(`/tickets/${ticketNumber}`)}>{content}</Link>
      </Button>
    );
  return (
    <Button
      className={cn(className)}
      disabled={!active || pending}
      aria-pressed={marked}
      variant={marked ? "default" : "outline"}
      onClick={async () => {
        setPending(true);
        try {
          onChange(await (marked ? unmarkTicketAffected(ticketId) : markTicketAffected(ticketId)));
          setPop((value) => value + 1);
        } catch (error) {
          if (
            error instanceof ApiError &&
            error.status === 409 &&
            error.code === "TICKET_IS_FINAL"
          ) {
            toast.error("เรื่องนี้แก้ไขเสร็จแล้ว ระบบจะอัปเดตสถานะเรื่อง");
            onConflict();
          } else if (
            error instanceof ApiError &&
            error.status === 401 &&
            error.code === "UNAUTHENTICATED"
          ) {
            toast.error("เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง");
            await refresh();
          } else {
            toast.error("ไม่สามารถอัปเดตสถานะผู้ได้รับผลกระทบได้");
          }
        } finally {
          setPending(false);
        }
      }}
    >
      {content}
    </Button>
  );
}
