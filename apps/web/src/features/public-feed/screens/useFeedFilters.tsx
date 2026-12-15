import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { getPublicMasterData, type PublicMasterData } from "@/lib/api/masterdata";
import { type PublicFilters } from "@/lib/api/publicTickets";
import { useApiResource } from "@/lib/api/useApiResource";
import type { Severity } from "@/types/domain";
import { type PageSize } from "@/components/shared/PaginationBar";
import { severityLabels, ticketStatusLabels } from "@/components/shared/Badges";

const active = ["CONFIRMED", "IN_PROGRESS", "WAITING_INFORMATION"];

const blank = {
  statuses: active,
  severity: "any",
  category: "any",
  department: "any",
  location: "any",
  from: "",
  to: "",
};

export type Filters = typeof blank;

const emptyMaster: PublicMasterData = { categories: [], departments: [], locations: [] };

const availableStatuses = Object.keys(ticketStatusLabels);

export function useFeedFilters(map: boolean, homeCampusId?: string | null) {
  const [selectedKey, setSelectedKey] = useState<string>();
  const params = useSearchParams();
  const [campusSelection, setCampusSelection] = useState(() => params.get("campusId") ?? "");
  const [query, setQuery] = useState(() => params.get("q") ?? "");
  const [filters, setFilters] = useState(() => initialFilters(params));
  const [desktopFilters, setDesktopFilters] = useState(false);
  const [size, setSize] = useState<PageSize>(25);
  const [page, setPage] = useState(1);
  const search = useDebouncedValue(query.trim());
  const master = useApiResource(getPublicMasterData);
  const { campuses, defaultCampus, selectedCampus, scopedMaster } = campusFilters(
    master.result.status === "ready" ? master.result.value : emptyMaster,
    campusSelection,
    map,
    homeCampusId,
  );
  function selectCampus(id: string) {
    setCampusSelection(id || "all");
    update({ ...filters, department: "any", location: "any" });
  }
  const filterQuery = useMemo<PublicFilters>(
    () => ({
      campusId: selectedCampus?.id,
      q: search,
      status: filters.statuses.join(","),
      severity: filters.severity === "any" ? undefined : (filters.severity as Severity),
      categoryId: filters.category === "any" ? undefined : filters.category,
      departmentId: filters.department === "any" ? undefined : filters.department,
      locationId: filters.location === "any" ? undefined : filters.location,
      dateFrom: filters.from,
      dateTo: filters.to,
    }),
    [filters, search, selectedCampus?.id],
  );
  const count = countFilters(filters, !map && defaultCampus?.id !== selectedCampus?.id);
  function update(value: Filters) {
    setFilters(value);
    setSelectedKey(undefined);
    setPage(1);
  }
  function clear() {
    setQuery("");
    if (!map) setCampusSelection("");
    update(blank);
  }

  return {
    selectedKey,
    setSelectedKey,
    query,
    setQuery,
    filters,
    desktopFilters,
    setDesktopFilters,
    size,
    setSize,
    page,
    setPage,
    master,
    state: scopedMaster,
    filterQuery,
    campuses,
    selectedCampus,
    selectCampus,
    count,
    update,
    clear,
  };
}

function initialFilters(params: Pick<URLSearchParams, "get">): Filters {
  const statuses = params
    .get("status")
    ?.split(",")
    .filter((status) => availableStatuses.includes(status));
  const severity = params.get("severity") ?? "";
  return {
    statuses: statuses?.length ? statuses : active,
    severity: severity in severityLabels ? severity : "any",
    category: params.get("categoryId") || "any",
    department: params.get("departmentId") || "any",
    location: params.get("locationId") || "any",
    from: params.get("dateFrom") || "",
    to: params.get("dateTo") || "",
  };
}

function campusFilters(
  state: PublicMasterData,
  campusSelection: string,
  map: boolean,
  homeCampusId?: string | null,
) {
  const campuses = state.campuses ?? [];
  const defaultCampus =
    campuses.find((campus) => campus.id === homeCampusId && campus.isActive) ??
    campuses.find((campus) => campus.isActive);
  const selectedCampus =
    campuses.find((campus) => campus.id === campusSelection) ??
    (!map && campusSelection === "all" ? undefined : defaultCampus);
  const scopedMaster = selectedCampus
    ? {
        ...state,
        departments: state.departments.filter((item) => item.campusId === selectedCampus.id),
        locations: state.locations.filter((item) => item.campusId === selectedCampus.id),
      }
    : state;
  return { campuses, defaultCampus, selectedCampus, scopedMaster };
}

function countFilters(filters: Filters, campusChanged: boolean) {
  return (
    Number(campusChanged) +
    [filters.severity, filters.category, filters.department, filters.location].filter(
      (item) => item !== "any",
    ).length +
    Number(!!filters.from || !!filters.to) +
    Number(
      filters.statuses.length !== active.length ||
        !active.every((item) => filters.statuses.includes(item)),
    )
  );
}
