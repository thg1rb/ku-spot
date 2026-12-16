import Link from "next/link";
import { SeverityBadge, StatusBadge, severityLabels } from "@/components/shared/Badges";
import { matchesSearch } from "@/components/shared/ResultFilters";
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
import type { DepartmentAnalytics } from "@/lib/api/analytics";
import { formatDuration, formatThaiDateTime } from "@/lib/format";
import type { Severity } from "@/types/domain";

const scopeLabels = {
  all: "ทั้งหมด",
  pending: "รอหน่วยงานเรา",
  waiting: "รอหน่วยงานร่วม",
  resolved: "แก้ไขเสร็จแล้ว",
};

type Scope = keyof typeof scopeLabels;
type Ticket = DepartmentAnalytics["tickets"][number];

const sortLabels = {
  recent: "ล่าสุด",
  duration: "ค้างนานสุด / ใช้เวลานานสุด",
  severity: "ความรุนแรงสูงสุด",
  reports: "รายงานมากสุด",
};

const severityOrder: Severity[] = ["CRITICAL", "HIGH", "MEDIUM", "LOW"];

export type TicketFilters = {
  scope: Scope;
  severity: Severity | "all";
  query: string;
  category: string;
  location: string;
  sort: keyof typeof sortLabels;
};

export const defaultTicketFilters: TicketFilters = {
  scope: "all",
  severity: "all",
  query: "",
  category: "",
  location: "",
  sort: "recent",
};

function workScope(ticket: Ticket): Exclude<Scope, "all"> {
  if (ticket.status === "RESOLVED") return "resolved";
  return ticket.myDepartmentCompleted ? "waiting" : "pending";
}

function duration(ticket: Ticket) {
  return ticket.status === "RESOLVED" ? ticket.resolutionTimeMs : ticket.agingMs;
}

function compareTickets(left: Ticket, right: Ticket, sort: TicketFilters["sort"]) {
  const recent = Date.parse(right.confirmedAt) - Date.parse(left.confirmedAt);
  switch (sort) {
    case "duration":
      return (duration(right) ?? -1) - (duration(left) ?? -1) || recent;
    case "severity":
      return severityOrder.indexOf(left.severity) - severityOrder.indexOf(right.severity) || recent;
    case "reports":
      return right.confirmedReportCount - left.confirmedReportCount || recent;
    default:
      return recent;
  }
}

const selectClass =
  "min-h-11 w-full rounded-md border border-input bg-card px-2.5 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const thaiOrder = new Intl.Collator("th");

