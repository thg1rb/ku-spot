import { SeverityFactorSelector } from "../components/SeverityFactorSelector";
import { type PartialSeverityFactors, type SeverityFactors } from "@/lib/domain/severity";
import { useId } from "react";
import Link from "next/link";
import { FileText, GitBranch, MapPin } from "lucide-react";
import { BackButton } from "@/components/shared/BackButton";
import { SeverityBadge, StatusBadge } from "@/components/shared/Badges";
import { Choice, namedOptions } from "@/components/shared/Controls";
import { TextField } from "@/components/shared/FormControls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { EvidenceGallery } from "@/features/reports/components/EvidenceGallery";
import type { getPublicMasterData } from "@/lib/api/masterdata";
import type { ReviewerConfirmedReport, ReviewerTicketDetail } from "@/lib/api/reviewer";
import type { useApiResource } from "@/lib/api/useApiResource";
import { ConfirmedReportMetadata } from "../components/ConfirmedReportMetadata";
import { ReviewDepartmentPicker } from "../components/ReviewDepartmentPicker";
import { ReviewerError, reviewerErrorMessage, reviewerImages } from "../liveReviewer";

type MasterData = Awaited<ReturnType<typeof getPublicMasterData>>;

export function SplitHeader({
  ticket,
  sourcePath,
  remainingCount,
  selected,
}: {
  ticket: ReviewerTicketDetail;
  sourcePath: string;
  remainingCount: number;
  selected: string[];
}) {
  return (
    <>
      <BackButton
        href={sourcePath}
        label="กลับเรื่องเดิม"
        breadcrumb={{ parent: ticket.ticketNumber, current: "แยกรายงาน" }}
      />
      <header className="overflow-hidden rounded-lg border border-border border-l-4 border-l-primary bg-card">
        <div className="grid lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="grid min-w-0 gap-3 p-5 sm:p-6">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-primary">
              <GitBranch className="size-4" aria-hidden="true" /> จัดการกลุ่มรายงาน
            </p>
            <h1 className="text-2xl font-semibold tracking-tight sm:text-[1.75rem]">
              แยกเป็นเรื่องใหม่
            </h1>
            <p className="text-sm leading-relaxed text-muted-foreground">
              เลือกรายงานที่เป็นคนละปัญหากับเรื่องเดิม แล้วกำหนดรายละเอียดและหน่วยงานสำหรับเรื่องใหม่
            </p>
            <div className="grid gap-1.5 border-t border-border/70 pt-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="outline" className="font-mono tabular-nums" translate="no">
                  {ticket.ticketNumber}
                </Badge>
                <StatusBadge status={ticket.status} />
                <SeverityBadge level={ticket.severity} />
              </div>
              <p className="font-semibold leading-snug wrap-anywhere">{ticket.title}</p>
              <LocationLine location={ticket.location.locationName} />
            </div>
          </div>
          <dl className="grid grid-cols-2 divide-x divide-border border-t border-border bg-muted/45 lg:border-t-0 lg:border-l">
            <div className="grid content-center gap-1 p-4">
              <dt className="text-xs leading-relaxed text-muted-foreground">คงเหลือในเรื่องเดิม</dt>
              <dd className="font-semibold tabular-nums">
                <span className="text-2xl">{remainingCount}</span> รายงาน
              </dd>
              <dd className="text-xs text-muted-foreground">อย่างน้อย 1 รายงาน</dd>
            </div>
            <div className="grid content-center gap-1 p-4">
              <dt className="text-xs leading-relaxed text-muted-foreground">แยกไปเรื่องใหม่</dt>
              <dd
                data-selected={selected.length > 0}
                className="font-semibold tabular-nums data-[selected=true]:text-primary"
              >
                <span className="text-2xl">{selected.length}</span> รายงาน
              </dd>
            </div>
          </dl>
        </div>
      </header>
    </>
  );
}

