import type { ReactNode } from "react";
import { ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";

export const adminHeaderClass =
  "min-w-0 overflow-hidden rounded-lg border border-border border-l-4 border-l-primary bg-card";

export function AdminHeading({ title, description }: { title: string; description: string }) {
  return (
    <div className="grid min-w-0 gap-1.5">
      <p className="flex items-start gap-1.5 text-xs leading-relaxed font-semibold text-primary">
        <ShieldCheck size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
        ผู้ดูแลระบบ · มหาวิทยาลัยเกษตรศาสตร์ วิทยาเขตบางเขน
      </p>
      <h1 className="text-2xl leading-snug font-semibold tracking-tight sm:text-[1.75rem]">
        {title}
      </h1>
      <p className="text-sm leading-relaxed text-muted-foreground">{description}</p>
    </div>
  );
}

export function AdminPageHeader({
  title,
  description,
  total,
  children,
}: {
  title: string;
  description: string;
  total?: number;
  children?: ReactNode;
}) {
  return (
    <header className={adminHeaderClass}>
      <div className="flex min-w-0 flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <AdminHeading title={title} description={description} />
        <div className="flex flex-col items-start gap-2 sm:shrink-0 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
          {total !== undefined && (
            <Badge variant="outline" data-tone="neutral" className="tabular-nums">
              {total} รายการ
            </Badge>
          )}
          {children}
        </div>
      </div>
    </header>
  );
}
