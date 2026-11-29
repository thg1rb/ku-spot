"use client";

import { useCallback, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ClipboardCheck } from "lucide-react";
import { toast } from "sonner";
import { BackButton } from "@/components/shared/BackButton";
import { CampusHeading } from "@/components/shared/CampusHeading";
import { ReportStatusBadge } from "@/components/shared/Badges";
import { ErrorNotice, PageFrame } from "@/components/shared/Controls";
import { EmptyState } from "@/components/shared/EmptyState";
import { TextField } from "@/components/shared/FormControls";
import { PaginationBar } from "@/components/shared/PaginationBar";
import { SoDGuardBanner } from "@/components/shared/SoDGuardBanner";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CampusMap } from "@/features/map";
import { EvidenceGallery } from "@/features/reports/components/EvidenceGallery";
import { ReportLoading } from "@/features/reports/components/ReporterAccess";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { usePagination } from "@/hooks/usePagination";
import { ApiError } from "@/lib/api/client";
import { getPublicMasterData, type PublicMasterData } from "@/lib/api/masterdata";
import {
  confirmExistingTicket,
  confirmNewTicket,
  getReviewerTicket,
  listReviewerQueue,
  listReviewerTickets,
  rejectReport,
  type ReviewerQueueItem,
  type ReviewerTicketSummary,
} from "@/lib/api/reviewer";
import { useApiResource } from "@/lib/api/useApiResource";
import { isActiveTicket } from "@/lib/domain/permissions";
import { formatThaiDateTime } from "@/lib/format";
import { AIReviewCard, type ReviewedReportFields } from "../components/AIReviewCard";
import { SimilarTicketCard } from "../components/SimilarTicketCard";
import {
  ReviewerError,
  ReviewerNotFound,
  exceedsLength,
  validReviewerNumber,
  reviewerErrorMessage,
  reviewerImages,
  reviewerLocation,
} from "../liveReviewer";

const staleWarning = "รายงานนี้ถูกผู้แจ้งแก้ไขระหว่างที่คุณกำลังตรวจสอบ กรุณาโหลดข้อมูลล่าสุดก่อนยืนยันหรือปฏิเสธ";

function EligibleTargets({
  hint,
  unavailableTargets,
  selected,
  onSelect,
  disabled,
}: {
  hint: ReturnType<typeof useApiResource<ReviewerTicketSummary | null>>;
  unavailableTargets: string[];
  selected?: ReviewerTicketSummary;
  onSelect: (ticket: ReviewerTicketSummary) => void;
  disabled: boolean;
}) {
  const [search, setSearch] = useState("");
  const q = useDebouncedValue(search.trim());
  const { requestedPage, size, controls } = usePagination(q);
  const targets = useApiResource(
    useCallback(
      (signal: AbortSignal) =>
        listReviewerTickets({ q, page: requestedPage, pageSize: size }, signal),
      [q, requestedPage, size],
    ),
  );
  const page = targets.result.status === "ready" ? targets.result.value : undefined;
  const requested = hint.result.status === "ready" ? hint.result.value : null;
  const matches =
    page?.items.filter(
      (ticket) =>
        !ticket.isSelfReported &&
        isActiveTicket(ticket.status) &&
        ticket.id !== requested?.id &&
        !unavailableTargets.includes(ticket.id),
    ) ?? [];
  const pinned =
    requested &&
    !requested.isSelfReported &&
    isActiveTicket(requested.status) &&
    !unavailableTargets.includes(requested.id)
      ? requested
      : null;

  function card(ticket: ReviewerTicketSummary, hinted = false) {
    return (
      <SimilarTicketCard
        key={ticket.id}
        ticket={{ ...ticket, location: reviewerLocation(ticket.location) }}
        href={`/reviewer/tickets/${ticket.ticketNumber}`}
        photo={ticket.thumbnailUrl ? { url: ticket.thumbnailUrl, alt: "" } : undefined}
        category={ticket.categoryName}
        hinted={hinted}
        reportCount={ticket.confirmedReportCount}
        selected={selected?.id === ticket.id}
        disabled={disabled}
        onSelect={() => onSelect(ticket)}
      />
    );
  }

  return (
    <div className="grid gap-3">
      <TextField label="ค้นหาเรื่องที่เปิดอยู่" value={search} onChange={setSearch} disabled={disabled} />
      {selected && (
        <p className="text-sm">
          เรื่องที่เลือก <span className="font-mono tabular-nums">{selected.ticketNumber}</span> ·{" "}
          {selected.title}
        </p>
      )}
      {hint.result.status === "error" && (
        <ReviewerError
          message={`โหลดเรื่องที่ผู้แจ้งระบุไม่สำเร็จ · ${reviewerErrorMessage(hint.result.error)}`}
          retry={hint.reload}
        />
      )}
      {requested?.status === "RESOLVED" && (
        <p className="text-sm text-muted-foreground">เรื่องที่ผู้แจ้งระบุแก้ไขเสร็จแล้ว ไม่สามารถผูกเพิ่มได้</p>
      )}
      {requested?.isSelfReported && (
        <p className="text-sm text-muted-foreground">
          คุณเป็นผู้แจ้งในเรื่องนี้ จึงไม่สามารถผูกเข้าเรื่องเดิมได้ตามหลัก Separation of Duties
        </p>
      )}
      {targets.result.status === "loading" && (
        <Skeleton role="status" aria-label="กำลังโหลดเรื่อง" className="h-24" />
      )}
      {targets.result.status === "error" && (
        <ReviewerError
          message={reviewerErrorMessage(targets.result.error)}
          retry={targets.reload}
        />
      )}
      <ul className="grid gap-2">
        {pinned && card(pinned, true)}
        {matches.map((ticket) => card(ticket))}
      </ul>
      {page && !matches.length && !pinned && <EmptyState title="ไม่พบเรื่องในหน้านี้ที่คุณสามารถเลือกได้" />}
      {page && <PaginationBar {...controls(page.pagination.totalItems, page.pagination.page)} />}
    </div>
  );
}

