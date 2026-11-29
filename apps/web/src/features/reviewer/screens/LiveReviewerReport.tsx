"use client";

import { useCallback, useRef, useState } from "react";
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
  reviewerErrorMessage,
  reviewerImages,
  reviewerLocation,
} from "../liveReviewer";

const staleWarning = "รายงานนี้ถูกผู้แจ้งแก้ไขระหว่างที่คุณกำลังตรวจสอบ กรุณาโหลดข้อมูลล่าสุดก่อนยืนยันหรือปฏิเสธ";

function EligibleTargets({
  number,
  selected,
  onSelect,
  data,
  disabled,
}: {
  number: string | null;
  selected?: ReviewerTicketSummary;
  onSelect: (ticket: ReviewerTicketSummary) => void;
  data: PublicMasterData;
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
  const hint = useApiResource(
    useCallback(
      (signal: AbortSignal) => (number ? getReviewerTicket(number, signal) : Promise.resolve(null)),
      [number],
    ),
    !!number,
  );
  const page = targets.result.status === "ready" ? targets.result.value : undefined;
  const requested = hint.result.status === "ready" ? hint.result.value : null;
  const matches =
    page?.items.filter((ticket) => !ticket.isSelfReported && isActiveTicket(ticket.status)) ?? [];
  const showHint =
    requested &&
    !requested.isSelfReported &&
    isActiveTicket(requested.status) &&
    !matches.some((item) => item.id === requested.id);

  function card(ticket: ReviewerTicketSummary) {
    return (
      <SimilarTicketCard
        key={ticket.id}
        ticket={{ ...ticket, location: reviewerLocation(ticket.location) }}
        href={`/reviewer/tickets/${ticket.ticketNumber}`}
        photo={ticket.thumbnailUrl ? { url: ticket.thumbnailUrl, alt: "" } : undefined}
        category={
          data.categories.find(({ id }) => id === ticket.categoryId)?.name ??
          "ประเภทปัญหาไม่พร้อมใช้งาน"
        }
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
          เรื่องที่เลือก {selected.ticketNumber} · {selected.title}
        </p>
      )}
      {requested && (requested.isSelfReported || !isActiveTicket(requested.status)) && (
        <p className="text-sm text-muted-foreground">เรื่องที่ผู้แจ้งระบุไม่สามารถเลือกได้</p>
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
        {showHint && card(requested)}
        {matches.map(card)}
      </ul>
      {page && !matches.length && !showHint && <EmptyState title="ไม่พบเรื่องในหน้านี้ที่คุณสามารถเลือกได้" />}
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
  const [selected, setSelected] = useState<ReviewerTicketSummary>();
  const [targetRefresh, setTargetRefresh] = useState(0);
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const disabled = report.isSelfReported || stale || busy;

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
        setStale(true);
      } else {
        setError(reviewerErrorMessage(cause));
        if (
          cause instanceof ApiError &&
          ["TICKET_IS_FINAL", "SEPARATION_OF_DUTIES_VIOLATION", "NOT_FOUND"].includes(cause.code)
        ) {
          setSelected(undefined);
          setTargetRefresh((version) => version + 1);
        }
      }
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="grid min-w-0 content-start gap-3 rounded-lg border bg-card p-4">
      <h2 className="font-semibold">ผลการตรวจสอบ</h2>
      <p className="text-sm tabular-nums">กำลังตรวจสอบเวอร์ชัน v{report.version}</p>
      {stale && (
        <>
          <ErrorNotice message={staleWarning} />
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
        <TabsContent value="existing">
          {!report.isSelfReported && (
            <EligibleTargets
              key={targetRefresh}
              number={report.requestedTargetTicketNumber}
              selected={selected}
              onSelect={setSelected}
              data={data}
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
            <span className="text-sm font-medium" translate="no">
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
            {report.location.locationName} {report.location.detailNote}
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
