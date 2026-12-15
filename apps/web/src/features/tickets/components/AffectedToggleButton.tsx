"use client";

import { useState } from "react";
import { HandHeart } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ApiError } from "@/lib/api/client";
import { markTicketAffected, unmarkTicketAffected, type Affected } from "@/lib/api/publicTickets";

export function AffectedToggleButton({
  active,
  marked,
  count,
  ticketId,
  onChange,
  onConflict,
  className,
}: {
  active: boolean;
  marked: boolean;
  count: number;
  ticketId: string;
  onChange: (result: Affected) => void;
  onConflict: () => void;
  className?: string;
}) {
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
