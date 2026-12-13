"use client";

import { Cpu } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ActionLabel } from "@/components/shared/ActionFeedback";
import { ErrorNotice } from "@/components/shared/Controls";
import type { AIModelSettings } from "@/lib/api/aiPolicy";

export function AIModelSettingsCard({
  settings,
  selectedModel,
  pending,
  error,
  onSelectModel,
  onSave,
}: {
  settings: AIModelSettings;
  selectedModel: string;
  pending: boolean;
  error?: string | null;
  onSelectModel: (model: string) => void;
  onSave: () => void;
}) {
  const isDirty = selectedModel !== settings.triageModel;
  const activeOption = settings.allowedModels.find((opt) => opt.id === selectedModel);

  return (
    <Card className="min-w-0">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Cpu size={18} className="text-primary" aria-hidden="true" />
              โมเดล AI สำหรับคัดกรองและสรุปผล (Triage LLM)
            </CardTitle>
            <CardDescription>
              เลือกโมเดล Gemini ที่อนุญาตสำหรับงานวิเคราะห์รายงาน สรุปตั๋ว และปรับถ้อยคำ
              โดยไม่กระทบระบบจับคู่รายงานซ้ำ
            </CardDescription>
          </div>
          <Badge variant="outline" data-tone="brand" className="font-mono text-xs">
            ใช้งานอยู่: {settings.triageModel}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="grid gap-4">
        <Field>
          <FieldLabel htmlFor="triage-llm-model">โมเดล Triage LLM</FieldLabel>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
              <Select value={selectedModel} disabled={pending} onValueChange={onSelectModel}>
                <SelectTrigger id="triage-llm-model" className="w-full min-w-0">
                  <SelectValue placeholder="เลือกโมเดล Triage LLM" />
                </SelectTrigger>
                <SelectContent position="popper">
                  <SelectGroup>
                    {settings.allowedModels.map((option) => (
                      <SelectItem key={option.id} value={option.id}>
                        {option.label} ({option.id})
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>

            <Button
              type="button"
              className="shrink-0"
              disabled={pending || !isDirty}
              onClick={onSave}
            >
              <ActionLabel pending={pending}>บันทึกโมเดล</ActionLabel>
            </Button>
          </div>
          {activeOption && (
            <p className="text-muted-foreground text-xs">{activeOption.description}</p>
          )}
        </Field>

        {error && <ErrorNotice message={error} />}

        {settings.updatedAt && (
          <p className="text-muted-foreground text-xs tabular-nums">
            อัปเดตล่าสุด: {new Date(settings.updatedAt).toLocaleString("th-TH")}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