function Decisions({
  report,
  data,
  reload,
}: {
  report: ReviewerQueueItem;
  data: PublicMasterData;
  reload: () => void;
}) {
  const router = useRouter();
  const [mode, setMode] = useState(report.requestedTargetTicketNumber ? "existing" : "new");
  const [verified, setVerified] = useState<ReviewedReportFields>({
    reportTitle: report.title,
    categoryId: "",
    severity: "",
    departmentIds: [],
  });
  const [title, setTitle] = useState(report.title);
  const [summary, setSummary] = useState(report.description);
  const [reason, setReason] = useState("");
  const [manualTarget, setManualTarget] = useState<ReviewerTicketSummary>();
  const [unavailableTargets, setUnavailableTargets] = useState<string[]>([]);
  const hintNumber = report.requestedTargetTicketNumber;
  const hint = useApiResource(
    useCallback(
      (signal: AbortSignal) =>
        hintNumber ? getReviewerTicket(hintNumber, signal) : Promise.resolve(null),
      [hintNumber],
    ),
    mode === "existing" && !!hintNumber && !report.isSelfReported,
  );
  const requested = hint.result.status === "ready" ? hint.result.value : null;
  const selection =
    manualTarget ??
    (requested && !requested.isSelfReported && isActiveTicket(requested.status)
      ? requested
      : undefined);
  const selected = selection && !unavailableTargets.includes(selection.id) ? selection : undefined;
  const [targetRefresh, setTargetRefresh] = useState(0);
  const [error, setError] = useState("");
  const [stale, setStale] = useState<{ expected: number; current?: number }>();
  const [transitioned, setTransitioned] = useState(false);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const disabled = report.isSelfReported || !!stale || transitioned || busy;

  async function decide() {
    if (disabled || writing.current) return;
    setError("");
    const { reportTitle, categoryId, severity, departmentIds } = verified;
    const expectedVersion = report.version;
    if (mode === "reject" && !reason.trim()) {
      setError("กรุณาระบุเหตุผลที่ปฏิเสธรายงาน");
      return;
    }
    if (
      mode !== "reject" &&
      (!severity || !categoryId || !departmentIds.length || !reportTitle.trim())
    ) {
      setError("กรุณากรอกชื่อรายงาน ประเภท ความรุนแรง และหน่วยงานที่รับผิดชอบ");
      return;
    }
    if (mode === "existing" && !selected) {
      setError("กรุณาเลือกเรื่องที่เปิดอยู่");
      return;
    }
    if (mode === "reject" && exceedsLength(reason, 1000)) {
      setError("เหตุผลที่ปฏิเสธต้องไม่เกิน 1,000 ตัวอักษร");
      return;
    }
    if (mode !== "reject" && exceedsLength(reportTitle, 200)) {
      setError("ชื่อรายงานต้องไม่เกิน 200 ตัวอักษร");
      return;
    }
    if (mode === "new" && (exceedsLength(title, 200) || exceedsLength(summary, 5000))) {
      setError("ชื่อเรื่องต้องไม่เกิน 200 ตัวอักษร และสรุปปัญหาต้องไม่เกิน 5,000 ตัวอักษร");
      return;
    }
    if (mode === "new" && (!title.trim() || !summary.trim())) {
      setError("กรุณากรอกชื่อเรื่องและสรุปปัญหา");
      return;
    }

    writing.current = true;
    setBusy(true);
    try {
      if (mode === "reject") {
        await rejectReport(report.id, { expectedVersion, reason });
        toast.success("ปฏิเสธรายงานแล้ว");
        router.push("/reviewer");
      } else if (severity) {
        const input = { expectedVersion, reportTitle, categoryId, severity, departmentIds };
        const result =
          mode === "existing" && selected
            ? await confirmExistingTicket(report.id, { ...input, targetTicketId: selected.id })
            : await confirmNewTicket(report.id, { ...input, title, summary });
        toast.success("ยืนยันรายงานแล้ว");
        router.push(`/reviewer/tickets/${result.ticketNumber}`);
      }
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === "STALE_REPORT_VERSION") {
        const { expectedVersion, currentVersion } = cause.details;
        setStale({
          expected: typeof expectedVersion === "number" ? expectedVersion : report.version,
          current: typeof currentVersion === "number" ? currentVersion : undefined,
        });
      } else if (cause instanceof ApiError && cause.code === "TRANSITION_FORBIDDEN") {
        setTransitioned(true);
        setError(reviewerErrorMessage(cause));
      } else {
        setError(reviewerErrorMessage(cause));
        if (
          cause instanceof ApiError &&
          ["TICKET_IS_FINAL", "SEPARATION_OF_DUTIES_VIOLATION", "NOT_FOUND"].includes(cause.code)
        ) {
          if (selected) setUnavailableTargets((ids) => [...ids, selected.id]);
          setManualTarget(undefined);
          if (hintNumber) hint.reload();
          setTargetRefresh((version) => version + 1);
        }
      }
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="campus-panel grid min-w-0 content-start gap-3 p-4">
      <h2 className="font-semibold">ผลการตรวจสอบ</h2>
      <p className="text-sm tabular-nums">
        กำลังตรวจสอบเวอร์ชัน <span className="font-mono tabular-nums">v{report.version}</span>
      </p>
      {stale && (
        <>
          <ErrorNotice
            message={
              stale.current === undefined
                ? staleWarning
                : `${staleWarning} คุณกำลังตรวจ v${stale.expected} แต่เวอร์ชันล่าสุดคือ v${stale.current}`
            }
          />
          <Button variant="outline" className="justify-self-start" onClick={reload}>
            โหลดข้อมูลล่าสุด
          </Button>
        </>
      )}
      <Tabs value={mode} onValueChange={setMode}>
        <TabsList aria-label="ผลการตรวจสอบ">
          <TabsTrigger value="new" disabled={disabled}>
            เปิดเรื่องใหม่
          </TabsTrigger>
          <TabsTrigger value="existing" disabled={disabled}>
            เพิ่มในเรื่องเดิม
          </TabsTrigger>
          <TabsTrigger value="reject" disabled={disabled}>
            ปฏิเสธ
          </TabsTrigger>
        </TabsList>
        {mode !== "reject" && (
          <AIReviewCard
            manual
            fields={verified}
            categories={data.categories}
            departments={data.departments}
            disabled={disabled}
            compact={false}
            onChange={(patch) => setVerified((current) => ({ ...current, ...patch }))}
          />
        )}
        <TabsContent value="new">
          <FieldGroup className="gap-3">
            <TextField
              label="ชื่อเรื่องใหม่"
              required
              value={title}
              onChange={setTitle}
              disabled={disabled}
            />
            <TextField
              label="สรุปปัญหา"
              required
              multiline
              value={summary}
              onChange={setSummary}
              disabled={disabled}
            />
          </FieldGroup>
        </TabsContent>
        <TabsContent value="existing" className="grid gap-3">
          <p className="text-sm text-muted-foreground">
            ประเภทปัญหา ความรุนแรง และหน่วยงานที่ยืนยันจะบันทึกในประวัติการตรวจสอบรายงาน โดยเรื่องเดิมยังใช้ข้อมูลเดิม
          </p>
          {!report.isSelfReported && (
            <EligibleTargets
              key={targetRefresh}
              hint={hint}
              unavailableTargets={unavailableTargets}
              selected={selected}
              onSelect={setManualTarget}
              disabled={disabled}
            />
          )}
        </TabsContent>
        <TabsContent value="reject">
          <TextField
            label="เหตุผลที่ปฏิเสธ"
            multiline
            required
            value={reason}
            onChange={setReason}
            disabled={disabled}
          />
        </TabsContent>
      </Tabs>
      {error && <ErrorNotice message={error} />}
      {transitioned && (
        <Button asChild variant="outline" className="justify-self-start">
          <Link href="/reviewer">กลับคิวตรวจสอบ</Link>
        </Button>
      )}
      <Button className="justify-self-start" disabled={disabled} onClick={() => void decide()}>
        {busy
          ? "กำลังบันทึก…"
          : mode === "reject"
            ? "ปฏิเสธรายงาน"
            : mode === "existing"
              ? "ยืนยันเข้าเรื่องเดิม"
              : "ยืนยันเปิดเรื่องใหม่"}
      </Button>
    </section>
  );
}