export function SplitReportSelector({
  busy,
  selected,
  reports,
  primaryID,
  toggle,
  setPrimary,
}: {
  busy: boolean;
  selected: string[];
  reports: ReviewerConfirmedReport[];
  primaryID: string;
  toggle: (id: string) => void;
  setPrimary: (id: string) => void;
}) {
  return (
    <fieldset disabled={busy} className="campus-panel grid min-w-0 content-start overflow-hidden">
      <legend className="sr-only">เลือกรายงานที่จะแยก</legend>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/35 px-4 py-3 sm:px-5">
        <h2 className="flex items-center gap-2 font-semibold">
          <FileText className="size-4 text-primary" aria-hidden="true" />
          เลือกรายงานที่จะแยก
        </h2>
        <Badge variant="outline" aria-live="polite" className="tabular-nums">
          เลือกแล้ว {selected.length} / {reports.length - 1} สูงสุด
        </Badge>
      </div>
      <div className="grid gap-3 p-4 sm:p-5">
        <p className="rounded-md border border-border bg-muted/35 p-3 text-xs leading-relaxed text-muted-foreground">
          {remainingHint} เรื่องใหม่จะใช้พิกัดและสถานที่จากรายงานที่เลือกเป็นหลัก
        </p>
        {reports.map((report) => {
          const checked = selected.includes(report.id);
          const atLimit = !checked && selected.length >= reports.length - 1;
          return (
            <article
              key={report.id}
              data-selected={checked}
              data-locked={atLimit}
              className="grid min-w-0 gap-2 rounded-md border border-border bg-card p-3 transition-colors hover:border-(--color-border-strong) data-[locked=true]:bg-muted/40 data-[locked=true]:opacity-85 data-[selected=true]:border-primary data-[selected=true]:border-l-4 data-[selected=true]:bg-(--color-brand-soft)/35"
            >
              <label className="flex min-h-11 cursor-pointer items-start gap-3 has-[:disabled]:cursor-default">
                <input
                  type="checkbox"
                  aria-label={`${report.reportNumber} ${report.aiGeneratedTitle ?? report.title}`}
                  checked={checked}
                  disabled={atLimit}
                  onChange={() => toggle(report.id)}
                  className="mt-1 size-4 shrink-0 accent-primary"
                />
                <span className="grid min-w-0 gap-1.5 text-start">
                  <ConfirmedReportMetadata report={report} />
                  <span className="text-sm font-semibold leading-snug wrap-anywhere">
                    {report.aiGeneratedTitle ?? report.title}
                  </span>
                </span>
              </label>
              <LocationLine
                location={report.location.locationName}
                detailNote={report.location.detailNote}
              />
              <p className="whitespace-pre-wrap text-sm leading-relaxed wrap-anywhere">
                {report.description}
              </p>
              {atLimit && (
                <Badge variant="outline" className="max-w-full whitespace-normal">
                  คงไว้ในเรื่องเดิม · ต้องเหลืออย่างน้อย 1 รายงาน
                </Badge>
              )}
              {checked && (
                <>
                  {report.images.length > 0 && (
                    <EvidenceGallery images={reviewerImages(report.images)} />
                  )}
                  <label className="flex min-h-11 w-fit cursor-pointer items-center gap-2 rounded-full border border-border px-3 text-sm leading-relaxed has-[:checked]:border-primary has-[:checked]:bg-card has-[:checked]:font-medium has-[:checked]:text-primary">
                    <input
                      type="radio"
                      name="primary-location"
                      checked={primaryID === report.id}
                      onChange={() => setPrimary(report.id)}
                      className="accent-primary"
                    />
                    <MapPin className="size-4 shrink-0" aria-hidden="true" />
                    ใช้พิกัด/สถานที่นี้เป็นหลัก
                    <span className="sr-only"> {report.reportNumber}</span>
                  </label>
                </>
              )}
            </article>
          );
        })}
      </div>
    </fieldset>
  );
}

export function SplitTargetFields({
  master,
  references,
  primaryReport,
  busy,
  title,
  summary,
  titleLength,
  summaryLength,
  category,
  severityFactors,
  aiFactors,
  categories,
  activeDepartments,
  departments,
  setTitle,
  setSummary,
  setCategory,
  setSeverityFactors,
  setDepartments,
}: {
  master: ReturnType<typeof useApiResource<MasterData>>;
  references: MasterData | undefined;
  primaryReport: ReviewerConfirmedReport | undefined;
  busy: boolean;
  title: string;
  summary: string;
  titleLength: number;
  summaryLength: number;
  category: string;
  severityFactors: PartialSeverityFactors;
  aiFactors?: SeverityFactors;
  categories: MasterData["categories"];
  activeDepartments: MasterData["departments"];
  departments: string[];
  setTitle: (value: string) => void;
  setSummary: (value: string) => void;
  setCategory: (value: string) => void;
  setSeverityFactors: (value: PartialSeverityFactors) => void;
  setDepartments: (value: string[]) => void;
}) {
  return (
    <>
      {master.result.status === "loading" && (
        <Skeleton role="status" aria-label="กำลังโหลดข้อมูลอ้างอิง" className="h-12" />
      )}
      {master.result.status === "error" && (
        <ReviewerError message={reviewerErrorMessage(master.result.error)} retry={master.reload} />
      )}
      {primaryReport && <SplitPrimaryLocation primaryReport={primaryReport} />}
      <FieldGroup>
        <CountedField
          label="ชื่อเรื่อง (1–200 ตัวอักษร)"
          required
          disabled={busy}
          length={titleLength}
          limit={200}
          value={title}
          onChange={setTitle}
        />
        <CountedField
          label="สรุปปัญหา (1–5000 ตัวอักษร)"
          required
          multiline
          disabled={busy}
          length={summaryLength}
          limit={5000}
          value={summary}
          onChange={setSummary}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Choice
            label="ประเภทปัญหา"
            searchable
            value={category}
            options={namedOptions(categories)}
            disabled={busy || !references}
            onChange={setCategory}
          />
          <SeverityFactorSelector
            value={severityFactors}
            aiFactors={aiFactors}
            disabled={busy}
            onChange={setSeverityFactors}
          />
        </div>
        <ReviewDepartmentPicker
          label="หน่วยงานที่รับผิดชอบ"
          options={activeDepartments}
          selected={departments}
          disabled={busy || !references}
          onChange={setDepartments}
        />
      </FieldGroup>
    </>
  );
}

