import type { Dispatch, SetStateAction } from "react";
import type { Severity, TicketStatus } from "@/types/domain";
import Link from "next/link";
import { Search } from "lucide-react";
import { SeverityBadge, StatusBadge } from "@/components/shared/Badges";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatThaiDateTime } from "@/lib/format";

export function DepartmentAnalyticsTable({
  filteredTickets,
  tickets,
  scope,
  setScope,
  query,
  setQuery,
}: {
  filteredTickets: {
    id: string;
    ticketNumber: string;
    title: string;
    status: TicketStatus;
    severity: Severity;
    confirmedReportCount: number;
    confirmedAt: string;
    resolvedAt: string | null;
  }[];
  tickets: {
    id: string;
    ticketNumber: string;
    title: string;
    status: TicketStatus;
    severity: Severity;
    confirmedReportCount: number;
    confirmedAt: string;
    resolvedAt: string | null;
  }[];
  scope: "all" | "active" | "resolved";
  setScope: Dispatch<SetStateAction<"all" | "active" | "resolved">>;
  query: string;
  setQuery: Dispatch<SetStateAction<string>>;
}) {
  return (
    <section className="campus-panel min-w-0 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-muted/35 px-4 py-3 sm:px-5">
        <div className="flex flex-wrap items-baseline gap-2">
          <h2 className="text-base font-semibold text-foreground">รายการเรื่องที่รับผิดชอบ</h2>
          <span className="text-xs text-muted-foreground tabular-nums">
            {filteredTickets.length} / {tickets.length} เรื่อง
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="กรองรายการเรื่อง"
            className="inline-flex items-center rounded-md border border-border bg-card p-0.5"
          >
            {(
              [
                { id: "all", label: "ทั้งหมด" },
                { id: "active", label: "เปิดอยู่" },
                { id: "resolved", label: "เสร็จแล้ว" },
              ] as const
            ).map((item) => (
              <Button
                key={item.id}
                type="button"
                size="xs"
                variant={scope === item.id ? "default" : "ghost"}
                aria-pressed={scope === item.id}
                onClick={() => setScope(item.id)}
              >
                {item.label}
              </Button>
            ))}
          </div>
          <div className="relative w-full min-w-[14rem] sm:w-56">
            <Search
              size={15}
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              type="search"
              aria-label="ค้นหาเรื่องในตาราง"
              placeholder="ค้นหาเลขเรื่องหรือหัวข้อ…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="h-9 bg-card pl-8 text-xs"
            />
          </div>
        </div>
      </div>

      <DepartmentAnalyticsRows filteredTickets={filteredTickets} tickets={tickets} />
    </section>
  );
}

function DepartmentAnalyticsRows({
  filteredTickets,
  tickets,
}: {
  filteredTickets: {
    id: string;
    ticketNumber: string;
    title: string;
    status: TicketStatus;
    severity: Severity;
    confirmedReportCount: number;
    confirmedAt: string;
    resolvedAt: string | null;
  }[];
  tickets: {
    id: string;
    ticketNumber: string;
    title: string;
    status: TicketStatus;
    severity: Severity;
    confirmedReportCount: number;
    confirmedAt: string;
    resolvedAt: string | null;
  }[];
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>เรื่อง</TableHead>
          <TableHead>สถานะ</TableHead>
          <TableHead>ความรุนแรง</TableHead>
          <TableHead className="text-right">รายงานที่ยืนยัน</TableHead>
          <TableHead>ยืนยันเมื่อ</TableHead>
          <TableHead>แก้ไขเสร็จเมื่อ</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {filteredTickets.length === 0 && (
          <TableRow>
            <TableCell colSpan={6} className="py-8 text-center text-sm text-muted-foreground">
              {tickets.length === 0 ? "ยังไม่มีเรื่องที่รับผิดชอบ" : "ไม่พบเรื่องที่ตรงกับตัวกรอง"}
            </TableCell>
          </TableRow>
        )}
        {filteredTickets.map((item) => (
          <TableRow key={item.id}>
            <TableCell className="max-w-xs whitespace-normal">
              <Link
                className="inline-flex min-h-11 items-center font-medium text-foreground hover:text-primary hover:underline"
                href={`/department/tickets/${item.ticketNumber}`}
              >
                {item.ticketNumber} · {item.title}
              </Link>
            </TableCell>
            <TableCell>
              <StatusBadge status={item.status} />
            </TableCell>
            <TableCell>
              <SeverityBadge level={item.severity} />
            </TableCell>
            <TableCell className="text-right tabular-nums">{item.confirmedReportCount}</TableCell>
            <TableCell className="text-muted-foreground tabular-nums">
              {formatThaiDateTime(item.confirmedAt)}
            </TableCell>
            <TableCell className="text-muted-foreground tabular-nums">
              {item.resolvedAt ? formatThaiDateTime(item.resolvedAt) : "—"}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
