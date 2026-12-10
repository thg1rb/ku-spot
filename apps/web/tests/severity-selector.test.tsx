// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it } from "vitest";
import { SeverityFactorSelector } from "@/features/reviewer/components/SeverityFactorSelector";
import type { PartialSeverityFactors, SeverityFactors } from "@/lib/domain/severity";

afterEach(cleanup);

function Form({ advisory }: { advisory?: SeverityFactors }) {
  const [value, onChange] = useState<PartialSeverityFactors>(advisory ?? {});
  return <SeverityFactorSelector {...{ value, onChange }} aiFactors={advisory} />;
}

it("uses Thai descriptions and updates the live result after the fourth selection", () => {
  const view = render(<Form />);
  expect(screen.getByText(/กรุณาเลือกให้ครบ/)).toBeTruthy();
  const groups = screen.getAllByRole("group").filter((group) => group.tagName === "FIELDSET");
  expect(groups).toHaveLength(4);
  for (const group of groups) {
    expect(within(group).getAllByRole("radio")).toHaveLength(4);
    expect(group.textContent).not.toMatch(/\d/);
  }
  const result = view.container.querySelector('[aria-live="polite"]');
  expect(result).toBeTruthy();
  for (const name of ["ไม่มี", "ไม่กระทบ", "จุดเดียว"]) {
    fireEvent.click(screen.getByRole("radio", { name }));
    expect(result?.textContent).toContain("กรุณาเลือกให้ครบ");
  }
  fireEvent.click(screen.getByRole("radio", { name: "รอตามรอบได้" }));
  expect(result?.textContent).toContain("ต่ำ");
  expect(result?.textContent).toContain("0.00/3.00");
  fireEvent.click(screen.getByRole("radio", { name: "อันตรายร้ายแรงทันที" }));
  expect(result?.textContent).toContain("วิกฤต");
  expect(result?.textContent).toContain("1.20/3.00");
  expect(result?.textContent).toContain("ยกระดับเป็นวิกฤตอัตโนมัติ");
});

it("starts with the AI result and flags only the changed factor", () => {
  render(<Form advisory={{ safetyRisk: 2, operationalImpact: 2, affectedScope: 2, urgency: 2 }} />);
  expect(screen.getByText("สูง")).toBeTruthy();
  expect(screen.getByText(/2.00\/3.00/)).toBeTruthy();
  expect(screen.getAllByLabelText("AI แนะนำ")).toHaveLength(4);
  fireEvent.click(screen.getByRole("radio", { name: "ภายในไม่กี่วัน" }));
  expect(screen.getByText("สูง")).toBeTruthy();
  expect(screen.getByText(/1.85\/3.00/)).toBeTruthy();
  expect(screen.getAllByText("ปรับแก้จาก AI")).toHaveLength(1);
});
