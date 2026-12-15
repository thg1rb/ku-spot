// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import AdminAITuningScreen from "@/features/admin/screens/AdminAITuningScreen";
import * as aiPolicyApi from "@/lib/api/aiPolicy";

vi.mock("@/lib/api/aiPolicy", () => ({
  getAIPolicyState: vi.fn(),
  simulateAIPolicy: vi.fn(),
  applyAIPolicy: vi.fn(),
  activateAIPolicy: vi.fn(),
  getAIModelSettings: vi.fn(),
  updateAIModelSettings: vi.fn(),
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

const defaultModelSettings: aiPolicyApi.AIModelSettings = {
  triageModel: "gemini-3.5-flash-lite",
  embeddingModel: "gemini-embedding-2",
  allowedModels: [
    {
      id: "gemini-3.5-flash-lite",
      label: "Gemini 3.5 Flash-Lite",
      description: "เร็วที่สุด",
    },
    {
      id: "gemini-3.5-flash",
      label: "Gemini 3.5 Flash",
      description: "สมดุล",
    },
    {
      id: "gemini-3.5-pro",
      label: "Gemini 3.5 Pro",
      description: "ความละเอียดสูง",
    },
  ],
  updatedAt: "2026-12-13T00:00:00Z",
};

beforeEach(() => {
  vi.clearAllMocks();
  mockedApi.getAIModelSettings.mockResolvedValue(defaultModelSettings);
});

afterEach(cleanup);

it("validates threshold ordering and disables simulate and apply on invalid thresholds", async () => {
  mockedApi.getAIPolicyState.mockResolvedValue({
    activePolicy: v1Record,
    history: [v1Record],
  });

  render(<AdminAITuningScreen />);
  expect(await screen.findByText(/ใช้งานอยู่: v1/)).toBeTruthy();

  const mediumInput = screen.getByLabelText(/เกณฑ์ MEDIUM/);
  fireEvent.change(mediumInput, { target: { value: "1.9" } });

  expect(screen.getByText(/เกณฑ์คะแนนต้องเรียงลำดับ 0 < Medium < High < Critical ≤ 3.0/)).toBeTruthy();
  expect(
    (screen.getByRole("button", { name: /จำลองผล \(Simulate\)/ }) as HTMLButtonElement).disabled,
  ).toBe(true);
  expect(
    (screen.getByRole("button", { name: /บันทึกและใช้งานจริง/ }) as HTMLButtonElement).disabled,
  ).toBe(true);
});

it("simulates preset changes, applies policy with snapshot, and supports rollback", async () => {
  const safetyPresetPolicy: aiPolicyApi.SeverityPolicy = {
    weights: { safetyRisk: 0.55, operationalImpact: 0.2, affectedScope: 0.15, urgency: 0.1 },
    thresholds: { medium: 0.7, high: 1.45, critical: 2.15 },
    safetyOverride: true,
  };
  const v2Record: aiPolicyApi.AIPolicyRecord = {
    id: "22222222-2222-2222-2222-222222222222",
    version: 2,
    isActive: true,
    policy: safetyPresetPolicy,
    note: "Safety first",
    createdAt: "2026-12-12T10:00:00Z",
  };

  mockedApi.getAIPolicyState
    .mockResolvedValueOnce({ activePolicy: v1Record, history: [v1Record] })
    .mockResolvedValue({
      activePolicy: v2Record,
      history: [v2Record, { ...v1Record, isActive: false }],
    });

  mockedApi.simulateAIPolicy.mockResolvedValue({
    baselinePolicy: v1Record.policy,
    candidatePolicy: safetyPresetPolicy,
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
  });

  mockedApi.applyAIPolicy.mockResolvedValue(v2Record);
  mockedApi.activateAIPolicy.mockResolvedValue(v1Record);

  render(<AdminAITuningScreen />);
  fireEvent.click(await screen.findByRole("button", { name: /เน้นความปลอดภัยสูง/ }));
  fireEvent.click(screen.getByRole("button", { name: /จำลองผล \(Simulate\)/ }));

  expect(await screen.findByText("TKT-2026-00010")).toBeTruthy();

  fireEvent.change(screen.getByLabelText(/หมายเหตุก่อนบันทึกใช้งานจริง/), {
    target: { value: "Safety first" },
  });
  fireEvent.click(screen.getByRole("button", { name: /บันทึกและใช้งานจริง/ }));
  await waitFor(() =>
    expect(mockedApi.applyAIPolicy).toHaveBeenCalledWith(
      expect.objectContaining({ metricsSnapshot: improvedMetrics }),
    ),
  );

  const rollbackBtn = await screen.findByRole("button", { name: /สลับมาใช้นี้/ });
  fireEvent.click(rollbackBtn);
  await waitFor(() => expect(mockedApi.activateAIPolicy).toHaveBeenCalledWith(v1Record.id));
});

it("clears stale comparison and omits metricsSnapshot when draft is edited after simulate", async () => {
  mockedApi.getAIPolicyState.mockResolvedValue({
    activePolicy: v1Record,
    history: [v1Record],
  });
  mockedApi.simulateAIPolicy.mockResolvedValue({
    baselinePolicy: v1Record.policy,
    candidatePolicy: v1Record.policy,
    baselineMetrics: baseMetrics,
    candidateMetrics: improvedMetrics,
    changedCount: 0,
    sampleDiffs: [],
  });
  mockedApi.applyAIPolicy.mockResolvedValue({ ...v1Record, version: 2 });

  render(<AdminAITuningScreen />);
  fireEvent.click(await screen.findByRole("button", { name: /จำลองผล \(Simulate\)/ }));
  expect(await screen.findByText(/เปรียบเทียบผลลัพธ์/)).toBeTruthy();

  fireEvent.change(screen.getByLabelText(/เกณฑ์ MEDIUM/), { target: { value: "0.7" } });
  expect(screen.queryByText(/เปรียบเทียบผลลัพธ์/)).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: /บันทึกและใช้งานจริง/ }));
  await waitFor(() =>
    expect(mockedApi.applyAIPolicy).toHaveBeenCalledWith(
      expect.objectContaining({ metricsSnapshot: undefined }),
    ),
  );
});

