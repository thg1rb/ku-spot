"use client";

import { RotateCcw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { AIPolicyRecord } from "@/lib/api/aiPolicy";

export function PolicyHistoryCard({
  history,
  pending,
  onActivate,
}: {
  history: AIPolicyRecord[];
  pending: boolean;
  onActivate: (record: AIPolicyRecord) => void;
}) {
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>ประวัติเวอร์ชันนโยบาย AI</CardTitle>
        <CardDescription>
          สามารถสลับกลับไปใช้เวอร์ชันก่อนหน้าได้ทันที (บันทึกใน Audit Log ทุกครั้ง)
        </CardDescription>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>เวอร์ชัน</TableHead>
              <TableHead>ค่าน้ำหนัก (S / O / A / U)</TableHead>
              <TableHead>เกณฑ์ (M / H / C)</TableHead>
              <TableHead>หมายเหตุ</TableHead>
              <TableHead>สถานะ</TableHead>
              <TableHead>จัดการ</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {history.map((item) => {
              const w = item.policy.weights;
              const t = item.policy.thresholds;
              return (
                <TableRow key={item.id}>
                  <TableCell className="font-medium tabular-nums">v{item.version}</TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">
                    {w.safetyRisk} / {w.operationalImpact} / {w.affectedScope} / {w.urgency}
                  </TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">
                    {t.medium} / {t.high} / {t.critical}
                  </TableCell>
                  <TableCell className="min-w-40 text-sm text-muted-foreground">
                    {item.note || "—"}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    {item.isActive ? (
                      <Badge variant="outline" data-tone="brand">
                        ใช้งานอยู่
                      </Badge>
                    ) : (
                      <Badge variant="outline" data-tone="neutral">
                        ไม่ได้ใช้งาน
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    {!item.isActive && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={pending}
                        onClick={() => onActivate(item)}
                      >
                        <RotateCcw size={14} aria-hidden="true" />
                        สลับมาใช้นี้
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
