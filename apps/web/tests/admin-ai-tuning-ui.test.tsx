// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import AdminAITuningScreen from "@/features/admin/screens/AdminAITuningScreen";
import * as aiPolicyApi from "@/lib/api/aiPolicy";

vi.mock("@/lib/api/aiPolicy", () => ({
  getAIPolicyState: vi.fn(),
  simulateAIPolicy: vi.fn(),
  optimizeAIPolicy: vi.fn(),
  applyAIPolicy: vi.fn(),
  activateAIPolicy: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

const mockedApi = vi.mocked(aiPolicyApi);

const baseMetrics: aiPolicyApi.EvaluationMetrics = {
  totalSamples: 20,
  exactMatches: 12,
  accuracy: 0.6,
  safetyWeightedScore: 0.68,
  macroF1: 0.58,
  underTriageCount: 4,
  criticalUnderTriageCount: 1,
  overTriageCount: 4,
  confusionMatrix: [
    { actual: "LOW", predicted: { LOW: 3, MEDIUM: 1, HIGH: 0, CRITICAL: 0 } },
    { actual: "MEDIUM", predicted: { LOW: 1, MEDIUM: 4, HIGH: 2, CRITICAL: 0 } },
    { actual: "HIGH", predicted: { LOW: 0, MEDIUM: 2, HIGH: 3, CRITICAL: 1 } },
    { actual: "CRITICAL", predicted: { LOW: 0, MEDIUM: 0, HIGH: 1, CRITICAL: 2 } },
  ],
};

const improvedMetrics: aiPolicyApi.EvaluationMetrics = {
  ...baseMetrics,
  exactMatches: 17,
  accuracy: 0.85,
  safetyWeightedScore: 0.91,
  macroF1: 0.84,
  underTriageCount: 1,
  criticalUnderTriageCount: 0,
};

const v1Record: aiPolicyApi.AIPolicyRecord = {
  id: "11111111-1111-1111-1111-111111111111",
  version: 1,
  isActive: true,
  policy: {
    weights: { safetyRisk: 0.4, operationalImpact: 0.25, affectedScope: 0.2, urgency: 0.15 },
    thresholds: { medium: 0.8, high: 1.6, critical: 2.35 },
    safetyOverride: true,
  },
  note: "Default ADR 0027 severity policy",
  createdAt: "2026-12-01T00:00:00Z",
};

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(cleanup);

it("disables auto-optimize when samples are below minimum and validates threshold ordering", async () => {
  mockedApi.getAIPolicyState.mockResolvedValue({
    activePolicy: v1Record,
    history: [v1Record],
    confirmedSampleCount: 4,
    minOptimizeSamples: 10,
  });

  render(<AdminAITuningScreen />);

  expect(await screen.findByText(/ใช้งานอยู่: v1/)).toBeTruthy();
  expect(screen.getByText(/ต้องมีเรื่องที่ผู้ตรวจสอบยืนยันแล้วอย่างน้อย 10 เรื่อง/)).toBeTruthy();

  const optimizeBtn = screen.getByRole("button", { name: /หาค่าที่เหมาะสมอัตโนมัติ/ });
  expect((optimizeBtn as HTMLButtonElement).disabled).toBe(true);

  const mediumInput = screen.getByLabelText(/เกณฑ์ MEDIUM/);
  fireEvent.change(mediumInput, { target: { value: "1.9" } });

  expect(screen.getByText(/เกณฑ์คะแนนต้องเรียงลำดับ 0 < Medium < High < Critical ≤ 3.0/)).toBeTruthy();
  expect(
    (screen.getByRole("button", { name: /จำลองผล \(Simulate\)/ }) as HTMLButtonElement).disabled,
  ).toBe(true);
});

it("runs auto-optimize, renders 70/30 metrics & diffs, applies policy, and supports rollback", async () => {
  const v2Policy: aiPolicyApi.SeverityPolicy = {
    weights: { safetyRisk: 0.5, operationalImpact: 0.2, affectedScope: 0.2, urgency: 0.1 },
    thresholds: { medium: 0.75, high: 1.5, critical: 2.25 },
    safetyOverride: true,
  };
  const v2Record: aiPolicyApi.AIPolicyRecord = {
    id: "22222222-2222-2222-2222-222222222222",
    version: 2,
    isActive: true,
    policy: v2Policy,
    note: "Tuned v2",
    createdAt: "2026-12-12T10:00:00Z",
  };

  mockedApi.getAIPolicyState
    .mockResolvedValueOnce({
      activePolicy: v1Record,
      history: [v1Record],
      confirmedSampleCount: 20,
      minOptimizeSamples: 10,
    })
    .mockResolvedValue({
      activePolicy: v2Record,
      history: [v2Record, { ...v1Record, isActive: false }],
      confirmedSampleCount: 20,
      minOptimizeSamples: 10,
    });

  mockedApi.optimizeAIPolicy.mockResolvedValue({
    trainSamples: 14,
    validationSamples: 6,
    recommendedPolicy: v2Policy,
    trainBaseline: baseMetrics,
    trainRecommended: improvedMetrics,
    validationBaseline: baseMetrics,
    validationRecommended: improvedMetrics,
    allComparison: {
      baselinePolicy: v1Record.policy,
      candidatePolicy: v2Policy,
      baselineMetrics: baseMetrics,
      candidateMetrics: improvedMetrics,
      changedCount: 1,
      sampleDiffs: [
        {
          ticketNumber: "TKT-2026-00010",
          title: "Water leak near electrical box",
          confirmedSeverity: "CRITICAL",
          baselinePredicted: "HIGH",
          candidatePredicted: "CRITICAL",
          baselineScore: 2.1,
          candidateScore: 2.4,
        },
      ],
    },
  });

  mockedApi.applyAIPolicy.mockResolvedValue(v2Record);

  mockedApi.activateAIPolicy.mockResolvedValue(v1Record);

  render(<AdminAITuningScreen />);
  const optimizeBtn = await screen.findByRole("button", { name: /หาค่าที่เหมาะสมอัตโนมัติ/ });
  fireEvent.click(optimizeBtn);

  expect(
    await screen.findByText(/ผลตรวจสอบแบบแบ่งช่วงเวลา \(Chronological 70\/30 Split\)/),
  ).toBeTruthy();
  expect(screen.getByText("TKT-2026-00010")).toBeTruthy();

  const noteInput = screen.getByLabelText(/หมายเหตุก่อนบันทึกใช้งานจริง/);
  fireEvent.change(noteInput, { target: { value: "Tuned v2" } });

  fireEvent.click(screen.getByRole("button", { name: /บันทึกและใช้งานจริง/ }));
  await waitFor(() => expect(mockedApi.applyAIPolicy).toHaveBeenCalledTimes(1));

  const rollbackBtn = await screen.findByRole("button", { name: /สลับมาใช้นี้/ });
  fireEvent.click(rollbackBtn);
  await waitFor(() => expect(mockedApi.activateAIPolicy).toHaveBeenCalledWith(v1Record.id));
});

it("clears stale comparison and omits metricsSnapshot when draft is edited after optimize", async () => {
  const v2Policy: aiPolicyApi.SeverityPolicy = {
    weights: { safetyRisk: 0.5, operationalImpact: 0.2, affectedScope: 0.2, urgency: 0.1 },
    thresholds: { medium: 0.75, high: 1.5, critical: 2.25 },
    safetyOverride: true,
  };
  mockedApi.getAIPolicyState.mockResolvedValue({
    activePolicy: v1Record,
    history: [v1Record],
    confirmedSampleCount: 20,
    minOptimizeSamples: 10,
  });
  mockedApi.optimizeAIPolicy.mockResolvedValue({
    trainSamples: 14,
    validationSamples: 6,
    recommendedPolicy: v2Policy,
    trainBaseline: baseMetrics,
    trainRecommended: improvedMetrics,
    validationBaseline: baseMetrics,
    validationRecommended: improvedMetrics,
    allComparison: {
      baselinePolicy: v1Record.policy,
      candidatePolicy: v2Policy,
      baselineMetrics: baseMetrics,
      candidateMetrics: improvedMetrics,
      changedCount: 0,
      sampleDiffs: [],
    },
  });
  mockedApi.applyAIPolicy.mockResolvedValue({ ...v1Record, version: 2 });

  render(<AdminAITuningScreen />);
  fireEvent.click(await screen.findByRole("button", { name: /หาค่าที่เหมาะสมอัตโนมัติ/ }));
  expect(
    await screen.findByText(/ผลตรวจสอบแบบแบ่งช่วงเวลา \(Chronological 70\/30 Split\)/),
  ).toBeTruthy();

  // Edit draft after optimize -> clears comparison & omits stale metricsSnapshot on Apply
  fireEvent.change(screen.getByLabelText(/เกณฑ์ MEDIUM/), { target: { value: "0.7" } });
  expect(screen.queryByText(/ผลตรวจสอบแบบแบ่งช่วงเวลา/)).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: /บันทึกและใช้งานจริง/ }));
  await waitFor(() =>
    expect(mockedApi.applyAIPolicy).toHaveBeenCalledWith(
      expect.objectContaining({ metricsSnapshot: undefined }),
    ),
  );
});
