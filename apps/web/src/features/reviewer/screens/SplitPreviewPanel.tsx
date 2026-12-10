import { SeverityAssessmentBreakdown } from "@/components/shared/SeverityAssessmentBreakdown";
import { Bot, RefreshCw } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { getPublicMasterData } from "@/lib/api/masterdata";
import type { SplitPreview } from "@/lib/api/reviewer";
import type { useSplitPreview } from "./useSplitPreview";
type MasterData = Awaited<ReturnType<typeof getPublicMasterData>>;
type Preview = ReturnType<typeof useSplitPreview>["currentPreview"];

export function SplitPreviewPanel({
  busy,
  isRefreshing,
  selectedCount,
  currentPreview,
  suggestedCategory,
  suggestedDepartments,
  references,
  loadPreview,
  applySuggestion,
}: {
  busy: boolean;
  isRefreshing: boolean;
  selectedCount: number;
  currentPreview: Preview;
  suggestedCategory: MasterData["categories"][number] | undefined;
  suggestedDepartments: MasterData["departments"];
  references: MasterData | undefined;
  loadPreview: () => Promise<void>;
  applySuggestion: (data: SplitPreview) => void;
}) {
  const loading = currentPreview?.status === "loading";
  return (
    <div className="grid gap-3 rounded-lg border border-border bg-muted/35 p-4">
      <div>
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Bot className="size-4 shrink-0 text-primary" aria-hidden="true" />
          ให้ AI ช่วยสรุปข้อมูลเรื่องใหม่
        </h3>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          ตรวจสอบและแก้ไขคำแนะนำก่อนยืนยันแยกรายงาน
        </p>
      </div>
      <Button
        type="button"
        variant="outline"
        className="min-h-11 w-fit whitespace-normal"
        disabled={busy || isRefreshing || selectedCount === 0 || loading}
        onClick={() => void loadPreview()}
      >
        {loading && <RefreshCw className="motion-safe:animate-spin" aria-hidden="true" />}
        {loading ? "กำลังสรุปรายงาน…" : "ให้ AI ช่วยสรุปจากรายงานที่เลือก"}
      </Button>
      {currentPreview?.status === "error" && <SplitPreviewError {...currentPreview} />}
      {currentPreview?.status === "ready" && (
        <SplitPreviewSuggestion
          data={currentPreview.data}
          {...{ suggestedCategory, suggestedDepartments, busy, references, applySuggestion }}
        />
      )}
    </div>
  );
}

function SplitPreviewSuggestion({
  data,
  suggestedCategory,
  suggestedDepartments,
  busy,
  references,
  applySuggestion,
}: {
  data: SplitPreview;
  suggestedCategory: MasterData["categories"][number] | undefined;
  suggestedDepartments: MasterData["departments"];
  busy: boolean;
  references: MasterData | undefined;
  applySuggestion: (data: SplitPreview) => void;
}) {
  return (
    <div
      className="grid min-w-0 gap-2 rounded-md border border-(--color-brand-border) bg-card p-3.5 text-sm leading-relaxed wrap-anywhere"
      aria-live="polite"
    >
      <p className="font-semibold">{data.suggestedTitle}</p>
      <p className="whitespace-pre-wrap">{data.suggestedSummary}</p>
      <div className="flex flex-wrap items-center gap-1.5">
        <SeverityAssessmentBreakdown
          level={data.suggestedSeverity}
          details={data.severityDetails}
        />
        {data.severityConfidence !== null && (
          <Badge variant="outline" className="tabular-nums">
            ความมั่นใจ {Math.round(data.severityConfidence * 100)}%
          </Badge>
        )}
        {suggestedCategory && (
          <Badge variant="outline" className="max-w-full whitespace-normal">
            ประเภทปัญหา {suggestedCategory.name}
          </Badge>
        )}
        {suggestedDepartments.map((item) => (
          <Badge key={item.id} variant="outline" className="max-w-full whitespace-normal">
            หน่วยงานที่แนะนำ {item.name}
          </Badge>
        ))}
      </div>
      {data.rationale && (
        <p className="border-t border-border/70 pt-2 text-muted-foreground">{data.rationale}</p>
      )}
      <Button
        type="button"
        variant="outline"
        className="min-h-11 w-fit"
        disabled={busy || !references}
        onClick={() => applySuggestion(data)}
      >
        ใช้คำแนะนำ
      </Button>
    </div>
  );
}

function SplitPreviewError({ unavailable, message }: { unavailable: boolean; message: string }) {
  return (
    <Alert data-tone={unavailable ? "warning" : "danger"}>
      <AlertTitle>{unavailable ? "AI ยังสรุปรายงานชุดนี้ไม่ได้" : "สร้างคำแนะนำไม่สำเร็จ"}</AlertTitle>
      <AlertDescription>
        {unavailable
          ? "กรอกข้อมูลด้วยตนเองและแยกรายงานต่อได้"
          : `${message} กรอกข้อมูลด้วยตนเองและแยกรายงานต่อได้`}
      </AlertDescription>
    </Alert>
  );
}