export function LiveReviewerReport({ reportNumber }: { reportNumber: string }) {
  if (!validReviewerNumber(reportNumber, "RPT")) return <ReviewerNotFound record="report" />;
  return <ReviewerReportResource reportNumber={reportNumber} />;
}

function ReviewerReportResource({ reportNumber }: { reportNumber: string }) {
  const resource = useApiResource(
    useCallback(
      (signal: AbortSignal) =>
        listReviewerQueue({ reportNumber }, signal).then(({ items }) => items[0]),
      [reportNumber],
    ),
  );
  const master = useApiResource(getPublicMasterData);
  if (resource.result.status === "loading") return <ReportLoading />;
  return (
    <PageFrame>
      <BackButton
        href="/reviewer"
        label="กลับคิวตรวจสอบ"
        breadcrumb={{ parent: "คิวตรวจสอบ", current: reportNumber }}
      />
      {resource.result.status === "error" ? (
        <ReviewerError
          message={reviewerErrorMessage(resource.result.error)}
          retry={resource.reload}
        />
      ) : resource.result.value ? (
        <ReportReview report={resource.result.value} master={master} reload={resource.reload} />
      ) : (
        <EmptyState title="ไม่พบรายงานรอตรวจสอบ" />
      )}
    </PageFrame>
  );
}

