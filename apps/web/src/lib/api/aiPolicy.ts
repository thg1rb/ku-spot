import { apiFetch } from "@/lib/api/client";
import type { Severity } from "@/types/domain";

type SeverityWeights = {
  safetyRisk: number;
  operationalImpact: number;
  affectedScope: number;
  urgency: number;
};

type SeverityThresholds = {
  medium: number;
  high: number;
  critical: number;
};

export type FactorScoreGuide = {
  "0"?: string;
  "1"?: string;
  "2"?: string;
  "3"?: string;
};

export type SeverityFactorGuide = {
  safetyRisk?: FactorScoreGuide;
  operationalImpact?: FactorScoreGuide;
  affectedScope?: FactorScoreGuide;
  urgency?: FactorScoreGuide;
};

export type SeverityPolicy = {
  weights: SeverityWeights;
  thresholds: SeverityThresholds;
  safetyOverride: boolean;
  factorGuide?: SeverityFactorGuide;
  departmentMinConfidence?: number;
  maxRecommendedDepartments?: number;
};

type ConfusionRow = {
  actual: Severity;
  predicted: Record<Severity, number>;
};

export type EvaluationMetrics = {
  totalSamples: number;
  exactMatches: number;
  accuracy: number;
  safetyWeightedScore: number;
  macroF1: number;
  underTriageCount: number;
  criticalUnderTriageCount: number;
  overTriageCount: number;
  confusionMatrix: ConfusionRow[];
};

type SampleDiff = {
  ticketNumber: string;
  title: string;
  confirmedSeverity: Severity;
  baselinePredicted: Severity;
  candidatePredicted: Severity;
  baselineScore: number;
  candidateScore: number;
};

export type SimulationComparison = {
  baselinePolicy: SeverityPolicy;
  candidatePolicy: SeverityPolicy;
  baselineMetrics: EvaluationMetrics;
  candidateMetrics: EvaluationMetrics;
  changedCount: number;
  sampleDiffs: SampleDiff[];
};

export type AIPolicyRecord = {
  id: string;
  version: number;
  isActive: boolean;
  policy: SeverityPolicy;
  note?: string;
  metricsSnapshot?: EvaluationMetrics;
  createdBy?: string | null;
  createdAt: string;
};

export type AIPolicyState = {
  activePolicy: AIPolicyRecord;
  history: AIPolicyRecord[];
};

export function getAIPolicyState(signal?: AbortSignal) {
  return apiFetch<AIPolicyState>("/admin/ai-policies", { signal });
}

export function simulateAIPolicy(
  body: SeverityPolicy & { underTriagePenalty?: number },
  signal?: AbortSignal,
) {
  return apiFetch<SimulationComparison>("/admin/ai-policies/simulate", {
    method: "POST",
    body: JSON.stringify(body),
    signal,
  });
}

export function applyAIPolicy(
  body: SeverityPolicy & { note?: string; metricsSnapshot?: EvaluationMetrics },
  signal?: AbortSignal,
) {
  return apiFetch<AIPolicyRecord>("/admin/ai-policies", {
    method: "POST",
    body: JSON.stringify(body),
    signal,
  });
}

export function activateAIPolicy(id: string, signal?: AbortSignal) {
  return apiFetch<AIPolicyRecord>(`/admin/ai-policies/${id}/activate`, {
    method: "POST",
    signal,
  });
}

type AIModelOption = {
  id: string;
  label: string;
  description: string;
};

export type AIModelSettings = {
  triageModel: string;
  embeddingModel: string;
  allowedModels: AIModelOption[];
  updatedBy?: string | null;
  updatedAt: string;
};

export function getAIModelSettings(signal?: AbortSignal) {
  return apiFetch<AIModelSettings>("/admin/ai-settings/model", { signal });
}

export function updateAIModelSettings(triageModel: string, signal?: AbortSignal) {
  return apiFetch<AIModelSettings>("/admin/ai-settings/model", {
    method: "PATCH",
    body: JSON.stringify({ triageModel }),
    signal,
  });
}
