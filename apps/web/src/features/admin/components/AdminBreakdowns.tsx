"use client";

import { useState, type ReactNode } from "react";
import { ChartNoAxesColumnIncreasing, Table2 } from "lucide-react";
import { TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EmptyState } from "@/components/shared/EmptyState";
import {
  ComparisonChart,
  RankingChart,
  StatusChart,
  type BreakdownRow,
} from "@/components/shared/AnalyticsCharts";
import { AdminCell, AdminTable } from "./AdminTable";

function Breakdown({
  title,
  rows,
  empty,
  table,
  children,
  comparison = false,
  countLabel = "จำนวนเรื่อง",
  subtitle,
}: {
  title: string;
  rows: BreakdownRow[];
  empty: boolean;
  table: boolean;
  children: ReactNode;
  comparison?: boolean;
  countLabel?: string;
  subtitle?: string;
}) {
  const headings = ["กลุ่ม", countLabel, ...(comparison ? ["จำนวนรายงาน"] : [])];
  function renderBreakdown() {
    if (empty)
      return (
        <div className="p-4 sm:p-5">
          <EmptyState title="ไม่มีข้อมูลในช่วงเวลานี้" />
        </div>
      );
    if (table)
      return (
        <AdminTable bare label={title} headings={headings} numeric={headings.slice(1)}>
          {rows.map((row) => (
            <TableRow key={row.id} role="row">
              <AdminCell label="กลุ่ม">{row.label}</AdminCell>
              <AdminCell label={countLabel} numeric>
                {row.count}
              </AdminCell>
              {comparison && (
                <AdminCell label="จำนวนรายงาน" numeric>
                  {row.reports ?? 0}
                </AdminCell>
              )}
            </TableRow>
          ))}
        </AdminTable>
      );
    return <div className="min-w-0 p-3 sm:p-4">{children}</div>;
  }

  return (
    <section className="campus-panel grid min-w-0 content-start overflow-hidden">
      <header className="border-b border-border bg-muted/35 px-4 py-3 sm:px-5">
        <h3 className="text-base leading-relaxed font-semibold">{title}</h3>
        {subtitle && <p className="text-xs leading-relaxed text-muted-foreground">{subtitle}</p>}
      </header>
      {renderBreakdown()}
    </section>
  );
}

export function AdminBreakdowns({
  statuses,
  categories,
  severities,
  locations,
}: {
  statuses: BreakdownRow[];
  categories: BreakdownRow[];
  severities: BreakdownRow[];
  locations: BreakdownRow[];
}) {
  const [view, setView] = useState("chart");
  const table = view === "table";
  const noTickets = !statuses.some((row) => row.count > 0);
  const activeLocations = locations.filter((row) => row.count > 0);
  const rankedLocations = activeLocations.slice(0, 7);
  return (
    <Tabs
      value={view}
      onValueChange={setView}
      className="grid min-w-0 gap-3"
      aria-label="รายละเอียดสถิติ"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base leading-relaxed font-semibold">รายละเอียดสถิติ</h2>
        <TabsList aria-label="รูปแบบการแสดงสถิติ">
          <TabsTrigger value="chart">
            <ChartNoAxesColumnIncreasing size={18} aria-hidden="true" /> กราฟ
          </TabsTrigger>
          <TabsTrigger value="table">
            <Table2 size={18} aria-hidden="true" /> ตาราง
          </TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value={view} key={view} className="grid min-w-0 gap-4 lg:grid-cols-2">
        <Breakdown title="เรื่องแยกตามสถานะ" rows={statuses} empty={noTickets} table={table}>
          <StatusChart rows={statuses} />
        </Breakdown>
        <Breakdown
          title="เรื่องและรายงานแยกตามประเภท"
          rows={categories}
          empty={noTickets}
          table={table}
          comparison
        >
          <ComparisonChart rows={categories} />
        </Breakdown>
        <Breakdown title="เรื่องแยกตามความรุนแรง" rows={severities} empty={noTickets} table={table}>
          <RankingChart rows={severities} />
        </Breakdown>
        <Breakdown
          title="รายงานแยกตามสถานที่"
          rows={locations}
          empty={!rankedLocations.length}
          table={table}
          countLabel="จำนวนรายงาน"
          subtitle={
            !table && activeLocations.length > rankedLocations.length ? "7 อันดับสูงสุด" : undefined
          }
        >
          <RankingChart rows={rankedLocations} location />
        </Breakdown>
      </TabsContent>
    </Tabs>
  );
}
