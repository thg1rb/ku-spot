"use client";

import { BackButton } from "@/components/shared/BackButton";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import Link from "next/link";
import { publicFeedPath } from "@/features/auth";
import { Clock, FileText, MapPin, Plus, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { SeverityBadge, StatusBadge } from "@/components/shared/Badges";
import { loginLink, PageFrame } from "@/components/shared/Controls";
import { EmptyState } from "@/components/shared/EmptyState";
import { CampusMap } from "@/features/map";
import { CategoryBadge } from "@/features/public-feed";
import { ReportPreview } from "@/features/reports";
import { isActiveTicket, isExclusiveAdmin } from "@/lib/domain/permissions";
import { formatDuration, formatThaiDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useLiveSession } from "@/features/auth/LiveSession";
import { ApiError } from "@/lib/api/client";
import { getPublicTicket, type Affected, type PublicTicket } from "@/lib/api/publicTickets";
import { useApiResource } from "@/lib/api/useApiResource";
import { LoadErrorState } from "@/components/shared/LoadErrorState";
import { DepartmentAssignmentProgress } from "../components/DepartmentAssignmentProgress";
import { LiveFeedbackPanel } from "../components/TicketFeedbackPanel";
import { PublicActivityTimeline } from "../components/PublicActivityTimeline";

import { LivePrivateThread } from "../components/PrivateThread";
import { TicketLifecycle } from "../components/TicketLifecycle";
import { AffectedToggleButton } from "../components/AffectedToggleButton";

function TicketDetailLoading() {
  return (
    <PageFrame>
      <div role="status" className="grid gap-5">
        <span className="sr-only">กำลังโหลดรายละเอียดเรื่อง…</span>
        <Skeleton className="h-11 w-44 rounded-md" />
        <Skeleton className="h-52 w-full rounded-lg" />
        <Skeleton className="h-32 w-full rounded-lg" />
        <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <Skeleton className="h-80 w-full rounded-lg" />
          <Skeleton className="h-80 w-full rounded-lg" />
        </div>
      </div>
    </PageFrame>
  );
}

export default function TicketDetailScreen({ ticketNumber }: { ticketNumber: string }) {
  const { session } = useLiveSession();
  return (
    <LoadedTicket
      key={`${ticketNumber}:${session.user?.id ?? ""}`}
      ticketNumber={ticketNumber}
      user={session.user}
    />
  );
}

type Viewer = ReturnType<typeof useLiveSession>["session"]["user"];

function LoadedTicket({ ticketNumber, user }: { ticketNumber: string; user: Viewer }) {
  const load = useCallback(
    (signal: AbortSignal) => getPublicTicket(ticketNumber, signal),
    [ticketNumber],
  );
  const selected = useApiResource(load);
  if (selected.result.status === "loading") return <TicketDetailLoading />;
  if (selected.result.status === "error") {
    if (!(selected.result.error instanceof ApiError && selected.result.error.status === 404))
      return (
        <PageFrame>
          <LoadErrorState
            resource="ticket"
            error={selected.result.error}
            reload={selected.reload}
            header={<BackButton href={publicFeedPath} label="กลับรายการปัญหา" />}
          />
        </PageFrame>
      );
    return (
      <PageFrame>
        <BackButton href={publicFeedPath} label="กลับรายการปัญหา" />
        <EmptyState title="ไม่พบเรื่องที่ระบุ" />
      </PageFrame>
    );
  }
  const ticket = selected.result.value;
  return (
    <TicketContent
      key={`${ticket.id}:${ticket.status}`}
      ticket={ticket}
      user={user}
      reload={selected.reload}
    />
  );
}

function TicketContent({
  ticket,
  user,
  reload,
}: {
  ticket: PublicTicket;
  user: Viewer;
  reload: () => void;
}) {
  const reports = ticket.reports;
  return (
    <PageFrame>
      <BackButton
        href={publicFeedPath}
        label="กลับรายการปัญหา"
        breadcrumb={{ parent: "รายการปัญหา", current: ticket.ticketNumber }}
      />
      <TicketOverview ticket={ticket} user={user} reload={reload} />
      <TicketLifecycle status={ticket.status} />
      <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="grid min-w-0 content-start gap-4">
          <section className="campus-panel grid gap-3 p-4 sm:p-5">
            <h2 className="text-base font-semibold">รายละเอียดปัญหา</h2>
            <p className="text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
              {ticket.summary}
            </p>
            <h3 className="flex items-start gap-1.5 text-sm font-medium text-muted-foreground">
              <MapPin size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>{ticket.location.locationName}</span>
            </h3>
            <CampusMap point={ticket.location} />
          </section>
          <section className="grid gap-3">
            <h2 className="text-base font-semibold">รายงานที่ยืนยันแล้ว ({reports.length})</h2>
            {reports.map((report) => (
              <ReportPreview key={report.id} report={report} username={report.reporterUsername} />
            ))}
          </section>
        </div>
        <div className="grid min-w-0 content-start gap-4">
          <DepartmentAssignmentProgress
            departments={ticket.departments.map((item) => ({ ...item, name: item.departmentName }))}
          />
          {(ticket.status === "WAITING_INFORMATION" || ticket.status === "IN_PROGRESS") && (
            <EmailTarget id="thread" ticketNumber={ticket.ticketNumber} signedIn={!!user}>
              <LivePrivateThread
                ticketId={ticket.id}
                status={ticket.status}
                onTicketStateChange={reload}
              />
            </EmailTarget>
          )}
          <PublicActivityTimeline events={ticket.publicActivities} />
          {ticket.status === "RESOLVED" && (
            <EmailTarget id="feedback" ticketNumber={ticket.ticketNumber} signedIn={!!user}>
              <LiveFeedbackPanel key={ticket.id} ticket={ticket} />
            </EmailTarget>
          )}
          {ticket.resolutionSummary && (
            <section className="campus-panel grid gap-3 p-4 sm:p-5">
              <h2 className="text-base font-semibold">สรุปการแก้ไข</h2>
              <p className="text-sm leading-relaxed whitespace-pre-wrap">
                {ticket.resolutionSummary}
              </p>
            </section>
          )}
        </div>
      </div>
    </PageFrame>
  );
}

function subscribeToHash(callback: () => void) {
  window.addEventListener("hashchange", callback);
  return () => window.removeEventListener("hashchange", callback);
}

function EmailTarget({
  id,
  ticketNumber,
  signedIn,
  children,
}: {
  id: "thread" | "feedback";
  ticketNumber: string;
  signedIn: boolean;
  children: ReactNode;
}) {
  const hash = useSyncExternalStore(
    subscribeToHash,
    () => window.location.hash,
    () => "",
  );
  const selected = hash === `#${id}`;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const anchor = ref.current;
    if (!selected || !anchor) return;
    // Thread permissions and messages load separately from the Ticket.
    if (anchor.firstElementChild) {
      anchor.scrollIntoView?.();
      return;
    }
    const observer = new MutationObserver(() => {
      if (anchor.firstElementChild) {
        anchor.scrollIntoView?.();
        observer.disconnect();
      }
    });
    observer.observe(anchor, { childList: true });
    return () => observer.disconnect();
  }, [selected, signedIn]);
  return (
    <div id={id} ref={ref} className="grid gap-3 scroll-mt-20 empty:hidden">
      {selected && !signedIn && (
        <div>
          <Button asChild variant="outline">
            <Link href={loginLink(`/tickets/${ticketNumber}#${id}`)}>
              {id === "thread" ? "เข้าสู่ระบบเพื่ออ่านข้อความ" : "เข้าสู่ระบบเพื่อประเมินผลการแก้ไข"}
            </Link>
          </Button>
        </div>
      )}
      {children}
    </div>
  );
}

