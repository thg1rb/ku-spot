"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useActionFeedback } from "@/components/shared/ActionFeedback";
import { ErrorNotice } from "@/components/shared/Controls";
import { AdminPageHeader } from "@/features/admin/components/AdminPageHeader";
import { AIPolicyResults } from "@/features/admin/components/AIPolicyResults";
import {
  OptimizePolicyCard,
  PolicyHistoryCard,
} from "@/features/admin/components/AIPolicyOverviewCards";
import { ManualTuningCard } from "@/features/admin/components/AIPolicyTuningCards";
import {
  POLICY_PRESETS,
  policiesEqual,
  validateDraft,
} from "@/features/admin/components/aiPolicyUtils";
import {
  activateAIPolicy,
  applyAIPolicy,
  getAIPolicyState,
  optimizeAIPolicy,
  simulateAIPolicy,
  type AIPolicyState,
  type OptimizationResult,
  type SeverityPolicy,
  type SimulationComparison,
} from "@/lib/api/aiPolicy";
import { ApiError } from "@/lib/api/client";

function useAITuningState() {
  const [state, setState] = useState<AIPolicyState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [draft, setDraft] = useState<SeverityPolicy>(POLICY_PRESETS[0].policy);
  const [note, setNote] = useState("");
  const [penalty, setPenalty] = useState(3);
  const [comparison, setComparison] = useState<SimulationComparison | null>(null);
  const [optimization, setOptimization] = useState<OptimizationResult | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const action = useActionFeedback();

  useEffect(() => {
    const controller = new AbortController();
    getAIPolicyState(controller.signal)
      .then((data) => {
        setLoadError(null);
        setState(data);
        setDraft(data.activePolicy.policy);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setLoadError(err instanceof ApiError ? err.message : "ไม่สามารถโหลดข้อมูลนโยบาย AI ได้");
      });
    return () => controller.abort();
  }, [reloadTick]);

  const reload = () => {
    setLoadError(null);
    setReloadTick((t) => t + 1);
  };

  const runPolicyAction = <T,>(
    fallbackMsg: string,
    task: () => Promise<T>,
    onSuccess: (result: T) => void,
  ) => {
    setFormError(null);
    void action.run(
      () =>
        task().catch((err) => {
          setFormError(err instanceof ApiError ? err.message : fallbackMsg);
          return null;
        }),
      (res) => {
        if (res) onSuccess(res);
      },
    );
  };

  return {
    state,
    loadError,
    draft,
    setDraft,
    note,
    setNote,
    penalty,
    setPenalty,
    comparison,
    setComparison,
    optimization,
    setOptimization,
    formError,
    setFormError,
    pending: action.pending,
    reload,
    runPolicyAction,
  };
}

export default function AdminAITuningScreen() {
  const tuning = useAITuningState();

  if (tuning.loadError) {
    return (
      <div className="grid gap-4">
        <AdminPageHeader
          title="ปรับแต่งนโยบาย AI"
          description="จำลองและค้นหาน้ำหนักคะแนนความรุนแรงที่สอดคล้องกับการตัดสินใจของผู้ตรวจสอบ"
        />
        <ErrorNotice message={tuning.loadError} />
        <div>
          <Button onClick={tuning.reload}>ลองอีกครั้ง</Button>
        </div>
      </div>
    );
  }

  if (!tuning.state) {
    return (
      <div className="grid gap-6">
        <Skeleton className="h-28 w-full rounded-lg" />
        <Skeleton className="h-80 w-full rounded-lg" />
      </div>
    );
  }

  return (
    <AITuningLoadedView
      state={tuning.state}
      draft={tuning.draft}
      note={tuning.note}
      penalty={tuning.penalty}
      comparison={tuning.comparison}
      optimization={tuning.optimization}
      formError={tuning.formError}
      pending={tuning.pending}
      onPenaltyChange={tuning.setPenalty}
      onDraftChange={(next) => {
        tuning.setDraft(next);
        tuning.setComparison(null);
        tuning.setOptimization(null);
        tuning.setFormError(null);
      }}
      onNoteChange={tuning.setNote}
      onRunAction={tuning.runPolicyAction}
      onComparison={(comp, opt) => {
        tuning.setComparison(comp);
        tuning.setOptimization(opt);
      }}
      onApplied={() => {
        tuning.setNote("");
        tuning.setComparison(null);
        tuning.setOptimization(null);
        tuning.reload();
      }}
      onActivated={() => {
        tuning.setComparison(null);
        tuning.setOptimization(null);
        tuning.reload();
      }}
    />
  );
}

