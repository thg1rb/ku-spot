"use client";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

import type { useMergeWorkspace } from "./useMergeWorkspace";

export function MergeConfirmation({
  confirmOpen,
  setConfirmOpen,
  source,
  target,
  willAutoResolveTarget,
  executeMerge,
}: ReturnType<typeof useMergeWorkspace>["confirmation"]) {
  return (
    <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            ยืนยันรวม {source?.ticketNumber} เข้ากับ {target?.ticketNumber}
          </AlertDialogTitle>
          <AlertDialogDescription>
            รายงานที่ยืนยันแล้ว ({source?.confirmedReportCount ?? 0} รายงาน) และผู้ได้รับผลกระทบจาก{" "}
            {source?.ticketNumber} จะถูกย้ายไปยัง {target?.ticketNumber} และ {source?.ticketNumber}{" "}
            จะถูกลบออกจากระบบอย่างถาวร (ไม่สามารถย้อนกลับได้)
            {willAutoResolveTarget
              ? " นอกจากนี้หน่วยงานที่เลือกบนเคสปลายทางเสร็จสิ้นครบแล้ว เคสปลายทางจะถูกปิดเป็นแก้ไขเสร็จแล้วทันที"
              : ""}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>ยกเลิก</AlertDialogCancel>
          <AlertDialogAction onClick={() => void executeMerge()}>ยืนยันการรวมเคส</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