function ReportReview({
  report,
  master,
  reload,
}: {
  report: ReviewerQueueItem;
  master: ReturnType<typeof useApiResource<PublicMasterData>>;
  reload: () => void;
}) {
  return (
    <>
      <CampusHeading
        title="ตรวจสอบรายงาน"
        icon={ClipboardCheck}
        badges={
          <>
            <span className="font-mono text-sm tabular-nums" translate="no">
              {report.reportNumber}
            </span>
            <ReportStatusBadge status="PENDING_REVIEW" />
          </>
        }
      />
      {report.isSelfReported && <SoDGuardBanner reason="คุณเป็นผู้แจ้งรายงานนี้ จึงตรวจสอบรายงานนี้ไม่ได้" />}
      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <section className="campus-panel grid min-w-0 content-start gap-3 p-4">
          <h2 className="font-semibold">{report.title}</h2>
          <p className="text-sm text-muted-foreground">
            @{report.reporterUsername} · ส่ง {formatThaiDateTime(report.submittedAt)} · อัปเดต{" "}
            {formatThaiDateTime(report.updatedAt)}
          </p>
          {report.requestedTargetTicketNumber && (
            <p className="text-sm">ผู้แจ้งเริ่มจากเรื่อง {report.requestedTargetTicketNumber}</p>
          )}
          <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{report.description}</p>
          <EvidenceGallery images={reviewerImages(report.images)} />
          <p>
            {[report.location.locationName, report.location.detailNote].filter(Boolean).join(" · ")}
          </p>
          <CampusMap point={reviewerLocation(report.location)} />
        </section>
        {master.result.status === "ready" ? (
          <Decisions
            key={`${report.id}:${report.version}`}
            report={report}
            data={master.result.value}
            reload={reload}
          />
        ) : master.result.status === "error" ? (
          <ReviewerError
            message={reviewerErrorMessage(master.result.error)}
            retry={master.reload}
          />
        ) : (
          <Skeleton role="status" aria-label="กำลังโหลดข้อมูลอ้างอิง" className="h-44" />
        )}
      </div>
    </>
  );
}
