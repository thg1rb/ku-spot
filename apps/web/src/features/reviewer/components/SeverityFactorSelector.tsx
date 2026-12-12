"use client";

import { useEffect, useId, useState } from "react";
import { SeverityResult } from "@/components/shared/SeverityAssessmentBreakdown";
import { Badge } from "@/components/ui/badge";
import { getReviewerSeverityPolicy } from "@/lib/api/reviewer";
import {
  DEFAULT_SEVERITY_POLICY,
  completeSeverityFactors,
  computeSeverity,
  severityDimensions,
  severityLevels,
  type PartialSeverityFactors,
  type SeverityFactors,
  type SeverityPolicy,
} from "@/lib/domain/severity";

export function useActiveSeverityPolicy() {
  const [policy, setPolicy] = useState<SeverityPolicy>(DEFAULT_SEVERITY_POLICY);
  useEffect(() => {
    const controller = new AbortController();
    getReviewerSeverityPolicy(controller.signal)
      .then((next) => {
        if (next && typeof next === "object" && "weights" in next && "thresholds" in next) {
          setPolicy(next);
        }
      })
      .catch(() => {
        // Keep DEFAULT_SEVERITY_POLICY on unavailable/unmocked environments.
      });
    return () => controller.abort();
  }, []);
  return policy;
}

export function SeverityFactorSelector({
  value,
  onChange,
  aiFactors,
  policy,
  disabled,
}: {
  value: PartialSeverityFactors;
  onChange: (factors: PartialSeverityFactors) => void;
  aiFactors?: SeverityFactors;
  policy?: SeverityPolicy;
  disabled?: boolean;
}) {
  const id = useId();
  const livePolicy = useActiveSeverityPolicy();
  const activePolicy = policy ?? livePolicy;
  const result = completeSeverityFactors(value) ? computeSeverity(value, activePolicy) : null;
  return (
    <div className="grid min-w-0 gap-3">
      {severityDimensions.map(({ key, title, labels, guidance }) => (
        <fieldset key={key} disabled={disabled} className="min-w-0">
          <legend className="mb-1.5 flex flex-wrap items-center gap-2 text-sm font-medium">
            {title}
            {aiFactors && value[key] !== undefined && value[key] !== aiFactors[key] && (
              <Badge variant="outline">ปรับแก้จาก AI</Badge>
            )}
          </legend>
          <div className="grid grid-cols-2 gap-1.5 md:grid-cols-4">
            {severityLevels.map((level) => (
              <label
                key={level}
                className="flex min-h-11 cursor-pointer flex-wrap items-center gap-1.5 rounded-md border px-2 py-1.5 text-xs has-[:checked]:border-primary has-[:checked]:bg-primary/10 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring has-[:disabled]:cursor-default has-[:disabled]:opacity-65"
              >
                <input
                  type="radio"
                  name={id + key}
                  checked={value[key] === level}
                  onChange={() => onChange({ ...value, [key]: level })}
                  className="accent-primary"
                />
                <span>{labels[level]}</span>
                {aiFactors?.[key] === level && (
                  <Badge variant="secondary" aria-label="AI แนะนำ">
                    AI
                  </Badge>
                )}
              </label>
            ))}
          </div>
          <details className="mt-1 text-xs text-muted-foreground">
            <summary className="w-fit cursor-pointer rounded-sm focus-visible:outline-2 focus-visible:outline-ring">
              เกณฑ์การเลือก <span className="sr-only">{title}</span>
            </summary>
            <ul className="mt-1 grid list-disc gap-1 ps-4">
              {severityLevels.map((level) => (
                <li key={level}>
                  <strong>{labels[level]}</strong> · {guidance[level]}
                </li>
              ))}
            </ul>
          </details>
        </fieldset>
      ))}
      <div
        aria-live="polite"
        aria-atomic="true"
        className="grid gap-1.5 rounded-lg border bg-muted/45 p-3"
      >
        <p className="text-sm font-semibold">ระดับความรุนแรงที่คำนวณได้</p>
        {result ? (
          <SeverityResult level={result.level} details={result} />
        ) : (
          <p className="text-sm text-muted-foreground">
            กรุณาเลือกให้ครบทั้ง 4 ปัจจัยเพื่อคำนวณระดับความรุนแรง
          </p>
        )}
      </div>
    </div>
  );
}
