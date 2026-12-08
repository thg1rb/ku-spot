import type { ReactNode } from "react";
import { Building2, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export function DepartmentSummaryHeader({
  children,
  sidebar,
  compact,
}: {
  children: ReactNode;
  sidebar: ReactNode;
  compact?: boolean;
}) {
  return (
    <header className="overflow-hidden rounded-lg border border-border border-l-4 border-l-primary bg-card">
      <div className="grid lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className={cn("grid content-between p-5 sm:p-6", compact ? "gap-3" : "gap-4")}>
          {children}
        </div>
        {sidebar}
      </div>
    </header>
  );
}

export function DepartmentHeaderName({ name }: { name?: string }) {
  if (!name) return null;
  return (
    <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary">
      <Building2 size={14} className="shrink-0" aria-hidden="true" />
      <span>{name}</span>
    </p>
  );
}

export function DepartmentHeaderMetric({
  icon: Icon,
  label,
  children,
  valueClass,
  roomy,
}: {
  icon: LucideIcon;
  label: string;
  children: ReactNode;
  valueClass: string;
  roomy?: boolean;
}) {
  return (
    <div className={cn("grid content-center gap-1 px-4", roomy ? "py-3.5" : "py-3")}>
      <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Icon size={14} className="shrink-0" aria-hidden="true" />
        {label}
      </dt>
      <dd className={cn("font-semibold text-foreground tabular-nums", valueClass)}>{children}</dd>
    </div>
  );
}
