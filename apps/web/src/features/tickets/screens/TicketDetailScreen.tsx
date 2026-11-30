"use client";

import { BackButton } from "@/components/shared/BackButton";
import { CampusHeading } from "@/components/shared/CampusHeading";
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
import { FileText, MapPin, Plus, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SeverityBadge, StatusBadge } from "@/components/shared/Badges";
import { loginLink, PageFrame } from "@/components/shared/Controls";
import { EmptyState } from "@/components/shared/EmptyState";
import { CampusMap } from "@/features/map";
import { ReportPreview } from "@/features/reports";
import { isActiveTicket, isExclusiveAdmin } from "@/lib/domain/permissions";
import { formatDuration, formatThaiDateTime } from "@/lib/format";
import { useLiveSession } from "@/features/auth/LiveSession";
import { ApiError } from "@/lib/api/client";
import { getPublicTicket, type Affected, type PublicTicket } from "@/lib/api/publicTickets";
import { useApiResource } from "@/lib/api/useApiResource";
import { ReportLoading, ReportLoadError } from "@/features/reports/components/ReporterAccess";
import {
  DepartmentAssignmentProgress,
  LiveFeedbackPanel,
  PublicActivityTimeline,
} from "../components/TicketPanels";

import { LivePrivateThread } from "../components/PrivateThread";
import { TicketLifecycle } from "../components/TicketLifecycle";
import { AffectedToggleButton } from "../components/AffectedToggleButton";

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
  if (selected.result.status === "loading") return <ReportLoading />;
  if (selected.result.status === "error") {
    if (!(selected.result.error instanceof ApiError && selected.result.error.status === 404))
      return <ReportLoadError error={selected.result.error} reload={selected.reload} />;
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
  const [now] = useState(Date.now);
  const [affected, setAffected] = useState<Affected>();
  const marked = affected?.marked ?? ticket.viewerHasMarkedAffected;
  const count = affected?.affectedCount ?? ticket.affectedCount;
  const reports = ticket.reports;
  const active = isActiveTicket(ticket.status);
  const admin = isExclusiveAdmin(user);
  const addReport = `/reports/new?targetTicketNumber=${encodeURIComponent(ticket.ticketNumber)}`;
  return (
    <PageFrame>
      <BackButton
        href={publicFeedPath}
        label="กลับรายการปัญหา"
        breadcrumb={{ parent: "รายการปัญหา", current: ticket.ticketNumber }}
      />
      <CampusHeading
        title={ticket.title}
        context={ticket.categoryName}
        badges={
          <>
            <span className="text-sm font-medium" translate="no">
              {ticket.ticketNumber}
            </span>
            <StatusBadge status={ticket.status} />
            <SeverityBadge level={ticket.severity} />
          </>
        }
        meta={
          <>
            ยืนยันเมื่อ {formatThaiDateTime(ticket.confirmedAt)}
            {active && ` · เปิดมาแล้ว ${formatDuration(now - Date.parse(ticket.confirmedAt))}`}
          </>
        }
        announceStats
        stats={[
          { label: "รายงาน", value: ticket.reportCount, icon: FileText },
          { label: "ผู้ได้รับผลกระทบ", value: count, icon: Users },
        ]}
      >
        {!admin && (
          <>
            <AffectedToggleButton
              active={active}
              marked={marked}
              count={count}
              ticketId={ticket.id}
              ticketNumber={ticket.ticketNumber}
              signedIn={!!user}
              onChange={setAffected}
              onConflict={reload}
            />
            {active && (
              <Button asChild variant="outline">
                <Link href={user ? addReport : loginLink(addReport)}>
                  <Plus aria-hidden="true" /> รายงานปัญหานี้เพิ่มเติม
                </Link>
              </Button>
            )}
            {ticket.viewerCanManageAsReviewer && (
              <Button asChild variant="outline">
                <Link href={`/reviewer/tickets/${ticket.ticketNumber}`}>จัดการเรื่อง</Link>
              </Button>
            )}
            {ticket.viewerCanOperateAsDepartment && (
              <Button asChild variant="outline">
                <Link href={`/department/tickets/${ticket.ticketNumber}`}>ดำเนินการเรื่องนี้</Link>
              </Button>
            )}
          </>
        )}
      </CampusHeading>
      <TicketLifecycle status={ticket.status} />
      <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="grid min-w-0 content-start gap-4">
          <section className="campus-panel grid gap-3 p-4 sm:p-6">
            <h2>รายละเอียดปัญหา</h2>
            <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{ticket.summary}</p>
            <h3 className="flex gap-2 font-semibold">
              <MapPin size={19} aria-hidden="true" />
              {ticket.location.locationName}
            </h3>
            <CampusMap point={ticket.location} />
          </section>
          <section className="grid gap-3">
            <h2>รายงานที่ยืนยันแล้ว ({reports.length})</h2>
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
              <LivePrivateThread ticketId={ticket.id} status={ticket.status} />
            </EmailTarget>
          )}
          <PublicActivityTimeline events={ticket.publicActivities} />
          {ticket.status === "RESOLVED" && (
            <EmailTarget id="feedback" ticketNumber={ticket.ticketNumber} signedIn={!!user}>
              <LiveFeedbackPanel key={ticket.id} ticket={ticket} />
            </EmailTarget>
          )}
          {ticket.resolutionSummary && (
            <section className="campus-panel grid gap-3 p-4">
              <h2>สรุปการแก้ไข</h2>
              <p className="whitespace-pre-wrap">{ticket.resolutionSummary}</p>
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
              {id === "thread" ? "เข้าสู่ระบบเพื่ออ่านข้อความ" : "เข้าสู่ระบบเพื่อให้คะแนนการแก้ไข"}
            </Link>
          </Button>
        </div>
      )}
      {children}
    </div>
  );
}
