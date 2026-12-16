import { DissatisfactionReasons } from "@/components/shared/DissatisfactionReasons";
import { ProgressMeter } from "@/components/shared/ProgressMeter";
import { feedbackDimensions, formatSatisfactionRate } from "@/lib/domain/analytics";
import type { AnalyticsSatisfaction } from "@/types/domain";

const dimensions = ["overall", "speed", "quality", "communication"] as const;

export function DepartmentServiceQuality({
  satisfaction,
}: {
  satisfaction: AnalyticsSatisfaction;
}) {
  return (
    <section className="campus-panel overflow-hidden" aria-labelledby="department-service-quality">
      <header className="border-b border-border px-4 py-4 sm:px-5">
        <h2 id="department-service-quality" className="text-lg font-semibold">
          คุณภาพบริการ
        </h2>
        <p className="text-sm leading-relaxed text-muted-foreground">
          ผลประเมินหลังแก้ไขเสร็จจากผู้แจ้ง แสดงเป็นข้อมูลรวม
        </p>
      </header>
      <div className="grid divide-y divide-border lg:grid-cols-2 lg:divide-x lg:divide-y-0">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border bg-muted/35 px-4 py-3 sm:px-5">
            <h3 className="text-base leading-relaxed font-semibold">ผลการประเมินแยกตามด้าน</h3>
            <p className="text-sm text-muted-foreground tabular-nums">
              ผู้ประเมิน {satisfaction.count} คน
            </p>
          </div>
          <div className="p-4 sm:p-5">
            {satisfaction.count === 0 ? (
              <p className="text-sm text-muted-foreground">ยังไม่มีการประเมิน</p>
            ) : (
              <dl className="grid gap-4">
                {dimensions.map((key) => {
                  const { satisfiedCount, satisfactionRate } = satisfaction.dimensions[key];
                  return (
                    <div key={key} className="grid gap-1.5">
                      <dt className="text-sm font-medium leading-relaxed">
                        {feedbackDimensions[key]}
                      </dt>
                      <dd className="grid gap-1.5">
                        <div className="flex flex-wrap justify-between gap-x-2 text-sm tabular-nums">
                          <span className="text-muted-foreground">
                            พอใจ {satisfiedCount} จาก {satisfaction.count} ผู้ประเมิน
                          </span>
                          <strong className="font-mono text-primary">
                            {formatSatisfactionRate(satisfactionRate)}
                          </strong>
                        </div>
                        <div aria-hidden="true">
                          <ProgressMeter
                            max={100}
                            value={satisfactionRate ?? 0}
                            label={feedbackDimensions[key]}
                          />
                        </div>
                      </dd>
                    </div>
                  );
                })}
              </dl>
            )}
          </div>
        </div>
        <DissatisfactionReasons reasons={satisfaction.dissatisfactionReasons} embedded />
      </div>
    </section>
  );
}
