import Link from "next/link";
import { ArrowLeft } from "lucide-react";

const linkClass =
  "group/back inline-flex min-h-11 items-center gap-1.5 rounded-md pr-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-primary focus-visible:outline-[1.5px] focus-visible:outline-offset-2 focus-visible:outline-primary";

export function BackButton({
  href,
  label,
  breadcrumb,
}: {
  href: string;
  label: string;
  breadcrumb?: { parent: string; current: string };
}) {
  if (!breadcrumb) {
    return (
      <nav aria-label="ย้อนกลับ" className="-mb-2 flex min-w-0 items-center">
        <Link href={href} className={linkClass}>
          <ArrowLeft
            size={15}
            aria-hidden="true"
            className="shrink-0 transition-transform duration-150 motion-safe:group-hover/back:-translate-x-0.5"
          />
          <span>{label}</span>
        </Link>
      </nav>
    );
  }

  return (
    <nav aria-label="เส้นทางและการย้อนกลับ" className="-mb-2 flex min-w-0 items-center">
      <ol className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-sm">
        <li>
          <Link href={href} aria-label={label} className={linkClass}>
            <ArrowLeft
              size={15}
              aria-hidden="true"
              className="shrink-0 transition-transform duration-150 motion-safe:group-hover/back:-translate-x-0.5"
            />
            <span>{breadcrumb.parent}</span>
          </Link>
        </li>
        <li aria-hidden="true" className="select-none text-muted-foreground/55">
          /
        </li>
        <li
          aria-current="page"
          className="min-w-0 font-medium text-foreground tabular-nums [overflow-wrap:anywhere]"
        >
          {breadcrumb.current}
        </li>
      </ol>
    </nav>
  );
}
