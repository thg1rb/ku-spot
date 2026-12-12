import { apiFetch } from "@/lib/api/client";
import type { Severity } from "@/types/domain";

export type SeverityWeights = {
  safetyRisk: number;
  operationalImpact: number;
  affectedScope: number;
  urgency: number;
};

export type SeverityThresholds = {
  medium: number;
  high: number;
  critical: number;
};

export type SeverityPolicy = {
  weights: SeverityWeights;
  thresholds: SeverityThresholds;
  safetyOverride: boolean;
};

export type ConfusionRow = {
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

export type SampleDiff = {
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

export type OptimizationResult = {
  trainSamples: number;
  validationSamples: number;
  recommendedPolicy: SeverityPolicy;
  trainBaseline: EvaluationMetrics;
  trainRecommended: EvaluationMetrics;
  validationBaseline: EvaluationMetrics;
  validationRecommended: EvaluationMetrics;
  allComparison: SimulationComparison;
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
  confirmedSampleCount: number;
  minOptimizeSamples: number;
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

export function optimizeAIPolicy(body: { underTriagePenalty?: number } = {}, signal?: AbortSignal) {
  return apiFetch<OptimizationResult>("/admin/ai-policies/optimize", {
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
