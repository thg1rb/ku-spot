import type { ComponentProps, ReactNode } from "react";
import { Ban, CheckCircle2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { allResults } from "@/components/shared/ResultFilters";

export const statusOptions = [
  allResults,
  { value: "active", label: "เปิดใช้งาน" },
  { value: "inactive", label: "ปิดใช้งาน" },
];
export function AccountStatus({ active }: { active: boolean }) {
  const Icon = active ? CheckCircle2 : Ban;
  return (
    <Badge variant="outline" data-tone={active ? "success" : "disabled"}>
      <Icon aria-hidden="true" /> {active ? "เปิดใช้งาน" : "ปิดใช้งาน"}
    </Badge>
  );
}

export function AdminCell({
  label,
  numeric,
  className,
  ...props
}: ComponentProps<typeof TableCell> & { label: string; numeric?: boolean }) {
  return (
    <TableCell
      role="cell"
      data-label={label}
      className={cn(
        "align-top whitespace-normal [overflow-wrap:anywhere] max-md:grid max-md:min-w-0 max-md:gap-1",
        numeric && "tabular-nums md:text-right",
        className,
      )}
      {...props}
    />
  );
}

export function AdminTable({
  label,
  headings,
  children,
  empty,
  header,
  bare,
  numeric = [],
}: {
  label: string;
  headings: string[];
  children?: ReactNode;
  empty?: string;
  header?: ReactNode;
  bare?: boolean;
  numeric?: string[];
}) {
  const table = (
    <Table
      role="table"
      aria-label={label}
      className="max-md:block md:table-fixed [&_td]:leading-relaxed md:[&_td]:px-3 md:[&_td]:py-3 lg:[&_td]:px-4"
    >
      <TableHeader role="rowgroup" className="bg-muted/60 max-md:sr-only">
        <TableRow role="row">
          {headings.map((heading) => (
            <TableHead
              key={heading}
              role="columnheader"
              scope="col"
              className={cn(
                "h-auto px-3 py-3 leading-relaxed whitespace-normal lg:px-4",
                numeric.includes(heading) && "text-right",
              )}
            >
              {heading}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody
        role="rowgroup"
        className="max-md:grid max-md:gap-3 max-md:bg-muted/20 max-md:p-3 max-md:[&>tr]:grid max-md:[&>tr]:min-w-0 max-md:[&>tr]:gap-2.5 max-md:[&>tr]:rounded-lg max-md:[&>tr]:border! max-md:[&>tr]:bg-card max-md:[&>tr]:p-3.5 max-md:[&_td]:p-0 max-md:[&_td[data-label]]:before:text-xs max-md:[&_td[data-label]]:before:font-medium max-md:[&_td[data-label]]:before:text-muted-foreground max-md:[&_td[data-label]]:before:content-[attr(data-label)_/_'']"
      >
        {empty ? (
          <TableRow role="row">
            <TableCell
              role="cell"
              colSpan={headings.length}
              className="whitespace-normal text-muted-foreground"
            >
              {empty}
            </TableCell>
          </TableRow>
        ) : (
          children
        )}
      </TableBody>
    </Table>
  );
  if (bare) return table;
  return (
    <div className="campus-panel min-w-0 overflow-hidden">
      {header}
      {table}
    </div>
  );
}