export function SplitConfirmationFooter({
  selectedCount,
  remainingCount,
  ticketNumber,
  busy,
  valid,
  sourcePath,
}: {
  selectedCount: number;
  remainingCount: number;
  ticketNumber: string;
  busy: boolean;
  valid: boolean;
  sourcePath: string;
}) {
  return (
    <footer className="sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card/98 p-4 shadow-sm">
      <div className="grid gap-1">
        <p className="text-sm font-medium leading-relaxed tabular-nums">
          แยก {selectedCount} รายงานไปยังเรื่องใหม่ · คงเหลือ {remainingCount} รายงานใน{" "}
          <span className="font-mono" translate="no">
            {ticketNumber}
          </span>
        </p>
        <p className="text-xs leading-relaxed text-muted-foreground">
          ระบบจะประเมินเรื่องเดิมใหม่และแจ้งผู้ส่งรายงานทางอีเมล
        </p>
        {!valid && (
          <p className="text-xs leading-relaxed text-muted-foreground">
            {selectedCount === 0 ? "เลือกรายงานอย่างน้อย 1 รายงาน" : "กรอกข้อมูลเรื่องใหม่ให้ครบก่อนยืนยัน"}
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {busy ? (
          <Button type="button" variant="outline" className="min-h-11" disabled>
            ยกเลิก
          </Button>
        ) : (
          <Button asChild variant="outline" className="min-h-11">
            <Link href={sourcePath}>ยกเลิก</Link>
          </Button>
        )}
        <Button type="submit" disabled={!valid || busy} className="min-h-11">
          {busy ? "กำลังแยกรายงาน…" : "ยืนยันแยกเป็นเรื่องใหม่"}
        </Button>
      </div>
    </footer>
  );
}

const remainingHint = "ต้องเหลืออย่างน้อย 1 รายงานในเรื่องเดิม";
function LocationLine({ location, detailNote }: { location: string; detailNote?: string | null }) {
  const text = [location, detailNote].filter(Boolean).join(" · ");
  if (!text) return null;
  return (
    <p className="flex items-start gap-1.5 text-xs leading-relaxed text-muted-foreground wrap-anywhere">
      <MapPin className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      <span>{text}</span>
    </p>
  );
}

function CountedField({
  length,
  limit,
  ...field
}: Omit<React.ComponentProps<typeof TextField>, "invalid" | "describedBy"> & {
  length: number;
  limit: number;
}) {
  const counterID = useId();
  return (
    <div className="grid min-w-0 gap-1">
      <TextField {...field} invalid={length > limit} describedBy={counterID} />
      <p
        id={counterID}
        data-invalid={length > limit}
        className="text-end text-xs text-muted-foreground tabular-nums data-[invalid=true]:text-destructive"
      >
        {length}/{limit}
      </p>
    </div>
  );
}
function SplitPrimaryLocation({ primaryReport }: { primaryReport: ReviewerConfirmedReport }) {
  return (
    <div className="grid gap-1 rounded-md border border-border bg-muted/30 px-3.5 py-2.5">
      <p className="text-xs font-semibold leading-relaxed">
        พิกัดและสถานที่ของเรื่องใหม่ (จาก{" "}
        <span className="font-mono" translate="no">
          {primaryReport.reportNumber}
        </span>
        )
      </p>
      <LocationLine
        location={primaryReport.location.locationName}
        detailNote={primaryReport.location.detailNote}
      />
    </div>
  );
}
