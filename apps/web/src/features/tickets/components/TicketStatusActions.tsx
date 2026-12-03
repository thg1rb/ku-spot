"use client";

import { useState } from "react";
import { toast } from "sonner";
import { ActionLabel, useActionFeedback } from "@/components/shared/ActionFeedback";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { ErrorNotice } from "@/components/shared/Controls";
import { requestAdditionalInfo } from "@/lib/api/threads";
import { ApiError } from "@/lib/api/client";
import type { Ticket } from "@/types/domain";

export function LiveRequestInfo({
  ticket,
  disabled,
  reload,
}: {
  ticket: Pick<Ticket, "id" | "status">;
  disabled: boolean;
  reload: () => void;
}) {
  const action = useActionFeedback();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  if (ticket.status !== "CONFIRMED" && ticket.status !== "IN_PROGRESS") return null;

  function confirm() {
    setError("");
    void action.run(
      async () => {
        try {
          await requestAdditionalInfo(ticket.id);
        } catch (error) {
          return error instanceof ApiError && error.status === 409
            ? "สถานะเรื่องเปลี่ยนแล้ว กรุณาตรวจสอบสถานะล่าสุด"
            : "ไม่สามารถขอข้อมูลเพิ่มเติมได้ กรุณาลองอีกครั้ง";
        }
      },
      (message) => {
        if (message) {
          setError(message);
          return;
        }
        setOpen(false);
        toast.success("ขอข้อมูลเพิ่มเติมแล้ว");
        reload();
      },
    );
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(value) => {
        if (action.pending) return;
        setOpen(value);
        setError("");
      }}
    >
      <AlertDialogTrigger asChild>
        <Button variant="outline" disabled={disabled}>
          ขอข้อมูลเพิ่มเติม
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>ขอข้อมูลเพิ่มเติม</AlertDialogTitle>
          <AlertDialogDescription>
            เรื่องจะเข้าสู่สถานะรอข้อมูลเพิ่มเติม ระบบจะเปิดช่องทางสนทนาส่วนตัวและส่งอีเมลถึงผู้แจ้งทุกคนที่มีรายงานยืนยันแล้ว
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && <ErrorNotice message={error} />}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={action.pending}>ยกเลิก</AlertDialogCancel>
          <Button disabled={action.pending} onClick={confirm}>
            <ActionLabel pending={action.pending}>เปิดช่องทางสนทนา</ActionLabel>
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