function SelectFilter<Value extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly (readonly [Value, string])[];
  value: Value;
  onChange: (value: Value) => void;
}) {
  return (
    <label className="grid min-w-0 content-start gap-1 text-xs font-medium text-muted-foreground">
      {label}
      <select
        className={selectClass}
        value={value}
        onChange={(e) => onChange(e.target.value as Value)}
      >
        {options.map(([option, name]) => (
          <option key={option} value={option}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}

export const analyticsSelectClass = selectClass;

export function DepartmentAnalyticsTable({
  tickets,
  filters,
  onChange,
  headingRef,
}: {
  tickets: Ticket[];
  filters: TicketFilters;
  onChange: (filters: TicketFilters) => void;
  headingRef: React.Ref<HTMLHeadingElement>;
}) {
  const rows = tickets
    .filter(
      (ticket) =>
        (filters.scope === "all" || workScope(ticket) === filters.scope) &&
        (filters.severity === "all" || ticket.severity === filters.severity) &&
        (!filters.category || ticket.categoryName === filters.category) &&
        (!filters.location || ticket.locationName === filters.location) &&
        matchesSearch(
          filters.query,
          ticket.ticketNumber,
          ticket.title,
          ticket.categoryName,
          ticket.locationName,
        ),
    )
    .sort((left, right) => compareTickets(left, right, filters.sort));

  return (
    <section
      aria-labelledby="department-ticket-table"
      className="campus-panel min-w-0 overflow-hidden"
    >
      <header className="grid gap-4 border-b border-border p-4 sm:p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2
            id="department-ticket-table"
            ref={headingRef}
            tabIndex={-1}
            className="scroll-mt-6 text-lg font-semibold"
          >
            รายการเรื่องที่รับผิดชอบ
          </h2>
          <p aria-live="polite" className="text-sm text-muted-foreground tabular-nums">
            {rows.length.toLocaleString("th-TH")} จาก {tickets.length.toLocaleString("th-TH")} เรื่อง
          </p>
        </div>
        <TicketFilterControls tickets={tickets} filters={filters} onChange={onChange} />
      </header>

      {rows.length > 0 ? (
        <TicketRows rows={rows} />
      ) : (
        <div className="grid justify-items-center gap-2 p-6 text-center text-sm text-muted-foreground">
          <p>{tickets.length ? "ไม่พบเรื่องที่ตรงกับตัวกรอง" : "ไม่มีข้อมูลในช่วงเวลานี้"}</p>
          {tickets.length ? (
            <Button
              variant="outline"
              className="min-h-11"
              onClick={() => onChange(defaultTicketFilters)}
            >
              ล้างตัวกรอง
            </Button>
          ) : (
            <p>เลือกช่วงเวลาอื่นเพื่อดูเรื่องที่รับผิดชอบ</p>
          )}
        </div>
      )}
    </section>
  );
}

function TicketFilterControls({
  tickets,
  filters,
  onChange,
}: {
  tickets: Ticket[];
  filters: TicketFilters;
  onChange: (filters: TicketFilters) => void;
}) {
  function valuesFor(key: "categoryName" | "locationName", selected: string) {
    const names = [...new Set(tickets.map((ticket) => ticket[key]).concat(selected))].filter(
      Boolean,
    );
    return [["", "ทั้งหมด"], ...names.sort(thaiOrder.compare).map((name) => [name, name])] as [
      string,
      string,
    ][];
  }

  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <label className="grid gap-1 text-xs font-medium text-muted-foreground">
        ค้นหาเรื่องในตาราง
        <Input
          type="search"
          value={filters.query}
          onChange={(e) => onChange({ ...filters, query: e.target.value })}
          placeholder="เลขเรื่อง หัวข้อ ประเภท หรือสถานที่"
          className="h-11 border-input bg-card"
        />
      </label>
      <SelectFilter
        label="ขอบเขตงาน"
        options={Object.entries(scopeLabels) as [Scope, string][]}
        value={filters.scope}
        onChange={(scope) => onChange({ ...filters, scope })}
      />
      <SelectFilter
        label="ความรุนแรง"
        options={[
          ["all", "ทั้งหมด"],
          ...severityOrder.map((level) => [level, severityLabels[level]] as const),
        ]}
        value={filters.severity}
        onChange={(severity) => onChange({ ...filters, severity })}
      />
      <SelectFilter
        label="ประเภท"
        options={valuesFor("categoryName", filters.category)}
        value={filters.category}
        onChange={(category) => onChange({ ...filters, category })}
      />
      <SelectFilter
        label="สถานที่"
        options={valuesFor("locationName", filters.location)}
        value={filters.location}
        onChange={(location) => onChange({ ...filters, location })}
      />
      <SelectFilter
        label="เรียงตาม"
        options={Object.entries(sortLabels) as [TicketFilters["sort"], string][]}
        value={filters.sort}
        onChange={(sort) => onChange({ ...filters, sort })}
      />
    </div>
  );
}

const ticketHeadings = [
  "เรื่อง",
  "สถานะและงานหน่วยงาน",
  "ความรุนแรง",
  "ประเภทและสถานที่",
  "รายงานที่ยืนยัน",
  "ผู้ได้รับผลกระทบ",
  "อายุเรื่อง / เวลาแก้ไข",
];

function TicketRows({ rows }: { rows: Ticket[] }) {
  return (
    <Table
      aria-labelledby="department-ticket-table"
      scrollLabel="เลื่อนรายการเรื่องที่รับผิดชอบ"
      role="table"
      className="max-md:block md:min-w-[54rem]"
    >
      <TableHeader role="rowgroup" className="bg-muted max-md:sr-only">
        <TableRow role="row">
          {ticketHeadings.map((heading, index) => (
            <TableHead
              key={heading}
              scope="col"
              role="columnheader"
              className={index >= 4 ? "text-right" : "px-3"}
            >
              {heading}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody
        role="rowgroup"
        className="max-md:campus-table-cell-labels max-md:grid max-md:gap-2 max-md:bg-muted/30 max-md:p-3"
      >
        {rows.map((ticket) => (
          <TableRow
            role="row"
            key={ticket.id}
            className="max-md:grid max-md:grid-cols-2 max-md:gap-3 max-md:rounded-md max-md:border! max-md:bg-card max-md:p-3 max-md:[&_td]:w-auto max-md:[&_td]:p-0 max-md:[&_td]:text-left max-md:[&_td]:whitespace-normal"
          >
            <TableCell
              role="cell"
              className="max-md:col-span-2 w-[27%] px-3 whitespace-normal [overflow-wrap:anywhere]"
            >
              <Link
                href={`/department/tickets/${ticket.ticketNumber}`}
                className="grid min-h-11 content-center gap-0.5 rounded-sm py-1.5 font-medium leading-relaxed hover:text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span className="font-mono text-xs text-primary">{ticket.ticketNumber}</span>{" "}
                <span>{ticket.title}</span>
              </Link>
              <p className="pb-1 text-xs text-muted-foreground">
                {formatThaiDateTime(ticket.confirmedAt)}
              </p>
            </TableCell>
            <TableCell role="cell" className="px-3">
              <StatusBadge status={ticket.status} />
              <p className="mt-1 text-xs text-muted-foreground">
                {ticket.myDepartmentCompleted ? "หน่วยงานปิดงานแล้ว" : "หน่วยงานยังไม่ปิดงาน"}
              </p>
            </TableCell>
            <TableCell role="cell" className="px-3">
              <SeverityBadge level={ticket.severity} />
            </TableCell>
            <TableCell
              role="cell"
              className="max-md:col-span-2 w-[21%] px-3 whitespace-normal [overflow-wrap:anywhere]"
            >
              {ticket.categoryName}
              <p className="text-xs leading-relaxed text-muted-foreground">{ticket.locationName}</p>
            </TableCell>
            <TableCell
              role="cell"
              data-label="รายงานที่ยืนยัน"
              className="max-md:grid max-md:gap-1 text-right font-mono tabular-nums"
            >
              {ticket.confirmedReportCount}
            </TableCell>
            <TableCell
              role="cell"
              data-label="ผู้ได้รับผลกระทบ"
              className="max-md:grid max-md:gap-1 text-right font-mono tabular-nums"
            >
              {ticket.affectedUserCount}
            </TableCell>
            <TableCell
              role="cell"
              className="max-md:col-span-2 text-right font-medium tabular-nums"
            >
              {formatDuration(duration(ticket))}
              <p className="text-xs font-normal text-muted-foreground">
                {ticket.status === "RESOLVED" ? "เวลาแก้ไข" : "อายุเรื่อง"}
              </p>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
