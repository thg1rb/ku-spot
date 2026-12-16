"use client";

import { useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  Pie,
  PieChart,
  usePlotArea,
  XAxis,
  YAxis,
} from "recharts";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { ticketStatusLabels } from "@/components/shared/Badges";

export type BreakdownRow = { id: string; label: string; count: number; reports?: number };

const statusColors: Record<string, string> = {
  CONFIRMED: "var(--chart-confirmed)",
  IN_PROGRESS: "var(--chart-in-progress)",
  WAITING_INFORMATION: "var(--chart-waiting)",
  RESOLVED: "var(--chart-resolved)",
};
const severityColors: Record<string, string> = {
  CRITICAL: "var(--chart-danger)",
  HIGH: "var(--chart-waiting)",
  MEDIUM: "var(--chart-medium)",
  LOW: "var(--chart-low)",
};
const countConfig = {
  count: { label: "จำนวนเรื่อง", color: "var(--chart-primary)" },
} satisfies ChartConfig;
const comparisonConfig = {
  ...countConfig,
  reports: { label: "จำนวนรายงาน", color: "var(--chart-secondary)" },
} satisfies ChartConfig;
const locationConfig = {
  count: { label: "จำนวนรายงาน", color: "var(--chart-location)" },
} satisfies ChartConfig;
const statusConfig: ChartConfig = Object.fromEntries(
  Object.entries(ticketStatusLabels).map(([id, label]) => [id, { label, color: statusColors[id] }]),
);
const thaiGraphemes = new Intl.Segmenter("th", { granularity: "grapheme" });
const number = new Intl.NumberFormat("th-TH-u-nu-latn");
const chartClass =
  "aspect-auto h-[280px] w-full min-w-0 rounded-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring";
const tooltipClass = "max-w-52 whitespace-normal border-border bg-card";
const cursor = { fill: "#F1F5F9", radius: 4 };

function shortenChartLabel(label: string, max: number) {
  const parts = [...thaiGraphemes.segment(label)].map((item) => item.segment);
  return parts.length <= max ? label : parts.slice(0, max).join("") + "…";
}

function DonutTotal({ total }: { total: number }) {
  const plot = usePlotArea();
  if (!plot) return null;
  const x = plot.x + plot.width / 2;
  const y = plot.y + plot.height / 2;
  return (
    <text
      x={x}
      y={y}
      textAnchor="middle"
      dominantBaseline="central"
      className="pointer-events-none"
    >
      <tspan x={x} y={y - 8} className="fill-foreground text-3xl font-semibold tabular-nums">
        {number.format(total)}
      </tspan>
      <tspan x={x} y={y + 16} className="fill-muted-foreground text-xs">
        เรื่องทั้งหมด
      </tspan>
    </text>
  );
}

export function StatusChart({ rows }: { rows: BreakdownRow[] }) {
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  const data = rows.map((row) => ({ ...row, fill: statusColors[row.id] }));
  return (
    <ChartContainer
      config={statusConfig}
      className={chartClass + " [&_.recharts-sector]:stroke-white!"}
    >
      <PieChart accessibilityLayer aria-label="จำนวนเรื่องแยกตามสถานะ">
        <ChartTooltip
          content={<ChartTooltipContent className={tooltipClass} nameKey="id" hideLabel />}
        />
        <Pie
          data={data}
          dataKey="count"
          nameKey="id"
          innerRadius="55%"
          outerRadius="82%"
          paddingAngle={1}
          stroke="#FFFFFF"
          strokeWidth={2}
          isAnimationActive={false}
        />
        <DonutTotal total={total} />
        <ChartLegend
          content={
            <ChartLegendContent className="flex-wrap gap-x-3 gap-y-1 text-muted-foreground" />
          }
        />
      </PieChart>
    </ChartContainer>
  );
}

export function ComparisonChart({
  rows,
  label = "เปรียบเทียบจำนวนเรื่องและจำนวนรายงานตามประเภท",
  config = comparisonConfig,
  shortenTicks = true,
}: {
  rows: { label: string }[];
  label?: string;
  config?: ChartConfig;
  shortenTicks?: boolean;
}) {
  const [narrow, setNarrow] = useState(true);
  const labelLength = narrow ? 4 : 8;
  return (
    <ChartContainer
      config={config}
      className={chartClass}
      onChartResize={(width) => setNarrow(width < 360)}
    >
      <BarChart
        accessibilityLayer
        aria-label={label}
        data={rows}
        margin={{ top: 12, right: 14, bottom: 10, left: 0 }}
      >
        <CartesianGrid vertical={false} stroke="#E2E8F0" strokeDasharray="3 3" />
        <XAxis
          dataKey="label"
          tickLine={false}
          axisLine={false}
          tickMargin={9}
          minTickGap={10}
          tickFormatter={(label) => (shortenTicks ? shortenChartLabel(label, labelLength) : label)}
        />
        <YAxis width={44} allowDecimals={false} tickLine={false} axisLine={false} />
        <ChartTooltip cursor={cursor} content={<ChartTooltipContent className={tooltipClass} />} />
        <ChartLegend
          content={
            <ChartLegendContent className="flex-wrap gap-x-4 gap-y-1 text-muted-foreground" />
          }
        />
        {Object.keys(config).map((key) => (
          <Bar
            key={key}
            dataKey={key}
            fill={`var(--color-${key})`}
            radius={[4, 4, 0, 0]}
            maxBarSize={24}
            isAnimationActive={false}
          />
        ))}
      </BarChart>
    </ChartContainer>
  );
}

export function RankingChart({
  rows,
  location = false,
}: {
  rows: BreakdownRow[];
  location?: boolean;
}) {
  const [narrow, setNarrow] = useState(true);
  const data = rows.map((row) => ({
    ...row,
    fill: location ? "var(--chart-location)" : severityColors[row.id],
  }));
  const max = Math.max(0, ...rows.map((row) => row.count));
  const labelLength = narrow ? 9 : 13;
  return (
    <ChartContainer
      config={location ? locationConfig : countConfig}
      className={chartClass}
      onChartResize={(width) => setNarrow(width < 360)}
    >
      <BarChart
        accessibilityLayer
        aria-label={location ? "จำนวนรายงานแยกตามสถานที่" : "จำนวนเรื่องแยกตามความรุนแรง"}
        data={data}
        layout="vertical"
        margin={{
          top: 6,
          right: Math.max(24, number.format(max).length * 8 + 8),
          bottom: 6,
          left: 0,
        }}
      >
        <CartesianGrid horizontal={false} stroke="#E2E8F0" strokeDasharray="3 3" />
        <XAxis
          type="number"
          allowDecimals={false}
          tickLine={false}
          axisLine={false}
          domain={[0, max + Math.max(1, Math.ceil(max * 0.12))]}
        />
        <YAxis
          type="category"
          dataKey="label"
          tickLine={false}
          axisLine={false}
          width={location ? 104 : 58}
          interval={0}
          tickFormatter={(label) => (location ? shortenChartLabel(label, labelLength) : label)}
        />
        <ChartTooltip cursor={cursor} content={<ChartTooltipContent className={tooltipClass} />} />
        <Bar dataKey="count" radius={[0, 5, 5, 0]} maxBarSize={26} isAnimationActive={false}>
          <LabelList
            dataKey="count"
            position="right"
            formatter={(value) => (typeof value === "number" ? number.format(value) : value)}
            className="fill-foreground text-xs tabular-nums"
          />
        </Bar>
      </BarChart>
    </ChartContainer>
  );
}
