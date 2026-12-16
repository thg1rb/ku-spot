"use client";

import { useState, type ReactNode } from "react";
import { ChartNoAxesColumnIncreasing, Table2 } from "lucide-react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import {
  ComparisonChart,
  RankingChart,
  StatusChart,
  type BreakdownRow,
} from "@/components/shared/AnalyticsCharts";
import { severityLabels, ticketStatusLabels } from "@/components/shared/Badges";
import { EmptyState } from "@/components/shared/EmptyState";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { DepartmentAnalytics } from "@/lib/api/analytics";

const number = new Intl.NumberFormat("th-TH-u-nu-latn");
const monthly = new Intl.DateTimeFormat("th-TH-u-nu-latn", {
  month: "short",
  year: "2-digit",
  timeZone: "UTC",
});
const daily = new Intl.DateTimeFormat("th-TH-u-nu-latn", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const trendConfig = {
  confirmedCount: { label: "ยืนยันเรื่องใหม่", color: "var(--chart-confirmed)" },
  resolvedCount: { label: "แก้ไขเสร็จแล้ว", color: "var(--chart-primary)" },
} satisfies ChartConfig;

const severityConfig = {
  active: { label: "เปิดอยู่", color: "var(--chart-danger)" },
  resolved: { label: "แก้ไขเสร็จแล้ว", color: "var(--chart-primary)" },
} satisfies ChartConfig;

function ChartPanel({
  title,
  description,
  headings,
  rows,
  table,
  children,
}: {
  title: string;
  description?: string;
  headings: string[];
  rows: { id: string; label: string; values: number[] }[];
  table: boolean;
  children: ReactNode;
}) {
  const showData = rows.some(({ values }) => values.some((count) => count > 0));
  return (
    <section className="campus-panel min-w-0 overflow-hidden">
      <header className="border-b border-border px-4 py-3 sm:px-5">
        <h3 className="text-base leading-relaxed font-semibold">{title}</h3>
        {description && (
          <p className="text-sm leading-relaxed text-muted-foreground">{description}</p>
        )}
      </header>
      <div className="p-3 sm:p-4">
        {!showData && <EmptyState title="ไม่มีข้อมูลในช่วงเวลานี้" />}
        {showData &&
          (table ? (
            <Table aria-label={title} scrollLabel={`เลื่อนตาราง${title}`}>
              <TableHeader className="bg-muted">
                <TableRow>
                  {headings.map((heading, index) => (
                    <TableHead
                      key={heading}
                      scope="col"
                      className={index ? "text-right whitespace-normal" : "whitespace-normal"}
                    >
                      {heading}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map(({ id, label, values }) => (
                  <TableRow key={id}>
                    <TableCell className="leading-relaxed whitespace-normal [overflow-wrap:anywhere]">
                      {label}
                    </TableCell>
                    {values.map((value, index) => (
                      <TableCell
                        key={headings[index + 1]}
                        className="text-right font-mono tabular-nums"
                      >
                        {number.format(value)}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            children
          ))}
      </div>
    </section>
  );
}

function SeverityChart({ rows }: { rows: DepartmentAnalytics["breakdowns"]["severities"] }) {
  const data = rows.map(({ severity, activeCount, resolvedCount }) => ({
    label: severityLabels[severity],
    active: activeCount,
    resolved: resolvedCount,
  }));
  return (
    <ChartContainer
      config={severityConfig}
      className="aspect-auto h-[280px] w-full min-w-0 rounded-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring"
    >
      <BarChart
        accessibilityLayer
        aria-label="เรื่องที่เปิดอยู่และแก้ไขแล้วแยกตามความรุนแรง"
        layout="vertical"
        data={data}
        margin={{ top: 8, right: 12, bottom: 4, left: 0 }}
      >
        <CartesianGrid horizontal={false} stroke="var(--color-border)" strokeDasharray="3 3" />
        <XAxis type="number" allowDecimals={false} tickLine={false} axisLine={false} />
        <YAxis type="category" dataKey="label" width={75} tickLine={false} axisLine={false} />
        <ChartTooltip content={<ChartTooltipContent />} />
        <ChartLegend content={<ChartLegendContent className="flex-wrap text-muted-foreground" />} />
        <Bar
          dataKey="active"
          stackId="severity"
          stroke="var(--card)"
          fill="var(--color-active)"
          maxBarSize={26}
          isAnimationActive={false}
        />
        <Bar
          dataKey="resolved"
          stackId="severity"
          stroke="var(--card)"
          fill="var(--color-resolved)"
          maxBarSize={26}
          isAnimationActive={false}
        />
      </BarChart>
    </ChartContainer>
  );
}

function countRows(rows: BreakdownRow[]) {
  return rows.map(({ id, label, count, reports }) => ({
    id,
    label,
    values: reports === undefined ? [count] : [count, reports],
  }));
}

function TrendPanel({ data, table }: { data: DepartmentAnalytics; table: boolean }) {
  const trendTitle = "แนวโน้มเรื่องใหม่และการแก้ไข";
  const trendRows = data.trend.map(({ bucketStart, confirmedCount, resolvedCount }) => ({
    id: bucketStart,
    label: (data.period === "all" ? monthly : daily).format(new Date(bucketStart)),
    confirmedCount,
    resolvedCount,
  }));
  return (
    <ChartPanel
      title={trendTitle}
      description={`นับตามวันที่ยืนยันหรือแก้ไขเสร็จ แสดง${data.period === "all" ? "รายเดือน" : "รายวัน"}ตามเวลาไทย`}
      headings={["ช่วงเวลา", "ยืนยันเรื่องใหม่", "แก้ไขเสร็จแล้ว"]}
      rows={trendRows.map(({ id, label, confirmedCount, resolvedCount }) => ({
        id,
        label,
        values: [confirmedCount, resolvedCount],
      }))}
      table={table}
    >
      <ComparisonChart
        rows={trendRows}
        label={trendTitle}
        config={trendConfig}
        shortenTicks={false}
      />
    </ChartPanel>
  );
}

export function DepartmentAnalyticsCharts({ data }: { data: DepartmentAnalytics }) {
  const [view, setView] = useState("chart");
  const table = view === "table";
  const { statuses, categories, severities, locations } = data.breakdowns;
  const statusRows = statuses.map(({ status, count }) => ({
    id: status,
    label: ticketStatusLabels[status],
    count,
  }));
  const categoryRows = categories.map(({ id, name, ticketCount, reportCount }) => ({
    id,
    label: name,
    count: ticketCount,
    reports: reportCount,
  }));
  const locationRows = locations.map(({ id, name, reportCount }) => ({
    id,
    label: name,
    count: reportCount,
  }));

  return (
    <Tabs value={view} onValueChange={setView} className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">แนวโน้มและการกระจายของงาน</h2>
        <TabsList aria-label="รูปแบบการแสดงสถิติ">
          <TabsTrigger value="chart">
            <ChartNoAxesColumnIncreasing aria-hidden="true" />
            กราฟ
          </TabsTrigger>
          <TabsTrigger value="table">
            <Table2 aria-hidden="true" />
            ตาราง
          </TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value={view} key={view} className="grid min-w-0 gap-4 lg:grid-cols-2">
        <div className="lg:col-span-2">
          <TrendPanel data={data} table={table} />
        </div>
        <ChartPanel
          title="สถานะเรื่อง"
          headings={["สถานะ", "จำนวนเรื่อง"]}
          rows={countRows(statusRows)}
          table={table}
        >
          <StatusChart rows={statusRows} />
        </ChartPanel>
        <ChartPanel
          title="งานค้างตามความรุนแรง"
          headings={["ความรุนแรง", "เปิดอยู่", "แก้ไขเสร็จแล้ว"]}
          rows={severities.map(({ severity, activeCount, resolvedCount }) => ({
            id: severity,
            label: severityLabels[severity],
            values: [activeCount, resolvedCount],
          }))}
          table={table}
        >
          <SeverityChart rows={severities} />
        </ChartPanel>
        <ChartPanel
          title="เรื่องและรายงานตามประเภท"
          headings={["ประเภท", "จำนวนเรื่อง", "รายงานที่ยืนยัน"]}
          rows={countRows(categoryRows)}
          table={table}
        >
          <ComparisonChart rows={categoryRows} />
        </ChartPanel>
        <ChartPanel
          title="สถานที่ที่พบปัญหาบ่อย"
          description={table ? "จำนวนรายงานตามสถานที่ที่แจ้ง" : "สูงสุด 7 อันดับตามจำนวนรายงาน"}
          headings={["สถานที่", "รายงานที่ยืนยัน"]}
          rows={countRows(locationRows)}
          table={table}
        >
          <RankingChart rows={locationRows.filter((row) => row.count > 0).slice(0, 7)} location />
        </ChartPanel>
      </TabsContent>
    </Tabs>
  );
}
