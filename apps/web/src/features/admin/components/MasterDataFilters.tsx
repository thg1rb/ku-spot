import type { Dispatch, SetStateAction } from "react";
import type { Campus } from "@/types/domain";
import { CampusChoice } from "@/components/shared/CampusChoice";
import { Choice, labelOptions } from "@/components/shared/Controls";
import { allResults, ResultFilters } from "@/components/shared/ResultFilters";
import { statusOptions } from "./AdminTable";
import { locationTypes } from "./MasterDataDialogs";

export function MasterDataFilters({
  campuses,
  campusId,
  setCampusId,
  noun,
  query,
  setQuery,
  setStatus,
  setType,
  status,
  collection,
  type,
}: {
  campuses: Campus[];
  campusId: string;
  setCampusId: (id: string) => void;
  noun: string;
  query: string;
  setQuery: Dispatch<SetStateAction<string>>;
  setStatus: Dispatch<SetStateAction<string>>;
  setType: Dispatch<SetStateAction<string>>;
  status: string;
  collection: "categories" | "departments" | "locations";
  type: string;
}) {
  return (
    <ResultFilters
      label={`ค้นหา${noun}`}
      placeholder={`ค้นหาชื่อ${noun}…`}
      query={query}
      onQuery={(value) => {
        setQuery(value);
      }}
      onClear={() => {
        setQuery("");
        setStatus("all");
        setType("all");
        setCampusId("");
      }}
    >
      {!!campuses.length && (
        <div className="w-full lg:w-48">
          <CampusChoice campuses={campuses} value={campusId} onChange={setCampusId} />
        </div>
      )}
      <div className="w-full lg:w-48">
        <Choice
          label="สถานะการใช้งาน"
          value={status}
          options={statusOptions}
          onChange={(value) => {
            setStatus(value);
          }}
        />
      </div>
      {collection === "locations" && (
        <div className="w-full lg:w-48">
          <Choice
            label="ประเภทสถานที่"
            value={type}
            options={[allResults, ...labelOptions(locationTypes)]}
            onChange={(value) => {
              setType(value);
            }}
          />
        </div>
      )}
    </ResultFilters>
  );
}
