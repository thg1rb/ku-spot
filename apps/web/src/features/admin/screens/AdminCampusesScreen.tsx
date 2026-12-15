"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { TableRow } from "@/components/ui/table";
import { Choice } from "@/components/shared/Controls";
import { matchesSearch, ResultFilters } from "@/components/shared/ResultFilters";
import { listAdminCampuses } from "@/lib/api/masterdata";
import { useApiResource } from "@/lib/api/useApiResource";
import { AdminPageHeader } from "../components/AdminPageHeader";
import { AdminRequestStatus } from "../components/AdminRequestStatus";
import { AccountStatus, AdminCell, AdminTable, statusOptions } from "../components/AdminTable";
import { CampusEditorDialog, CampusToggleDialog } from "../components/CampusDialogs";

const headings = ["วิทยาเขต", "รหัส", "ขอบเขตแผนที่", "สถานะ", "จัดการ"];

export default function AdminCampusesScreen() {
  const { result, previousValue, reload } = useApiResource(listAdminCampuses);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const campuses = result.status === "ready" ? result.value : previousValue;
  const filtered = campuses?.filter(
    ({ nameTh, nameEn, code, isActive }) =>
      matchesSearch(query, nameTh, nameEn, code) &&
      (status === "all" || isActive === (status === "active")),
  );
  return (
    <>
      <AdminPageHeader
        title="จัดการวิทยาเขต"
        description="จัดการรายชื่อ รหัส และขอบเขตแผนที่ของวิทยาเขตที่เปิดรับรายงาน"
        total={filtered?.length}
      >
        <CampusEditorDialog reload={reload} disabled={result.status === "loading"} />
      </AdminPageHeader>
      <ResultFilters
        query={query}
        onQuery={setQuery}
        label="ค้นหาวิทยาเขต"
        placeholder="ค้นหาชื่อหรือรหัสวิทยาเขต…"
        onClear={() => {
          setQuery("");
          setStatus("all");
        }}
      >
        <div className="w-full lg:w-48">
          <Choice
            label="สถานะการใช้งาน"
            value={status}
            options={statusOptions}
            onChange={setStatus}
          />
        </div>
      </ResultFilters>
      <AdminRequestStatus request={result} retry={reload} hasData={!!campuses} />
      {filtered && (
        <AdminTable
          label="วิทยาเขต"
          headings={headings}
          empty={filtered.length ? undefined : "ไม่พบวิทยาเขตที่ตรงกับตัวกรอง"}
        >
          {filtered.map((campus) => (
            <TableRow key={campus.id} role="row">
              <AdminCell label="วิทยาเขต">
                <p className="font-semibold">{campus.nameTh}</p>
                <p className="text-sm text-muted-foreground">{campus.nameEn}</p>
              </AdminCell>
              <AdminCell label="รหัส">
                <Badge variant="outline" className="font-mono">
                  {campus.code}
                </Badge>
              </AdminCell>
              <AdminCell label="ขอบเขตแผนที่">
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 text-xs">
                  <dt>จุดกึ่งกลาง</dt>
                  <dd className="font-mono tabular-nums">
                    {campus.centerLat}, {campus.centerLng}
                  </dd>
                  <dt>ละติจูด</dt>
                  <dd className="font-mono tabular-nums">
                    {campus.minLat} ถึง {campus.maxLat}
                  </dd>
                  <dt>ลองจิจูด</dt>
                  <dd className="font-mono tabular-nums">
                    {campus.minLng} ถึง {campus.maxLng}
                  </dd>
                  <dt>ซูมเริ่มต้น</dt>
                  <dd className="font-mono tabular-nums">{campus.defaultZoom}</dd>
                </dl>
              </AdminCell>
              <AdminCell label="สถานะ">
                <AccountStatus active={campus.isActive} />
              </AdminCell>
              <AdminCell label="จัดการ">
                <div className="flex flex-wrap gap-2">
                  <CampusEditorDialog
                    campus={campus}
                    reload={reload}
                    disabled={result.status === "loading"}
                  />
                  <CampusToggleDialog
                    campus={campus}
                    reload={reload}
                    disabled={result.status === "loading"}
                  />
                </div>
              </AdminCell>
            </TableRow>
          ))}
        </AdminTable>
      )}
    </>
  );
}