function TicketOverview({
  ticket,
  user,
  reload,
}: {
  ticket: PublicTicket;
  user: Viewer;
  reload: () => void;
}) {
  const [now] = useState(Date.now);
  const [affected, setAffected] = useState<Affected>();
  const marked = affected?.marked ?? ticket.viewerHasMarkedAffected;
  const count = affected?.affectedCount ?? ticket.affectedCount;
  const active = isActiveTicket(ticket.status);
  const admin = isExclusiveAdmin(user);
  const addReport = `/reports/new?targetTicketNumber=${encodeURIComponent(ticket.ticketNumber)}`;
  return (
    <header className="overflow-hidden rounded-lg border border-border border-l-4 border-l-primary bg-card">
      <div className="grid lg:grid-cols-[minmax(0,1fr)_20rem]">
        <TicketHeading ticket={ticket} active={active} now={now} />
        <div className="flex flex-col border-t border-border bg-muted/45 lg:border-t-0 lg:border-l">
          <dl
            aria-live="polite"
            className={cn(
              "grid grid-cols-2 divide-x divide-border",
              !admin ? "border-b border-border" : "flex-1",
            )}
          >
            <div className="grid content-center gap-1 px-4 py-3.5">
              <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <FileText size={14} className="shrink-0" aria-hidden="true" />
                รายงาน
              </dt>
              <dd className="text-2xl font-semibold text-foreground tabular-nums">
                {ticket.reportCount}
              </dd>
            </div>
            <div className="grid content-center gap-1 px-4 py-3.5">
              <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Users size={14} className="shrink-0" aria-hidden="true" />
                ผู้ได้รับผลกระทบ
              </dt>
              <dd className="text-2xl font-semibold text-foreground tabular-nums">{count}</dd>
            </div>
          </dl>
          {!admin && (
            <div className="grid gap-2 p-4">
              <AffectedToggleButton
                active={active}
                marked={marked}
                count={count}
                ticketId={ticket.id}
                ticketNumber={ticket.ticketNumber}
                signedIn={!!user}
                onChange={setAffected}
                onConflict={reload}
                className="w-full justify-center"
              />
              {active && (
                <Button asChild variant="outline" className="w-full justify-center">
                  <Link href={user ? addReport : loginLink(addReport)}>
                    <Plus aria-hidden="true" /> รายงานปัญหานี้เพิ่มเติม
                  </Link>
                </Button>
              )}
              {ticket.viewerCanManageAsReviewer && (
                <Button asChild variant="outline" className="w-full justify-center">
                  <Link href={`/reviewer/tickets/${ticket.ticketNumber}`}>จัดการเรื่อง</Link>
                </Button>
              )}
              {ticket.viewerCanOperateAsDepartment && (
                <Button asChild variant="outline" className="w-full justify-center">
                  <Link href={`/department/tickets/${ticket.ticketNumber}`}>ดำเนินการเรื่องนี้</Link>
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  );
}

function TicketHeading({
  ticket,
  active,
  now,
}: {
  ticket: PublicTicket;
  active: boolean;
  now: number;
}) {
  return (
    <div className="grid content-between gap-5 p-5 sm:p-6">
      <div className="grid min-w-0 gap-3 [overflow-wrap:anywhere]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span
            className="rounded-sm border border-border bg-muted px-2 py-0.5 text-xs font-semibold tracking-tight text-foreground tabular-nums"
            translate="no"
          >
            {ticket.ticketNumber}
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusBadge status={ticket.status} />
            <SeverityBadge level={ticket.severity} />
            <CategoryBadge categoryId={ticket.categoryId} name={ticket.categoryName} />
          </div>
        </div>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[1.75rem] sm:leading-snug">
          {ticket.title}
        </h1>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-border/70 pt-3.5 text-xs text-muted-foreground tabular-nums">
        <span className="inline-flex items-center gap-1.5">
          <Clock size={14} className="shrink-0" aria-hidden="true" />
          ยืนยันเมื่อ {formatThaiDateTime(ticket.confirmedAt)}
        </span>
        {active && (
          <span className="font-medium text-foreground">
            เปิดมาแล้ว {formatDuration(now - Date.parse(ticket.confirmedAt))}
          </span>
        )}
      </div>
    </div>
  );
}