it("allows editing severity factor guide across tabs and sends factorGuide on apply", async () => {
  mockedApi.getAIPolicyState.mockResolvedValue({
    activePolicy: v1Record,
    history: [v1Record],
  });
  mockedApi.applyAIPolicy.mockResolvedValue({
    ...v1Record,
    version: 2,
    policy: {
      ...v1Record.policy,
      factorGuide: {
        safetyRisk: { "3": "Live electrical hazard" },
        urgency: { "2": "Same-day repair" },
      },
    },
  });

  render(<AdminAITuningScreen />);
  const score3Input = await screen.findByLabelText(/คะแนน 3 \(สูงสุด\)/);
  fireEvent.change(score3Input, { target: { value: "Live electrical hazard" } });

  const urgencyTab = screen.getByRole("tab", { name: /ความเร่งด่วน/ });
  fireEvent.mouseDown(urgencyTab, { button: 0 });
  fireEvent.click(urgencyTab);

  const score2Input = await screen.findByLabelText(/คะแนน 2 \(ปานกลาง–สูง\)/);
  fireEvent.change(score2Input, { target: { value: "Same-day repair" } });

  const safetyTab = screen.getByRole("tab", { name: /ความเสี่ยงด้านความปลอดภัย/ });
  fireEvent.mouseDown(safetyTab, { button: 0 });
  fireEvent.click(safetyTab);
  expect(((await screen.findByLabelText(/คะแนน 3 \(สูงสุด\)/)) as HTMLTextAreaElement).value).toBe(
    "Live electrical hazard",
  );

  const applyBtn = screen.getByRole("button", { name: /บันทึกและใช้งานจริง/ }) as HTMLButtonElement;
  expect(applyBtn.disabled).toBe(false);
  fireEvent.click(applyBtn);

  await waitFor(() =>
    expect(mockedApi.applyAIPolicy).toHaveBeenCalledWith(
      expect.objectContaining({
        factorGuide: expect.objectContaining({
          safetyRisk: expect.objectContaining({ "3": "Live electrical hazard" }),
          urgency: expect.objectContaining({ "2": "Same-day repair" }),
        }),
      }),
    ),
  );
});