type LoadedViewProps = {
  state: AIPolicyState;
  draft: SeverityPolicy;
  note: string;
  penalty: number;
  comparison: SimulationComparison | null;
  optimization: OptimizationResult | null;
  formError: string | null;
  pending: boolean;
  onPenaltyChange: (value: number) => void;
  onDraftChange: (next: SeverityPolicy) => void;
  onNoteChange: (note: string) => void;
  onRunAction: <T>(
    fallbackMsg: string,
    task: () => Promise<T>,
    onSuccess: (result: T) => void,
  ) => void;
  onComparison: (comparison: SimulationComparison, optimization: OptimizationResult | null) => void;
  onApplied: () => void;
  onActivated: () => void;
};

function AITuningLoadedView({
  state,
  draft,
  note,
  penalty,
  comparison,
  optimization,
  formError,
  pending,
  onPenaltyChange,
  onDraftChange,
  onNoteChange,
  onRunAction,
  onComparison,
  onApplied,
  onActivated,
}: LoadedViewProps) {
  return (
    <div className="grid min-w-0 gap-6">
      <AdminPageHeader
        title="ปรับแต่งนโยบาย AI (Severity Calibration)"
        description="ทดลองปรับค่าน้ำหนักหรือให้ระบบค้นหาค่าที่เหมาะสมจากประวัติการยืนยันเรื่องจริง ก่อนเปิดใช้งาน"
      >
        <Badge variant="outline" data-tone="brand" className="tabular-nums">
          ใช้งานอยู่: v{state.activePolicy.version}
        </Badge>
        <Badge variant="outline" data-tone="neutral" className="tabular-nums">
          ข้อมูลยืนยันแล้ว: {state.confirmedSampleCount} เรื่อง
        </Badge>
      </AdminPageHeader>

      <OptimizePolicyCard
        state={state}
        penalty={penalty}
        pending={pending}
        onPenaltyChange={onPenaltyChange}
        onOptimize={() =>
          onRunAction(
            "ค้นหาค่าไม่สำเร็จ",
            () => optimizeAIPolicy({ underTriagePenalty: penalty }),
            (res) => {
              onDraftChange(res.recommendedPolicy);
              onComparison(res.allComparison, res);
              toast.success("พบค่าพารามิเตอร์ที่เหมาะสมที่สุดแล้ว — ตรวจสอบผลด้านล่างก่อนบันทึก");
            },
          )
        }
      />

      <ManualTuningCard
        state={state}
        draft={draft}
        note={note}
        draftError={validateDraft(draft)}
        formError={formError}
        pending={pending}
        onDraftChange={onDraftChange}
        onNoteChange={onNoteChange}
        onSimulate={() =>
          onRunAction(
            "จำลองผลไม่สำเร็จ",
            () => simulateAIPolicy({ ...draft, underTriagePenalty: penalty }),
            (res) => onComparison(res, null),
          )
        }
        onApply={() =>
          onRunAction(
            "บันทึกนโยบายไม่สำเร็จ",
            () =>
              applyAIPolicy({
                ...draft,
                note: note.trim() || undefined,
                metricsSnapshot:
                  comparison && policiesEqual(draft, comparison.candidatePolicy)
                    ? comparison.candidateMetrics
                    : undefined,
              }),
            (res) => {
              toast.success(`บันทึกและเปิดใช้งานนโยบาย v${res.version} แล้ว`);
              onApplied();
            },
          )
        }
      />

      {comparison && <AIPolicyResults comparison={comparison} optimization={optimization} />}

      <PolicyHistoryCard
        history={state.history}
        pending={pending}
        onActivate={(record) =>
          onRunAction(
            "สลับเวอร์ชันไม่สำเร็จ",
            () => activateAIPolicy(record.id),
            (res) => {
              toast.success(`สลับกลับไปใช้นโยบาย v${res.version} แล้ว`);
              onActivated();
            },
          )
        }
      />
    </div>
  );
}
