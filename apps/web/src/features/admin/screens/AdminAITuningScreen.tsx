"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useActionFeedback } from "@/components/shared/ActionFeedback";
import { ErrorNotice } from "@/components/shared/Controls";
import { AdminPageHeader } from "@/features/admin/components/AdminPageHeader";
import { AIModelSettingsCard } from "@/features/admin/components/AIModelSettingsCard";
import { AIPolicyDepartmentSection } from "@/features/admin/components/AIPolicyDepartmentSection";
import { PolicyHistoryCard } from "@/features/admin/components/AIPolicyOverviewCards";
import { AIPolicyResults } from "@/features/admin/components/AIPolicyResults";
import { AIPolicyFactorGuideSection } from "@/features/admin/components/AIPolicyFactorGuideSection";
import {
  ManualTuningCard,
  PolicySubmitCard,
} from "@/features/admin/components/AIPolicyTuningCards";
import {
  POLICY_PRESETS,
  policiesEqual,
  validateDraft,
} from "@/features/admin/components/aiPolicyUtils";
import {
  activateAIPolicy,
  applyAIPolicy,
  getAIModelSettings,
  getAIPolicyState,
  simulateAIPolicy,
  updateAIModelSettings,
  type AIModelSettings,
  type AIPolicyState,
  type SeverityPolicy,
  type SimulationComparison,
} from "@/lib/api/aiPolicy";
import { ApiError } from "@/lib/api/client";

function useAITuningState() {
  const [state, setState] = useState<AIPolicyState | null>(null);
  const [modelSettings, setModelSettings] = useState<AIModelSettings | null>(null);
  const [selectedModel, setSelectedModel] = useState("");
  const [modelError, setModelError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [draft, setDraft] = useState<SeverityPolicy>(POLICY_PRESETS[0].policy);
  const [note, setNote] = useState("");
  const [comparison, setComparison] = useState<SimulationComparison | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const action = useActionFeedback();
  const modelAction = useActionFeedback();

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([getAIPolicyState(controller.signal), getAIModelSettings(controller.signal)])
      .then(([data, modelData]) => {
        setLoadError(null);
        setState(data);
        setDraft(data.activePolicy.policy);
        setModelSettings(modelData);
        setSelectedModel(modelData.triageModel);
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
    modelSettings,
    setModelSettings,
    selectedModel,
    setSelectedModel,
    modelError,
    setModelError,
    loadError,
    draft,
    setDraft,
    note,
    setNote,
    comparison,
    setComparison,
    formError,
    setFormError,
    pending: action.pending,
    modelPending: modelAction.pending,
    runModelAction: modelAction.run,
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
          description="กำหนดค่าน้ำหนักและเกณฑ์คะแนนความรุนแรงกลางของระบบ พร้อมจำลองผลก่อนเปิดใช้งาน"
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

  const saveModel = () => {
    tuning.setModelError(null);
    void tuning.runModelAction(
      () =>
        updateAIModelSettings(tuning.selectedModel).catch((err) => {
          tuning.setModelError(err instanceof ApiError ? err.message : "บันทึกโมเดล AI ไม่สำเร็จ");
          return null;
        }),
      (updated) => {
        if (!updated) return;
        tuning.setModelSettings(updated);
        tuning.setSelectedModel(updated.triageModel);
        toast.success(`เปลี่ยนโมเดล Triage LLM เป็น ${updated.triageModel} แล้ว`);
      },
    );
  };

  return (
    <AITuningLoadedView
      state={tuning.state}
      modelSettings={tuning.modelSettings}
      selectedModel={tuning.selectedModel}
      modelError={tuning.modelError}
      draft={tuning.draft}
      note={tuning.note}
      comparison={tuning.comparison}
      formError={tuning.formError}
      pending={tuning.pending}
      modelPending={tuning.modelPending}
      onSelectModel={(model) => {
        tuning.setSelectedModel(model);
        tuning.setModelError(null);
      }}
      onSaveModel={saveModel}
      onDraftChange={(next) => {
        tuning.setDraft(next);
        tuning.setComparison(null);
        tuning.setFormError(null);
      }}
      onNoteChange={tuning.setNote}
      onRunAction={tuning.runPolicyAction}
      onComparison={tuning.setComparison}
      onApplied={() => {
        tuning.setNote("");
        tuning.setComparison(null);
        tuning.reload();
      }}
      onActivated={() => {
        tuning.setComparison(null);
        tuning.reload();
      }}
    />
  );
}

type LoadedViewProps = {
  state: AIPolicyState;
  modelSettings: AIModelSettings | null;
  selectedModel: string;
  modelError: string | null;
  draft: SeverityPolicy;
  note: string;
  comparison: SimulationComparison | null;
  formError: string | null;
  pending: boolean;
  modelPending: boolean;
  onSelectModel: (model: string) => void;
  onSaveModel: () => void;
  onDraftChange: (next: SeverityPolicy) => void;
  onNoteChange: (note: string) => void;
  onRunAction: <T>(
    fallbackMsg: string,
    task: () => Promise<T>,
    onSuccess: (result: T) => void,
  ) => void;
  onComparison: (comparison: SimulationComparison) => void;
  onApplied: () => void;
  onActivated: () => void;
};

function AITuningLoadedView({
  state,
  modelSettings,
  selectedModel,
  modelError,
  draft,
  note,
  comparison,
  formError,
  pending,
  modelPending,
  onSelectModel,
  onSaveModel,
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
        title="ปรับแต่งนโยบาย AI"
        description="กำหนดค่าน้ำหนักและเกณฑ์คะแนนความรุนแรงกลางของระบบ ทดลองจำลองผล และสลับเวอร์ชันย้อนหลังได้"
      >
        <Badge variant="outline" data-tone="brand" className="tabular-nums">
          ใช้งานอยู่: v{state.activePolicy.version}
        </Badge>
      </AdminPageHeader>

      {modelSettings && (
        <AIModelSettingsCard
          settings={modelSettings}
          selectedModel={selectedModel}
          pending={modelPending}
          error={modelError}
          onSelectModel={onSelectModel}
          onSave={onSaveModel}
        />
      )}

      <ManualTuningCard draft={draft} onDraftChange={onDraftChange} />

      <AIPolicyFactorGuideSection draft={draft} onDraftChange={onDraftChange} />

      <AIPolicyDepartmentSection draft={draft} onDraftChange={onDraftChange} />

      <PolicySubmitCard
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
            () => simulateAIPolicy(draft),
            (res) => onComparison(res),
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

      {comparison && <AIPolicyResults comparison={comparison} />}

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