it("allows editing department recommendation policy fields and validates bounds", async () => {
  mockedApi.getAIPolicyState.mockResolvedValue({
    activePolicy: v1Record,
    history: [v1Record],
  });
  mockedApi.applyAIPolicy.mockResolvedValue({
    ...v1Record,
    version: 2,
    policy: {
      ...v1Record.policy,
      departmentMinConfidence: 0.65,
      maxRecommendedDepartments: 5,
    },
  });

  render(<AdminAITuningScreen />);
  const confInput = await screen.findByLabelText(/ความมั่นใจขั้นต่ำของหน่วยงานรอง \(Min Confidence\)/);
  const maxDeptsInput = screen.getByLabelText(/จำนวนหน่วยงานที่แนะนำสูงสุด \(Max Departments\)/);

  fireEvent.change(maxDeptsInput, { target: { value: "12" } });
  expect(screen.getByText(/จำนวนหน่วยงานที่แนะนำสูงสุดต้องเป็นจำนวนเต็มระหว่าง 1 ถึง 10/)).toBeTruthy();

  fireEvent.change(confInput, { target: { value: "0.65" } });
  fireEvent.change(maxDeptsInput, { target: { value: "5" } });

  const applyBtn = screen.getByRole("button", { name: /บันทึกและใช้งานจริง/ }) as HTMLButtonElement;
  expect(applyBtn.disabled).toBe(false);
  fireEvent.click(applyBtn);

  await waitFor(() =>
    expect(mockedApi.applyAIPolicy).toHaveBeenCalledWith(
      expect.objectContaining({
        departmentMinConfidence: 0.65,
        maxRecommendedDepartments: 5,
      }),
    ),
  );
});

it("updates allowlisted triage LLM model, disables controls while pending, and renders inline error on failure", async () => {
  mockedApi.getAIPolicyState.mockResolvedValue({
    activePolicy: v1Record,
    history: [v1Record],
  });
  let resolvePatch!: (value: aiPolicyApi.AIModelSettings) => void;
  mockedApi.updateAIModelSettings.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolvePatch = resolve;
      }),
  );

  const scrollIntoView = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = vi.fn();
  try {
    render(<AdminAITuningScreen />);
    const trigger = await screen.findByRole("combobox", { name: /โมเดล Triage LLM/ });
    expect(trigger.textContent).toContain("Gemini 3.5 Flash-Lite (gemini-3.5-flash-lite)");
    expect(screen.queryByText("gemini-embedding-2")).toBeNull();

    const saveModelBtn = screen.getByRole("button", { name: /บันทึกโมเดล/ }) as HTMLButtonElement;
    expect(saveModelBtn.disabled).toBe(true);

    fireEvent.click(trigger);
    fireEvent.click(
      await screen.findByRole("option", { name: /Gemini 3\.5 Pro \(gemini-3\.5-pro\)/ }),
    );
    expect(saveModelBtn.disabled).toBe(false);
    fireEvent.click(saveModelBtn);

    await waitFor(() => expect(saveModelBtn.disabled).toBe(true));
    expect(screen.getByRole("status").textContent).toContain("กำลังบันทึก");

    resolvePatch({
      ...defaultModelSettings,
      triageModel: "gemini-3.5-pro",
      updatedAt: "2026-12-13T09:00:00Z",
    });

    await waitFor(() =>
      expect(mockedApi.updateAIModelSettings).toHaveBeenCalledWith("gemini-3.5-pro"),
    );
    expect(await screen.findByText(/ใช้งานอยู่: gemini-3.5-pro/)).toBeTruthy();

    mockedApi.updateAIModelSettings.mockRejectedValueOnce(new Error("อัปเดตไม่สำเร็จ"));
    fireEvent.click(trigger);
    fireEvent.click(
      await screen.findByRole("option", { name: /Gemini 3\.5 Flash \(gemini-3\.5-flash\)/ }),
    );
    fireEvent.click(screen.getByRole("button", { name: /บันทึกโมเดล/ }));
    expect(await screen.findByText("บันทึกโมเดล AI ไม่สำเร็จ")).toBeTruthy();
  } finally {
    HTMLElement.prototype.scrollIntoView = scrollIntoView;
  }
});
